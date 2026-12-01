import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { convertFigmaNodes, vectorIds, type FigmaRestNode } from '../src/shared/figmaConvert';
import { parseFigmaLink } from '../src/shared/figmaLinks';
import { FigmaBridge } from '../src/server/figmaBridge';
import { FigmaRest, readAccount } from '../src/server/figmaRest';
import { startServer } from '../src/server/index';
import { CHECKOUT_FRAME, fakeFigmaRest } from './fixtures/fakeFigmaRest';

// Keep the test token in a file, not this machine's keychain.
process.env.DESIGNER_SECRET_STORE = 'file';

const tmp = () => realpathSync(mkdtempSync(join(tmpdir(), 'designer-figma-')));

describe('Figma links', () => {
  it('reads teams, organization teams, folders, files, branches and frames', () => {
    expect(parseFigmaLink('https://www.figma.com/files/team/799665250929352888/recents-and-sharing/recently-viewed?fuid=1')).toEqual({ kind: 'team', teamId: '799665250929352888' });
    expect(parseFigmaLink('https://www.figma.com/files/181033233908053158/team/1535685101263221741')).toEqual({ kind: 'team', teamId: '1535685101263221741', orgId: '181033233908053158' });
    expect(parseFigmaLink('https://www.figma.com/files/team/799665250929352888/folder/5597410?fuid=1')).toEqual({ kind: 'folder', folderId: '5597410', teamId: '799665250929352888' });
    expect(parseFigmaLink('figma.com/files/project/5597410/Project')).toEqual({ kind: 'folder', folderId: '5597410' });
    expect(parseFigmaLink('https://www.figma.com/design/AbC123/Check-out?node-id=12-34&t=x')).toEqual({ kind: 'file', fileKey: 'AbC123', editor: 'design', name: 'Check out', nodeId: '12:34' });
    expect(parseFigmaLink('https://www.figma.com/design/AbC123/branch/Br9/Name')).toMatchObject({ kind: 'file', fileKey: 'AbC123', branchKey: 'Br9', name: 'Name' });
    expect(parseFigmaLink('https://www.figma.com/board/K1/Flow')).toMatchObject({ kind: 'file', editor: 'board' });
    expect(parseFigmaLink('799665250929352888')).toEqual({ kind: 'team', teamId: '799665250929352888' });
    expect(parseFigmaLink('https://example.com/files/team/1')).toBeNull();
    expect(parseFigmaLink('hello')).toBeNull();
  });
});

describe('Figma JSON to canvas layers', () => {
  it('keeps sizes, colours, text, radius, shadows and auto layout, and drops hidden layers', () => {
    const r = convertFigmaNodes([CHECKOUT_FRAME as unknown as FigmaRestNode], { vectors: { '12:37': 'data:image/svg+xml;base64,PHN2Zy8+' }, images: { img1: 'https://example.com/img1.png' } });
    const [cart] = r.nodes;
    expect(cart).toMatchObject({ type: 'frame', name: 'Cart', x: 0, y: 0, w: 390, h: 844, fill: '#FFFFFF', radius: 24, clip: true });
    expect(cart.layout).toEqual({ mode: 'vertical', gap: 16, padding: [24, 20, 24, 20], align: 'start', counterAlign: 'center' });
    expect(cart.sizing).toEqual({ h: 'fixed', v: 'hug' });
    const [title, button, photo] = cart.children!;
    expect(title).toMatchObject({ type: 'text', x: 20, y: 24, text: { content: 'Your cart', fontFamily: 'Inter', fontSize: 24, fontWeight: 700, color: '#111111', align: 'left', lineHeight: 32, letterSpacing: -2 } });
    expect(button).toMatchObject({ type: 'frame', fill: '#111111', radius: 10, sizing: { h: 'fill' }, shadow: { x: 0, y: 2, blur: 6, color: '#000000', opacity: 0.2 } });
    expect(button.children![0]).toMatchObject({ type: 'image', imageUrl: 'data:image/svg+xml;base64,PHN2Zy8+', x: 16, y: 12, w: 24 });
    expect(photo).toMatchObject({ type: 'image', imageUrl: 'https://example.com/img1.png' });
    expect(cart.children).toHaveLength(3);
    expect(r.count).toBe(5);
    expect(vectorIds([CHECKOUT_FRAME as unknown as FigmaRestNode])).toEqual(['12:37']);
  });

  it('places several frames relative to each other and says what it simplified', () => {
    const a = { id: '1', type: 'FRAME', name: 'A', absoluteBoundingBox: { x: 1000, y: 500, width: 10, height: 10 }, fills: [{ type: 'GRADIENT_LINEAR', gradientStops: [{ color: { r: 1, g: 0, b: 0, a: 1 } }] }] };
    const b = { id: '2', type: 'FRAME', name: 'B', absoluteBoundingBox: { x: 1100, y: 450, width: 10, height: 10 }, children: [{ id: '3', type: 'STAR', absoluteBoundingBox: { x: 1100, y: 450, width: 5, height: 5 } }] };
    const r = convertFigmaNodes([a, b] as FigmaRestNode[]);
    expect(r.nodes.map((n) => [n.x, n.y])).toEqual([
      [0, 50],
      [100, 0],
    ]);
    expect(r.nodes[0].fill).toBe('#FF0000');
    expect(r.nodes[1].children![0].type).toBe('rect');
    expect(r.notes.join(' ')).toMatch(/vector/);
    expect(convertFigmaNodes([b] as FigmaRestNode[], {}, { maxLayers: 1 }).notes.join(' ')).toMatch(/Stopped at 1 layers/);
  });
});

describe('Figma REST client', () => {
  it('falls back to the projects endpoint, caches file outlines and keeps the team name', async () => {
    const f = await fakeFigmaRest({ noV2: true });
    try {
      const c = new FigmaRest('figd_test', tmp(), f.url);
      expect(await c.teamFolders('799665250929352888')).toEqual({ teamName: "Grace's team", folders: [{ id: '5597410', name: 'Project' }, { id: '5597411', name: 'Design System' }] });
      const files = await c.folderFiles('5597410');
      expect(files.files[0]).toMatchObject({ key: 'FILE1', name: 'Checkout', lastModified: '2026-11-30T10:00:00Z' });
      const o = await c.outline('FILE1', '2026-11-30T10:00:00Z');
      expect(o.pages.map((p) => [p.name, p.frames.map((x) => x.name)])).toEqual([
        ['Mobile', ['Cart', 'Loose text']],
        ['Components', ['Button']],
      ]);
      expect(o.pages[0].frames[0]).toMatchObject({ id: '12:34', type: 'FRAME', width: 390, height: 844 });
      await c.outline('FILE1', '2026-11-30T10:00:00Z');
      expect(f.calls.filter((x) => x.startsWith('/v1/files/FILE1?')).length).toBe(1);
      expect(c.used.tier1).toBe(1);
      // A newer version on Figma's side reads again.
      await c.outline('FILE1', '2026-12-01T00:00:00Z');
      expect(f.calls.filter((x) => x.startsWith('/v1/files/FILE1?')).length).toBe(2);
    } finally {
      await f.close();
    }
  });

  it('reads a file again once its cached outline is a week old', async () => {
    const f = await fakeFigmaRest();
    try {
      const ws = tmp();
      const c = new FigmaRest('figd_test', ws, f.url);
      await c.outline('FILE1');
      await c.outline('FILE1');
      expect(f.calls.filter((x) => x.startsWith('/v1/files/FILE1?')).length).toBe(1);
      const dir = join(ws, '.designer', 'figma-cache');
      const old = (Date.now() - 8 * 86400000) / 1000;
      for (const name of readdirSync(dir)) utimesSync(join(dir, name), old, old);
      await c.outline('FILE1');
      expect(f.calls.filter((x) => x.startsWith('/v1/files/FILE1?')).length).toBe(2);
    } finally {
      await f.close();
    }
  });

  it('moves a token saved by an earlier version out of the account file', async () => {
    const ws = tmp();
    mkdirSync(join(ws, '.designer'), { recursive: true });
    writeFileSync(join(ws, '.designer', 'figma-account.json'), JSON.stringify({ token: 'figd_old', teams: [{ id: '1' }] }));
    expect((await readAccount(ws)).token).toBe('figd_old');
    const onDisk = JSON.parse(readFileSync(join(ws, '.designer', 'figma-account.json'), 'utf8')) as Record<string, unknown>;
    expect(onDisk).toEqual({ teams: [{ id: '1' }], tokenStore: 'file' });
    expect((await readAccount(ws)).token).toBe('figd_old');
  });

  it('turns Figma rate limits into a plain sentence with the wait', async () => {
    const f = await fakeFigmaRest({ limited: true });
    try {
      const c = new FigmaRest('figd_test', tmp(), f.url);
      await expect(c.outline('FILE1')).rejects.toThrow(/View and Collab seats on the starter plan is used up; it frees up in about 23 days\. Try again then/);
    } finally {
      await f.close();
    }
  });
});

describe('Designer Bridge plugin connection', () => {
  it('passes jobs to the plugin and its answers back, and refuses web pages', async () => {
    const states: boolean[] = [];
    const b = await new FigmaBridge((s) => states.push(s.connected), '123456').listen(0);
    const H = { origin: 'null', 'x-designer-pair': '123456' };
    const base = `http://127.0.0.1:${b.port}`;
    try {
      await expect(b.ask('page', {})).rejects.toThrow(/not running/);
      const web = await fetch(`${base}/bridge/hello`, { method: 'POST', headers: { origin: 'https://evil.example' }, body: '{}' });
      expect(web.status).toBe(403);
      // A sandboxed frame without the pairing code gets nothing.
      expect((await fetch(`${base}/bridge/next?wait=1`, { headers: { origin: 'null' } })).status).toBe(401);
      expect((await fetch(`${base}/bridge/hello`, { method: 'POST', headers: { origin: 'null', 'x-designer-pair': '654321' }, body: '{}' })).status).toBe(401);
      expect(b.status().connected).toBe(false);
      const pre = await fetch(`${base}/bridge/next`, { method: 'OPTIONS', headers: { origin: 'null' } });
      expect(pre.headers.get('access-control-allow-headers')).toContain('x-designer-pair');
      const hello = await fetch(`${base}/bridge/hello`, { method: 'POST', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify({ file: { key: 'K', name: 'Checkout' }, pages: [{ id: '0:1', name: 'Mobile', frames: [] }, { id: '0:2', name: 'Other' }], currentPageId: '0:1', selection: [] }) });
      expect(hello.headers.get('access-control-allow-private-network')).toBe('true');
      expect(b.status()).toMatchObject({ connected: true, file: { key: 'K', name: 'Checkout' }, currentPageId: '0:1' });
      expect(states.at(-1)).toBe(true);

      const answer = b.ask<{ frames: unknown[] }>('page', { pageId: '0:2' });
      const job = (await (await fetch(`${base}/bridge/next?wait=1`, { headers: H })).json()) as { id: string; kind: string; args: unknown };
      expect(job).toMatchObject({ kind: 'page', args: { pageId: '0:2' } });
      await fetch(`${base}/bridge/reply`, { method: 'POST', headers: H, body: JSON.stringify({ id: job.id, data: { id: '0:2', frames: [{ id: '9:9' }] } }) });
      expect(await answer).toEqual({ id: '0:2', frames: [{ id: '9:9' }] });

      // A job asked while the plugin is already waiting goes straight to it.
      const waiting = fetch(`${base}/bridge/next?wait=5`, { headers: H }).then((r) => r.json() as Promise<{ id: string }>);
      await new Promise((r) => setTimeout(r, 50));
      const failing = b.ask('export', { ids: ['1'] }).catch((e: Error) => e.message);
      const j2 = await waiting;
      await fetch(`${base}/bridge/reply`, { method: 'POST', headers: H, body: JSON.stringify({ id: j2.id, error: 'No such node' }) });
      expect(await failing).toBe('No such node');

      // A new code drops the paired plugin.
      b.repair('999999');
      expect(b.status().connected).toBe(false);
      expect((await fetch(`${base}/bridge/next?wait=1`, { headers: H })).status).toBe(401);
    } finally {
      b.close();
    }
  });
});

describe('Import from Figma routes', () => {
  let srv: Awaited<ReturnType<typeof startServer>>;
  let fake: Awaited<ReturnType<typeof fakeFigmaRest>>;
  let workspace: string;
  const call = async (path: string, body?: unknown) => {
    const r = await fetch(`${srv.url}${path}`, { method: body === undefined ? 'GET' : 'POST', headers: { 'x-designer-token': srv.token, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: (await r.json()) as Record<string, unknown> };
  };
  beforeAll(async () => {
    fake = await fakeFigmaRest();
    workspace = join(tmp(), 'Designer');
    srv = await startServer({ workspace, figmaBridgePort: 0, figmaApiBase: fake.url, figmaUrls: ['http://127.0.0.1:9/mcp'] });
  });
  afterAll(async () => {
    srv.close();
    await fake.close();
  });

  it('connects an account, remembers teams from links and browses down to frames', async () => {
    expect((await call('/api/figma/sources')).body).toMatchObject({ bridge: { connected: false }, account: { connected: false, teams: [] } });
    expect((await call('/api/figma/teams', { link: 'https://www.figma.com/files/team/799665250929352888/all-folders' })).status).toBe(400);
    expect((await call('/api/figma/account', { token: 'figd_wrong_token_value' })).body.error).toMatch(/refused the token/);
    expect((await call('/api/figma/account', { token: 'figd_test' })).body).toMatchObject({ connected: true, user: { handle: 'grace' } });
    // The token is not in the account file; here (no keychain) it's in a file only this user can read.
    expect(readFileSync(join(workspace, '.designer', 'figma-account.json'), 'utf8')).not.toContain('figd_test');
    expect(statSync(join(workspace, '.designer', 'figma-token.secret')).mode & 0o077).toBe(0);
    expect((await call('/api/figma/sources')).body).toMatchObject({ account: { tokenStore: 'file' }, pairCode: expect.stringMatching(/^\d{6}$/) });

    const team = await call('/api/figma/teams', { link: 'https://www.figma.com/files/team/799665250929352888/folder/5597410' });
    expect(team.body).toMatchObject({ team: { id: '799665250929352888', name: "Grace's team" }, folders: [{ name: 'Project' }, { name: 'Design System' }] });
    expect((await readAccount(workspace)).teams.map((t) => t.id)).toEqual(['799665250929352888']);
    expect((await call('/api/figma/folder?id=5597410')).body.files).toHaveLength(2);
    const file = await call('/api/figma/file?key=FILE1');
    expect(file.body).toMatchObject({ source: 'rest', name: 'Checkout', pages: [{ name: 'Mobile' }, { name: 'Components' }] });
    expect((await call('/api/figma/thumbs', { source: 'rest', key: 'FILE1', ids: ['12:34'] })).body).toEqual({ urls: { '12:34': 'https://example.com/render/12:34.png' } });
    expect((await call('/api/figma/resolve', { link: 'https://www.figma.com/design/FILE1/Checkout?node-id=12-34' })).body).toMatchObject({ link: { kind: 'file', fileKey: 'FILE1', nodeId: '12:34' }, open: false });
  });

  it('says the canvas must be open to import, after reading the frames', async () => {
    const r = await call('/api/figma/import', { source: 'rest', key: 'FILE1', ids: ['12:34'] });
    expect(r.body.error).toMatch(/Designer window is not open/);
    expect(fake.calls.some((c) => c.startsWith('/v1/files/FILE1/nodes?ids=12%3A34'))).toBe(true);
    expect(fake.calls.some((c) => c.includes('/v1/images/FILE1?ids=12%3A37&format=svg'))).toBe(true);
    expect(fake.calls).toContain('/v1/files/FILE1/images');
  });

  it('clears the token, teams and cache', async () => {
    expect(existsSync(join(workspace, '.designer', 'figma-cache'))).toBe(true);
    expect((await call('/api/figma/clear', {})).body).toMatchObject({ connected: false, teams: [] });
    expect(existsSync(join(workspace, '.designer', 'figma-cache'))).toBe(false);
    expect(existsSync(join(workspace, '.designer', 'figma-token.secret'))).toBe(false);
    expect((await call('/api/figma/folder?id=5597410')).status).toBe(400);
  });

  it('makes a new pairing code on request', async () => {
    const before = (await call('/api/figma/sources')).body.pairCode;
    const after = (await call('/api/figma/pair/reset', {})).body.pairCode;
    expect(after).toMatch(/^\d{6}$/);
    expect((await call('/api/figma/sources')).body.pairCode).toBe(after);
    expect(JSON.parse(readFileSync(join(workspace, '.designer', 'figma-bridge.json'), 'utf8')).pairCode).toBe(after);
    expect(typeof before).toBe('string');
  });

  it('points at the plugin manifest', async () => {
    expect(String((await call('/api/figma/plugin')).body.manifest)).toMatch(/figma-plugin\/manifest\.json$/);
  });
});
