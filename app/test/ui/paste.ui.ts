// Browser smoke test: pasting layers copied in Figma (through a stand-in Designer Bridge plugin) and
// SVG markup onto the canvas. Run: npm run smoke:ui
import { cpSync, existsSync, mkdtempSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startServer } from '../../src/server/index';
import { onboardedWorkspace } from '../fixtures/workspace';
import { CHECKOUT_FRAME } from '../fixtures/fakeFigmaRest';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Browser = any;
type Page = any;

const WEB = join(__dirname, '..', '..', 'dist', 'web');
const SHOTS = process.env.SHOTS;

// What Figma puts on the clipboard, with placeholder data: Designer only checks where it came from.
const FIGMA_HTML = '<meta charset="utf-8"><span data-metadata="<!--(figmeta)eyJ4IjoxfQo=(/figmeta)-->"></span><span data-buffer="<!--(figma)ZmlnLWtpd2k=(/figma)-->"></span>';

// An SVG as design tools export a frame: a clip for the frame, its fill, shapes, text and an icon.
const SVG = `<svg width="320" height="200" viewBox="0 0 320 200" fill="none" xmlns="http://www.w3.org/2000/svg">
<g clip-path="url(#clip0_1_2)">
<rect width="320" height="200" rx="16" fill="#F8FAFC"/>
<rect x="24" y="120" width="120" height="40" rx="8" fill="#2563EB"/>
<circle cx="272" cy="48" r="24" fill="#F59E0B" stroke="#111111" stroke-width="2"/>
<text x="24" y="56" font-family="Inter" font-size="24" font-weight="700" fill="#111111">Pro plan</text>
<g id="Icon"><path d="M40 140h20" stroke="white" stroke-width="2"/><path d="M50 130v20" stroke="white" stroke-width="2"/></g>
<rect x="180" y="120" width="116" height="40" fill="url(#paint0_linear_1_2)"/>
</g>
<defs>
<linearGradient id="paint0_linear_1_2" x1="180" y1="120" x2="296" y2="160" gradientUnits="userSpaceOnUse"><stop stop-color="#A855F7"/><stop offset="1" stop-color="#EC4899"/></linearGradient>
<clipPath id="clip0_1_2"><rect width="320" height="200" fill="white"/></clipPath>
</defs>
<script>window.__pwned = true</script>
</svg>`;

describe('smoke (browser): paste from Figma and SVG', () => {
  let server: Awaited<ReturnType<typeof startServer>>;
  let browser: Browser;
  let page: Page;
  const errors: string[] = [];
  const shot = async (name: string) => SHOTS && (await page.screenshot({ path: join(SHOTS, `${name}.png`) }));
  const paste = (data: { html?: string; text?: string }) =>
    page.evaluate((d: { html?: string; text?: string }) => {
      const dt = new DataTransfer();
      if (d.html) dt.setData('text/html', d.html);
      if (d.text) dt.setData('text/plain', d.text);
      document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    }, data);
  // The pasted layers (the selection after a paste), with their subtrees.
  const pasted = (): Promise<{ name: string; type: string; w: number; h: number; fill?: string; radius: number; text?: string; image: boolean }[]> =>
    page.evaluate(() => {
      const store = (window as any).__designer.host.editor.store;
      const out: unknown[] = [];
      const add = (id: string) => {
        const n = store.get(id);
        out.push({ name: n.name, type: n.type, w: Math.round(n.w), h: Math.round(n.h), fill: n.fills?.find((f: any) => f.type === 'solid')?.color, radius: n.radius, text: n.text?.content, image: !!n.fills?.some((f: any) => f.type === 'image') });
        for (const c of n.children ?? []) add(c);
      };
      store.selection.forEach(add);
      return out;
    });
  const layerNames = async () => (await pasted()).map((n) => n.name).join('|');
  const toast = (text: RegExp) => page.locator('.dz-toast', { hasText: text }).first().waitFor();

  beforeAll(async () => {
    if (!existsSync(join(WEB, 'index.html'))) throw new Error('Build the UI first: npm run build');
    const repo = realpathSync(mkdtempSync(join(tmpdir(), 'designer-ui-')));
    cpSync(join(__dirname, '..', 'fixtures', 'token-repo'), repo, { recursive: true });
    process.env.DESIGNER_CLAUDE_PATH = join(__dirname, '..', 'fixtures', 'fake-claude.mjs');
    server = await startServer({ port: 0, staticDir: WEB, initialProject: repo, workspace: onboardedWorkspace(), figmaUrls: [], figmaBridgePort: 0, autoSetup: false });
    const { chromium } = createRequire(import.meta.url)('playwright');
    browser = await chromium.launch();
    page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.on('pageerror', (e: Error) => errors.push(e.message));
    await page.goto(`${server.url}#canvas`);
    await page.locator('.canvas-root').waitFor();
    await page.locator('.canvas-root').click({ position: { x: 600, y: 400 } });
  });
  afterAll(async () => {
    await browser?.close();
    server?.close();
  });

  it('pastes SVG markup as editable layers, with pictures for what has no simple shape', async () => {
    await paste({ text: SVG });
    await toast(/Pasted SVG as/);
    const names = await layerNames();
    for (const n of ['Frame', 'Rectangle', 'Ellipse', 'Pro plan', 'Icon']) expect(names).toContain(n);
    const layers = await pasted();
    // The frame took its background rectangle's fill and radius; the gradient became a picture.
    expect(layers[0]).toMatchObject({ type: 'frame', w: 320, h: 200, fill: '#F8FAFC', radius: 16 });
    expect(layers.find((l) => l.type === 'rect')).toMatchObject({ w: 120, h: 40, fill: '#2563EB', radius: 8 });
    expect(layers.find((l) => l.type === 'ellipse')).toMatchObject({ w: 48, h: 48, fill: '#F59E0B' });
    expect(layers.find((l) => l.type === 'text')).toMatchObject({ text: 'Pro plan' });
    expect(layers.filter((l) => l.image).map((l) => l.name)).toEqual(['Icon', 'Rectangle']);
    expect(await page.evaluate(() => (window as any).__pwned)).toBeUndefined();
    await shot('svg-pasted');
  });

  it('tells how to set up Designer Bridge when Figma is not reachable', async () => {
    await paste({ html: FIGMA_HTML });
    await toast(/open the Designer Bridge plugin/);
  });

  it('pastes what is selected in Figma as editable layers through Designer Bridge', async () => {
    const api = (path: string) => fetch(`${server.url}${path}`, { headers: { 'x-designer-token': server.token } }).then((r) => r.json() as Promise<any>);
    const { pairCode } = await api('/api/figma/sources');
    const { port } = await api('/api/figma/plugin');
    const H = { origin: 'null', 'x-designer-pair': pairCode, 'content-type': 'application/json' };
    const base = `http://127.0.0.1:${port}`;
    await fetch(`${base}/bridge/hello`, { method: 'POST', headers: H, body: JSON.stringify({ file: { name: 'Checkout' }, pages: [], selection: [{ id: '12:34', name: 'Cart', type: 'FRAME' }] }) });
    const plugin = (async () => {
      const job = (await (await fetch(`${base}/bridge/next?wait=10`, { headers: H })).json()) as { id: string; kind: string };
      await fetch(`${base}/bridge/reply`, { method: 'POST', headers: H, body: JSON.stringify({ id: job.id, data: { nodes: [CHECKOUT_FRAME], vectors: { '12:37': 'data:image/svg+xml;base64,PHN2Zy8+' }, images: {} } }) });
      return job.kind;
    })();
    await paste({ html: FIGMA_HTML });
    expect(await plugin).toBe('export');
    await toast(/Pasted \d+ layers from Figma/);
    const layers = await pasted();
    expect(layers[0]).toMatchObject({ name: 'Cart', type: 'frame', w: 390, fill: '#FFFFFF', radius: 24 });
    expect(layers.find((l) => l.type === 'text')).toMatchObject({ text: 'Your cart' });
    await shot('figma-pasted');
    expect(errors).toEqual([]);
  });
});
