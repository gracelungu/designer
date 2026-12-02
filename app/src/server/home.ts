// The home screen: organizations, projects and design files, organized by where the code already lives.
//
// The mapping, chosen so Git hosting already does the organizing and nothing needs setting up:
//   GitHub / Azure DevOps / GitLab organization or user  ->  Team (the switcher at the top left)
//   repository                                           ->  Project
//   design file in the repo (.designer/files/<id>.json)  ->  File (each with its own pages)
//   file not committed yet, or Designer's own folder     ->  Drafts
// A repo with no remote belongs to "This computer". The repo's first canvas (.designer/canvas.json, from
// before files existed) is listed as its main file, so nothing already saved moves.
import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import type { DesignFile, FileSketch, HomeData, HomeOrg, HomeProject, OrgHost, RemoteRepo } from '../shared/protocol.js';
import { git } from './project.js';

export const MAIN_FILE = 'canvas';
const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const MAX_READ = 8 * 1024 * 1024;

/** A repo's Designer folder. Drafts use Designer's own folder (~/Designer) the same way. */
export const designerFolder = (root: string, workspace?: string) => (root === workspace ? root : join(root, '.designer'));

/** Where a design file lives, given the Designer folder: `canvas` is the first canvas; the rest are in files/. */
export function designFilePath(dir: string, id: string) {
  if (id === MAIN_FILE) return join(dir, 'canvas.json');
  if (!ID.test(id)) throw new Error('That is not a design file name Designer made.');
  return join(dir, 'files', `${id}.json`);
}

/** The organization a remote URL belongs to. */
export function parseRemote(url: string | undefined): { host: OrgHost; owner: string; repo?: string; web?: string } | undefined {
  if (!url) return undefined;
  const u = url.trim();
  let m = /^(?:git@|ssh:\/\/git@)github\.com[:/]([^/]+)\/([^/]+?)(?:\.git)?\/?$/i.exec(u) ?? /^https?:\/\/(?:[^@/]+@)?github\.com\/([^/]+)\/([^/]+?)(?:\.git)?\/?$/i.exec(u);
  if (m) return { host: 'github', owner: m[1], repo: m[2], web: `https://github.com/${m[1]}/${m[2]}` };
  m = /^https?:\/\/(?:[^@/]+@)?dev\.azure\.com\/([^/]+)\/([^/]+)\/_git\/([^/?#]+)/i.exec(u);
  if (m) return { host: 'azure', owner: decodeURIComponent(m[1]), repo: decodeURIComponent(m[3]), web: `https://dev.azure.com/${m[1]}/${m[2]}/_git/${m[3]}` };
  m = /^(?:ssh:\/\/)?git@ssh\.dev\.azure\.com:(?:v3\/)?([^/]+)\/([^/]+)\/([^/]+?)\/?$/i.exec(u);
  if (m) return { host: 'azure', owner: decodeURIComponent(m[1]), repo: decodeURIComponent(m[3]), web: `https://dev.azure.com/${m[1]}/${m[2]}/_git/${m[3]}` };
  m = /^https?:\/\/(?:[^@/]+@)?([^./]+)\.visualstudio\.com\/(?:[^/]+\/)?([^/]+)\/_git\/([^/?#]+)/i.exec(u);
  if (m) return { host: 'azure', owner: decodeURIComponent(m[1]), repo: decodeURIComponent(m[3]), web: u };
  m = /^(?:git@|ssh:\/\/git@)([^:/]+)[:/](?:\d+\/)?([^/]+)\/(.+?)(?:\.git)?\/?$/i.exec(u) ?? /^https?:\/\/(?:[^@/]+@)?([^/]+)\/([^/]+)\/(.+?)(?:\.git)?\/?$/i.exec(u);
  if (m) {
    const host: OrgHost = /gitlab/i.test(m[1]) ? 'gitlab' : /bitbucket/i.test(m[1]) ? 'bitbucket' : 'other';
    return { host, owner: m[2], repo: m[3].split('/').pop(), web: `https://${m[1]}/${m[2]}/${m[3]}` };
  }
  return undefined;
}

export const orgId = (host: OrgHost, owner: string) => (host === 'local' ? 'local' : `${host}:${owner.toLowerCase()}`);

/** The origin remote, read straight from .git/config so listing dozens of repos stays instant. */
async function originUrl(root: string) {
  let gitDir = join(root, '.git');
  try {
    const s = await stat(gitDir);
    if (s.isFile()) {
      // A worktree or submodule: .git is a pointer file.
      const m = /gitdir:\s*(.+)/.exec(await readFile(gitDir, 'utf8'));
      if (!m) return undefined;
      gitDir = resolve(root, m[1].trim());
      const common = join(gitDir, 'commondir');
      if (existsSync(common)) gitDir = resolve(gitDir, (await readFile(common, 'utf8')).trim());
    }
    const config = await readFile(join(gitDir, 'config'), 'utf8');
    const section = /\[remote "origin"\]([^[]*)/.exec(config) ?? /\[remote "[^"]+"\]([^[]*)/.exec(config);
    return section ? /^\s*url\s*=\s*(.+)$/m.exec(section[1])?.[1].trim() : undefined;
  } catch {
    return undefined;
  }
}

async function headBranch(root: string) {
  try {
    const head = (await readFile(join(root, '.git', 'HEAD'), 'utf8')).trim();
    return head.startsWith('ref: refs/heads/') ? head.slice(16) : head.slice(0, 7);
  } catch {
    return undefined;
  }
}

const mtime = (p: string) => stat(p).then((s) => s.mtimeMs, () => 0);

/** A tiny drawing of the file's first frames: enough for a card thumbnail without rendering the canvas. */
export function sketchDoc(doc: unknown): { sketch: FileSketch; pages: string[] } {
  type N = { type: string; x: number; y: number; w: number; h: number; visible?: boolean; fills?: { type: string; color?: string; visible?: boolean }[]; radius?: number; children?: string[] };
  const d = (doc ?? {}) as { nodes?: Record<string, N>; root?: string[]; pages?: { id: string; name: string; root?: string[]; background?: string }[]; pageId?: string; page?: { name?: string; background?: string } };
  const nodes = d.nodes ?? {};
  const pages = (d.pages ?? []).map((p) => (p.id === d.pageId ? d.page?.name ?? p.name : p.name));
  if (!pages.length) pages.push(d.page?.name ?? 'Page 1');
  // The page that opens first, unless it is empty and another one is not (a Components page is a fine cover).
  let root = d.root ?? [];
  let background = d.page?.background;
  if (!root.length) {
    const other = (d.pages ?? []).find((p) => p.root?.length);
    if (other) { root = other.root!; background = other.background; }
  }
  const shapes: FileSketch['shapes'] = [];
  const fill = (n: N) => n.fills?.find((f) => f.type === 'solid' && f.visible !== false && f.color)?.color;
  // Every node's box is in world space (the editor keeps children in their unrotated parent's space).
  const walk = (ids: string[], depth: number) => {
    for (const id of ids) {
      const n = nodes[id];
      if (!n || n.visible === false || shapes.length >= 160) continue;
      const kind = n.type === 'text' ? 'text' : n.type === 'code' ? 'code' : n.type === 'ellipse' ? 'ellipse' : 'rect';
      shapes.push({ x: n.x, y: n.y, w: n.w, h: n.h, kind, fill: fill(n), r: n.radius || 0, depth });
      if (n.children?.length && depth < 3) walk(n.children, depth + 1);
    }
  };
  walk(root, 0);
  const top = shapes.filter((s) => s.depth === 0);
  const box = top.length
    ? top.reduce((b, s) => ({ x: Math.min(b.x, s.x), y: Math.min(b.y, s.y), x2: Math.max(b.x2, s.x + s.w), y2: Math.max(b.y2, s.y + s.h) }), { x: Infinity, y: Infinity, x2: -Infinity, y2: -Infinity })
    : { x: 0, y: 0, x2: 0, y2: 0 };
  return { sketch: { x: box.x, y: box.y, w: box.x2 - box.x, h: box.y2 - box.y, background: background ?? '#F5F5F5', shapes }, pages };
}

/** Every design file in a folder (a repo, or Designer's own folder for drafts). */
export async function listDesignFiles(root: string, dir: string, tracked?: Set<string>, workspace?: string): Promise<DesignFile[]> {
  const ids: string[] = [];
  if (existsSync(join(dir, 'canvas.json'))) ids.push(MAIN_FILE);
  for (const name of await readdir(join(dir, 'files')).catch(() => [] as string[])) {
    const id = name.replace(/\.json$/, '');
    if (name.endsWith('.json') && ID.test(id)) ids.push(id);
  }
  const out = await Promise.all(ids.map(async (id): Promise<DesignFile | undefined> => {
    const file = designFilePath(dir, id);
    try {
      const s = await stat(file);
      const data = s.size <= MAX_READ ? (JSON.parse(await readFile(file, 'utf8')) as { name?: string; createdAt?: number; doc?: unknown } | null) : null;
      if (s.size <= MAX_READ && !data) return undefined;
      const { sketch, pages } = sketchDoc(data?.doc);
      const rel = id === MAIN_FILE ? '.designer/canvas.json' : `.designer/files/${id}.json`;
      return {
        id,
        project: root,
        name: data?.name?.trim() || (id === MAIN_FILE ? basename(root) : id),
        updatedAt: s.mtimeMs,
        createdAt: data?.createdAt,
        pages,
        sketch,
        shared: tracked ? tracked.has(rel) : false,
        thumb: workspace ? existsSync(thumbFile(workspace, root, id)) : false,
      };
    } catch {
      return undefined;
    }
  }));
  return out.filter((f): f is DesignFile => !!f).sort((a, b) => b.updatedAt - a.updatedAt);
}

async function trackedDesignFiles(root: string) {
  const out = await git(root, ['ls-files', '-z', '--', '.designer/canvas.json', ':(glob).designer/files/*.json'], 10000).catch(() => '');
  return new Set(out.split('\0').filter(Boolean));
}

/** A new, empty design file in a repo (or in Designer's folder, as a draft). Returns its id. */
export async function createDesignFile(dir: string, name: string) {
  const label = name.trim().slice(0, 100) || 'Untitled';
  const slug = label.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'untitled';
  let id = slug;
  if (id === MAIN_FILE) id = `${slug}-file`;
  for (let i = 2; existsSync(designFilePath(dir, id)); i++) id = `${slug}-${i}`;
  const file = designFilePath(dir, id);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify({ version: 1, name: label, createdAt: Date.now(), doc: null }, null, 1));
  return id;
}

export async function renameDesignFile(dir: string, id: string, name: string) {
  const label = name.trim().slice(0, 100);
  if (!label) throw new Error('Give the file a name.');
  const file = designFilePath(dir, id);
  const data = existsSync(file) ? (JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown> | null) ?? {} : {};
  const tmp = `${file}.${randomUUID()}.tmp`;
  await mkdir(dirname(file), { recursive: true });
  await writeFile(tmp, JSON.stringify({ ...data, name: label }, null, 1));
  await rename(tmp, file);
}

/** Moves a design file to the trash folder in Designer's own folder rather than deleting it outright. */
export async function trashDesignFile(workspace: string, dir: string, id: string) {
  if (id === MAIN_FILE) throw new Error('The project’s main file stays. Clear its pages instead.');
  const file = designFilePath(dir, id);
  const trash = join(workspace, '.designer', 'trash');
  await mkdir(trash, { recursive: true });
  await writeFile(join(trash, `${Date.now()}-${basename(dirname(dir))}-${id}.json`), await readFile(file));
  await unlink(file);
}

/** Card thumbnails rendered by the canvas when a file is saved, kept in Designer's folder (never the repo). */
export const thumbFile = (workspace: string, root: string, id: string) =>
  join(workspace, '.designer', 'thumbs', `${createHash('sha1').update(`${root}\0${id}`).digest('hex').slice(0, 20)}.svg`);

export async function saveThumb(workspace: string, root: string, id: string, svg: string) {
  if (!svg.startsWith('<svg') || svg.length > 600_000) return;
  const file = thumbFile(workspace, root, id);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, svg);
}

/** Folders where people keep their repositories, looked at one level deep. */
export function codeFolders(home = homedir()) {
  return ['dev', 'code', 'Code', 'Projects', 'projects', 'src', 'repos', 'Repos', 'GitHub', 'Developer', 'work', 'git', 'workspace', 'Sites']
    .map((d) => join(home, d));
}

async function isRepo(dir: string) {
  return existsSync(join(dir, '.git'));
}

/** Repos on this computer: ones opened before, their neighbours, and the usual code folders. */
export async function discoverRepos(recent: string[], home = homedir(), limit = 150): Promise<string[]> {
  const found = new Set<string>();
  for (const p of recent) if (await isRepo(p)) found.add(p);
  const parents = new Set([...recent.map((p) => dirname(p)), ...codeFolders(home)]);
  for (const parent of parents) {
    if (parent === home || parent === dirname(home) || found.size >= limit) continue;
    const entries = await readdir(parent, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      if (found.size >= limit) break;
      if (!e.isDirectory() || e.name.startsWith('.') || e.name === 'node_modules') continue;
      const dir = join(parent, e.name);
      if (await isRepo(dir)) found.add(dir);
    }
  }
  return [...found];
}

export async function describeProject(root: string, openedAt?: number, workspace?: string): Promise<HomeProject> {
  const [remote, branch] = await Promise.all([originUrl(root), headBranch(root)]);
  const parsed = parseRemote(remote);
  const dir = designerFolder(root);
  const hasFiles = existsSync(join(dir, 'canvas.json')) || existsSync(join(dir, 'files'));
  const tracked = hasFiles ? await trackedDesignFiles(root) : undefined;
  const files = hasFiles ? await listDesignFiles(root, dir, tracked, workspace) : [];
  const touched = Math.max(await mtime(join(root, '.git', 'index')), await mtime(join(root, '.git', 'HEAD')), ...files.map((f) => f.updatedAt));
  return {
    path: root,
    name: parsed?.repo ?? basename(root),
    org: parsed ? orgId(parsed.host, parsed.owner) : 'local',
    branch,
    remote: parsed?.web,
    files,
    updatedAt: touched || undefined,
    openedAt,
    relay: existsSync(join(root, '.designer', 'components.json')),
  };
}

/** Everything the home screen shows. */
export async function homeData(opts: { workspace: string; recent: { path: string; openedAt: number }[]; home?: string; current?: string }): Promise<HomeData> {
  const opened = new Map(opts.recent.map((r) => [r.path, r.openedAt]));
  const roots = await discoverRepos([...opts.recent.map((r) => r.path), ...(opts.current ? [opts.current] : [])], opts.home);
  // A project folder that is not a git repo still shows, under This computer.
  for (const r of opts.recent) if (!roots.includes(r.path) && existsSync(r.path)) roots.push(r.path);
  const projects = await Promise.all(roots.map((r) => describeProject(r, opened.get(r), opts.workspace)));
  const orgs = new Map<string, HomeOrg>();
  for (const p of projects) {
    if (orgs.has(p.org)) { orgs.get(p.org)!.projects++; continue; }
    const [host, ...rest] = p.org.split(':');
    const owner = p.org === 'local' ? 'This computer' : (parseRemote(p.remote)?.owner ?? rest.join(':'));
    orgs.set(p.org, { id: p.org, name: owner, host: (p.org === 'local' ? 'local' : host) as OrgHost, projects: 1, web: p.org === 'local' ? undefined : orgWeb(host as OrgHost, owner) });
  }
  const drafts = await listDesignFiles(opts.workspace, opts.workspace, undefined, opts.workspace);
  return {
    orgs: [...orgs.values()].sort((a, b) => (a.id === 'local' ? 1 : b.id === 'local' ? -1 : b.projects - a.projects || a.name.localeCompare(b.name))),
    projects: projects.sort((a, b) => (b.openedAt ?? 0) - (a.openedAt ?? 0) || (b.updatedAt ?? 0) - (a.updatedAt ?? 0)),
    drafts,
    draftsPath: opts.workspace,
  };
}

function orgWeb(host: OrgHost, owner: string) {
  if (host === 'github') return `https://github.com/${owner}`;
  if (host === 'azure') return `https://dev.azure.com/${owner}`;
  if (host === 'gitlab') return `https://gitlab.com/${owner}`;
  return undefined;
}

/** Repos the organization has on GitHub that are not on this computer yet (needs the GitHub CLI). */
export async function remoteRepos(owner: string, run: (args: string[]) => Promise<string>): Promise<RemoteRepo[]> {
  const raw = await run(['repo', 'list', owner, '--limit', '60', '--json', 'name,description,updatedAt,url,isPrivate']);
  const list = JSON.parse(raw) as { name: string; description?: string; updatedAt?: string; url: string; isPrivate?: boolean }[];
  return list.map((r) => ({ name: r.name, description: r.description || undefined, url: r.url, updatedAt: r.updatedAt ? Date.parse(r.updatedAt) : undefined, private: !!r.isPrivate }));
}
