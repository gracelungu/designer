import { useEffect, useMemo, useRef, useState } from 'react';
import type { DesignFile, FileSketch, HomeData, HomeOrg, HomeProject, RemoteRepo } from '../../shared/protocol';
import { api, fileThumb } from '../api';

/**
 * The home screen: an organization switcher and Recents / Drafts / All projects on
 * the left, file and project cards on the right. Git hosting does the organizing (see server/home.ts):
 * an organization on GitHub or Azure DevOps is the team, each repository is a project, and design files
 * live inside the repo. Files that are not committed yet are marked, since only committed files reach the team.
 */

type View = { kind: 'recents' } | { kind: 'drafts' } | { kind: 'projects' } | { kind: 'project'; path: string };

const HOSTS: Record<string, string> = { github: 'GitHub', azure: 'Azure DevOps', gitlab: 'GitLab', bitbucket: 'Bitbucket', other: 'Git', local: 'Not on a Git host' };

function ago(t?: number) {
  if (!t) return '';
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} minute${m === 1 ? '' : 's'} ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hour${h === 1 ? '' : 's'} ago`;
  const d = Math.round(h / 24);
  if (d < 30) return `${d} day${d === 1 ? '' : 's'} ago`;
  const mo = Math.round(d / 30);
  if (mo < 12) return `${mo} month${mo === 1 ? '' : 's'} ago`;
  const y = Math.round(d / 365);
  return `${y} year${y === 1 ? '' : 's'} ago`;
}

const lsGet = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private window */ } };

/** When each file was last opened here, for Recents. */
const viewedKey = (project: string | null, id: string) => `${project ?? ''}::${id}`;
function viewedTimes(): Record<string, number> {
  try { return JSON.parse(lsGet('designer.viewed') ?? '{}') as Record<string, number>; } catch { return {}; }
}
export function markViewed(project: string | null, id: string) {
  const all = viewedTimes();
  all[viewedKey(project, id)] = Date.now();
  const top = Object.entries(all).sort((a, b) => b[1] - a[1]).slice(0, 200);
  lsSet('designer.viewed', JSON.stringify(Object.fromEntries(top)));
}

const Icon = {
  recents: <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.8" fill="none" stroke="currentColor" strokeWidth="1.2" /><path d="M8 4.8V8l2.2 1.4" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" /></svg>,
  drafts: <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 2.5h6l3 3v8h-9z M9.5 2.5v3h3" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" /></svg>,
  all: <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><rect x="2.5" y="2.5" width="4.5" height="4.5" rx="1" fill="none" stroke="currentColor" strokeWidth="1.2" /><rect x="9" y="2.5" width="4.5" height="4.5" rx="1" fill="none" stroke="currentColor" strokeWidth="1.2" /><rect x="2.5" y="9" width="4.5" height="4.5" rx="1" fill="none" stroke="currentColor" strokeWidth="1.2" /><rect x="9" y="9" width="4.5" height="4.5" rx="1" fill="none" stroke="currentColor" strokeWidth="1.2" /></svg>,
  folder: <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 4.2c0-.6.5-1.2 1.2-1.2h3l1.4 1.5h5.2c.7 0 1.2.5 1.2 1.2v6.1c0 .7-.5 1.2-1.2 1.2H3.2c-.7 0-1.2-.5-1.2-1.2z" fill="currentColor" /></svg>,
  file: <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><rect x="1.5" y="1.5" width="13" height="13" rx="3" fill="var(--primary)" /><rect x="4.5" y="4.5" width="3.4" height="3.4" rx=".7" fill="var(--on-primary)" /><circle cx="9.6" cy="9.6" r="2" fill="none" stroke="var(--on-primary)" strokeWidth="1.1" /></svg>,
  search: <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4.5" fill="none" stroke="currentColor" strokeWidth="1.3" /><path d="M10.4 10.4L14 14" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" /></svg>,
  grid: <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="2" width="5" height="5" rx="1" fill="none" stroke="currentColor" strokeWidth="1.3" /><rect x="9" y="2" width="5" height="5" rx="1" fill="none" stroke="currentColor" strokeWidth="1.3" /><rect x="2" y="9" width="5" height="5" rx="1" fill="none" stroke="currentColor" strokeWidth="1.3" /><rect x="9" y="9" width="5" height="5" rx="1" fill="none" stroke="currentColor" strokeWidth="1.3" /></svg>,
  list: <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 4h11M2.5 8h11M2.5 12h11" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" /></svg>,
  plus: <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.5v11M2.5 8h11" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>,
  chevron: <svg width="8" height="8" viewBox="0 0 8 8" aria-hidden="true"><path d="M1.5 3l2.5 2.5L6.5 3" fill="none" stroke="currentColor" strokeWidth="1.2" /></svg>,
  branch: <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true"><circle cx="4.5" cy="3.5" r="1.6" fill="none" stroke="currentColor" strokeWidth="1.3" /><circle cx="4.5" cy="12.5" r="1.6" fill="none" stroke="currentColor" strokeWidth="1.3" /><circle cx="11.5" cy="5.5" r="1.6" fill="none" stroke="currentColor" strokeWidth="1.3" /><path d="M4.5 5.1v5.8M11.5 7.1c0 2.4-3 2.2-6.2 4" fill="none" stroke="currentColor" strokeWidth="1.3" /></svg>,
  more: <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><circle cx="3.5" cy="8" r="1.2" fill="currentColor" /><circle cx="8" cy="8" r="1.2" fill="currentColor" /><circle cx="12.5" cy="8" r="1.2" fill="currentColor" /></svg>,
  back: <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3L5 8l5 5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" /></svg>,
};

function OrgAvatar({ org, size = 24 }: { org?: HomeOrg; size?: number }) {
  const letter = org?.id === 'local' ? '⌂' : (org?.name ?? '?').slice(0, 1).toUpperCase();
  return <span className="home-avatar" style={{ width: size, height: size, fontSize: size * 0.48 }} aria-hidden="true">{letter}</span>;
}

/** A drawing of the file's first frames, when the canvas hasn't rendered a thumbnail on this computer. */
function Sketch({ sketch }: { sketch: FileSketch }) {
  if (!sketch.shapes.length || !(sketch.w > 0) || !(sketch.h > 0)) return <span className="home-empty-thumb">Empty</span>;
  const pad = Math.max(sketch.w, sketch.h) * 0.08;
  return (
    <svg className="home-sketch" viewBox={`${sketch.x - pad} ${sketch.y - pad} ${sketch.w + pad * 2} ${sketch.h + pad * 2}`} preserveAspectRatio="xMidYMid meet" aria-hidden="true">
      {sketch.shapes.map((s, i) => {
        if (s.kind === 'text') return <rect key={i} x={s.x} y={s.y + s.h * 0.2} width={s.w} height={Math.max(s.h * 0.6, 1)} rx={Math.min(s.h, 6)} fill={s.fill ?? '#1e1e1e'} opacity={0.55} />;
        if (s.kind === 'ellipse') return <ellipse key={i} cx={s.x + s.w / 2} cy={s.y + s.h / 2} rx={s.w / 2} ry={s.h / 2} fill={s.fill ?? '#d9d9d9'} />;
        const code = s.kind === 'code';
        return <rect key={i} x={s.x} y={s.y} width={s.w} height={s.h} rx={s.r} fill={s.fill ?? (code ? '#ffffff' : s.depth === 0 ? '#ffffff' : 'none')} stroke={code || (!s.fill && s.depth > 0) ? '#c8c8c8' : 'none'} strokeWidth={Math.max(sketch.w, sketch.h) / 400} />;
      })}
    </svg>
  );
}

function Thumb({ file }: { file: DesignFile & { draft?: boolean } }) {
  const [failed, setFailed] = useState(!file.thumb);
  const src = fileThumb(file.draft ? null : file.project, file.id, file.updatedAt);
  return (
    <div className="home-thumb" style={{ background: file.sketch.background }}>
      {!failed ? <img src={src} alt="" loading="lazy" onError={() => setFailed(true)} /> : <Sketch sketch={file.sketch} />}
    </div>
  );
}

type Entry = DesignFile & { draft?: boolean; projectName?: string };

function FileCard({ file, list, onOpen, onRename, onTrash }: { file: Entry; list: boolean; onOpen: () => void; onRename: (name: string) => Promise<void>; onTrash?: () => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const [menu, setMenu] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (editing) input.current?.select(); }, [editing]);
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(false);
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [menu]);
  const where = file.draft ? 'Drafts' : file.projectName;
  const status = file.draft ? null : file.shared ? null : <span className="home-pill" title="Not committed yet: only on this computer until you save a version or share for review">Not shared yet</span>;
  const name = editing ? (
    <input
      ref={input}
      className="input home-rename"
      defaultValue={file.name}
      aria-label="File name"
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === 'Escape') setEditing(false);
        if (e.key === 'Enter') e.currentTarget.blur();
      }}
      onBlur={(e) => {
        const v = e.currentTarget.value.trim();
        setEditing(false);
        if (v && v !== file.name) void onRename(v);
      }}
    />
  ) : <span className="home-card-name">{file.name}</span>;
  return (
    <div
      className={`home-file ${list ? 'row' : ''}`}
      role="button"
      tabIndex={0}
      aria-label={`Open ${file.name}`}
      onClick={() => !editing && onOpen()}
      onKeyDown={(e) => { if (e.key === 'Enter' && !editing && e.target === e.currentTarget) onOpen(); }}
      onContextMenu={(e) => { e.preventDefault(); setMenu(true); }}
    >
      {!list && <Thumb file={file} />}
      <div className="home-card-meta">
        <span className="home-file-icon">{Icon.file}</span>
        <span className="home-card-text">
          {name}
          <span className="home-card-sub">
            Edited {ago(file.updatedAt)}{where ? <> · {where}</> : null}
            {file.pages.length > 1 ? <> · {file.pages.length} pages</> : null}
          </span>
        </span>
        {list && status}
        <button className="icon-btn home-more" aria-label={`More for ${file.name}`} onClick={(e) => { e.stopPropagation(); setMenu((v) => !v); }} onPointerDown={(e) => e.stopPropagation()}>{Icon.more}</button>
      </div>
      {!list && status && <span className="home-thumb-badge">{status}</span>}
      {menu && (
        <div className="home-menu" role="menu" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
          <button role="menuitem" onClick={() => { setMenu(false); onOpen(); }}>Open</button>
          <button role="menuitem" onClick={() => { setMenu(false); setEditing(true); }}>Rename</button>
          {onTrash && <button role="menuitem" onClick={() => { setMenu(false); void onTrash(); }}>Move to trash</button>}
        </div>
      )}
    </div>
  );
}

function ProjectCard({ project, onOpen }: { project: HomeProject; onOpen: () => void }) {
  const covers = project.files.slice(0, 3);
  return (
    <button className="home-project" onClick={onOpen} aria-label={`Open project ${project.name}`}>
      <div className="home-project-covers">
        {[0, 1, 2].map((i) => covers[i]
          ? <div key={i} className="home-cover"><Thumb file={covers[i]} /></div>
          : <div key={i} className="home-cover empty" />)}
      </div>
      <div className="home-card-meta">
        <span className="home-folder-icon">{Icon.folder}</span>
        <span className="home-card-text">
          <span className="home-card-name">{project.name}</span>
          <span className="home-card-sub">
            {project.files.length ? `${project.files.length} file${project.files.length === 1 ? '' : 's'}` : 'No design files yet'}
            {project.updatedAt ? <> · Updated {ago(project.updatedAt)}</> : null}
          </span>
        </span>
      </div>
    </button>
  );
}

export function Home({ current, onOpen, onImport, onClose, onToast }: {
  /** The file open on the canvas now, if any. */
  current?: { project: string | null; file: string; name: string };
  onOpen: (project: string | null, file: string) => Promise<void>;
  onImport: () => void;
  /** Back to the open canvas. */
  onClose?: () => void;
  onToast: (text: string) => void;
}) {
  const [data, setData] = useState<HomeData>();
  const [error, setError] = useState('');
  const [view, setView] = useState<View>(() => {
    try { return (JSON.parse(lsGet('designer.home.view') ?? 'null') as View | null) ?? { kind: 'recents' }; } catch { return { kind: 'recents' }; }
  });
  const [orgId, setOrgId] = useState(() => lsGet('designer.home.org') ?? '');
  const [switcher, setSwitcher] = useState(false);
  const [layout, setLayout] = useState<'grid' | 'list'>(() => (lsGet('designer.home.layout') === 'list' ? 'list' : 'grid'));
  const [sort, setSort] = useState<'modified' | 'name'>('modified');
  const [tab, setTab] = useState<'viewed' | 'unshared'>('viewed');
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [remote, setRemote] = useState<{ owner: string; repos?: RemoteRepo[]; problem?: string }>();

  const load = () => api<HomeData>('/api/home').then((d) => { setData(d); setError(''); }, (e: Error) => setError(e.message));
  useEffect(() => { void load(); }, []);
  useEffect(() => { lsSet('designer.home.view', JSON.stringify(view)); }, [view]);
  useEffect(() => { lsSet('designer.home.layout', layout); }, [layout]);
  useEffect(() => {
    if (!switcher) return;
    const close = () => setSwitcher(false);
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [switcher]);

  // The team shown: the one picked before, else the one with the open project, else the biggest.
  const org = useMemo(() => {
    if (!data?.orgs.length) return undefined;
    const openOrg = data.projects.find((p) => p.path === current?.project)?.org;
    return data.orgs.find((o) => o.id === orgId) ?? data.orgs.find((o) => o.id === openOrg) ?? data.orgs[0];
  }, [data, orgId, current?.project]);
  const orgProjects = useMemo(() => (data?.projects ?? []).filter((p) => p.org === org?.id), [data, org]);
  const project = view.kind === 'project' ? data?.projects.find((p) => p.path === view.path) : undefined;

  useEffect(() => {
    if (view.kind !== 'projects' || org?.host !== 'github' || remote?.owner === org.name) return;
    setRemote({ owner: org.name });
    void api<{ repos: RemoteRepo[]; problem?: string }>(`/api/home/remote?owner=${encodeURIComponent(org.name)}`)
      .then((r) => setRemote({ owner: org.name, repos: r.repos, problem: r.problem }), () => setRemote({ owner: org.name, repos: [] }));
  }, [view.kind, org, remote?.owner]);

  const viewed = useMemo(viewedTimes, [data]);
  const allFiles: Entry[] = useMemo(() => {
    if (!data) return [];
    return [
      ...data.projects.flatMap((p) => p.files.map((f) => ({ ...f, projectName: p.name }))),
      ...data.drafts.map((f) => ({ ...f, draft: true })),
    ];
  }, [data]);

  const match = (f: Entry) => !query.trim() || `${f.name} ${f.projectName ?? ''}`.toLowerCase().includes(query.trim().toLowerCase());
  const order = (list: Entry[], by: 'modified' | 'name' | 'viewed' = sort) => [...list].sort((a, b) =>
    by === 'name' ? a.name.localeCompare(b.name)
      : by === 'viewed' ? (viewed[viewedKey(b.draft ? null : b.project, b.id)] ?? b.updatedAt) - (viewed[viewedKey(a.draft ? null : a.project, a.id)] ?? a.updatedAt)
        : b.updatedAt - a.updatedAt);

  const open = async (f: Entry) => {
    setBusy(true);
    try {
      await onOpen(f.draft ? null : f.project, f.id);
      markViewed(f.draft ? null : f.project, f.id);
    } catch (e) {
      onToast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const rename = async (f: Entry, name: string) => {
    try {
      await api('/api/home/files/rename', { path: f.draft ? null : f.project, file: f.id, name });
      await load();
    } catch (e) { onToast((e as Error).message); }
  };
  const trash = async (f: Entry) => {
    try {
      await api('/api/home/files/trash', { path: f.draft ? null : f.project, file: f.id });
      onToast(`Moved ${f.name} to the trash (in Designer’s folder).`);
      await load();
    } catch (e) { onToast((e as Error).message); }
  };
  const create = async (path: string | null) => {
    setBusy(true);
    try {
      const existing = path ? data?.projects.find((p) => p.path === path)?.files.length ?? 0 : data?.drafts.length ?? 0;
      const { id } = await api<{ id: string }>('/api/home/files/create', { path, name: existing ? 'Untitled' : (path ? 'Design' : 'Untitled') });
      await onOpen(path, id);
      markViewed(path, id);
    } catch (e) {
      onToast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const clone = async (r: RemoteRepo) => {
    setBusy(true);
    onToast(`Cloning ${r.name}…`);
    try {
      await api('/api/home/clone', { url: r.url });
      await load();
      setRemote(undefined);
      onToast(`Cloned ${r.name}. It is open on the canvas.`);
      onClose?.();
    } catch (e) {
      onToast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const fileGrid = (list: Entry[], empty: React.ReactNode, onTrash = true, extra?: React.ReactNode) => (
    list.length || extra ? (
      <div className={layout === 'grid' ? 'home-grid' : 'home-rows'}>
        {list.map((f) => (
          <FileCard key={`${f.project}:${f.id}`} file={f} list={layout === 'list'} onOpen={() => void open(f)} onRename={(n) => rename(f, n)} onTrash={onTrash && f.id !== 'canvas' ? () => trash(f) : undefined} />
        ))}
        {extra}
      </div>
    ) : <div className="home-empty">{empty}</div>
  );

  const toolbar = (
    <div className="home-tools">
      <select className="home-select" value={sort} onChange={(e) => setSort(e.target.value as 'modified' | 'name')} aria-label="Sort">
        <option value="modified">Last modified</option>
        <option value="name">Alphabetical</option>
      </select>
      <div className="home-seg" role="group" aria-label="Layout">
        <button className={layout === 'grid' ? 'on' : ''} aria-pressed={layout === 'grid'} aria-label="Show as grid" onClick={() => setLayout('grid')}>{Icon.grid}</button>
        <button className={layout === 'list' ? 'on' : ''} aria-pressed={layout === 'list'} aria-label="Show as list" onClick={() => setLayout('list')}>{Icon.list}</button>
      </div>
    </div>
  );

  const newFileCard = (path: string | null) => layout === 'grid' ? (
    <button className="home-new-card" disabled={busy} onClick={() => void create(path)}>
      <span className="home-new-plus">{Icon.plus}</span>
      New design file
    </button>
  ) : null;

  let title: React.ReactNode;
  let actions: React.ReactNode = null;
  let body: React.ReactNode;
  if (!data) {
    title = 'Recents';
    body = error ? <p className="error-box">{error}</p> : <div className="home-empty">Finding your projects…</div>;
  } else if (view.kind === 'recents') {
    title = 'Recents';
    actions = <button className="btn primary" disabled={busy} onClick={() => void create(null)}>{Icon.plus} New design file</button>;
    const list = order(allFiles.filter(match).filter((f) => tab === 'viewed' || (!f.draft && !f.shared) || f.draft), tab === 'viewed' && sort === 'modified' ? 'viewed' : sort).slice(0, 48);
    body = (
      <>
        <div className="home-bar">
          <div className="home-tabs" role="tablist">
            <button role="tab" aria-selected={tab === 'viewed'} className={tab === 'viewed' ? 'on' : ''} onClick={() => setTab('viewed')}>Recently viewed</button>
            <button role="tab" aria-selected={tab === 'unshared'} className={tab === 'unshared' ? 'on' : ''} onClick={() => setTab('unshared')}>Only on this computer</button>
          </div>
          {toolbar}
        </div>
        {fileGrid(list, tab === 'viewed'
          ? <><strong>No design files yet</strong><span>Open a project and start a design file, or make a draft.</span><button className="btn" onClick={() => setView({ kind: 'projects' })}>Browse projects</button></>
          : <><strong>Everything is shared</strong><span>Every design file in your projects is committed, so your team gets it with Get latest.</span></>)}
      </>
    );
  } else if (view.kind === 'drafts') {
    title = 'Drafts';
    actions = <button className="btn primary" disabled={busy} onClick={() => void create(null)}>{Icon.plus} New design file</button>;
    body = (
      <>
        <div className="home-bar">
          <p className="home-note">Drafts live in Designer’s own folder, not in a repository, so only you see them. Use them to try things out before they belong to a project.</p>
          {toolbar}
        </div>
        {fileGrid(order(data.drafts.map((f) => ({ ...f, draft: true }))).filter(match), <><strong>No drafts</strong><span>Drafts are design files that aren’t in any project.</span></>, true, newFileCard(null))}
      </>
    );
  } else if (view.kind === 'projects') {
    title = <span className="home-title-org"><OrgAvatar org={org} size={40} /><span>{org?.name ?? 'Projects'}</span></span>;
    actions = <button className="btn primary" onClick={onImport}>{Icon.plus} Import repository</button>;
    const known = new Set(orgProjects.map((p) => p.name.toLowerCase()));
    const elsewhere = (remote?.owner === org?.name ? remote?.repos ?? [] : []).filter((r) => !known.has(r.name.toLowerCase()));
    body = (
      <>
        <div className="home-bar">
          <p className="home-note">
            {org?.id === 'local' ? 'Repositories on this computer with no Git host yet.' : <>Each repository in <strong>{org?.name}</strong> on {HOSTS[org?.host ?? 'other']} is a project here. Design files are saved inside the repo, so they follow its branches and pull requests.</>}
          </p>
          {toolbar}
        </div>
        {orgProjects.length ? (
          <div className="home-grid projects">
            {[...orgProjects].filter((p) => !query.trim() || p.name.toLowerCase().includes(query.trim().toLowerCase()))
              .sort((a, b) => (sort === 'name' ? a.name.localeCompare(b.name) : (b.updatedAt ?? 0) - (a.updatedAt ?? 0)))
              .map((p) => <ProjectCard key={p.path} project={p} onOpen={() => setView({ kind: 'project', path: p.path })} />)}
          </div>
        ) : <div className="home-empty"><strong>No projects yet</strong><span>Import a repository from this computer to start.</span></div>}
        {org?.host === 'github' && (
          <section className="home-section">
            <h3>Not on this computer</h3>
            {!remote?.repos && <div className="home-empty small">Asking GitHub for {org.name}’s other repositories…</div>}
            {remote?.problem && <div className="home-empty small">{remote.problem}</div>}
            {remote?.repos && !remote.problem && !elsewhere.length && <div className="home-empty small">Every repository you can see in {org.name} is already here.</div>}
            {!!elsewhere.length && (
              <ul className="home-remote">
                {elsewhere.map((r) => (
                  <li key={r.url}>
                    <span className="home-folder-icon muted">{Icon.folder}</span>
                    <span className="home-card-text">
                      <span className="home-card-name">{r.name}{r.private && <span className="home-pill">Private</span>}</span>
                      <span className="home-card-sub">{r.description ?? 'No description'}{r.updatedAt ? ` · Updated ${ago(r.updatedAt)}` : ''}</span>
                    </span>
                    <button className="btn small" disabled={busy} onClick={() => void clone(r)}>Clone and open</button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </>
    );
  } else {
    title = project ? <span className="home-title-org"><span className="home-folder-icon big">{Icon.folder}</span><span>{project.name}</span></span> : 'Project';
    actions = project ? <button className="btn primary" disabled={busy} onClick={() => void create(project.path)}>{Icon.plus} New design file</button> : null;
    body = project ? (
      <>
        <div className="home-bar">
          <div className="home-project-facts">
            {project.branch && <span className="home-fact" title="The branch your files are saved on">{Icon.branch}{project.branch}</span>}
            {project.relay && <span className="home-fact">Components ready</span>}
            <span className="home-fact mono" title={project.path}>{project.path}</span>
          </div>
          {toolbar}
        </div>
        {fileGrid(order(project.files.map((f) => ({ ...f, projectName: project.name }))).filter(match),
          <><strong>No design files yet</strong><span>Design files are saved in this repo under <code>.designer/</code>, so teammates get them when they pull.</span><button className="btn primary" disabled={busy} onClick={() => void create(project.path)}>New design file</button></>,
          true, newFileCard(project.path))}
      </>
    ) : <div className="home-empty">This project is no longer on this computer.</div>;
  }

  const crumb = view.kind === 'project' && project ? (
    <button className="home-crumb" onClick={() => setView({ kind: 'projects' })}>{Icon.back}{org?.name ?? 'Projects'}</button>
  ) : null;

  return (
    <div className="home" data-canvas-keys="off">
      <aside className="home-side">
        <div className="home-switch-wrap">
          <button className="home-switch" aria-haspopup="menu" aria-expanded={switcher} onPointerDown={(e) => e.stopPropagation()} onClick={() => setSwitcher((v) => !v)}>
            <OrgAvatar org={org} />
            <span className="home-switch-name">{org?.name ?? 'Designer'}</span>
            {Icon.chevron}
            {org && <span className="home-host">{org.id === 'local' ? 'Local' : HOSTS[org.host]}</span>}
          </button>
          {switcher && data && (
            <div className="home-menu switcher" role="menu" onPointerDown={(e) => e.stopPropagation()}>
              <div className="home-menu-label">Organizations</div>
              {data.orgs.map((o) => (
                <button key={o.id} role="menuitemradio" aria-checked={o.id === org?.id} className={o.id === org?.id ? 'on' : ''} onClick={() => { setOrgId(o.id); lsSet('designer.home.org', o.id); setSwitcher(false); setView({ kind: 'projects' }); }}>
                  <OrgAvatar org={o} size={20} />
                  <span className="home-card-text">
                    <span className="home-card-name">{o.name}</span>
                    <span className="home-card-sub">{o.id === 'local' ? 'No Git host' : HOSTS[o.host]} · {o.projects} project{o.projects === 1 ? '' : 's'}</span>
                  </span>
                  {o.id === org?.id && <span aria-hidden="true">✓</span>}
                </button>
              ))}
              <div className="home-menu-sep" />
              <button role="menuitem" onClick={() => { setSwitcher(false); onImport(); }}>Import repository…</button>
            </div>
          )}
        </div>
        <label className="home-search">
          {Icon.search}
          <input placeholder="Search" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search files and projects" />
        </label>
        <nav className="home-nav" aria-label="Home">
          <button className={view.kind === 'recents' ? 'on' : ''} onClick={() => setView({ kind: 'recents' })}>{Icon.recents}Recents</button>
          <button className={view.kind === 'drafts' ? 'on' : ''} onClick={() => setView({ kind: 'drafts' })}>{Icon.drafts}Drafts</button>
          <button className={view.kind === 'projects' ? 'on' : ''} onClick={() => setView({ kind: 'projects' })}>{Icon.all}All projects</button>
        </nav>
        {!!orgProjects.length && (
          <>
            <div className="home-side-label">Projects in {org?.name}</div>
            <nav className="home-nav projects" aria-label="Projects">
              {[...orgProjects].sort((a, b) => (b.openedAt ?? 0) - (a.openedAt ?? 0) || (b.updatedAt ?? 0) - (a.updatedAt ?? 0)).slice(0, 12).map((p) => (
                <button key={p.path} className={view.kind === 'project' && view.path === p.path ? 'on' : ''} onClick={() => setView({ kind: 'project', path: p.path })} title={p.path}>
                  <span className="home-folder-icon">{Icon.folder}</span>
                  <span className="home-nav-text">{p.name}</span>
                </button>
              ))}
            </nav>
          </>
        )}
        <span className="grow" />
        <button className="home-side-card" onClick={onImport}>
          <strong>Import repository</strong>
          <span>Add a repo from this computer as a project</span>
        </button>
      </aside>
      <main className="home-main">
        <header className="home-head">
          {crumb}
          <h1>{title}</h1>
          <span className="grow" />
          {current && onClose && (
            <button className="btn" onClick={onClose} title="Back to the file on the canvas">Back to {current.name}</button>
          )}
          {actions}
        </header>
        <div className="home-body">{body}</div>
      </main>
    </div>
  );
}
