/**
 * The routes behind Import from Figma's browser: teams → projects → files → pages → frames, from
 * two sources, and the import itself (Figma JSON → canvas layers, no Claude round trip needed).
 *
 *  - Designer Bridge, a plugin for Figma, for the file the person has open in Figma.
 *  - A Figma account (personal access token), for files that aren't open: teams and projects are
 *    listed on request; opening a file or importing uses Figma's API within its rate limits.
 */
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HttpError } from './http.js';
import { convertFigmaNodes, imageRefs, vectorIds, type ConvertAssets, type FigmaRestNode } from '../shared/figmaConvert.js';
import { parseFigmaLink, type FigmaLink } from '../shared/figmaLinks.js';
import type { CanvasOp, SimpleNode } from '../shared/protocol.js';
import { loadPairCode, type BridgePage, type FigmaBridge } from './figmaBridge.js';
import { clearFigmaData, FigmaApiError, FigmaRest, readAccount, writeAccount } from './figmaRest.js';

type Route = (body: Record<string, unknown>, url: URL) => Promise<unknown>;

export interface FigmaImportDeps {
  workspace: string;
  bridge: FigmaBridge;
  askCanvas: (op: CanvasOp) => Promise<unknown>;
  /** Figma's REST API base (tests point it at a stand-in). */
  apiBase?: string;
  /** The Figma desktop app's MCP server, when it is running: what is selected and a picture of a node. */
  desktopMcp?: () => Promise<{ selection: { id: string; name: string; width?: number; height?: number }[]; screenshot: (id: string) => Promise<string | null> } | undefined>;
}

/** What a paste from Figma turns into: layers to place, or why there are none. */
export interface FigmaPasteResult {
  source: 'bridge' | 'desktop' | 'none';
  nodes: SimpleNode[];
  layers: number;
  notes: string[];
  /** For source 'none': what the person can do. */
  reason?: string;
}

export function figmaImportRoutes(d: FigmaImportDeps): Record<string, Route> {
  let rest: { token: string; client: FigmaRest } | undefined;

  async function client() {
    const a = await readAccount(d.workspace);
    if (!a.token) throw new HttpError(400, 'Connect a Figma account first.');
    if (rest?.token !== a.token) rest = { token: a.token, client: new FigmaRest(a.token, d.workspace, d.apiBase) };
    return rest.client;
  }

  const wrap = (r: Route): Route => async (b, u) => {
    try {
      return await r(b, u);
    } catch (e) {
      if (e instanceof FigmaApiError) throw new HttpError(e.status === 429 ? 429 : 400, e.message);
      throw e;
    }
  };

  async function accountView() {
    const a = await readAccount(d.workspace);
    return { connected: !!a.token, user: a.user, teams: a.teams, used: rest?.client.used, tokenStore: a.tokenStore };
  }

  const bridgeHas = (key?: string) => {
    const s = d.bridge.status();
    return s.connected && !!key && s.file?.key === key;
  };

  async function addTeam(link: FigmaLink | null) {
    const teamId = link?.kind === 'team' ? link.teamId : link?.kind === 'folder' ? link.teamId : undefined;
    if (!teamId) throw new HttpError(400, "That isn't a team link. In Figma's file browser, open the team and copy the address: it looks like figma.com/files/team/123…/");
    const c = await client();
    const r = await c.teamFolders(teamId);
    const a = await readAccount(d.workspace);
    const orgId = link && 'orgId' in link ? link.orgId : undefined;
    const team = { id: teamId, name: r.teamName ?? a.teams.find((t) => t.id === teamId)?.name, ...(orgId ? { orgId } : {}) };
    a.teams = [...a.teams.filter((t) => t.id !== teamId), team];
    await writeAccount(d.workspace, a);
    return { team, folders: r.folders };
  }

  return {
    /** Where the plugin's manifest is, for Figma's "Import plugin from manifest…". */
    'GET /api/figma/plugin': async () => ({ manifest: pluginManifest(), port: d.bridge.port }),

    'GET /api/figma/sources': async () => ({ bridge: d.bridge.status(), pairCode: d.bridge.pairCode, account: await accountView() }),

    /** A new pairing code, which disconnects any plugin paired with the old one. */
    'POST /api/figma/pair/reset': async () => {
      d.bridge.repair(await loadPairCode(d.workspace, true));
      return { pairCode: d.bridge.pairCode };
    },

    'POST /api/figma/account': wrap(async (body) => {
      const token = String(body.token ?? '').trim();
      if (!/^fig[a-z]_/i.test(token) && token.length < 20) throw new HttpError(400, 'That does not look like a Figma token. They start with figd_.');
      const probe = new FigmaRest(token, d.workspace, d.apiBase);
      const user = await probe.me();
      const a = await readAccount(d.workspace);
      await writeAccount(d.workspace, { ...a, token, user: { handle: user.handle, email: user.email, img_url: user.img_url } });
      rest = { token, client: probe };
      return accountView();
    }),

    /** Deletes the token, the account, remembered teams and every cached answer from Figma. */
    'POST /api/figma/clear': async () => {
      await clearFigmaData(d.workspace);
      rest = undefined;
      return accountView();
    },

    'POST /api/figma/account/remove': async () => {
      const a = await readAccount(d.workspace);
      await writeAccount(d.workspace, { teams: a.teams });
      rest = undefined;
      return accountView();
    },

    'POST /api/figma/teams': wrap(async (body) => addTeam(parseFigmaLink(String(body.link ?? '')))),

    'POST /api/figma/teams/remove': async (body) => {
      const a = await readAccount(d.workspace);
      a.teams = a.teams.filter((t) => t.id !== String(body.id));
      await writeAccount(d.workspace, a);
      return accountView();
    },

    'GET /api/figma/team': wrap(async (_b, url) => {
      const id = String(url.searchParams.get('id') ?? '');
      const r = await (await client()).teamFolders(id);
      // Keep the team's name fresh for the sidebar.
      const a = await readAccount(d.workspace);
      const t = a.teams.find((x) => x.id === id);
      if (t && r.teamName && t.name !== r.teamName) {
        t.name = r.teamName;
        await writeAccount(d.workspace, a);
      }
      return r;
    }),

    'GET /api/figma/folder': wrap(async (_b, url) => (await client()).folderFiles(String(url.searchParams.get('id') ?? ''))),

    /** Pages and frames of a file: from the plugin when the file is open, else one REST read (cached). */
    'GET /api/figma/file': wrap(async (_b, url) => {
      const key = String(url.searchParams.get('key') ?? '');
      const s = d.bridge.status();
      if (key === 'open' || bridgeHas(key)) {
        if (!s.connected) throw new HttpError(400, 'Open the Designer Bridge plugin in Figma first.');
        return { source: 'bridge', key: s.file?.key ?? 'open', name: s.file?.name ?? 'Open file', pages: s.pages ?? [], currentPageId: s.currentPageId };
      }
      const outline = await (await client()).outline(key, url.searchParams.get('lastModified') ?? undefined);
      return { source: 'rest', ...outline };
    }),

    /** Frames of a page the plugin hasn't loaded yet. */
    'GET /api/figma/page': wrap(async (_b, url) => d.bridge.ask<BridgePage>('page', { pageId: String(url.searchParams.get('id') ?? '') })),

    'POST /api/figma/thumbs': wrap(async (body) => {
      const ids = (Array.isArray(body.ids) ? body.ids : []).map(String).slice(0, 60);
      if (body.source === 'bridge') return { urls: await d.bridge.ask<Record<string, string>>('thumbs', { ids }, 90000) };
      const r = await (await client()).thumbnails(String(body.key), ids);
      return { urls: r.urls };
    }),

    'POST /api/figma/resolve': async (body) => {
      const link = parseFigmaLink(String(body.link ?? ''));
      if (!link) throw new HttpError(400, "That isn't a Figma link. Paste a link to a team, project, file or frame.");
      return { link, open: link.kind === 'file' && bridgeHas(link.fileKey) };
    },

    'POST /api/figma/focus': wrap(async (body) => d.bridge.ask('focus', { id: String(body.id) })),

    /**
     * Someone copied layers in Figma and pasted them on the canvas. The clipboard only tells us that
     * it came from Figma, so the layers are read from what is selected in Figma right now, which is
     * what was just copied: through Designer Bridge as editable layers, else through the desktop
     * app's MCP server as pictures. Nothing is placed here; the canvas places them where it pastes.
     */
    'POST /api/figma/paste': wrap(async (): Promise<FigmaPasteResult> => {
      const s = d.bridge.status();
      if (s.connected) {
        const ids = (s.selection ?? []).map((f) => f.id);
        if (!ids.length) return { source: 'none', nodes: [], layers: 0, notes: [], reason: 'Nothing is selected in Figma. Select the layers in Figma, copy them and paste again.' };
        const r = await d.bridge.ask<{ nodes: FigmaRestNode[]; vectors: Record<string, string>; images: Record<string, string> }>('export', { ids }, 180000);
        const result = convertFigmaNodes(r.nodes, { vectors: r.vectors, images: r.images });
        return { source: 'bridge', nodes: result.nodes, layers: result.count, notes: result.notes };
      }
      const mcp = await d.desktopMcp?.().catch(() => undefined);
      if (mcp?.selection.length) {
        const nodes: SimpleNode[] = [];
        let x = 0;
        for (const f of mcp.selection.slice(0, 20)) {
          const src = await mcp.screenshot(f.id).catch(() => null);
          if (!src) continue;
          const w = f.width ?? 200;
          nodes.push({ type: 'image', name: f.name, x, y: 0, w, h: f.height ?? 200, imageUrl: src });
          x += w + 40;
        }
        if (nodes.length)
          return { source: 'desktop', nodes, layers: nodes.length, notes: ['Pasted as pictures. Open the Designer Bridge plugin in Figma to paste editable layers.'] };
      }
      return {
        source: 'none',
        nodes: [],
        layers: 0,
        notes: [],
        reason: 'To paste editable layers from Figma, open the Designer Bridge plugin in Figma (Plugins → Development → Designer Bridge), then copy and paste again.',
      };
    }),

    'POST /api/figma/import': wrap(async (body) => {
      const ids = (Array.isArray(body.ids) ? body.ids : []).map(String);
      if (!ids.length) throw new HttpError(400, 'Pick at least one frame.');
      let nodes: FigmaRestNode[];
      let assets: ConvertAssets;
      if (body.source === 'bridge') {
        const r = await d.bridge.ask<{ nodes: FigmaRestNode[]; vectors: Record<string, string>; images: Record<string, string> }>('export', { ids }, 180000);
        nodes = r.nodes;
        assets = { vectors: r.vectors, images: r.images };
      } else {
        const c = await client();
        const key = String(body.key);
        nodes = await c.nodes(key, ids);
        const vids = vectorIds(nodes);
        const [vectors, images] = await Promise.all([
          c.images(key, vids, 'svg').catch(() => ({})),
          imageRefs(nodes).size ? c.imageFills(key).catch(() => ({})) : Promise.resolve({}),
        ]);
        assets = { vectors, images };
      }
      if (!nodes.length) throw new HttpError(404, 'Figma returned nothing for those frames. They may have been deleted.');
      const result = convertFigmaNodes(nodes, assets);
      const placed = (await d.askCanvas({ kind: 'add-nodes', nodes: result.nodes, atFreeSpot: true })) as { added?: string[] };
      return { added: placed?.added ?? [], layers: result.count, notes: result.notes, frames: nodes.map((n) => ({ id: n.id, name: n.name })) };
    }),
  };
}

/** The Designer Bridge plugin ships next to the app (repo: figma-plugin/; packaged app: resources/figma-plugin/). */
export function pluginManifest(): string | null {
  const here = dirname(fileURLToPath(import.meta.url));
  const res = (process as { resourcesPath?: string }).resourcesPath;
  const candidates = [resolve(here, '../../../figma-plugin'), resolve(here, '../../figma-plugin'), ...(res ? [join(res, 'figma-plugin')] : [])];
  for (const dir of candidates) if (existsSync(join(dir, 'manifest.json'))) return join(dir, 'manifest.json');
  return null;
}
