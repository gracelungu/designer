/**
 * Figma account access over the REST API, for browsing teams → projects → files → pages → frames
 * from files that aren't open on this computer.
 *
 * What Figma allows (checked against developers.figma.com, December 2026):
 *  - There is no endpoint that lists a person's teams or an organization's teams. A team id only
 *    comes from a link (figma.com/files/team/<id>/…), so Designer remembers each team once added.
 *  - Figma sets rate limits per plan and seat (see docs/figma-import.md). Designer respects them:
 *    it only calls the API when the person opens something or imports, caches answers for a
 *    week, and when Figma answers 429 it stops and shows the wait Figma asks for.
 */
import { mkdir, readFile, writeFile, chmod, rm, stat } from 'node:fs/promises';
import { deleteSecret, getSecret, setSecret, type SecretBackend } from './secretStore.js';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import type { FigmaRestNode } from '../shared/figmaConvert.js';

export const FIGMA_API = 'https://api.figma.com';

export interface FigmaTeam {
  id: string;
  name?: string;
  orgId?: string;
}

export interface FigmaAccount {
  token?: string;
  /** Who the token belongs to, from GET /v1/me. */
  user?: { handle: string; email?: string; img_url?: string };
  teams: FigmaTeam[];
}

export interface FigmaFolder {
  id: string;
  name: string;
  parentId?: string | null;
}

export interface FigmaFileEntry {
  key: string;
  name: string;
  thumbnailUrl?: string;
  lastModified?: string;
}

export interface FigmaPageOutline {
  id: string;
  name: string;
  frames: { id: string; name: string; type: string; width?: number; height?: number }[];
}

export interface FigmaFileOutline {
  key: string;
  name: string;
  lastModified?: string;
  thumbnailUrl?: string;
  pages: FigmaPageOutline[];
}

export class FigmaApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly retryAfter?: number,
  ) {
    super(message);
  }
}

const accountFile = (workspace: string) => join(workspace, '.designer', 'figma-account.json');
const cacheDir = (workspace: string) => join(workspace, '.designer', 'figma-cache');

const secretDir = (workspace: string) => join(workspace, '.designer');
const TOKEN = 'figma-token';
/** How long cached Figma answers (outlines, preview URLs) are kept. */
export const CACHE_DAYS = 7;

/** Tokens already read this run, so the keychain isn't asked on every request. */
const tokens = new Map<string, string | undefined>();

type StoredAccount = Omit<FigmaAccount, 'token'> & { tokenStore?: SecretBackend; token?: string };

async function readStored(workspace: string): Promise<StoredAccount> {
  try {
    const a = JSON.parse(await readFile(accountFile(workspace), 'utf8')) as StoredAccount;
    return { ...a, teams: Array.isArray(a.teams) ? a.teams : [] };
  } catch {
    return { teams: [] };
  }
}

async function writeStored(workspace: string, a: StoredAccount) {
  const f = accountFile(workspace);
  await mkdir(join(workspace, '.designer'), { recursive: true });
  await writeFile(f, JSON.stringify(a, null, 2));
  await chmod(f, 0o600).catch(() => undefined);
}

/** The account, with the token read from wherever it is kept (keychain, Secret Service, …). */
export async function readAccount(workspace: string): Promise<FigmaAccount & { tokenStore?: SecretBackend }> {
  const a = await readStored(workspace);
  // A token saved in the file by an earlier version moves into the secret store.
  if (a.token) {
    const tokenStore = await setSecret(secretDir(workspace), TOKEN, a.token);
    const { token, ...rest } = a;
    await writeStored(workspace, { ...rest, tokenStore });
    tokens.set(workspace, token);
    return { ...rest, tokenStore, token };
  }
  if (!tokens.has(workspace)) tokens.set(workspace, a.tokenStore ? await getSecret(secretDir(workspace), TOKEN, a.tokenStore) : undefined);
  return { ...a, token: tokens.get(workspace) };
}

/** Saves the account; the token goes to the secret store, never into figma-account.json. */
export async function writeAccount(workspace: string, a: FigmaAccount) {
  const { token, ...rest } = a;
  const old = await readStored(workspace);
  let tokenStore = old.tokenStore;
  if (token && !(old.tokenStore && tokens.get(workspace) === token)) tokenStore = await setSecret(secretDir(workspace), TOKEN, token);
  else if (old.tokenStore) {
    await deleteSecret(secretDir(workspace), TOKEN);
    tokenStore = undefined;
  }
  tokens.set(workspace, token);
  await writeStored(workspace, { user: rest.user, teams: rest.teams, ...(tokenStore ? { tokenStore } : {}) });
}

/** "Clear Figma data": the token, the account, remembered teams and everything cached. */
export async function clearFigmaData(workspace: string) {
  tokens.delete(workspace);
  await deleteSecret(secretDir(workspace), TOKEN);
  await rm(accountFile(workspace), { force: true });
  await rm(cacheDir(workspace), { recursive: true, force: true });
}

function waitText(s: number) {
  if (s < 90) return `${s} seconds`;
  if (s < 5400) return `${Math.round(s / 60)} minutes`;
  if (s < 172800) return `${Math.round(s / 3600)} hours`;
  return `${Math.round(s / 86400)} days`;
}

export class FigmaRest {
  /** How many of each kind of call this run made, so the picker can say what an action costs. */
  used = { tier1: 0, tier2: 0 };

  constructor(
    private token: string,
    private workspace: string,
    private base = FIGMA_API,
  ) {}

  private async get<T>(path: string, tier: 1 | 2 | 3): Promise<T> {
    const r = await fetch(`${this.base}${path}`, { headers: { 'x-figma-token': this.token }, signal: AbortSignal.timeout(60000) });
    if (tier === 1) this.used.tier1++;
    else this.used.tier2++;
    if (r.status === 429) {
      const after = Number(r.headers.get('retry-after') ?? 0) || undefined;
      const low = r.headers.get('x-figma-rate-limit-type') === 'low';
      const plan = r.headers.get('x-figma-plan-tier');
      throw new FigmaApiError(
        `Figma's limit for ${low ? 'View and Collab seats' : 'this account'}${plan ? ` on the ${plan} plan` : ''} is used up${after ? `; it frees up in about ${waitText(after)}` : ''}. ` +
          'Try again then, or import the file from Figma itself with Designer Bridge.',
        429,
        after,
      );
    }
    if (r.status === 403) throw new FigmaApiError('Figma refused the token. Check it is still valid and has the file and project read scopes.', 403);
    if (r.status === 404) throw new FigmaApiError('Figma could not find that, or this account cannot see it.', 404);
    if (!r.ok) {
      const body = (await r.json().catch(() => ({}))) as { err?: string; message?: string };
      throw new FigmaApiError(body.err ?? body.message ?? `Figma answered ${r.status}`, r.status);
    }
    return (await r.json()) as T;
  }

  private async cached<T>(key: string, load: () => Promise<T>, fresh?: (v: T) => boolean): Promise<T> {
    const f = join(cacheDir(this.workspace), `${createHash('sha1').update(key).digest('hex').slice(0, 16)}.json`);
    try {
      const st = await stat(f);
      const hit = JSON.parse(await readFile(f, 'utf8')) as T;
      if (Date.now() - st.mtimeMs < CACHE_DAYS * 86400000 && (!fresh || fresh(hit))) return hit;
    } catch {
      /* not cached */
    }
    const v = await load();
    await mkdir(cacheDir(this.workspace), { recursive: true });
    await writeFile(f, JSON.stringify(v));
    return v;
  }

  me() {
    return this.get<{ handle: string; email?: string; img_url?: string }>('/v1/me', 3);
  }

  /** A team's top-level projects. Uses the 2026 folders endpoint, falling back to the older projects one. */
  async teamFolders(teamId: string): Promise<{ teamName?: string; folders: FigmaFolder[] }> {
    try {
      const r = await this.get<{ name?: string; folders?: { id: string | number; name: string; parent_folder_id?: string | null }[] }>(`/v2/teams/${teamId}/folders`, 2);
      if (Array.isArray(r.folders)) {
        // The folders endpoint may leave out the team's name; the older one has it (both are cheap Tier 2 calls).
        const teamName = r.name ?? (await this.get<{ name?: string }>(`/v1/teams/${teamId}/projects`, 2).then((x) => x.name, () => undefined));
        return { teamName, folders: r.folders.map((f) => ({ id: String(f.id), name: f.name, parentId: f.parent_folder_id ?? null })) };
      }
    } catch (e) {
      if ((e as FigmaApiError).status === 429) throw e;
    }
    const r = await this.get<{ name?: string; projects: { id: string | number; name: string }[] }>(`/v1/teams/${teamId}/projects`, 2);
    return { teamName: r.name, folders: (r.projects ?? []).map((p) => ({ id: String(p.id), name: p.name })) };
  }

  /** Files (and, on plans with nested folders, subfolders) inside one project. */
  async folderFiles(folderId: string): Promise<{ name?: string; folders: FigmaFolder[]; files: FigmaFileEntry[] }> {
    type F = { key: string; name: string; thumbnail_url?: string; last_modified?: string };
    const files = (list: F[] | undefined) => (list ?? []).map((f) => ({ key: f.key, name: f.name, thumbnailUrl: f.thumbnail_url, lastModified: f.last_modified }));
    try {
      const r = await this.get<{ name?: string; files?: F[] }>(`/v2/folders/${folderId}/files`, 2);
      if (Array.isArray(r.files)) {
        const sub = await this.get<{ folders?: { id: string | number; name: string }[] }>(`/v2/folders/${folderId}/folders`, 2).catch(() => ({ folders: [] }));
        return { name: r.name, folders: (sub.folders ?? []).map((f) => ({ id: String(f.id), name: f.name, parentId: folderId })), files: files(r.files) };
      }
    } catch (e) {
      if ((e as FigmaApiError).status === 429) throw e;
    }
    const r = await this.get<{ name?: string; files: F[] }>(`/v1/projects/${folderId}/files`, 2);
    return { name: r.name, folders: [], files: files(r.files) };
  }

  /**
   * A file's pages and their top-level frames (one Tier 1 read, depth=2 keeps it small).
   * Cached; `lastModified` from the project listing tells whether the cache is still current.
   */
  outline(key: string, lastModified?: string): Promise<FigmaFileOutline> {
    return this.cached(
      `outline:${key}`,
      async () => {
        const r = await this.get<{ name: string; lastModified?: string; thumbnailUrl?: string; document: FigmaRestNode }>(`/v1/files/${key}?depth=2`, 1);
        return {
          key,
          name: r.name,
          lastModified: r.lastModified,
          thumbnailUrl: r.thumbnailUrl,
          pages: (r.document.children ?? [])
            .filter((p) => p.type === 'CANVAS')
            .map((p) => ({
              id: p.id,
              name: p.name ?? 'Page',
              frames: (p.children ?? [])
                .filter((n) => n.visible !== false)
                .map((n) => ({ id: n.id, name: n.name ?? n.type, type: n.type, width: n.absoluteBoundingBox ? Math.round(n.absoluteBoundingBox.width) : undefined, height: n.absoluteBoundingBox ? Math.round(n.absoluteBoundingBox.height) : undefined })),
            })),
        };
      },
      (hit) => !lastModified || hit.lastModified === lastModified,
    );
  }

  /** Rendered pictures of nodes: one Tier 1 read for the whole list. Figma keeps the URLs for 30 days. */
  async images(key: string, ids: string[], format: 'png' | 'svg' = 'png', scale = 0.5): Promise<Record<string, string>> {
    if (!ids.length) return {};
    const out: Record<string, string> = {};
    // Figma takes a few hundred ids per call; keep URLs short.
    for (let i = 0; i < ids.length; i += 200) {
      const chunk = ids.slice(i, i + 200);
      const r = await this.get<{ images: Record<string, string | null> }>(`/v1/images/${key}?ids=${encodeURIComponent(chunk.join(','))}&format=${format}${format === 'png' ? `&scale=${scale}` : ''}`, 1);
      for (const [id, url] of Object.entries(r.images ?? {})) if (url) out[id] = url;
    }
    return out;
  }

  /** Thumbnails for a page's frames, cached for a week (Figma's URLs last 30 days). */
  thumbnails(key: string, ids: string[]) {
    return this.cached(`thumbs:${key}:${[...ids].sort().join(',')}`, async () => ({ at: Date.now(), urls: await this.images(key, ids) }), (h) => Date.now() - h.at < 7 * 86400000);
  }

  /** Full layer trees for some nodes (one Tier 1 read). */
  async nodes(key: string, ids: string[]): Promise<FigmaRestNode[]> {
    const r = await this.get<{ nodes: Record<string, { document: FigmaRestNode } | null> }>(`/v1/files/${key}/nodes?ids=${encodeURIComponent(ids.join(','))}`, 1);
    return ids.map((id) => r.nodes?.[id]?.document).filter((n): n is FigmaRestNode => !!n);
  }

  /** URLs of every image fill in a file, by imageRef (Tier 2). */
  async imageFills(key: string): Promise<Record<string, string>> {
    const r = await this.get<{ meta?: { images?: Record<string, string> } }>(`/v1/files/${key}/images`, 2);
    return r.meta?.images ?? {};
  }
}
