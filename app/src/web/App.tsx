import { useCallback, useEffect, useReducer, useRef, useState, useSyncExternalStore } from 'react';
import { componentKey, type Capabilities, type ClaudeInstall, type ComponentEntry, type ProjectInfo, type SetupState, type VisualReview } from '../shared/protocol';
import { api, socket } from './api';
import { chatReducer, initialChat } from './store';
import { Chat, Spark, type CanvasContext, type Prefs } from './components/Chat';
import { Changes } from './components/Changes';
import { ClaudePanel, SessionsPanel } from './components/ClaudePanel';
import { FigmaImport } from './components/FigmaImport';
import { DesignPanel } from './components/DesignPanel';
import { CodePanel, RenderedStyles } from './components/CodePanel';
import { ComponentsPanel } from './components/ComponentsPanel';
import { LayerTokens } from './components/LayerTokens';
import { useTokenReport } from './tokens';
import { SetupCard } from './components/SetupCard';
import { canvasHost, reconnectLive, type CanvasHost } from './canvas/host';
import type { StartChoice } from './components/Onboarding';
import { UpdatePill } from './components/UpdatePill';
import { SyncBar, SyncPanel } from './components/SyncPanel';
import { SyncController } from './sync/controller';
import { CommentsPanel } from './components/CommentsPanel';
import { download, mainMenu, showMenu } from '../../../editor/src/index.js';
import { ReviewViewer, SendForReview, VisualChanges } from './components/VisualReview';
import { useTeamSync } from './sync/team';
import { VersionsPanel } from './components/Versions';
import { ImportRepository, type SetupCheck } from './components/ImportRepository';
import { BranchesPanel } from './components/BranchesPanel';
import { ComponentProperties } from './components/ComponentProperties';
import { Home, markViewed } from './components/Home';
import { Tour, tourSeen, type TourStep } from './components/Tour';
import { COMPONENT_DRAG_TYPE, fixPrompt, isComponentDrag, type ComponentProblem } from './canvas/drop';

interface Status {
  claude: ClaudeInstall;
  project: string | null;
  home: string;
  workspace: string;
  platform: string;
  onboarded: boolean;
  demo: boolean;
}

const Logo = () => (
  <svg className="logo" viewBox="0 0 22 22" aria-hidden="true">
    <rect width="22" height="22" rx="6" fill="#111" />
    <rect x="5" y="5" width="7" height="7" rx="1.5" fill="#fff" />
    <circle cx="13.5" cy="13.5" r="4" fill="none" stroke="#fff" strokeWidth="1.6" />
  </svg>
);

export function App() {
  const [status, setStatus] = useState<Status>();
  const [start] = useState<StartChoice>();
  useEffect(() => {
    void api<Status>('/api/status').then(setStatus);
  }, []);
  // Designer opens straight into the canvas. Opening a project, importing from
  // Figma and the real-component flow live in the main menu and the file menu instead of a welcome screen.
  useEffect(() => {
    if (status && !status.onboarded) void api('/api/onboarding', { startedWith: 'blank' }).catch(() => undefined);
  }, [status]);
  if (!status) return <div className="welcome">Starting Designer…</div>;
  return <Workspace status={status} start={start} onRecheck={(claude) => setStatus({ ...status, claude })} />;
}

function ClaudeSetup({ status, onRecheck }: { status: Status; onRecheck: (c: ClaudeInstall) => void }) {
  const c = status.claude;
  return (
    <div className="chat-setup">
      <div className="card">
        <Logo />
        <h2 style={{ marginTop: 10 }}>{!c.found ? 'Claude Code is not installed' : 'Sign in to Claude Code'}</h2>
        <p>Designer uses the Claude Code installed on this computer, with your own sign-in, settings, skills and MCP servers.</p>
        {!c.found ? (
          <p>
            Install it, then click Check again:
            <br />
            <code>curl -fsSL https://claude.ai/install.sh | bash</code>
          </p>
        ) : (
          <p>
            Found <code>{c.path}</code> ({c.version}), but it is not signed in. Open Terminal, run <code>claude</code> and sign in, then click Check again.
          </p>
        )}
        {c.error && <p className="error-box">{c.error}</p>}
        <button className="btn primary" onClick={() => api<ClaudeInstall>('/api/claude/recheck', {}).then(onRecheck)}>Check again</button>
      </div>
    </div>
  );
}

type LeftTab = 'chat' | 'file' | 'assets' | 'comments' | 'versions' | 'branches';
type ChatView = 'chat' | 'history' | 'claude';

function Workspace({ status, start, onRecheck }: { status: Status; start?: StartChoice; onRecheck: (claude: ClaudeInstall) => void }) {
  const [chat, dispatch] = useReducer(chatReducer, initialChat);
  const [project, setProject] = useState<ProjectInfo | null>(null);
  const [setup, setSetup] = useState<SetupState | null>(null);
  const [revealSetup, setRevealSetup] = useState(0);
  const [caps, setCaps] = useState<Capabilities>();
  const [capsError, setCapsError] = useState('');
  const [left, setLeft] = useState<LeftTab>('file');
  const [chatView, setChatView] = useState<ChatView>('chat');
  const [side, setSide] = useState<'design' | 'code'>('design');
  const [codeTab, setCodeTab] = useState<'layer' | 'tokens' | 'changes'>('changes');
  const tokens = useTokenReport();
  const drift = tokens.report?.summary.drift ?? 0;
  const [modal, setModal] = useState<'save' | 'share' | 'figma' | null>(null);
  const [importing, setImporting] = useState<'projects' | 'folder'>();
  const [tour, setTour] = useState(false);
  // Designer opens on its home screen: organizations, projects and files. `#canvas` skips it (tests).
  const [home, setHome] = useState(() => window.location.hash !== '#canvas');
  const [openFile, setOpenFile] = useState<{ id: string; name: string }>();
  const [workspaceReady, setWorkspaceReady] = useState(false);
  const [openingProject, setOpeningProject] = useState(false);
  const openingRef = useRef(false);
  openingRef.current = openingProject;
  const openingId = useRef(0);
  const [reviews, setReviews] = useState<VisualReview[]>([]);
  const [viewing, setViewing] = useState<VisualReview>();
  const [toast, setToast] = useState<{ text: string; url?: string; busy?: boolean; action?: { label: string; run: () => void } }>();
  // Messages that are not progress go away by themselves; errors stay a little longer.
  useEffect(() => {
    if (!toast || toast.busy) return;
    const t = setTimeout(() => setToast(undefined), toast.action ? 30000 : toast.text.length > 120 ? 20000 : 8000);
    return () => clearTimeout(t);
  }, [toast]);
  const [running, setRunning] = useState<{ app?: string | null; storybook?: string | null }>({});
  const [context, setContext] = useState<CanvasContext>();
  const [prefs, setPrefs] = useState<Prefs>(() => ({ model: lsGet('designer.model') ?? undefined, effort: lsGet('designer.effort') ?? undefined, mode: lsGet('designer.mode') ?? undefined }));
  const [codeOpen, setCodeOpen] = useState<boolean>();
  const hostRef = useRef<CanvasHost>(undefined);
  if (!hostRef.current) hostRef.current = canvasHost((_anchor, text) => window.dispatchEvent(text ? new CustomEvent('designer:ask', { detail: text }) : new CustomEvent('designer:focus-chat')));
  const host = hostRef.current;
  const editor = host.editor;
  useSelectionTick(editor);
  useEffect(() => editor.store.on((ch) => { if (ch.has('doc')) setOpenFile((f) => (f?.id === host.file?.id && f?.name === host.file?.name ? f : host.file)); }), [editor, host]);
  const syncRef = useRef<SyncController>(undefined);
  if (!syncRef.current) syncRef.current = new SyncController({ store: editor.store, measure: (id) => host.measureStory(id), reloadLive: () => host.reloadLive(), api });
  const sync = syncRef.current;
  const [syncOpen, setSyncOpen] = useState(false);
  useSyncExternalStore((fn) => sync.on(fn), sync.snapshotVersion);
  const [minimized, setMinimized] = useState(false);
  const [uiHidden, setUiHidden] = useState(false);
  // The Code view (Shift+D or the Code switch in the dock) shows the code side of the selection.
  host.devMode = side === 'code';
  useEffect(() => { editor.store.emit('options'); }, [side, editor]);
  useEffect(() => {
    const onUI = (e: Event) => {
      const { action, tab } = (e as CustomEvent<{ action: string; tab?: string }>).detail;
      if (action === 'dev-mode') setSide((v) => (v === 'code' ? 'design' : 'code'));
      if (action === 'minimize-ui') setMinimized((v) => !v);
      if (action === 'hide-ui') setUiHidden((v) => !v);
      if (action === 'present') host.presenter.open();
      if (action === 'actions') window.dispatchEvent(new CustomEvent('designer:focus-chat'));
      if (action === 'code-components') { setMinimized(false); setLeft('assets'); setCodeOpen(true); }
      if (action === 'panel' && (tab === 'file' || tab === 'assets')) { setMinimized(false); setLeft(tab); }
    };
    editor.root.addEventListener('dz:ui', onUI);
    return () => editor.root.removeEventListener('dz:ui', onUI);
  }, [editor, host]);
  // For automated checks (the smoke test drives the canvas through this).
  (window as unknown as { __designer?: unknown }).__designer = { host, sync };
  useCommentsTick(editor);

  const loadCaps = useCallback((refresh = false) => {
    setCapsError('');
    return api<Capabilities>(refresh ? '/api/capabilities/refresh' : '/api/capabilities', refresh ? {} : undefined).then(setCaps, (e: Error) => setCapsError(e.message));
  }, []);

  const refreshProject = useCallback(async () => {
    const next = await api<ProjectInfo | null>('/api/project');
    setProject((current) => current?.path === next?.path ? next : current);
  }, []);

  // Start-up: reopen the last project quietly if there was one (never ask), then start Claude Code.
  useEffect(() => {
    socket.connect();
    const off = socket.on((m) => {
      if (m.type === 'project') {
        setProject(m.project);
        if (m.project) lsSet('designer.lastProject', m.project.path);
        else lsDel('designer.lastProject');
        setRunning({});
        setSyncOpen(false);
        void sync.openProject(m.project?.path ?? null);
        const id = ++openingId.current;
        setOpeningProject(true);
        void host.load().finally(() => { if (id === openingId.current) setOpeningProject(false); });
        void api<VisualReview[]>('/api/visual-reviews').then(setReviews, () => setReviews([]));
        return;
      }
      if (m.type === 'component-scan') {
        setProject((current) => current?.path === m.path ? { ...current, catalog: m.catalog } : current);
        return;
      }
      if (m.type === 'component-catalog') {
        setProject((current) => current?.path === m.project.path ? m.project : current);
        if (m.project.catalog?.state === 'ready') host.reconnectComponents();
        return;
      }
      if (m.type === 'setup') {
        setSetup(m.setup);
        // A finished setup may have installed or found new things: refresh the components list.
        if (m.setup && m.setup.status !== 'running') void refreshProject();
        return;
      }
      if (m.type === 'review') {
        setReviews((list) => [m.review, ...list.filter((r) => r.id !== m.review.id)].sort((a, b) => b.createdAt - a.createdAt));
        setViewing((v) => (v?.id === m.review.id ? m.review : v));
        if (!m.review.capturing && m.review.shots.some((s) => s.changed)) setCodeTab('changes');
        return;
      }
      if (m.type === 'share-step') return;
      if (m.type === 'run') {
        setRunning((r) => ({ ...r, [m.kind]: m.url }));
        if (m.kind === 'app') void host.showPage(m.url);
        return;
      }
      if (m.type === 'sync') {
        if (!sync.onJob(m.job)) return;
        if (m.job.status === 'review') {
          setSide('code');
          setSyncOpen(true);
        }
        return;
      }
      if (m.type === 'code-changed') {
        void refreshProject();
        void sync.onCodeChanged(m.change);
        return;
      }
      if (m.type === 'comments') {
        host.setComments(m.comments);
        return;
      }
      if (m.type === 'canvas-op') {
        void host.apply(m.op).then(
          (result) => socket.send({ type: 'canvas-result', requestId: m.requestId, result }),
          (e: Error) => socket.send({ type: 'canvas-result', requestId: m.requestId, result: { error: e.message } }),
        );
        return;
      }
      dispatch(m);
      if (m.type === 'item' && m.item.kind === 'result') void refreshProject();
    });
    (async () => {
      let path = status.project;
      const last = path ?? lsGet('designer.lastProject');
      if (start === 'demo') {
        try {
          const info = await api<ProjectInfo>('/api/demo', { setup: false });
          path = info.path;
          setProject(info);
          setLeft('assets');
        } catch (e) {
          setToast({ text: (e as Error).message });
        }
      } else if (start === 'blank' && path) {
        await api('/api/project/close', {});
        path = null;
      } else if ((!start || start === 'project') && last) {
        try {
          const info = await api<ProjectInfo>('/api/project', { path: last, setup: false });
          path = info.path;
          setProject(info);
          setLeft('assets');
        } catch {
          lsDel('designer.lastProject');
        }
      }
      await host.load();
      void sync.openProject(path);
      void api<VisualReview[]>('/api/visual-reviews').then(setReviews, () => undefined);
      const r = await api<{ app: string | null; storybook: string | null }>('/api/run').catch(() => ({ app: null, storybook: null }));
      setRunning(r);
      setWorkspaceReady(true);
    })();
    return () => {
      off();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const agentReady = Boolean(status.claude.found && status.claude.loggedIn);
  // Getting started shows once, the first time the canvas is in view (not over the home screen or a dialog).
  // Automated browsers skip it so tests drive the app directly; they open it from the menu.
  const tourAsked = useRef(false);
  useEffect(() => {
    if (tourAsked.current || !workspaceReady || home || importing || modal || navigator.webdriver || tourSeen()) return;
    tourAsked.current = true;
    const t = setTimeout(() => setTour(true), 600);
    return () => clearTimeout(t);
  }, [workspaceReady, home, importing, modal]);
  const agentStarted = useRef(false);
  useEffect(() => {
    if (!workspaceReady || !agentReady || agentStarted.current) return;
    agentStarted.current = true;
    socket.send({ type: 'start', model: prefs.model, effort: prefs.effort, mode: prefs.mode });
    setTimeout(() => void loadCaps(), 400);
  }, [workspaceReady, agentReady, prefs, loadCaps]);

  const askRef = useRef<(text: string) => void>(undefined);
  useEffect(() => {
    const onAsk = (e: Event) => askRef.current?.((e as CustomEvent<string>).detail);
    window.addEventListener('designer:ask', onAsk);
    return () => window.removeEventListener('designer:ask', onAsk);
  }, []);
  useEffect(() => {
    const showChat = () => { setLeft('chat'); setChatView('chat'); };
    window.addEventListener('designer:focus-chat', showChat);
    return () => window.removeEventListener('designer:focus-chat', showChat);
  }, []);

  // Live renders come back when their server is running again.
  useEffect(() => {
    if (openingProject) return;
    if (running.storybook || running.app) void reconnectLive(host, running);
    if (running.storybook) sync.recordUnmeasured();
  }, [running, host, sync, openingProject]);

  // Keep Claude and the chat's selection chip in step with the canvas.
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    return editor.store.on((ch) => {
      if (!ch.has('selection') && !ch.has('commit')) return;
      clearTimeout(t);
      t = setTimeout(() => {
        setContext(host.context());
        socket.send({ type: 'canvas-state', state: host.state() });
      }, 150);
    });
  }, [editor, host]);

  useEffect(() => {
    const figma = () => setModal('figma');
    window.addEventListener('designer:figma', figma);
    return () => window.removeEventListener('designer:figma', figma);
  }, []);

  const s = chat.session;
  const choose = (patch: Prefs) => {
    const next = { ...prefs, ...patch };
    setPrefs(next);
    for (const [k, v] of Object.entries(patch)) if (v) lsSet(`designer.${k}`, v);
    if (patch.model && s.running) socket.send({ type: 'set-model', model: patch.model });
    else if (patch.mode && s.running) socket.send({ type: 'set-mode', mode: patch.mode });
    // Effort is fixed for a Claude Code process, so continue the same conversation in a new one.
    else socket.send({ type: 'start', resume: s.sessionId, model: next.model, effort: next.effort, mode: next.mode });
  };

  const ask = (text: string, withSelection = true) => {
    setLeft('chat');
    setChatView('chat');
    if (!agentReady) return;
    const ctx = withSelection ? host.context() : undefined;
    socket.send({ type: 'prompt', text, context: ctx?.text });
  };
  askRef.current = (text) => ask(text);

  // A component that fails to build or render never shows its raw error: the person gets a short note and a button
  // that hands the full error to Claude.
  const sendProblems = (problems: ComponentProblem[]) => {
    if (!agentReady) {
      setLeft('chat');
      setToast({ text: 'Sign in to Claude Code first, then send the error again.' });
      return;
    }
    ask(fixPrompt(problems), false);
  };
  const showProblems = (problems: ComponentProblem[]) => {
    if (!problems.length) return;
    const name = (p: ComponentProblem) => p.component?.name ?? p.name ?? 'a component';
    setToast({
      text: problems.length === 1 ? `There’s an error with ${name(problems[0])}.` : `There’s an error with ${problems.length} components.`,
      action: { label: 'Send to Claude', run: () => { setToast(undefined); sendProblems(problems); } },
    });
  };
  const showProblemsRef = useRef(showProblems);
  showProblemsRef.current = showProblems;
  const importingRef = useRef(importing);
  importingRef.current = importing;

  // Live components that throw while rendering on the canvas: one note for all that broke at about the same time.
  useEffect(() => {
    const seen = new Map<string, string>();
    let pending: ComponentProblem[] = [];
    let t: ReturnType<typeof setTimeout> | undefined;
    return editor.store.on((ch) => {
      if (!ch.has('code') && !ch.has('doc')) return;
      for (const id of [...seen.keys()]) if (!editor.code.info.has(id)) seen.delete(id);
      for (const [id, info] of editor.code.info) {
        const error = info.error;
        if (!error) {
          seen.delete(id);
          continue;
        }
        if (seen.get(id) === error) continue;
        seen.set(id, error);
        const n = editor.store.get(id);
        if (!n) continue;
        // The import dialog reports these itself.
        if (importingRef.current) continue;
        pending.push({ name: n.name, component: n.code?.source ? { name: n.name, file: n.code.source.file } : undefined, error });
      }
      if (!pending.length) return;
      clearTimeout(t);
      t = setTimeout(() => {
        showProblemsRef.current(pending);
        pending = [];
      }, 700);
    });
  }, [editor]);

  // "Edit as design" (context menu, Alt+Mod+E, or the props panel): the live component becomes editable layers
  // next to it, then Claude tidies them into a proper design that stays linked to the code.
  host.onEditAsDesign = (id) => void (async () => {
    setToast({ text: 'Turning the component into layers…', busy: true });
    try {
      const r = await host.editAsDesign(id);
      setToast({ text: `Made ${r.layers} editable layer${r.layers === 1 ? '' : 's'} from the component.${agentReady ? ' Claude is tidying them up.' : ''}${r.truncated ? ' It was large, so only the first part was copied.' : ''}` });
      if (agentReady) ask(editAsDesignPrompt(r.id), false);
    } catch (e) {
      setToast({ text: (e as Error).message });
    }
  })();

  const newChat = (resume?: string) => {
    dispatch({ type: 'reset' });
    socket.send({ type: 'start', resume, model: prefs.model, effort: prefs.effort, mode: prefs.mode });
    setChatView('chat');
  };

  const gitAction = async (path: string, body: unknown) => {
    try {
      await host.flush();
      const r = await api<{ ok: boolean; message: string; url?: string; files?: string[] }>(path, body);
      setToast({ text: r.message, url: r.url });
      await refreshProject();
      // What the team changed in the design (canvas, comments) shows on the canvas straight away.
      // Code-only pulls leave the canvas alone: linked layers follow the code through sync instead.
      if (path === '/api/git/latest' && r.ok && (!r.files || r.files.some((f) => f.startsWith('.designer/')))) await host.load();
    } catch (e) {
      setToast({ text: (e as Error).message });
    }
  };

  /** Writes the shareable preview into the project (or Designer's folder) and downloads its page. */
  const exportPreview = async (opts: { quiet?: boolean } = {}) => {
    const r = await api<{ files: string[]; link: string | null; html: string; dir: string; inProject: boolean }>('/api/preview', { frames: host.previewFrames() });
    if (opts.quiet) return r;
    download('design-preview.html', r.html, 'text/html');
    setToast({
      text: r.inProject ? `Saved a design preview in .designer/preview and downloaded it. ${r.link ? 'Share for review to send developers the link.' : 'Save a version to keep it with the project.'}` : 'Downloaded the design preview.',
    });
    await refreshProject();
    return r;
  };



  const placeStory = async (storyId: string, nextTo = false) => {
    const entry = project?.stories.find((e) => e.stories.some((x) => x.id === storyId));
    const story = entry?.stories.find((x) => x.id === storyId);
    const title = entry ? `${entry.title.split('/').pop()}${story && entry.stories.length > 1 ? ` / ${story.name}` : ''}` : storyId;
    if (!running.storybook) setToast({ text: 'Starting your Storybook to render the component. The first start can take a minute.', busy: true });
    try {
      await host.placeStory(storyId, { title, file: entry?.file, nextToSelection: nextTo });
      setToast(undefined);
    } catch (e) {
      setToast({ text: (e as Error).message });
      throw e;
    }
  };

  const suggestions = project
    ? [
        { label: 'Run this project', prompt: 'Work out how this project runs and start it so I can see it on the canvas.' },
        { label: 'Put a component on the canvas', prompt: 'Show the most used component of this repo on the canvas, rendered from code.' },
        { label: 'Import my Figma selection', prompt: 'Read my current Figma selection with the figma MCP server and put it on the canvas as editable layers. If any part matches a component in this repo, show that component next to it.' },
        { label: 'Explain this repo’s design system', prompt: 'Give me a short tour of this repo’s design system: tokens, the main components and where they live.' },
      ]
    : [
        { label: 'Open a project from my dev folder', prompt: 'List the projects in my usual dev folders (like ~/dev, ~/code, ~/Projects) and ask me which one to open.' },
        { label: 'Start a new project from scratch', prompt: 'Let’s start a new web project from scratch in Designer’s folder. Ask me what it’s for, build the components, then open the project.' },
        { label: 'Sketch a screen on the canvas', prompt: 'Sketch a clean sign-in screen on the canvas as editable layers, using auto layout.' },
      ];

  const changedFiles = new Set(chat.changes.map((c) => c.path)).size;
  const git = project?.git;
  const afterTeamSync = useCallback(async (changed: boolean) => {
    if (changed) await reconnectLive(host, running);
    await refreshProject();
  }, [host, running, refreshProject]);
  const team = useTeamSync(project?.path, git?.branch, host,
    openingProject || !workspaceReady || !!modal || s.busy || setup?.status === 'running', afterTeamSync);
  const hasSelection = editor.store.selection.length > 0;
  // Selecting a layer shows its code; the Tokens and Changes tabs stay one click away.
  const [lastSel, setLastSel] = useState(hasSelection);
  if (lastSel !== hasSelection) {
    setLastSel(hasSelection);
    if (hasSelection) setCodeTab('layer');
    else if (codeTab === 'layer') setCodeTab('changes');
  }
  const openTokens = () => (setSide('code'), setCodeTab('tokens'));

  const openSync = () => { setSide('code'); setSyncOpen(true); };
  const runPreview = async (fresh = false) => {
    await api('/api/project/setup', { fresh, localFirst: true });
    setRevealSetup((n) => n + 1);
  };
  const placeDesign = async (component: ComponentEntry) => {
    await host.apply({
      kind: 'add-nodes',
      nextToSelection: true,
      nodes: [{ type: 'frame', name: component.name, w: 240, h: 120, codeLink: { file: component.file, exportName: component.exportName || undefined } }],
    });
  };

  // Drag a component from the Library onto the canvas: it lands where it is dropped.
  const projectRef = useRef(project);
  projectRef.current = project;
  useEffect(() => {
    const el = editor.root;
    const over = (e: DragEvent) => {
      if (!isComponentDrag(e)) return;
      e.preventDefault();
      e.dataTransfer!.dropEffect = 'copy';
      el.classList.add('component-drop');
    };
    const leave = () => el.classList.remove('component-drop');
    const drop = (e: DragEvent) => {
      el.classList.remove('component-drop');
      const key = e.dataTransfer?.getData(COMPONENT_DRAG_TYPE);
      const current = projectRef.current;
      if (!key || !current) return;
      e.preventDefault();
      e.stopPropagation();
      const component = current.components.find((c) => componentKey(c) === key);
      if (!component) return;
      const at = editor.toWorld(e.clientX, e.clientY);
      setToast({ text: `Putting ${component.name} on the canvas…`, busy: true });
      host.placeComponent(current.path, component, false, at).then(
        () => setToast(undefined),
        (err: Error) => showProblemsRef.current([{ component, error: err.message }]),
      );
    };
    el.addEventListener('dragover', over);
    el.addEventListener('dragleave', leave);
    // Capture, so the canvas's own drop (images, library components) doesn't see it first.
    el.addEventListener('drop', drop, true);
    return () => {
      el.removeEventListener('dragover', over);
      el.removeEventListener('dragleave', leave);
      el.removeEventListener('drop', drop, true);
    };
  }, [editor, host]);

  /** Setup check: puts one component on the Components page and waits until it renders (or fails). */
  const setupCheck = async (components: ComponentEntry[], opts: { storybook: boolean }): Promise<SetupCheck | undefined> => {
    const target = projectRef.current?.path;
    const component = components[0];
    if (!target || !component) return undefined;
    for (let i = 0; i < 100 && openingRef.current; i++) await new Promise((r) => setTimeout(r, 100));
    const r = await host.placeComponents(target, [component], { ...opts, group: 'Setup check' });
    const id = r.ids[0];
    if (!id) return undefined;
    let res = await host.checkRenders([id], 45000);
    let storybook = r.viaStorybook > 0;
    if (res.failed.length && host.useRelay(id)) {
      storybook = false;
      res = await host.checkRenders([id], 45000);
    }
    const failed = res.failed[0];
    return failed ? { state: 'failed', name: component.name, id, error: failed.error } : { state: 'ok', name: component.name, id, storybook };
  };

  const codePanel = (
    <CodePanel editor={editor} stories={project?.stories ?? []} components={project?.components ?? []} onReview={openSync} onAsk={(p) => (p.endsWith(': ') ? (setLeft('chat'), setChatView('chat'), window.dispatchEvent(new CustomEvent('designer:focus-chat'))) : ask(p))} onShowStory={(id, next) => void placeStory(id, next)} />
  );
  const openComments = host.comments().filter((c) => !c.resolved).length;

  const chatHeader = (
    <div className="chat-head">
      {chatView === 'chat' ? (
        <span className="chat-title">{chat.items.find((i) => i.kind === 'user')?.kind === 'user' ? (chat.items.find((i) => i.kind === 'user') as { text: string }).text.slice(0, 40) : 'New chat'}</span>
      ) : (
        <button className="chat-back" onClick={() => setChatView('chat')}>
          ‹ Back to chat
        </button>
      )}
      <span className="grow" />
      <button className="icon-btn" title="Chat history" aria-label="Chat history" onClick={() => setChatView(chatView === 'history' ? 'chat' : 'history')}>
        <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 8a5.5 5.5 0 1 0 1.6-3.9M2.5 2.5v2.5H5M8 5v3l2 1.5" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </button>
      <button className="icon-btn" title="Claude Code settings: MCP, memory, skills" aria-label="Claude Code settings" onClick={() => setChatView(chatView === 'claude' ? 'chat' : 'claude')}>
        <Spark size={14} />
      </button>
      <button className="icon-btn" title="New chat" aria-label="New chat" onClick={() => newChat()}>
        <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" /></svg>
      </button>
    </div>
  );

  const fileItems = [
    { label: 'Back to files', action: () => setHome(true) },
    '-',
    { label: 'Projects…', action: () => setImporting('projects') },
    { label: 'Import repository…', action: () => setImporting('folder') },
    { label: 'Import from Figma…', action: () => setModal('figma') },
    project ? '-' : null,
    project && git?.isRepo ? { label: `Get latest${git.behind ? ` (${git.behind} new)` : ''}`, disabled: !git.remote, action: () => void gitAction('/api/git/latest', {}) } : null,
    project && git?.isRepo ? { label: 'Save version…', action: () => setModal('save') } : null,
    project && git?.isRepo ? { label: 'Show version history', action: () => setLeft('versions') } : null,
    project && git?.isRepo ? { label: 'Branches and pull requests', action: () => setLeft('branches') } : null,
    project ? { label: 'Share for review…', disabled: !git?.remote, action: () => setModal('share') } : null,
    project ? '-' : null,
    project ? { label: 'Run full app', action: () => void runPreview().catch((e: Error) => setToast({ text: e.message })) } : null,
    project && setup ? { label: 'Show setup steps', action: () => setRevealSetup((n) => n + 1) } : null,
    { label: 'Export design preview', action: () => void exportPreview().catch((e: Error) => setToast({ text: e.message })) },
    project ? { label: 'Close project', action: () => void host.flush().then(() => api('/api/project/close', {})).catch((e: Error) => setToast({ text: e.message })) } : null,
  ].filter(Boolean);
  const openMainMenu = (el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    showMenu(mainMenu(editor, { file: fileItems.slice(2), help: [{ label: 'Getting started tour', action: () => { setHome(false); setTour(true); } }], backToFiles: () => setHome(true) }), r.left, r.bottom + 4, { className: 'dz-menu-dark' });
  };
  const openFileMenu = (el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    showMenu(fileItems, r.left, r.bottom + 4, { className: 'dz-menu-dark' });
  };
  const share = () => {
    if (project && git?.remote) setModal('share');
    else setToast({ text: project ? 'This project has no GitHub remote yet, so there is nowhere to share it. Save a version to keep it.' : 'Share for review works on a project in a git repo. Import one from the main menu (File → Import repository…).' });
  };
  const navItem = (tab: LeftTab, label: string, icon: React.ReactNode, key?: string, badge?: number) => (
    <button className={`nav-btn ${left === tab && !minimized ? 'on' : ''}`} title={key ? `${label} (${key})` : label} aria-label={label} aria-pressed={left === tab} onClick={() => { setMinimized(false); setLeft(tab); }}>
      <span className="nav-ico">{icon}</span>
      <span className="nav-label">{label.replace('Version history', 'History')}</span>
      {badge ? <span className="nav-badge">{badge}</span> : null}
    </button>
  );
  const fileName = openFile?.name ?? project?.name ?? 'Untitled';
  const show = (tab: LeftTab) => () => { setMinimized(false); setLeft(tab); };
  const tourSteps: TourStep[] = [
    { title: 'Welcome to Designer', body: 'Design on a canvas with the real components from your repository, with the Claude Code on your computer to help. Here is a one-minute look around. You can skip it at any step.' },
    { target: '.file-head', title: 'Your file', body: 'Click the file name to open projects, import a repository or from Figma, get the team’s latest changes, and save versions.', before: show('file') },
    { target: '.navbar', title: 'Panels', body: 'Switch between Layers, Library, Claude and Comments here. Branches and History appear once a repository is open.' },
    { target: '.side.left', title: 'Library', body: 'Your repository’s real components live here. Click one to show it on the canvas, or drag it to where you want it.', before: show('assets') },
    { target: '.side.left', title: 'Claude', body: 'Chat with the Claude Code on your computer. It can draw on the canvas, fix components that don’t render, and change code, with your own sign-in, skills and MCP servers.', before: show('chat') },
    { target: '.stage-host', title: 'Canvas', body: 'Live components render here from code, next to your own frames and drawings. Right-click a live component and choose Edit as design to turn it into editable layers.', before: show('file') },
    { target: '.dz-toolbar', title: 'The dock', body: 'Select, frame, shape, pen, text and code tools. The Code switch opens Code view, to inspect any layer as code.' },
    { target: '.side.right', title: 'Style panel', body: 'Edit the selection’s layout, fill, type and effects. For a live component, its props are here too, and changes go back to the code.' },
    { target: '.share-btn', title: 'Share', body: 'Send your design changes for review as a branch and pull request. When a teammate changes the code, Get latest brings it onto your canvas.' },
    { title: 'You’re all set', body: 'Import a repository from the file menu to bring in your components. You can replay this tour from the main menu, under Help and account.' },
  ];
  /** Opens a design file from the home screen: `path` is its repo, or null for a draft. */
  const openFromHome = async (path: string | null, file: string) => {
    await host.flush().catch(() => undefined);
    const r = await api<{ reload: boolean }>('/api/home/open', { path, file });
    if (r.reload) await host.load();
    setLeft('file');
    setHome(false);
  };

  return (
    <div className={`app shell ${minimized ? 'minimized' : ''} ${uiHidden ? 'ui-hidden' : ''} ${status.platform === 'darwin' && window.designerNative ? 'mac' : ''}`}>
      <div className="body">
        <nav className="navbar" aria-label="Navigation">
          <button className="nav-logo" title="Main menu" aria-label="Main menu" onClick={(e) => openMainMenu(e.currentTarget)}>
            <Logo />
          </button>
          {navItem('file', 'Layers', <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2l6 3-6 3-6-3zM2 8l6 3 6-3M2 11l6 3 6-3" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" /></svg>, '⌥1')}
          {navItem('assets', 'Library', <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 2.5h3v11h-3zM6.5 2.5h3v11h-3zM10.3 3.2l2.8-.8 2.4 10.6-2.8.8z" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" /></svg>, '⌥2')}
          {navItem('chat', 'Claude', <Spark size={15} />)}
          {navItem('comments', 'Comments', <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.5a5.5 5.5 0 0 0-4.8 8.2L2.5 13.5l2.9-.7A5.5 5.5 0 1 0 8 2.5z" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" /></svg>, 'Shift C', openComments)}
          {project && git?.isRepo && navItem('branches', 'Branches', <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><circle cx="4.5" cy="3.5" r="1.6" fill="none" stroke="currentColor" strokeWidth="1.2" /><circle cx="4.5" cy="12.5" r="1.6" fill="none" stroke="currentColor" strokeWidth="1.2" /><circle cx="11.5" cy="5.5" r="1.6" fill="none" stroke="currentColor" strokeWidth="1.2" /><path d="M4.5 5.1v5.8M11.5 7.1c0 2.4-3 2.2-6.2 4" fill="none" stroke="currentColor" strokeWidth="1.2" /></svg>, undefined, sync.pending().length || undefined)}
          {project && navItem('versions', 'Version history', <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 8a5.5 5.5 0 1 0 1.6-3.9M2.5 2.5v2.5H5M8 5v3l2 1.5" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" /></svg>)}
          <span className="grow" />
          <UpdatePill />
          {project && git?.isRepo && git.behind > 0 && (
            <button className="nav-btn" title={`${git.behind} new from the team. Get latest`} aria-label="Get latest" onClick={() => void gitAction('/api/git/latest', {})}>
              <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.5v8M4.5 7L8 10.5 11.5 7M3 13.5h10" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" /></svg>
              <span className="nav-badge">{git.behind}</span>
            </button>
          )}
        </nav>

        <aside className="side left">
          <div className="file-head">
            <button className="file-name" title={project?.path ?? 'Open a project, import from Figma, and more'} onClick={(e) => openFileMenu(e.currentTarget)}>
              <span className="file-name-text">{fileName}</span>
              <svg width="8" height="8" viewBox="0 0 8 8" aria-hidden="true"><path d="M1.5 3l2.5 2.5L6.5 3" fill="none" stroke="currentColor" strokeWidth="1.2" /></svg>
            </button>
            <button className="icon-btn" title="Minimize UI (Shift ⌘ \)" aria-label="Minimize UI" onClick={() => setMinimized(true)}>
              <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="3" width="12" height="10" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.2" /><path d="M6 3v10" stroke="currentColor" strokeWidth="1.2" /></svg>
            </button>
          </div>
          <div className="file-sub">{project ? `${project.name}${git?.isRepo ? ` · ${git.branch}${git.behind ? ` · ${git.behind} new from the team` : ''}` : ''}` : 'Drafts'}</div>
          {capsError && left === 'chat' && <div className="error-box" style={{ margin: 8 }}>{capsError}</div>}
          <div className={`pane file-pane ${left === 'file' ? '' : 'hidden'}`}>
            <Adopt el={host.pagesEl} className="pages-slot" />
            <div className="layers-title">Layers</div>
            <Adopt el={host.layersEl} className="layers-slot" />
          </div>
          <div className={`pane ${left === 'assets' ? '' : 'hidden'}`} data-canvas-keys="off">
            <div className="assets-scroll">
              <Adopt el={host.assetsEl} />
              <details className="code-components" open={codeOpen ?? !!project} onToggle={(e) => setCodeOpen((e.currentTarget as HTMLDetailsElement).open)}>
                <summary>Components from code</summary>
                <ComponentsPanel
                  key={project?.path}
                  project={project}
                  opening={openingProject || !workspaceReady}
                  onPlace={async (component) => {
                    if (project) await host.placeComponent(project.path, component);
                  }}
                  onDesign={placeDesign}
                  onScan={async () => {
                    await api<ProjectInfo>('/api/components/scan', { project: project?.path });
                  }}
                  onAddProject={() => setImporting('folder')}
                  onPlaceAll={async () => {
                    if (!project) return;
                    const r = await host.placeComponents(project.path, project.components);
                    setLeft('file');
                    setToast({ text: r.placed ? `Put ${r.placed} components on the Components page.` : 'Every component is already on the Components page.' });
                  }}
                  onAgentSetup={() => { setChatView('chat'); setLeft('chat'); }}
                  onAskFix={(p) => sendProblems([{ component: p.component, error: p.error }])}
                />
              </details>
            </div>
          </div>
          <div className={`pane ${left === 'chat' ? '' : 'hidden'}`}>
            {!agentReady && left === 'chat' && <ClaudeSetup status={status} onRecheck={onRecheck} />}
            {agentReady && chatView === 'chat' && <Chat chat={chat} caps={caps} prefs={prefs} onChoose={choose} context={context} hasProject={!!project} suggestions={suggestions} header={chatHeader} />}
            {agentReady && chatView === 'history' && (
              <div className="chat" data-canvas-keys="off">
                {chatHeader}
                <SessionsPanel session={s} onResume={(id) => newChat(id)} />
              </div>
            )}
            {agentReady && chatView === 'claude' && (
              <div className="chat" data-canvas-keys="off">
                {chatHeader}
                <ClaudePanel caps={caps} onRefresh={() => loadCaps(true)} />
              </div>
            )}
          </div>
          <div className={`pane ${left === 'comments' ? '' : 'hidden'}`}>
            <CommentsPanel
              comments={host.comments()}
              layerName={(id) => (id ? editor.store.get(id)?.name : undefined)}
              hasProject={!!project}
              onOpen={(id) => editor.comments.open(id)}
              onAsk={(p) => ask(p, false)}
              onAddComment={() => editor.setTool('comment')}
              onOpenUrl={(url) => (window.designerNative ? window.designerNative.openExternal(url) : window.open(url, '_blank', 'noopener'))}
            />
          </div>
          <div className={`pane ${left === 'branches' ? '' : 'hidden'}`}>
            {left === 'branches' && (
              <BranchesPanel
                project={project?.path}
                sync={sync}
                onReviewChanges={openSync}
                onPullRequest={() => setModal('share')}
                onToast={setToast}
                flushCanvas={host.flush}
                afterSwitch={async () => { await refreshProject(); await host.load(); }}
              />
            )}
          </div>
          <div className={`pane ${left === 'versions' ? '' : 'hidden'}`}>
            {left === 'versions' && <VersionsPanel project={project?.path} onToast={setToast} onAsk={(p) => ask(p, false)} flushCanvas={host.flush} team={team} />}
          </div>
        </aside>

        <main className="stage">
          <Adopt el={host.stage} className="stage-host" />
          <SyncBar sync={sync} onOpen={openSync} />
          <SetupCard setup={setup} agentReady={agentReady} reveal={revealSetup} onRetry={(fresh) => void runPreview(fresh).catch((e: Error) => setToast({ text: e.message }))} onAgentSetup={() => setLeft('chat')} />
          {minimized && (
            <div className="mini-head">
              <button className="nav-logo" title="Main menu" aria-label="Main menu" onClick={(e) => openMainMenu(e.currentTarget)}><Logo /></button>
              <button className="file-name" onClick={() => setMinimized(false)} title="Expand UI">
                <span className="file-name-text">{fileName}</span>
              </button>
              <button className="icon-btn" title="Expand UI (Shift ⌘ \)" aria-label="Expand UI" onClick={() => setMinimized(false)}>
                <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="3" width="12" height="10" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.2" /><path d="M6 3v10" stroke="currentColor" strokeWidth="1.2" /></svg>
              </button>
            </div>
          )}
        </main>

        <aside className={`side right ${side === 'code' ? 'dev' : ''}`}>
          <div className="right-head">
            <span className="avatar" title="You">{(status.home.split(/[\\/]/).pop() || 'Y').slice(0, 1).toUpperCase()}</span>
            <span className="grow" />
            {side === 'code' && <span className="dev-pill">Code view</span>}
            <button className="present-btn" title="Present (⌥⌘↵)" aria-label="Present" onClick={() => host.presenter.open()}>
              <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3.5l7 4.5-7 4.5z" fill="currentColor" /></svg>
            </button>
            <button className="share-btn" onClick={share}>Share</button>
          </div>
          <div className={`pane ${side === 'design' ? '' : 'hidden'}`}>
            <Adopt el={host.propsEl} className="props-slot" />
            <div className="props-extra">
              <ComponentProperties editor={editor} pending={sync.pending().length} onVariant={(id) => void host.addVariant(id)} onEditAsDesign={(id) => host.onEditAsDesign?.(id)} onAskFix={(id, error) => {
                const n = editor.store.get(id);
                const file = n?.code?.source?.file ?? n?.code?.relaySource?.file ?? n?.code?.file;
                sendProblems([{ name: n?.name, component: file && n ? { name: n.name, file } : undefined, error }]);
              }} onSend={() => { setLeft('branches'); openSync(); }} />
              <RenderedStyles editor={editor} />
              {project && <LayerTokens editor={editor} onOpenTokens={openTokens} />}
            </div>
          </div>
          <div className={`pane ${side === 'code' ? '' : 'hidden'}`} data-canvas-keys="off">
            {syncOpen ? (
              <SyncPanel sync={sync} agentReady={agentReady} onClose={() => setSyncOpen(false)} onSelect={(id) => {
                editor.store.select([id]);
                editor.zoomToSelection();
              }} />
            ) : project ? (
              <>
                <div className="tabs sub">
                  {hasSelection && (
                    <button className={codeTab === 'layer' ? 'on' : ''} onClick={() => setCodeTab('layer')}>
                      Inspect
                    </button>
                  )}
                  <button className={codeTab === 'changes' ? 'on' : ''} onClick={() => setCodeTab('changes')}>
                    Changes {changedFiles > 0 && <span className="badge dark">{changedFiles}</span>}
                  </button>
                  <button className={codeTab === 'tokens' ? 'on' : ''} onClick={() => setCodeTab('tokens')}>
                    Variables {drift > 0 && <span className="badge">{drift}</span>}
                  </button>
                  <button onClick={() => setSyncOpen(true)}>Sync</button>
                </div>
                {codeTab === 'layer' && hasSelection ? (
                  codePanel
                ) : codeTab === 'tokens' ? (
                  <DesignPanel onAsk={(p) => ask(p, false)} onChanged={() => void refreshProject()} />
                ) : (
                  <Changes changes={chat.changes} git={project.git} visual={<VisualChanges reviews={reviews} onOpen={setViewing} />} />
                )}
              </>
            ) : hasSelection ? (
              codePanel
            ) : (
              <div className="empty">Select a layer to inspect it as code. Import a repository (main menu → File) to see its variables and what changed.</div>
            )}
          </div>
        </aside>
      </div>

      {home && workspaceReady && (
        <Home
          current={{ project: project?.path ?? null, file: openFile?.id ?? 'canvas', name: fileName }}
          onOpen={openFromHome}
          onImport={() => setImporting('folder')}
          onClose={() => setHome(false)}
          onToast={(text) => setToast({ text })}
        />
      )}
      {importing && (
        <ImportRepository
          home={status.home}
          project={project}
          start={importing}
          demo={status.demo ? async () => {
            await host.flush();
            await api<ProjectInfo>('/api/demo', { setup: false });
            setLeft('assets');
            setImporting(undefined);
          } : undefined}
          onClose={() => setImporting(undefined)}
          onOpen={async (path, rescan) => {
            if (path !== project?.path) await host.flush();
            const info = await api<ProjectInfo>('/api/project', { path, setup: false, rescan });
            setHome(false);
            markViewed(info.path, 'canvas');
            // Progress and the component list live in Assets, also after the dialog is closed.
            setLeft('assets');
            return info;
          }}
          onPlace={async (components, opts) => {
            const target = project?.path;
            if (!target) return;
            // The canvas of a newly opened project loads first; wait for it before placing.
            for (let i = 0; i < 100 && openingRef.current; i++) await new Promise((r) => setTimeout(r, 100));
            const r = await host.placeComponents(target, components, opts);
            setLeft('file');
            if (!r.ids.length) {
              setToast({ text: 'These components are already on the Components page.' });
              return;
            }
            return r;
          }}
          check={(ids) => host.checkRenders(ids)}
          toRelay={(id) => host.useRelay(id)}
          onAskFix={(failed) => sendProblems(failed.map((f) => {
            const source = editor.store.get(f.id)?.code;
            const file = source?.source?.file ?? source?.relaySource?.file ?? source?.file;
            return { name: f.name, component: file ? { name: f.name, file } : undefined, error: f.error };
          }))}
          onSetupCheck={setupCheck}
        />
      )}
      {tour && <Tour steps={tourSteps} onClose={() => setTour(false)} />}
      {modal === 'save' && (
        <TextModal
          title="Add to version history"
          body="Saves everything that changed, the canvas included, as a named version you can come back to from the Versions tab."
          placeholder="Title, e.g. Denser pricing cards"
          action="Save version"
          onClose={() => setModal(null)}
          onSubmit={(t) => gitAction('/api/versions/name', { name: t || 'Design update' })}
        />
      )}
      {modal === 'share' && (
        <SendForReview reviews={reviews} unsaved={git?.changed.length ?? 0} onClose={() => setModal(null)} onDone={() => void refreshProject()} onPreview={() => exportPreview({ quiet: true })} />
      )}
      {viewing && <ReviewViewer review={viewing} onClose={() => setViewing(undefined)} onAsk={(p) => (setLeft('chat'), setChatView('chat'), window.dispatchEvent(new CustomEvent('designer:prefill', { detail: p })))} />}
      {modal === 'figma' && <FigmaImport sessionRunning={s.running} onClose={() => setModal(null)} onImported={(text) => setToast({ text })} />}
      {toast && (
        <div className={`toast ${toast.busy ? 'busy' : ''}`} role="status">
          {toast.busy && <span className="toast-spin" />}
          <span className="toast-text">{toast.text}</span>
          {toast.action && <button className="btn small toast-action" onClick={toast.action.run}>{toast.action.label}</button>}
          {toast.url && (
            <>
              {' '}
              <a href={toast.url} target="_blank" rel="noreferrer" onClick={(e) => window.designerNative && (e.preventDefault(), window.designerNative.openExternal(toast.url!))}>
                Open
              </a>
            </>
          )}
          <button className="toast-close" aria-label="Dismiss" onClick={() => setToast(undefined)}>
            ×
          </button>
        </div>
      )}
    </div>
  );
}

/** Re-renders when the selection changes (not on every drag frame). */
function useSelectionTick(editor: CanvasHost['editor']) {
  const [, tick] = useReducer((x: number) => x + 1, 0);
  useEffect(() => editor.store.on((ch) => (ch.has('selection') ? tick() : undefined)), [editor]);
}

/** Re-renders when comments may have changed (a commit, or comments arriving from the team or Claude). */
function useCommentsTick(editor: CanvasHost['editor']) {
  const [, tick] = useReducer((x: number) => x + 1, 0);
  useEffect(() => {
    let last = '';
    return editor.store.on((ch) => {
      if (!ch.has('commit') && !ch.has('comments') && !ch.has('doc')) return;
      const now = JSON.stringify(editor.store.doc.comments ?? []);
      if (now === last) return;
      last = now;
      tick();
    });
  }, [editor]);
}

/** Shows a DOM element owned by the canvas (layers, properties, the canvas itself) inside React's tree. */
function Adopt({ el, className }: { el: HTMLElement; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.append(el);
  }, [el]);
  return <div ref={ref} className={className} />;
}

function TextModal({ title, body, placeholder, action, option, onClose, onSubmit }: { title: string; body: string; placeholder: string; action: string; option?: string; onClose: () => void; onSubmit: (t: string, option?: boolean) => void }) {
  const [text, setText] = useState('');
  const [checked, setChecked] = useState(true);
  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} data-canvas-keys="off">
        <h3>{title}</h3>
        <p>{body}</p>
        <input className="input" style={{ width: '100%' }} autoFocus placeholder={placeholder} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (onSubmit(text, option ? checked : undefined), onClose())} />
        {option && (
          <label className="modal-option">
            <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} /> {option}
          </label>
        )}
        <div className="actions">
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" onClick={() => (onSubmit(text, option ? checked : undefined), onClose())}>{action}</button>
        </div>
      </div>
    </div>
  );
}

function lsGet(k: string) {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
}
function lsSet(k: string, v: string) {
  try {
    localStorage.setItem(k, v);
  } catch {
    // Private windows can refuse storage; preferences just won't persist.
  }
}
function lsDel(k: string) {
  try {
    localStorage.removeItem(k);
  } catch {
    // ignore
  }
}

function editAsDesignPrompt(id: string) {
  return [
    `I turned a live component into editable layers: the frame ${id} on the canvas, linked to its code.`,
    'Tidy it into a design a designer can work with, using the canvas tools:',
    '- Name the layers by their role (Label, Icon, Container…), not by CSS class.',
    '- Use auto layout where the code lays things out with flex or grid, with the same gaps and padding.',
    "- Map colors, type and radii to this repo's design tokens and styles where they match.",
    '- Keep the frame linked to its code, and do not change any code.',
  ].join('\n');
}
