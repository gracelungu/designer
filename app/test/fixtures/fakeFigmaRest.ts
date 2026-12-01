// A stand-in for api.figma.com: one team with two projects, files with pages and frames, and
// switches for the cases that matter (no v2 folders endpoint, rate limiting).
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

const C = (hex: string, a = 1) => ({ r: parseInt(hex.slice(1, 3), 16) / 255, g: parseInt(hex.slice(3, 5), 16) / 255, b: parseInt(hex.slice(5, 7), 16) / 255, a });
const box = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });

export const CHECKOUT_FRAME = {
  id: '12:34',
  name: 'Cart',
  type: 'FRAME',
  absoluteBoundingBox: box(100, 200, 390, 844),
  fills: [{ type: 'SOLID', color: C('#FFFFFF') }],
  cornerRadius: 24,
  clipsContent: true,
  layoutMode: 'VERTICAL',
  itemSpacing: 16,
  paddingTop: 24,
  paddingRight: 20,
  paddingBottom: 24,
  paddingLeft: 20,
  primaryAxisAlignItems: 'MIN',
  counterAxisAlignItems: 'CENTER',
  layoutSizingHorizontal: 'FIXED',
  layoutSizingVertical: 'HUG',
  children: [
    { id: '12:35', name: 'Title', type: 'TEXT', absoluteBoundingBox: box(120, 224, 200, 32), characters: 'Your cart', fills: [{ type: 'SOLID', color: C('#111111') }], style: { fontFamily: 'Inter', fontSize: 24, fontWeight: 700, textAlignHorizontal: 'LEFT', lineHeightPx: 32, letterSpacing: -0.48 } },
    {
      id: '12:36',
      name: 'Button',
      type: 'INSTANCE',
      componentId: '40:1',
      absoluteBoundingBox: box(120, 272, 350, 48),
      fills: [{ type: 'SOLID', color: C('#111111') }],
      cornerRadius: 10,
      layoutSizingHorizontal: 'FILL',
      effects: [{ type: 'DROP_SHADOW', visible: true, color: C('#000000', 0.2), offset: { x: 0, y: 2 }, radius: 6, spread: 0 }],
      children: [{ id: '12:37', name: 'Icon', type: 'VECTOR', absoluteBoundingBox: box(136, 284, 24, 24), fills: [{ type: 'SOLID', color: C('#FFFFFF') }] }],
    },
    { id: '12:38', name: 'Hidden', type: 'RECTANGLE', visible: false, absoluteBoundingBox: box(0, 0, 1, 1) },
    { id: '12:39', name: 'Photo', type: 'RECTANGLE', absoluteBoundingBox: box(120, 340, 350, 200), fills: [{ type: 'IMAGE', imageRef: 'img1' }] },
  ],
};

const THUMB = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="320" height="200" fill="#ECECEC"/><rect x="40" y="30" width="70" height="140" rx="6" fill="#fff"/><rect x="125" y="30" width="70" height="140" rx="6" fill="#fff"/><rect x="210" y="30" width="70" height="140" rx="6" fill="#fff"/><rect x="48" y="150" width="54" height="12" rx="3" fill="#111"/><rect x="133" y="150" width="54" height="12" rx="3" fill="#111"/><rect x="218" y="150" width="54" height="12" rx="3" fill="#111"/></svg>').toString('base64')}`;

export interface FakeFigmaRestOptions {
  /** Answer 404 on /v2 folders endpoints, like plans without nested folders. */
  noV2?: boolean;
  /** Answer 429 on Tier 1 endpoints. */
  limited?: boolean;
  token?: string;
}

export async function fakeFigmaRest(opts: FakeFigmaRestOptions = {}) {
  const calls: string[] = [];
  const token = opts.token ?? 'figd_test';
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    calls.push(`${url.pathname}${url.search}`);
    const send = (status: number, body: unknown, headers: Record<string, string> = {}) => {
      res.writeHead(status, { 'content-type': 'application/json', ...headers });
      res.end(JSON.stringify(body));
    };
    if (req.headers['x-figma-token'] !== token) return send(403, { status: 403, err: 'Invalid token' });
    const p = url.pathname;
    const tier1 = /^\/v1\/files\/[^/]+(\/nodes)?$/.test(p) || p.startsWith('/v1/images/');
    if (opts.limited && tier1) return send(429, { status: 429, err: 'Rate limit exceeded' }, { 'retry-after': '1987200', 'x-figma-rate-limit-type': 'low', 'x-figma-plan-tier': 'starter' });

    if (p === '/v1/me') return send(200, { id: '1', handle: 'grace', email: 'g@example.com', img_url: '' });
    if (p.startsWith('/v2/') && opts.noV2) return send(404, { status: 404, err: 'Not found' });
    if (p === '/v2/teams/799665250929352888/folders')
      return send(200, { folders: [{ id: '5597410', name: 'Project', parent_folder_id: null }, { id: '5597411', name: 'Design System', parent_folder_id: null }] });
    if (p === '/v1/teams/799665250929352888/projects') return send(200, { name: "Grace's team", projects: [{ id: 5597410, name: 'Project' }, { id: 5597411, name: 'Design System' }] });
    if (p === '/v2/folders/5597410/files' || p === '/v1/projects/5597410/files')
      return send(200, { name: 'Project', files: [{ key: 'FILE1', name: 'Checkout', thumbnail_url: THUMB, last_modified: '2026-11-30T10:00:00Z' }, { key: 'FILE2', name: 'Onboarding', last_modified: '2025-06-01T10:00:00Z' }] });
    if (p === '/v2/folders/5597410/folders') return send(200, { folders: [] });
    if (p === '/v1/files/FILE1')
      return send(200, {
        name: 'Checkout',
        lastModified: '2026-11-30T10:00:00Z',
        document: {
          id: '0:0',
          type: 'DOCUMENT',
          children: [
            { id: '0:1', name: 'Mobile', type: 'CANVAS', children: [{ ...CHECKOUT_FRAME, children: undefined }, { id: '13:1', name: 'Loose text', type: 'TEXT', absoluteBoundingBox: box(0, 0, 10, 10) }] },
            { id: '0:2', name: 'Components', type: 'CANVAS', children: [{ id: '40:1', name: 'Button', type: 'COMPONENT_SET', absoluteBoundingBox: box(0, 0, 400, 200) }] },
          ],
        },
      });
    if (p === '/v1/files/FILE1/nodes') {
      const ids = (url.searchParams.get('ids') ?? '').split(',');
      return send(200, { nodes: Object.fromEntries(ids.map((id) => [id, id === '12:34' ? { document: CHECKOUT_FRAME } : null])) });
    }
    if (p === '/v1/files/FILE1/images') return send(200, { meta: { images: { img1: 'https://example.com/img1.png' } } });
    if (p === '/v1/images/FILE1') {
      const ids = (url.searchParams.get('ids') ?? '').split(',');
      const fmt = url.searchParams.get('format');
      return send(200, { images: Object.fromEntries(ids.map((id) => [id, `https://example.com/render/${id}.${fmt}`])) });
    }
    return send(404, { status: 404, err: 'Not found' });
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { url, calls, close: () => new Promise<void>((ok) => server.close(() => ok())) };
}
