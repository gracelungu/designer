import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { createServer, type ProxyOptions, type ViteDevServer } from 'vite';
import config from '../vite.config';

// The dev proxy must forward API calls to the local server but leave the UI's own
// modules alone: /api.ts is src/web/api.ts, not an API route.
describe('vite dev proxy', () => {
  let backend: http.Server;
  let vite: ViteDevServer;
  let base = '';

  beforeAll(async () => {
    backend = http.createServer((req, res) => res.end(`backend:${req.url}`));
    await new Promise<void>((r) => backend.listen(0, '127.0.0.1', r));
    const target = `http://127.0.0.1:${(backend.address() as AddressInfo).port}`;
    // Keep the real proxy keys, point them at the stand-in backend.
    const proxy: Record<string, string | ProxyOptions> = {};
    for (const [key, value] of Object.entries(config.server!.proxy!)) {
      proxy[key] = typeof value === 'string' ? target : { ...value, target };
    }
    vite = await createServer({
      configFile: false,
      root: fileURLToPath(new URL('../src/web', import.meta.url)),
      logLevel: 'silent',
      server: { port: 0, host: '127.0.0.1', proxy, hmr: false },
    });
    await vite.listen();
    base = `http://127.0.0.1:${(vite.httpServer!.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await vite?.close();
    backend?.close();
  });

  it('serves /api.ts as a UI module instead of proxying it', async () => {
    const res = await fetch(`${base}/api.ts`);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).not.toContain('backend:');
    expect(body).toContain('export');
  });

  it('forwards /api/ routes to the server', async () => {
    const res = await fetch(`${base}/api/reviews/status?x=1`);
    expect(await res.text()).toBe('backend:/api/reviews/status?x=1');
  });

  it('matches the websocket path but not look-alike modules', () => {
    const keys = Object.keys(config.server!.proxy!);
    const proxied = (url: string) => keys.some((k) => (k.startsWith('^') ? new RegExp(k).test(url) : url.startsWith(k)));
    expect(proxied('/ws?token=dev')).toBe(true);
    expect(proxied('/ws')).toBe(true);
    expect(proxied('/ws.ts')).toBe(false);
    expect(proxied('/api.ts')).toBe(false);
  });
});
