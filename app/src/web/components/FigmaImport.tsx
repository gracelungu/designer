import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, socket } from '../api';
import { parseFigmaLink } from '../../shared/figmaLinks';

// ---------- Types shared with the server routes (server/figmaImport.ts) ----------

interface Frame {
  id: string;
  name: string;
  type: string;
  width?: number;
  height?: number;
  children?: number;
}
interface Page {
  id: string;
  name: string;
  frames?: Frame[];
}
interface BridgeState {
  connected: boolean;
  port: number;
  error?: string;
  file?: { key?: string; name: string };
  user?: string;
  currentPageId?: string;
  pages?: Page[];
  selection?: Frame[];
}
interface Team {
  id: string;
  name?: string;
  orgId?: string;
}
interface Account {
  connected: boolean;
  user?: { handle: string; email?: string; img_url?: string };
  teams: Team[];
  used?: { tier1: number; tier2: number };
  tokenStore?: 'keychain' | 'secret-service' | 'safe-storage' | 'file';
}
const STORE: Record<string, string> = { keychain: 'in the macOS Keychain', 'secret-service': "in your system's keyring", 'safe-storage': 'encrypted by the operating system', file: 'in a file only you can read' };
interface Folder {
  id: string;
  name: string;
}
interface FileEntry {
  key: string;
  name: string;
  thumbnailUrl?: string;
  lastModified?: string;
}
interface FileOutline {
  source: 'bridge' | 'rest';
  key: string;
  name: string;
  pages: Page[];
  currentPageId?: string;
  lastModified?: string;
}
interface McpStatus {
  state: 'connected' | 'not-running' | 'error';
  url: string;
  detail?: string;
  selection?: Frame[];
  pageName?: string;
}

type View =
  | { kind: 'open' }
  | { kind: 'plugin-setup' }
  | { kind: 'desktop' }
  | { kind: 'account' }
  | { kind: 'add-team' }
  | { kind: 'team'; team: Team }
  | { kind: 'folder'; team?: Team; folder: Folder }
  | { kind: 'file'; team?: Team; folder?: Folder; file: { key: string; name: string; lastModified?: string }; pageId?: string; focus?: string };

/** Figma links carry the node as `node-id=12-34`; the MCP server wants `12:34`. Also accepts a bare id. */
export function nodeIdFromLink(text: string): string | null {
  const t = text.trim();
  if (!t) return null;
  try {
    const u = new URL(t);
    const raw = u.searchParams.get('node-id');
    return raw ? decodeURIComponent(raw).replace(/-/g, ':') : null;
  } catch {
    return /^\d+[:-]\d+$/.test(t) ? t.replace('-', ':') : null;
  }
}

const KIND: Record<string, string> = {
  FRAME: 'Frame',
  SECTION: 'Section',
  COMPONENT: 'Component',
  COMPONENT_SET: 'Component set',
  INSTANCE: 'Instance',
  GROUP: 'Group',
  TEXT: 'Text',
  RECTANGLE: 'Rectangle',
  frame: 'Frame',
  section: 'Section',
  component: 'Component',
  'component-set': 'Component set',
  instance: 'Instance',
  group: 'Group',
};
const kindOf = (t: string) => KIND[t] ?? t.charAt(0) + t.slice(1).toLowerCase().replace(/_/g, ' ');
/** Frames, sections and components: what people mean by "a design". Loose shapes and text are hidden by default. */
const isDesign = (f: Frame) => /^(FRAME|SECTION|COMPONENT|COMPONENT_SET|INSTANCE|GROUP|frame|section|component|component-set|instance|group)$/.test(f.type);

function ago(iso?: string) {
  if (!iso) return '';
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 3600) return `Edited ${Math.max(1, Math.round(s / 60))} min ago`;
  if (s < 86400) return `Edited ${Math.round(s / 3600)} h ago`;
  if (s < 86400 * 30) return `Edited ${Math.round(s / 86400)} days ago`;
  if (s < 86400 * 365) return `Edited ${Math.round(s / (86400 * 30))} months ago`;
  return `Edited ${Math.round(s / (86400 * 365))} years ago`;
}

/**
 * Import from Figma: a file browser in Figma's own shape (teams → projects → files → pages →
 * frames) that brings the picked frames onto the canvas as editable layers.
 *
 * Sources, most capable first:
 *  - Designer Bridge (a plugin for Figma), for the file the person has open in Figma;
 *  - a Figma account token, for every file in a team (listing is cheap, opening a file and
 *    importing call Figma's API, within its rate limits);
 *  - Figma's desktop MCP server, which only sees the current selection (Claude does the import).
 */
export function FigmaImport({ onClose, sessionRunning, onImported }: { onClose: () => void; sessionRunning: boolean; onImported?: (text: string) => void }) {
  const [bridge, setBridge] = useState<BridgeState>();
  const [pairCode, setPairCode] = useState('');
  const [account, setAccount] = useState<Account>();
  const [view, setView] = useState<View>({ kind: 'open' });
  const [error, setError] = useState('');
  const [link, setLink] = useState('');
  const [picked, setPicked] = useState<{ source: 'bridge' | 'rest'; key: string; fileName: string; frames: Record<string, Frame> }>();
  const [matchCode, setMatchCode] = useState(true);
  const [importing, setImporting] = useState(false);

  const refresh = useCallback(async () => {
    const r = await api<{ bridge: BridgeState; account: Account; pairCode: string }>('/api/figma/sources').catch(() => undefined);
    if (r) {
      setBridge(r.bridge);
      setPairCode(r.pairCode);
      setAccount(r.account);
    }
    return r;
  }, []);

  // First view: the open file if the plugin is running, else the first team, else plugin setup.
  const started = useRef(false);
  useEffect(() => {
    void refresh().then((r) => {
      if (started.current || !r) return;
      started.current = true;
      if (r.bridge.connected) setView({ kind: 'open' });
      else if (r.account.teams[0]) setView({ kind: 'team', team: r.account.teams[0] });
      else setView({ kind: 'plugin-setup' });
    });
    const off = socket.on((m) => {
      if (m.type === 'figma-bridge') {
        setBridge(m.state);
        if (m.pushed) setView({ kind: 'open' });
      }
    });
    return () => void off();
  }, [refresh]);

  const choose = (source: 'bridge' | 'rest', key: string, fileName: string, f: Frame) =>
    setPicked((p) => {
      const same = p && p.key === key && p.source === source;
      const frames = { ...(same ? p.frames : {}) };
      if (frames[f.id]) delete frames[f.id];
      else frames[f.id] = f;
      return { source, key, fileName, frames };
    });
  const chooseMany = (source: 'bridge' | 'rest', key: string, fileName: string, list: Frame[], on: boolean) =>
    setPicked((p) => {
      const same = p && p.key === key && p.source === source;
      const frames = { ...(same ? p.frames : {}) };
      for (const f of list) {
        if (on) frames[f.id] = f;
        else delete frames[f.id];
      }
      return { source, key, fileName, frames };
    });
  const chosen = picked ? Object.values(picked.frames) : [];

  const go = async () => {
    setError('');
    const text = link.trim();
    if (!text) return;
    const l = parseFigmaLink(text);
    if (!l) return setError("That isn't a Figma link. Paste a link to a team, project, file or frame.");
    setLink('');
    if (l.kind === 'team') {
      if (!account?.connected) return setView({ kind: 'account' });
      const known = account.teams.find((t) => t.id === l.teamId);
      if (known) return setView({ kind: 'team', team: known });
      try {
        const r = await api<{ team: Team }>('/api/figma/teams', { link: text });
        await refresh();
        setView({ kind: 'team', team: r.team });
      } catch (e) {
        setError((e as Error).message);
      }
    } else if (l.kind === 'folder') {
      if (!account?.connected) return setView({ kind: 'account' });
      let team = account.teams.find((t) => t.id === l.teamId);
      if (!team && l.teamId) team = (await api<{ team: Team }>('/api/figma/teams', { link: text }).then((r) => (void refresh(), r.team), () => undefined)) ?? undefined;
      setView({ kind: 'folder', team, folder: { id: l.folderId, name: 'Project' } });
    } else {
      if (bridge?.connected && bridge.file?.key === l.fileKey) return setView({ kind: 'open' });
      if (!account?.connected) {
        setError('That file is not open in Figma with the Designer Bridge plugin. Open it there, or connect a Figma account to browse it from here.');
        return;
      }
      setView({ kind: 'file', file: { key: l.fileKey, name: l.name ?? 'File' }, focus: l.nodeId });
    }
  };

  const doImport = async () => {
    if (!picked || !chosen.length) return;
    setImporting(true);
    setError('');
    try {
      const r = await api<{ added: string[]; layers: number; notes: string[]; frames: { id: string; name: string }[] }>('/api/figma/import', { source: picked.source, key: picked.key, ids: chosen.map((c) => c.id) });
      const names = r.frames.map((f) => `"${f.name}"`).join(', ');
      if (matchCode && r.added.length) {
        if (!sessionRunning) socket.send({ type: 'start' });
        socket.send({
          type: 'prompt',
          text:
            `I imported ${names} from the Figma file "${picked.fileName}" onto the canvas (${r.layers} layers). ` +
            'Read them with get_canvas. Where a layer is one of our coded components, set codeLink on it with update_layers and show_component next to the frame so design and code can be compared. Then tell me which parts have no component in our code yet. Do not change any files.',
        });
      }
      onImported?.(`Imported ${r.frames.length === 1 ? r.frames[0].name : `${r.frames.length} frames`} from Figma: ${r.layers} layers.${r.notes.length ? ` ${r.notes.join(' ')}` : ''}`);
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setImporting(false);
    }
  };

  const teams = account?.teams ?? [];
  const crumbs = crumbsFor(view);

  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal fig-browser" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Import from Figma">
        <header className="fig-head">
          <h3>Import from Figma</h3>
          <form
            className="fig-go"
            onSubmit={(e) => {
              e.preventDefault();
              void go();
            }}
          >
            <input className="input" placeholder="Paste a Figma link to a team, project, file or frame" value={link} onChange={(e) => setLink(e.target.value)} />
            <button className="btn small" disabled={!link.trim()}>
              Go
            </button>
          </form>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </header>

        <div className="fig-body">
          <nav className="fig-side">
            <div className="fig-side-label">Open in Figma</div>
            <SideItem active={view.kind === 'open' || view.kind === 'plugin-setup'} onClick={() => setView({ kind: bridge?.connected ? 'open' : 'plugin-setup' })} dot={bridge?.connected ? 'on' : 'off'}>
              {bridge?.connected ? (bridge.file?.name ?? 'Open file') : 'Designer Bridge'}
            </SideItem>
            <SideItem active={view.kind === 'desktop'} onClick={() => setView({ kind: 'desktop' })} dot="none">
              Desktop selection (MCP)
            </SideItem>

            <div className="fig-side-label">Teams</div>
            {teams.map((t) => (
              <SideItem key={t.id} active={'team' in view && view.team?.id === t.id} onClick={() => setView({ kind: 'team', team: t })} dot="none">
                {t.name ?? `Team ${t.id.slice(-4)}`}
              </SideItem>
            ))}
            <SideItem active={view.kind === 'add-team'} onClick={() => setView(account?.connected ? { kind: 'add-team' } : { kind: 'account' })} dot="none" muted>
              + Add team
            </SideItem>

            <div className="fig-side-label">Account</div>
            <SideItem active={view.kind === 'account'} onClick={() => setView({ kind: 'account' })} dot={account?.connected ? 'on' : 'none'} muted={!account?.connected}>
              {account?.connected ? `@${account.user?.handle ?? 'figma'}` : 'Connect Figma account'}
            </SideItem>
          </nav>

          <main className="fig-main">
            {crumbs.length > 0 && (
              <div className="fig-crumbs">
                {crumbs.map((c, i) => (
                  <span key={i}>
                    {i > 0 && <span className="fig-crumb-sep">/</span>}
                    {c.to && i < crumbs.length - 1 ? (
                      <button className="link-btn" onClick={() => setView(c.to!)}>
                        {c.label}
                      </button>
                    ) : (
                      <b>{c.label}</b>
                    )}
                  </span>
                ))}
              </div>
            )}
            {error && <p className="figma-error">{error}</p>}

            {view.kind === 'open' &&
              (bridge?.connected ? (
                <FileView
                  source="bridge"
                  file={{ key: bridge.file?.key ?? 'open', name: bridge.file?.name ?? 'Open file' }}
                  bridge={bridge}
                  picked={picked}
                  onPick={choose}
                  onPickMany={chooseMany}
                />
              ) : (
                <PluginSetup bridge={bridge} pairCode={pairCode} onNewCode={setPairCode} />
              ))}
            {view.kind === 'plugin-setup' && (bridge?.connected ? <FileView source="bridge" file={{ key: bridge.file?.key ?? 'open', name: bridge.file?.name ?? 'Open file' }} bridge={bridge} picked={picked} onPick={choose} onPickMany={chooseMany} /> : <PluginSetup bridge={bridge} pairCode={pairCode} onNewCode={setPairCode} />)}
            {view.kind === 'desktop' && <DesktopSelection sessionRunning={sessionRunning} onClose={onClose} />}
            {view.kind === 'account' && <AccountView account={account} onChange={(a) => (setAccount(a), a.connected && !a.teams.length && setView({ kind: 'add-team' }))} />}
            {view.kind === 'add-team' && <AddTeam onAdded={(t) => (void refresh(), setView({ kind: 'team', team: t }))} />}
            {view.kind === 'team' && <TeamView key={view.team.id} team={view.team} onOpen={(f) => setView({ kind: 'folder', team: view.team, folder: f })} onRemoved={() => void refresh().then(() => setView({ kind: 'add-team' }))} />}
            {view.kind === 'folder' && (
              <FolderView
                key={view.folder.id}
                folder={view.folder}
                openKey={bridge?.connected ? bridge.file?.key : undefined}
                onFolder={(f) => setView({ kind: 'folder', team: view.team, folder: f })}
                onFile={(f) => (bridge?.connected && bridge.file?.key === f.key ? setView({ kind: 'open' }) : setView({ kind: 'file', team: view.team, folder: view.folder, file: f }))}
                onName={(name) => name !== view.folder.name && setView({ ...view, folder: { ...view.folder, name } })}
              />
            )}
            {view.kind === 'file' && <FileView key={view.file.key} source="rest" file={view.file} focus={view.focus} picked={picked} onPick={choose} onPickMany={chooseMany} />}
          </main>
        </div>

        <footer className="fig-foot">
          <span className="fig-count">{chosen.length ? `${chosen.length} selected from “${picked!.fileName}”` : 'Pick frames, sections or components to import'}</span>
          {chosen.length > 0 && (
            <button className="link-btn" onClick={() => setPicked(undefined)}>
              Clear
            </button>
          )}
          <label className="figma-opt">
            <input type="checkbox" checked={matchCode} onChange={(e) => setMatchCode(e.target.checked)} />
            Then have Claude link our coded components
          </label>
          <span style={{ flex: 1 }} />
          {picked?.source === 'rest' && chosen.length > 0 && <span className="faint fig-cost">Uses 1–2 Figma API reads</span>}
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={!chosen.length || importing} onClick={() => void doImport()}>
            {importing ? 'Importing…' : chosen.length > 1 ? `Import ${chosen.length} frames` : 'Import'}
          </button>
        </footer>
      </div>
    </div>
  );
}

function crumbsFor(v: View): { label: string; to?: View }[] {
  const team = 'team' in v && v.team ? [{ label: v.team.name ?? 'Team', to: { kind: 'team', team: v.team } as View }] : [];
  if (v.kind === 'folder') return [...team, { label: v.folder.name }];
  if (v.kind === 'file') return [...team, ...(v.folder ? [{ label: v.folder.name, to: { kind: 'folder', team: v.team, folder: v.folder } as View }] : []), { label: v.file.name }];
  if (v.kind === 'team') return [{ label: `${v.team.name ?? 'Team'} · Projects` }];
  return [];
}

function SideItem({ children, active, onClick, dot, muted }: { children: React.ReactNode; active: boolean; onClick: () => void; dot: 'on' | 'off' | 'none'; muted?: boolean }) {
  return (
    <button className={`fig-side-item ${active ? 'on' : ''} ${muted ? 'muted' : ''}`} onClick={onClick}>
      {dot !== 'none' && <span className={`fig-dot ${dot}`} />}
      <span className="fig-side-text">{children}</span>
    </button>
  );
}

// ---------- Open file (plugin) and any file (REST): pages on the left, frames on the right ----------

function FileView({
  source,
  file,
  bridge,
  focus,
  picked,
  onPick,
  onPickMany,
}: {
  source: 'bridge' | 'rest';
  file: { key: string; name: string; lastModified?: string };
  bridge?: BridgeState;
  focus?: string;
  picked?: { source: string; key: string; frames: Record<string, Frame> };
  onPick: (source: 'bridge' | 'rest', key: string, fileName: string, f: Frame) => void;
  onPickMany: (source: 'bridge' | 'rest', key: string, fileName: string, list: Frame[], on: boolean) => void;
}) {
  const [outline, setOutline] = useState<FileOutline>();
  const [error, setError] = useState('');
  const [pageId, setPageId] = useState<string>();
  const [loaded, setLoaded] = useState<Record<string, Frame[]>>({});
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [loadingThumbs, setLoadingThumbs] = useState(false);
  const [showAll, setShowAll] = useState(false);

  // The plugin's pages come with the bridge state; REST pages need one (cached) read.
  useEffect(() => {
    if (source === 'bridge') return;
    setError('');
    void api<FileOutline>(`/api/figma/file?key=${encodeURIComponent(file.key)}${file.lastModified ? `&lastModified=${encodeURIComponent(file.lastModified)}` : ''}`).then(
      (o) => {
        setOutline(o);
        const withFocus = focus ? o.pages.find((p) => p.id === focus || p.frames?.some((f) => f.id === focus)) : undefined;
        setPageId((withFocus ?? o.pages[0])?.id);
        // A link to one frame: pick that frame.
        const target = withFocus?.frames?.find((f) => f.id === focus);
        if (target) onPickMany('rest', file.key, o.name, [target], true);
      },
      (e: Error) => setError(e.message),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, file.key, file.lastModified, focus]);

  const pages: Page[] = useMemo(() => (source === 'bridge' ? (bridge?.pages ?? []) : (outline?.pages ?? [])), [source, bridge?.pages, outline?.pages]);
  const current = pageId ?? (source === 'bridge' ? bridge?.currentPageId : undefined) ?? pages[0]?.id;
  const page = pages.find((p) => p.id === current);
  const frames = page?.frames ?? loaded[current ?? ''];
  const key = source === 'bridge' ? (bridge?.file?.key ?? 'open') : file.key;
  const fileName = source === 'bridge' ? (bridge?.file?.name ?? file.name) : (outline?.name ?? file.name);

  // Pages the plugin hasn't loaded yet (Figma loads pages on demand).
  useEffect(() => {
    if (source !== 'bridge' || !current || page?.frames || loaded[current]) return;
    void api<Page>(`/api/figma/page?id=${encodeURIComponent(current)}`).then(
      (p) => setLoaded((l) => ({ ...l, [current]: p.frames ?? [] })),
      (e: Error) => setError(e.message),
    );
  }, [source, current, page?.frames, loaded]);

  const visible = useMemo(() => (frames ?? []).filter((f) => showAll || isDesign(f)), [frames, showAll]);
  const hidden = (frames?.length ?? 0) - visible.length;

  const loadThumbs = useCallback(
    async (list: Frame[]) => {
      const need = list.filter((f) => !(f.id in thumbs)).slice(0, 60);
      if (!need.length) return;
      setLoadingThumbs(true);
      try {
        const r = await api<{ urls: Record<string, string> }>('/api/figma/thumbs', { source, key, ids: need.map((f) => f.id) });
        setThumbs((t) => ({ ...t, ...Object.fromEntries(need.map((f) => [f.id, r.urls[f.id] ?? ''])) }));
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setLoadingThumbs(false);
      }
    },
    [source, key, thumbs],
  );

  // Previews are free from the plugin, so load them right away; over the API they cost a read.
  useEffect(() => {
    if (source === 'bridge' && visible.length) void loadThumbs(visible);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, current, visible.length]);

  const sel = picked && picked.key === key && picked.source === source ? picked.frames : {};
  const allOn = visible.length > 0 && visible.every((f) => sel[f.id]);
  const selectionIds = new Set((bridge?.selection ?? []).map((s) => s.id));

  if (error && !pages.length) return <p className="figma-error">{error}</p>;
  if (!pages.length) return <div className="fig-loading">Reading “{file.name}”…</div>;

  return (
    <div className="fig-file">
      <div className="fig-pages">
        <div className="fig-side-label">Pages</div>
        {pages.map((p) => (
          <button key={p.id} className={`fig-page ${p.id === current ? 'on' : ''}`} onClick={() => setPageId(p.id)}>
            {p.name}
            {source === 'bridge' && p.id === bridge?.currentPageId && <span className="fig-here">open</span>}
          </button>
        ))}
      </div>
      <div className="fig-frames">
        <div className="fig-frames-bar">
          <b>{page?.name}</b>
          <span className="faint">{frames ? `${visible.length} ${visible.length === 1 ? 'item' : 'items'}` : 'Loading…'}</span>
          {source === 'bridge' && selectionIds.size > 0 && (
            <button className="link-btn" onClick={() => onPickMany('bridge', key, fileName, bridge!.selection!, true)}>
              Pick my Figma selection ({selectionIds.size})
            </button>
          )}
          <span style={{ flex: 1 }} />
          {hidden > 0 && (
            <label className="fig-toggle">
              <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} /> Show loose layers ({hidden})
            </label>
          )}
          {source === 'rest' && visible.length > 0 && visible.some((f) => !(f.id in thumbs)) && (
            <button className="btn small" disabled={loadingThumbs} onClick={() => void loadThumbs(visible)} title="Renders the previews in Figma: uses one Figma API read">
              {loadingThumbs ? 'Loading…' : 'Show previews'}
            </button>
          )}
          {visible.length > 0 && (
            <button className="btn small" onClick={() => onPickMany(source, key, fileName, visible, !allOn)}>
              {allOn ? 'Unselect all' : 'Select all'}
            </button>
          )}
        </div>
        {error && <p className="figma-error">{error}</p>}
        {frames && !visible.length && <div className="figma-empty">This page has no frames yet.</div>}
        <div className="fig-grid">
          {visible.map((f) => (
            <FrameCard key={f.id} frame={f} src={thumbs[f.id]} loading={loadingThumbs && !(f.id in thumbs)} on={!!sel[f.id]} inSelection={selectionIds.has(f.id)} onToggle={() => onPick(source, key, fileName, f)} />
          ))}
        </div>
      </div>
    </div>
  );
}

function FrameCard({ frame, src, on, loading, inSelection, onToggle }: { frame: Frame; src?: string; on: boolean; loading?: boolean; inSelection?: boolean; onToggle: () => void }) {
  const ratio = frame.width && frame.height ? frame.width / frame.height : 1.4;
  return (
    <button className={`fig-card ${on ? 'on' : ''}`} onClick={onToggle} title={on ? 'Click to leave out' : 'Click to include'}>
      <div className="fig-thumb">
        {src ? (
          <img src={src} alt="" />
        ) : (
          <span className="fig-ph" style={{ aspectRatio: String(Math.max(0.4, Math.min(ratio, 3))) }}>
            {loading ? '' : kindOf(frame.type)}
          </span>
        )}
        <span className={`fig-check ${on ? 'on' : ''}`}>{on ? '✓' : ''}</span>
        {inSelection && <span className="fig-badge">Selected in Figma</span>}
      </div>
      <div className="fig-card-meta">
        <div className="fig-card-name">{frame.name}</div>
        <div className="faint">
          {kindOf(frame.type)}
          {frame.width ? ` · ${frame.width}×${frame.height}` : ''}
        </div>
      </div>
    </button>
  );
}

// ---------- Teams, projects, files (REST) ----------

function TeamView({ team, onOpen, onRemoved }: { team: Team; onOpen: (f: Folder) => void; onRemoved: () => void }) {
  const [folders, setFolders] = useState<Folder[]>();
  const [error, setError] = useState('');
  useEffect(() => {
    void api<{ folders: Folder[] }>(`/api/figma/team?id=${team.id}`).then(
      (r) => setFolders(r.folders),
      (e: Error) => setError(e.message),
    );
  }, [team.id]);
  return (
    <div>
      {error && <p className="figma-error">{error}</p>}
      {!folders && !error && <div className="fig-loading">Loading projects…</div>}
      {folders && !folders.length && <div className="figma-empty">This team has no projects you can see.</div>}
      <div className="fig-grid folders">
        {folders?.map((f) => (
          <button key={f.id} className="fig-folder" onClick={() => onOpen(f)}>
            <FolderIcon />
            <span className="fig-card-name">{f.name}</span>
          </button>
        ))}
      </div>
      <button
        className="link-btn fig-remove"
        onClick={() =>
          void api('/api/figma/teams/remove', { id: team.id }).then(onRemoved)
        }
      >
        Remove this team from Designer
      </button>
    </div>
  );
}

function FolderView({ folder, openKey, onFolder, onFile, onName }: { folder: Folder; openKey?: string; onFolder: (f: Folder) => void; onFile: (f: FileEntry) => void; onName: (n: string) => void }) {
  const [data, setData] = useState<{ folders: Folder[]; files: FileEntry[] }>();
  const [error, setError] = useState('');
  useEffect(() => {
    void api<{ name?: string; folders: Folder[]; files: FileEntry[] }>(`/api/figma/folder?id=${folder.id}`).then(
      (r) => {
        setData(r);
        if (r.name) onName(r.name);
      },
      (e: Error) => setError(e.message),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [folder.id]);
  return (
    <div>
      {error && <p className="figma-error">{error}</p>}
      {!data && !error && <div className="fig-loading">Loading files…</div>}
      {data && !data.files.length && !data.folders.length && <div className="figma-empty">This project is empty.</div>}
      <div className="fig-grid files">
        {data?.folders.map((f) => (
          <button key={f.id} className="fig-folder" onClick={() => onFolder(f)}>
            <FolderIcon />
            <span className="fig-card-name">{f.name}</span>
          </button>
        ))}
        {data?.files.map((f) => (
          <button key={f.key} className="fig-file-card" onClick={() => onFile(f)}>
            <div className="fig-file-thumb">{f.thumbnailUrl ? <img src={f.thumbnailUrl} alt="" onError={(e) => (e.currentTarget.style.display = 'none')} /> : null}</div>
            <div className="fig-card-meta">
              <div className="fig-card-name">{f.name}</div>
              <div className="faint">{openKey === f.key ? 'Open in Figma now' : ago(f.lastModified)}</div>
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}

function FolderIcon() {
  return (
    <svg width="28" height="22" viewBox="0 0 28 22" aria-hidden>
      <path d="M2 4a2 2 0 0 1 2-2h6l2.5 2.5H24a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2z" fill="none" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

function AddTeam({ onAdded }: { onAdded: (t: Team) => void }) {
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const add = async () => {
    setBusy(true);
    setError('');
    try {
      const r = await api<{ team: Team }>('/api/figma/teams', { link });
      onAdded(r.team);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="fig-panel">
      <h4>Add a team</h4>
      <p>Figma doesn't let apps list your teams, so add each one by its link once. Designer remembers it.</p>
      <ol>
        <li>In Figma's file browser, click the team (or any of its projects) in the sidebar.</li>
        <li>Copy the address from the address bar. It looks like <code>figma.com/files/team/1234…/…</code>. In the desktop app, use the team's ⋯ menu → Copy link.</li>
      </ol>
      <form
        className="figma-link"
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <input className="input" placeholder="https://www.figma.com/files/team/…" value={link} onChange={(e) => setLink(e.target.value)} autoFocus />
        <button className="btn primary small" disabled={!link.trim() || busy}>
          {busy ? 'Adding…' : 'Add team'}
        </button>
      </form>
      {error && <p className="figma-error">{error}</p>}
    </div>
  );
}

function AccountView({ account, onChange }: { account?: Account; onChange: (a: Account) => void }) {
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async () => {
    setBusy(true);
    setError('');
    try {
      onChange(await api<Account>('/api/figma/account', { token }));
      setToken('');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  if (account?.connected)
    return (
      <div className="fig-panel">
        <h4>Connected as @{account.user?.handle}</h4>
        <p>
          Designer lists your teams' projects and files with this account, and reads a file only when you open it or import from it. Figma's API has rate limits that depend on your plan and seat; when one is reached, Designer stops and tells you how long Figma asks you to wait.
        </p>
        {account.used && (
          <p className="faint">
            This session: {account.used.tier1} file reads, {account.used.tier2} listings.
          </p>
        )}
        <p className="faint">Your token is kept {STORE[account.tokenStore ?? 'file']}.</p>
        <div className="fig-row">
          <button className="btn" onClick={() => void api<Account>('/api/figma/account/remove', {}).then(onChange)}>
            Disconnect
          </button>
          <button className="btn" onClick={() => void api<Account>('/api/figma/clear', {}).then(onChange)} title="Deletes the token, remembered teams and everything Designer cached from Figma">
            Clear Figma data
          </button>
        </div>
      </div>
    );
  return (
    <div className="fig-panel">
      <h4>Connect a Figma account</h4>
      <p>Browse your teams' projects and files without opening them in Figma. The token stays on this computer, in your system keychain where there is one.</p>
      <ol>
        <li>
          In Figma, open <b>Settings → Security → Personal access tokens</b> and choose <b>Generate new token</b>.
        </li>
        <li>
          Tick read access for <b>File content</b>, <b>Projects</b> (or <b>Folders</b>), <b>File metadata</b> and <b>Current user</b>.
        </li>
        <li>Paste it here.</li>
      </ol>
      <form
        className="figma-link"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <input className="input" type="password" placeholder="figd_…" value={token} onChange={(e) => setToken(e.target.value)} autoComplete="off" />
        <button className="btn primary small" disabled={!token.trim() || busy}>
          {busy ? 'Checking…' : 'Connect'}
        </button>
      </form>
      {error && <p className="figma-error">{error}</p>}
      <p className="faint">Figma's API has rate limits that depend on your plan and seat. Designer only calls it when you open a file or import, and caches what it reads.</p>
    </div>
  );
}

// ---------- Plugin setup ----------

function PluginSetup({ bridge, pairCode, onNewCode }: { bridge?: BridgeState; pairCode: string; onNewCode: (c: string) => void }) {
  const [manifest, setManifest] = useState<string | null>();
  useEffect(() => {
    void api<{ manifest: string | null }>('/api/figma/plugin').then((r) => setManifest(r.manifest), () => setManifest(null));
  }, []);
  return (
    <div className="fig-panel">
      <h4>Connect Designer Bridge for Figma</h4>
      <p>Designer Bridge is a plugin for Figma that lets you import the file you have open in Figma: every page, frame and component, with previews. It works in the desktop app and the browser.</p>
      <ol>
        <li>
          In the <b>Figma desktop app</b>, open any design file, then <b>Plugins → Development → Import plugin from manifest…</b>
        </li>
        <li>
          Choose this file:
          <div className="fig-path">
            <code>{manifest ?? 'figma-plugin/manifest.json in the Designer folder'}</code>
            {manifest && (
              <button className="btn small" onClick={() => void navigator.clipboard?.writeText(manifest)}>
                Copy path
              </button>
            )}
          </div>
        </li>
        <li>
          Run it: <b>Plugins → Development → Designer Bridge</b>. You only import it once; after that it's in your plugins list, in the browser too.
        </li>
        <li>
          Type this pairing code in it, once. Only a plugin with the code can talk to Designer.
          <div className="fig-pair">
            <span className="fig-pair-code" aria-label="Pairing code">
              {pairCode}
            </span>
            <button className="link-btn" onClick={() => void api<{ pairCode: string }>('/api/figma/pair/reset', {}).then((r) => onNewCode(r.pairCode))} title="Makes a new code; the plugin will ask for it again">
              New code
            </button>
          </div>
        </li>
      </ol>
      <div className="figma-status">
        <span className={`fig-dot ${bridge?.connected ? 'on' : 'off'}`} />
        {bridge?.error ? bridge.error : 'Waiting for the plugin… this updates by itself.'}
      </div>
    </div>
  );
}

// ---------- Figma desktop MCP: the current selection, imported by Claude ----------

function DesktopSelection({ sessionRunning, onClose }: { sessionRunning: boolean; onClose: () => void }) {
  const [status, setStatus] = useState<McpStatus>();
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  useEffect(() => {
    const check = () => void api<McpStatus>('/api/figma/status').then(setStatus, (e: Error) => setStatus({ state: 'error', url: '', detail: e.message }));
    check();
    const t = setInterval(check, 3000);
    return () => clearInterval(t);
  }, []);
  const items = status?.selection ?? [];
  const chosen = items.filter((i) => picked[i.id] !== false);
  const importNow = () => {
    if (!sessionRunning) socket.send({ type: 'start' });
    socket.send({ type: 'connect-figma', url: status!.url });
    const list = chosen.map((c) => `"${c.name}" (nodeId ${c.id}, ${kindOf(c.type)}${c.width ? `, ${c.width}×${c.height}` : ''})`).join('; ');
    socket.send({
      type: 'prompt',
      text: `Import these Figma nodes onto the Designer canvas using the figma MCP server: ${list}. For each one, read it with its nodeId (design context, metadata and variables), then add it with add_to_canvas as editable layers, keeping real sizes, colours, fonts, text, radius, effects and auto layout, and place them side by side without overlapping what is already there. Do not change any files yet.`,
    });
    onClose();
  };
  return (
    <div className="fig-panel">
      <h4>Figma desktop selection</h4>
      <p>
        Figma's desktop MCP server shows what's selected in the desktop app, and Claude reads and rebuilds it. Each read counts toward Figma's MCP rate limits for your plan.
      </p>
      <div className={`figma-status ${status?.state ?? ''}`}>
        <span className={`fig-dot ${status?.state === 'connected' ? 'on' : 'off'}`} />
        {!status ? 'Looking for the Figma desktop app…' : status.state === 'connected' ? <>Connected to Figma desktop{status.pageName ? <> · page <b>{status.pageName}</b></> : null}</> : 'Not reachable. In Figma desktop: Dev Mode (Shift D) → Inspect → Enable desktop MCP server.'}
      </div>
      {status?.state === 'connected' &&
        (items.length ? (
          <div className="fig-grid">
            {items.map((f) => (
              <FrameCard key={f.id} frame={f} on={picked[f.id] !== false} onToggle={() => setPicked((p) => ({ ...p, [f.id]: p[f.id] === false }))} />
            ))}
          </div>
        ) : (
          <div className="figma-empty">Nothing selected. Click frames in Figma and they show up here.</div>
        ))}
      {status?.state === 'connected' && chosen.length > 0 && (
        <div className="actions">
          <button className="btn primary" onClick={importNow}>
            Ask Claude to import {chosen.length > 1 ? `${chosen.length} items` : 'it'}
          </button>
        </div>
      )}
    </div>
  );
}
