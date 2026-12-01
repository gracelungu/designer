/**
 * The Designer Bridge: a small Figma plugin (figma-plugin/ in this repo) that runs inside Figma and
 * hands Designer the open file: every page, every frame, thumbnails, and full layer trees.
 *
 * Why a plugin: it imports the file the person already has open in Figma, through Figma's plugin
 * API, in the desktop app or the browser. Its exportAsync({ format: 'JSON_REST_V1' }) gives the
 * same JSON as the REST API, so one converter serves both. It reads only what the person browses
 * or picks in Designer's import window; nothing runs in the background.
 *
 * Transport: the plugin's window can only make HTTP requests, so it long-polls this server for work
 * (GET /bridge/next), answers with POST /bridge/reply, and pushes selection changes. The bridge
 * listens on a fixed loopback port so the plugin can find it. Every request must carry the pairing
 * code Designer shows (typed into the plugin once, kept in the plugin's own storage), so another
 * page or sandboxed frame in the browser can't read jobs or send answers.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export const BRIDGE_PORT = 4819;

/** A fresh pairing code: six digits, easy to type into the plugin. */
export function newPairCode() {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

export interface BridgeFrame {
  id: string;
  name: string;
  type: string;
  width?: number;
  height?: number;
}

export interface BridgePage {
  id: string;
  name: string;
  /** Present once the page's frames have been read. */
  frames?: BridgeFrame[];
}

export interface BridgeState {
  connected: boolean;
  port: number;
  /** Set when the port was already taken by something else. */
  error?: string;
  file?: { key?: string; name: string };
  user?: string;
  currentPageId?: string;
  pages?: BridgePage[];
  selection?: BridgeFrame[];
}

interface Job {
  id: string;
  kind: string;
  args: Record<string, unknown>;
  done: (v: unknown) => void;
  fail: (e: Error) => void;
  timer: NodeJS.Timeout;
}

export class FigmaBridge {
  private server?: Server;
  private lastSeen = 0;
  private info: Omit<BridgeState, 'connected' | 'port'> = {};
  private queue: Job[] = [];
  private inflight = new Map<string, Job>();
  private waiters: ((j: Job | undefined) => void)[] = [];
  port = BRIDGE_PORT;
  error?: string;

  constructor(
    private onChange: (s: BridgeState, pushed?: boolean) => void = () => undefined,
    /** The code the plugin must send in x-designer-pair. */
    public pairCode = newPairCode(),
  ) {}

  /** Switch to a new code: the plugin has to be paired again. */
  repair(code: string) {
    this.pairCode = code;
    this.lastSeen = 0;
    this.onChange(this.status());
  }

  private paired(req: IncomingMessage) {
    const got = Buffer.from(String(req.headers['x-designer-pair'] ?? ''));
    const want = Buffer.from(this.pairCode);
    return got.length === want.length && timingSafeEqual(got, want);
  }

  async listen(port = BRIDGE_PORT, host = '127.0.0.1') {
    this.server = createServer((req, res) => void this.handle(req, res).catch((e) => send(res, 500, { error: (e as Error).message })));
    await new Promise<void>((ok) => {
      this.server!.once('error', (e: NodeJS.ErrnoException) => {
        this.error = e.code === 'EADDRINUSE' ? `Port ${port} is in use by another app, so Designer Bridge in Figma can't reach Designer.` : e.message;
        ok();
      });
      this.server!.listen(port, host, () => {
        const a = this.server!.address();
        this.port = typeof a === 'object' && a ? a.port : port;
        ok();
      });
    });
    return this;
  }

  close() {
    for (const j of [...this.queue, ...this.inflight.values()]) j.fail(new Error('Designer closed'));
    for (const w of this.waiters) w(undefined);
    this.server?.close();
  }

  get connected() {
    return Date.now() - this.lastSeen < 35000;
  }

  status(): BridgeState {
    return { connected: this.connected, port: this.port, ...(this.error ? { error: this.error } : {}), ...(this.connected ? this.info : {}) };
  }

  /** Asks the plugin to do something and waits for its answer. */
  ask<T>(kind: string, args: Record<string, unknown> = {}, timeout = 60000): Promise<T> {
    if (!this.connected) return Promise.reject(new Error('The Designer Bridge plugin is not running in Figma.'));
    return new Promise<T>((done, fail) => {
      const job: Job = {
        id: randomBytes(6).toString('hex'),
        kind,
        args,
        done: done as (v: unknown) => void,
        fail,
        timer: setTimeout(() => {
          this.queue = this.queue.filter((j) => j !== job);
          this.inflight.delete(job.id);
          fail(new Error('Figma did not answer in time. Is the Designer Bridge plugin still open?'));
        }, timeout),
      };
      const w = this.waiters.shift();
      if (w) w(job);
      else this.queue.push(job);
    });
  }

  private seen(patch?: Partial<BridgeState>) {
    const was = this.connected;
    this.lastSeen = Date.now();
    if (patch) this.info = { ...this.info, ...patch };
    if (patch || !was) this.onChange(this.status());
  }

  private async handle(req: IncomingMessage, res: ServerResponse) {
    const origin = req.headers.origin;
    // A Figma plugin's window is a sandboxed iframe: its Origin is "null". Web pages send their own.
    if (origin !== undefined && origin !== 'null') return send(res, 403, { error: 'Only Designer Bridge may connect' });
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host ?? '')) return send(res, 403, { error: 'Loopback only' });
    if (req.method === 'OPTIONS') return send(res, 204, null);
    if (!this.paired(req)) return send(res, 401, { error: 'pair', message: 'Enter the pairing code shown in Designer.' });
    const url = new URL(req.url ?? '/', 'http://localhost');
    const body = req.method === 'POST' ? await readJson(req) : {};

    if (url.pathname === '/bridge/hello' && req.method === 'POST') {
      this.seen({ file: body.file as BridgeState['file'], user: body.user as string | undefined, pages: body.pages as BridgePage[], currentPageId: body.currentPageId as string | undefined, selection: (body.selection as BridgeFrame[]) ?? [] });
      return send(res, 200, { ok: true, app: 'designer' });
    }
    if (url.pathname === '/bridge/state' && req.method === 'POST') {
      const patch: Partial<BridgeState> = {};
      for (const k of ['selection', 'currentPageId', 'pages', 'file'] as const) if (k in body) (patch as Record<string, unknown>)[k] = body[k];
      this.seen(patch);
      // "Send selection to Designer" in the plugin: bring the import window up with it.
      if (body.push) this.onChange(this.status(), true);
      return send(res, 200, { ok: true });
    }
    if (url.pathname === '/bridge/next' && req.method === 'GET') {
      this.seen();
      const wait = Math.min(Number(url.searchParams.get('wait') ?? 20), 25) * 1000;
      const job =
        this.queue.shift() ??
        (await new Promise<Job | undefined>((ok) => {
          const t = setTimeout(() => {
            this.waiters = this.waiters.filter((w) => w !== take);
            ok(undefined);
          }, wait);
          const take = (j: Job | undefined) => (clearTimeout(t), ok(j));
          this.waiters.push(take);
          req.once('close', () => {
            if (!res.writableEnded && this.waiters.includes(take)) {
              this.waiters = this.waiters.filter((w) => w !== take);
              clearTimeout(t);
              ok(undefined);
            }
          });
        }));
      if (!job) return send(res, 200, {});
      if (res.destroyed) {
        this.queue.unshift(job);
        return;
      }
      this.inflight.set(job.id, job);
      this.seen();
      return send(res, 200, { id: job.id, kind: job.kind, args: job.args });
    }
    if (url.pathname === '/bridge/reply' && req.method === 'POST') {
      this.seen();
      const job = this.inflight.get(String(body.id));
      if (job) {
        this.inflight.delete(job.id);
        clearTimeout(job.timer);
        if (body.error) job.fail(new Error(String(body.error)));
        else job.done(body.data);
      }
      return send(res, 200, { ok: true });
    }
    if (url.pathname === '/bridge/bye' && req.method === 'POST') {
      this.lastSeen = 0;
      this.onChange(this.status());
      return send(res, 200, { ok: true });
    }
    return send(res, 404, { error: 'Not found' });
  }
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  try {
    const v = JSON.parse(Buffer.concat(chunks).toString() || '{}') as unknown;
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, {
    'content-type': 'application/json',
    'access-control-allow-origin': 'null',
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-allow-headers': 'content-type, x-designer-pair',
    // Chrome asks before a page on the internet (figma.com in the browser) talks to localhost.
    'access-control-allow-private-network': 'true',
    'cache-control': 'no-store',
  });
  res.end(body === null ? undefined : JSON.stringify(body));
}

/** The pairing code survives restarts, so the plugin only needs it typed once. */
export async function loadPairCode(workspace: string, fresh = false): Promise<string> {
  const file = join(workspace, '.designer', 'figma-bridge.json');
  if (!fresh) {
    try {
      const v = (JSON.parse(await readFile(file, 'utf8')) as { pairCode?: string }).pairCode;
      if (v && /^\d{6}$/.test(v)) return v;
    } catch {
      /* none yet */
    }
  }
  const code = newPairCode();
  await mkdir(join(workspace, '.designer'), { recursive: true });
  await writeFile(file, JSON.stringify({ pairCode: code }));
  await chmod(file, 0o600).catch(() => undefined);
  return code;
}
