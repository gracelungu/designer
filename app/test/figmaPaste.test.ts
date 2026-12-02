import { mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isFigmaClipboard, svgMarkup } from '../src/shared/clipboard';
import { FigmaBridge } from '../src/server/figmaBridge';
import { figmaImportRoutes, type FigmaPasteResult } from '../src/server/figmaImport';
import { CHECKOUT_FRAME } from './fixtures/fakeFigmaRest';

process.env.DESIGNER_SECRET_STORE = 'file';

// The shape Figma's clipboard has (the encoded parts are placeholders here: Designer never reads them).
const FIGMA_HTML = '<meta charset="utf-8"><span data-metadata="<!--(figmeta)eyJ4IjoxfQo=(/figmeta)-->"></span><span data-buffer="<!--(figma)ZmlnLWtpd2k=(/figma)-->"></span>';

describe('clipboard formats', () => {
  it('notices a paste from Figma without reading its data', () => {
    expect(isFigmaClipboard(FIGMA_HTML)).toBe(true);
    expect(isFigmaClipboard('<p>Hello</p>')).toBe(false);
    expect(isFigmaClipboard('')).toBe(false);
    expect(isFigmaClipboard(null)).toBe(false);
  });

  it('finds SVG markup, with or without an XML header', () => {
    expect(svgMarkup('<svg width="1" height="1"></svg>')).toBe('<svg width="1" height="1"></svg>');
    expect(svgMarkup('<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>\n')).toMatch(/^<svg xmlns/);
    expect(svgMarkup('an <svg> in a sentence')).toBeNull();
    expect(svgMarkup('<svgfoo></svgfoo>')).toBeNull();
  });
});

describe('POST /api/figma/paste', () => {
  const setup = async (desktop?: Parameters<typeof figmaImportRoutes>[0]['desktopMcp']) => {
    const bridge = await new FigmaBridge(() => undefined, '123456').listen(0);
    const workspace = realpathSync(mkdtempSync(join(tmpdir(), 'designer-paste-')));
    const routes = figmaImportRoutes({ workspace, bridge, askCanvas: async () => ({}), desktopMcp: desktop });
    const paste = () => routes['POST /api/figma/paste']({}, new URL('http://x/')) as Promise<FigmaPasteResult>;
    const H = { origin: 'null', 'x-designer-pair': '123456', 'content-type': 'application/json' };
    const base = `http://127.0.0.1:${bridge.port}`;
    const hello = (selection: unknown[]) => fetch(`${base}/bridge/hello`, { method: 'POST', headers: H, body: JSON.stringify({ file: { name: 'Checkout' }, pages: [], selection }) });
    return { bridge, paste, hello, H, base };
  };

  it('reads the layers selected in Figma through Designer Bridge, as editable layers', async () => {
    const { bridge, paste, hello, H, base } = await setup();
    try {
      await hello([{ id: '12:34', name: 'Cart', type: 'FRAME' }]);
      const answer = paste();
      const job = (await (await fetch(`${base}/bridge/next?wait=2`, { headers: H })).json()) as { id: string; kind: string; args: { ids: string[] } };
      expect(job).toMatchObject({ kind: 'export', args: { ids: ['12:34'] } });
      await fetch(`${base}/bridge/reply`, { method: 'POST', headers: H, body: JSON.stringify({ id: job.id, data: { nodes: [CHECKOUT_FRAME], vectors: { '12:37': 'data:image/svg+xml;base64,PHN2Zy8+' }, images: {} } }) });
      const r = await answer;
      expect(r.source).toBe('bridge');
      expect(r.nodes[0]).toMatchObject({ type: 'frame', name: 'Cart', w: 390, h: 844, fill: '#FFFFFF' });
      expect(r.nodes[0].children?.[0]).toMatchObject({ type: 'text', text: { content: 'Your cart' } });
      expect(r.layers).toBeGreaterThan(3);
    } finally {
      bridge.close();
    }
  });

  it('says to select something when nothing is selected in Figma', async () => {
    const { bridge, paste, hello } = await setup();
    try {
      await hello([]);
      expect(await paste()).toMatchObject({ source: 'none', nodes: [], reason: expect.stringMatching(/Nothing is selected in Figma/) });
    } finally {
      bridge.close();
    }
  });

  it('falls back to pictures from the desktop app, then to setup steps', async () => {
    const shots: string[] = [];
    const desktop = async () => ({ selection: [{ id: '1:2', name: 'Card', width: 320, height: 200 }], screenshot: async (id: string) => (shots.push(id), 'data:image/png;base64,AAAA') });
    const a = await setup(desktop);
    try {
      expect(await a.paste()).toMatchObject({ source: 'desktop', nodes: [{ type: 'image', name: 'Card', w: 320, h: 200, imageUrl: 'data:image/png;base64,AAAA' }], notes: [expect.stringMatching(/Designer Bridge/)] });
      expect(shots).toEqual(['1:2']);
    } finally {
      a.bridge.close();
    }
    const b = await setup(async () => undefined);
    try {
      expect(await b.paste()).toMatchObject({ source: 'none', reason: expect.stringMatching(/open the Designer Bridge plugin/) });
    } finally {
      b.bridge.close();
    }
  });
});
