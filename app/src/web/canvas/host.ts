// Creates the canvas editor once, with its toolbar, layers and properties panels, so React can
// place those panels in the app's own sidebars without remounting them.
import { AssetsPanel, bindShortcuts, cssFor, emptyDoc, Editor, exportSVG, structure, LayersPanel, PagesPanel, Presenter, PropertiesPanel, Toolbar } from '../../../../editor/src/index.js';
import { componentKey, type SimpleNode, type CanvasComment, type CanvasOp, type ComponentEntry, type ComponentSource, type PreviewFrame } from '../../shared/protocol';
import { api } from '../api';
import { externalPaste } from './paste';
import { buildNodes, canvasState, freeSpot, placeAt, selectionContext, storyIds, applySimple } from './convert';

export interface CanvasHost {
  editor: Editor;
  stage: HTMLDivElement;
  layersEl: HTMLDivElement;
  pagesEl: HTMLDivElement;
  assetsEl: HTMLDivElement;
  propsEl: HTMLDivElement;
  presenter: Presenter;
  /** The Code switch in the dock reads this. */
  devMode: boolean;
  /** Loads the canvas saved for the open project (or Designer's own folder). */
  load(): Promise<void>;
  /** Finish saving the current canvas before switching projects. */
  flush(): Promise<void>;
  canSync(): boolean;
  apply(op: CanvasOp): Promise<unknown>;
  /** Puts one live component on the canvas: next to the selection, at a point (a drop), or in a free spot. */
  placeComponent(project: string, component: ComponentEntry, nextToSelection?: boolean, at?: { x: number; y: number }): Promise<string>;
  /**
   * Lays the repo's components out on a "Components" page, grouped like the source, each one live. `ids` covers
   * the chosen components already on the page too, so a render check sees all of them; `placed` counts new ones.
   */
  placeComponents(project: string, components: ComponentEntry[], opts?: { storybook?: boolean; group?: string }): Promise<{ page: string; placed: number; ids: string[]; viaStorybook: number }>;
  /** Set by the app: what the Alt Mod E shortcut and the "Edit as design" menu item do. */
  onEditAsDesign?: (id: string) => void;
  /** Turns what a live component rendered into editable layers next to it, linked to its code. Returns the new frame. */
  editAsDesign(id: string): Promise<{ id: string; layers: number; truncated: boolean }>;
  /** Waits until each live layer rendered or failed (or the time is up), for the import check. */
  checkRenders(ids: string[], timeoutMs?: number): Promise<{ ok: string[]; failed: { id: string; name: string; error: string }[] }>;
  /** A live layer that failed in Storybook renders through the relay instead. */
  useRelay(id: string): boolean;
  /** A copy of a live component next to it, keeping its props, to try another state. */
  addVariant(id: string): string | undefined;
  reconnectComponents(): void;
  placeStory(storyId: string, opts?: { nextToSelection?: boolean; title?: string; file?: string; args?: Record<string, unknown> }): Promise<string>;
  showPage(url: string, name?: string): Promise<string>;
  state(): ReturnType<typeof canvasState>;
  /** Renders a story out of sight and resolves with the styles its probe reports. */
  measureStory(storyId: string, timeoutMs?: number): Promise<Record<string, string>>;
  /** Reloads every live component and page frame, so they show code that just changed. */
  reloadLive(): void;
  context(): ReturnType<typeof selectionContext>;
  /** Comments as the canvas has them now. */
  comments(): CanvasComment[];
  /** Takes comments saved elsewhere (a teammate's, after Get latest, or Claude's replies). */
  setComments(list: CanvasComment[]): void;
  /** Every top-level frame drawn for a shareable preview. */
  previewFrames(): PreviewFrame[];
  /** The design file on the canvas (its id and name), once loaded. */
  file?: { id: string; name: string };
}

let host: CanvasHost | undefined;

export function canvasHost(onAskAI: (anchor?: unknown, text?: string) => void): CanvasHost {
  if (host) return host;
  const stage = document.createElement('div');
  stage.className = 'canvas-stage';
  const root = document.createElement('div');
  root.className = 'canvas-root';
  const toolbarEl = document.createElement('div');
  stage.append(root, toolbarEl);
  const editor = new Editor(root);
  const store = editor.store;
  const layersEl = document.createElement('div');
  layersEl.className = 'layers-host';
  const propsEl = document.createElement('div');
  propsEl.className = 'props-host';
  const layers = new LayersPanel(editor, layersEl);
  const pagesEl = document.createElement('div');
  new PagesPanel(editor, pagesEl);
  const assetsEl = document.createElement('div');
  assetsEl.className = 'assets-host';
  new AssetsPanel(editor, assetsEl);
  new PropertiesPanel(editor, propsEl, { layers, tabs: ['design', 'prototype'] });
  new Toolbar(editor, toolbarEl, { onAskAI, devMode: () => !!host?.devMode });
  const presenter = new Presenter(editor);
  bindShortcuts(editor, { layers, onAskAI, onEditAsDesign: (id) => host?.onEditAsDesign?.(id) });
  // Layers copied in Figma, and SVG markup, paste in as canvas layers.
  editor.pasteHandlers.push(externalPaste(editor));

  // Save the canvas next to the project (in .designer/canvas.json), so it travels with the repo.
  // Comments are saved on their own, one file per thread, as soon as they change.
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  let loading = false;
  let loadId = 0;
  let savedComments = '[]';
  let saving = Promise.resolve<unknown>(undefined);
  let savingComments = Promise.resolve<unknown>(undefined);
  let commentsScheduled = '[]';
  const saveComments = () => {
    const next = JSON.stringify(store.doc.comments ?? []);
    if (next === commentsScheduled) return;
    commentsScheduled = next;
    savingComments = savingComments.catch(() => undefined).then(async () => {
      if (next !== savedComments) {
        await api('/api/comments', { comments: JSON.parse(next) });
        savedComments = next;
      }
    }).catch((error) => {
      if (commentsScheduled === next) commentsScheduled = savedComments;
      throw error;
    });
    void savingComments.catch(() => undefined);
  };
  // The home screen's card for this file: the page as it looks, redrawn at most every few seconds.
  let thumbAt = 0;
  const thumbnail = () => {
    if (Date.now() - thumbAt < 4000 || !store.doc.root.length) return undefined;
    thumbAt = Date.now();
    try {
      const svg = exportSVG(store, store.doc.root);
      return svg && svg.length < 600_000 ? svg : undefined;
    } catch {
      return undefined;
    }
  };
  const saveCanvas = async () => {
    clearTimeout(saveTimer);
    saveTimer = undefined;
    const data = structuredClone({ version: 1, doc: store.doc, assets: store.assets });
    const thumb = thumbnail();
    saving = saving.catch(() => undefined).then(() => api('/api/canvas', { data, ...(thumb ? { thumb } : {}) }));
    await saving;
  };
  store.on((ch) => {
    if (!ch.has('commit') || loading) return;
    saveComments();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => void saveCanvas().catch(() => undefined), 600);
  });

  const storySrc = async (ids: Iterable<string>) => {
    const out: Record<string, string> = {};
    for (const id of ids) out[id] = (await api<{ src: string }>(`/api/story-src?id=${encodeURIComponent(id)}`)).src;
    return out;
  };

  let canvasProject: string | undefined;
  const sourceUrl = (project: string, source: ComponentSource, rebuild = false) =>
    api<{ src: string }>('/api/components/preview', { project, ...source, rebuild });

  const reconnectComponents = (rebuild = false) => {
    const project = canvasProject;
    if (!project) return;
    const generation = loadId;
    const sources = new Map<string, { source: ComponentSource; ids: string[] }>();
    for (const id of store.allIds()) {
      const code = store.get(id)?.code;
      if (!code?.source || (!rebuild && code.src)) continue;
      const key = componentKey(code.source);
      if (!sources.has(key)) sources.set(key, { source: code.source, ids: [] });
      sources.get(key)!.ids.push(id);
    }
    void (async () => {
      for (const { source, ids } of sources.values()) {
        if (generation !== loadId) return;
        try {
          const { src } = await sourceUrl(project, source, rebuild);
          if (generation !== loadId) return;
          for (const id of ids) {
            const node = store.get(id);
            if (!node?.code?.source || componentKey(node.code.source) !== componentKey(source)) continue;
            const frame = editor.code.frames.get(id);
            const info = editor.code.info.get(id);
            if (info?.error) info.error = null;
            if (node.code.src === src && !rebuild) continue;
            if (node.code.src === src && frame) frame.iframe.src = src;
            node.code.src = src;
          }
          store.emit('doc');
        } catch (e) {
          // A deleted or unbuildable source stays on the canvas as a linked placeholder, marked as failed so the
          // render check and the error note see it straight away.
          if (generation !== loadId) return;
          for (const id of ids) editor.code.info.set(id, { ...editor.code.info.get(id), error: (e as Error).message });
          store.emit('code');
        }
      }
    })();
  };

  const focusOn = (ids: string[]) => {
    store.select(ids);
    const b = store.selectionBox(ids);
    if (!b) return;
    const v = editor.viewRect();
    // Only move the camera when the new layers are out of sight.
    if (b.x < v.x || b.y < v.y || b.x + b.w > v.x + v.w || b.y + b.h > v.y + v.h) editor.zoomToBox(b, { max: Math.max(store.view.zoom, 0.25) });
  };

  host = {
    editor,
    stage,
    layersEl,
    pagesEl,
    assetsEl,
    propsEl,
    presenter,
    devMode: false,
    async flush() {
      if (loading) throw new Error('Wait for the canvas to open.');
      store.flush();
      saveComments();
      await Promise.all([saveTimer ? saveCanvas() : saving, savingComments]);
    },
    canSync: () => !loading && !store.pending && !store.editingText,
    async load() {
      clearTimeout(saveTimer);
      saveTimer = undefined;
      loading = true;
      const id = ++loadId;
      try {
        const r = await api<{ project?: string; file?: { id: string; name: string }; data: { doc?: { comments?: unknown[] }; assets?: Record<string, string> } | null; comments?: CanvasComment[]; author?: string }>('/api/canvas').catch(() => ({ data: null, comments: [] as CanvasComment[], author: undefined, project: undefined, file: undefined }));
        if (id !== loadId) return;
        canvasProject = r.project;
        host!.file = r.file;
        thumbAt = 0;
        const data = r.data;
        if (data && data.doc) store.load(data.doc, data.assets ?? {});
        else store.load(emptyDoc(), {});
        store.doc.comments = r.comments ?? [];
        savedComments = commentsScheduled = JSON.stringify(store.doc.comments);
        if (r.author) editor.comments.author = r.author;
        store.view.x = 0;
        store.view.y = 0;
        store.view.zoom = 1;
        // Live renders get fresh addresses each run; drop stale ones until they're shown again.
        for (const id of store.allIds()) {
          const n = store.get(id);
          if (n?.type === 'code' && n.code) n.code.src = null;
        }
        store.emit('doc');
        reconnectComponents();
        requestAnimationFrame(() => (store.doc.root.length ? editor.zoomToFit() : undefined));
      } finally {
        if (id === loadId) loading = false;
      }
    },
    async apply(op) {
      switch (op.kind) {
        case 'add-nodes': {
          const srcs = await storySrc(storyIds(op.nodes)).catch(() => ({}));
          const hasPos = op.nodes.some((n) => n.x !== undefined || n.y !== undefined);
          const ids = store.transact(() => {
            const made = buildNodes(store, op.nodes, srcs);
            if (op.nextToSelection || !hasPos || op.atFreeSpot) {
              const spot = freeSpot(store, !!op.nextToSelection);
              placeAt(store, made, spot.x, spot.y);
            }
            return made;
          });
          if (op.select !== false) focusOn(ids);
          return { added: ids };
        }
        case 'update-nodes': {
          const missing: string[] = [];
          store.transact(() => {
            for (const u of op.updates) {
              const n = store.get(u.id);
              if (!n) {
                missing.push(u.id);
                continue;
              }
              applySimple(store, n, u);
              if (u.x !== undefined || u.y !== undefined) {
                const p = n.parent ? store.get(n.parent) : null;
                const tx = (p ? p.x : 0) + (u.x ?? n.x - (p ? p.x : 0));
                const ty = (p ? p.y : 0) + (u.y ?? n.y - (p ? p.y : 0));
                store.moveBy(n.id, tx - n.x, ty - n.y);
              }
            }
          });
          return { updated: op.updates.length - missing.length, missing };
        }
        case 'show-source-component':
          for (let i = 0; loading && i < 50; i++) await new Promise((done) => setTimeout(done, 100));
          return { id: await host!.placeComponent(op.project, op.component, op.nextToSelection) };
        case 'show-component':
          return { id: await host!.placeStory(op.storyId, { nextToSelection: op.nextToSelection, title: op.title, file: op.file, args: op.args }) };
        case 'show-page':
          return { id: await host!.showPage(op.url, op.name) };
        case 'select':
          focusOn(op.ids);
          return { selected: op.ids };
      }
    },
    async placeComponent(project, component, nextToSelection = false, at) {
      if (loading || canvasProject !== project) throw new Error('Wait for the project canvas to open.');
      const generation = loadId;
      const source = { file: component.file, exportName: component.exportName };
      const { src } = await sourceUrl(project, source, true);
      if (generation !== loadId) throw new Error('The active canvas changed.');
      const id = store.transact(() => {
        // A click shows the one already on the canvas; a drop always adds another where it landed.
        const existing = !nextToSelection && !at && store.allIds().map((id) => store.get(id)!).find((node) =>
          node.code?.source && componentKey(node.code.source) === componentKey(source));
        if (existing && existing.code) {
          // A fresh render reports fresh errors.
          editor.code.info.delete(existing.id);
          const frame = editor.code.frames.get(existing.id);
          if (existing.code.src === src && frame) frame.iframe.src = src;
          existing.code.src = src;
          return existing.id;
        }
        const spot = at ? { x: Math.round(at.x), y: Math.round(at.y) } : freeSpot(store, nextToSelection || store.selection.length > 0);
        const node = store.create('code', { x: spot.x, y: spot.y, name: component.name });
        node.code = { kind: 'component', src, title: component.name, hug: true, args: {}, source, file: source.file };
        return node.id;
      });
      focusOn([id]);
      return id;
    },
    async placeComponents(project, components, opts = {}) {
      if (loading || canvasProject !== project) throw new Error('Wait for the project canvas to open.');
      const PAGE = 'Components';
      const existing = (structure.pages(store) as { id: string; name: string }[]).find((p) => p.name === PAGE);
      const page = existing ? existing.id : structure.addPage(store, PAGE) as string;
      if (existing) structure.switchPage(store, page);
      // Live layers from Storybook keep their relay source aside, so both count as "already here".
      const onPage = new Map<string, string>();
      for (const id of store.doc.root as string[]) {
        const code = store.get(id)?.code;
        const source = code?.source ?? code?.relaySource;
        if (source && !onPage.has(componentKey(source))) onPage.set(componentKey(source), id);
      }
      const already: string[] = [];
      const groups = new Map<string, ComponentEntry[]>();
      for (const c of components) {
        const here = onPage.get(componentKey(c));
        if (here) {
          already.push(here);
          continue;
        }
        const g = opts.group || c.group || 'Components';
        if (!groups.has(g)) groups.set(g, []);
        groups.get(g)!.push(c);
      }
      // Components with a story render through the repo's Storybook when it runs; the rest (and any story that
      // can't load) through the relay.
      const storySrcs: Record<string, string> = {};
      if (opts.storybook) {
        const wanted = [...groups.values()].flat().map((c) => c.storyIds?.[0]).filter((id): id is string => !!id);
        for (const sid of wanted) {
          try {
            storySrcs[sid] = (await storySrc([sid]))[sid];
          } catch {
            // This one renders through the relay.
          }
        }
      }
      let viaStorybook = 0;
      const COLS = 4, CELL_W = 360, CELL_H = 200;
      const box = store.selectionBox(store.doc.root);
      let y = box ? box.y + box.h + 160 : 0;
      const ids: string[] = [];
      store.transact(() => {
        for (const [group, list] of [...groups].sort(([a], [b]) => a.localeCompare(b))) {
          const title = store.create('text', { x: 0, y, name: group });
          title.text = { ...title.text, content: group, fontSize: 28, fontWeight: 600 };
          title.fills = [{ type: 'solid', color: '#111111', opacity: 1, visible: true }];
          y += 64;
          list.forEach((component, i) => {
            const node = store.create('code', { x: (i % COLS) * CELL_W, y: y + Math.floor(i / COLS) * CELL_H, name: component.name });
            const source = { file: component.file, exportName: component.exportName };
            const sid = component.storyIds?.[0];
            if (sid && storySrcs[sid]) {
              viaStorybook++;
              node.code = { kind: 'component', src: storySrcs[sid], storyId: sid, title: component.name, hug: true, args: {}, file: source.file, relaySource: source };
            } else node.code = { kind: 'component', src: null, title: component.name, hug: true, args: {}, source, file: source.file };
            ids.push(node.id);
          });
          y += Math.ceil(list.length / COLS) * CELL_H + 80;
        }
      });
      reconnectComponents();
      requestAnimationFrame(() => (store.doc.root.length ? editor.zoomToFit() : undefined));
      // Once the live renders report their sizes, pack each row tightly (unless the designer moved them meanwhile).
      const placedAt = new Map(ids.map((id) => [id, { x: store.get(id)!.x, y: store.get(id)!.y }]));
      setTimeout(() => {
        if ((store.doc as { pageId?: string }).pageId !== page) return;
        const rows = new Map<number, string[]>();
        for (const [id, at] of placedAt) {
          const n = store.get(id);
          if (!n || n.x !== at.x || n.y !== at.y) continue;
          if (!rows.has(at.y)) rows.set(at.y, []);
          rows.get(at.y)!.push(id);
        }
        store.transact(() => {
          for (const row of rows.values()) {
            let x = 0;
            for (const id of row.sort((a, b) => placedAt.get(a)!.x - placedAt.get(b)!.x)) {
              const n = store.get(id)!;
              n.x = x;
              x += Math.max(n.w, 40) + 64;
            }
          }
        });
        editor.zoomToFit();
      }, 2500);
      const viaStorybookBefore = already.filter((id) => store.get(id)?.code?.storyId).length;
      return { page, placed: ids.length, ids: [...already, ...ids], viaStorybook: viaStorybook + viaStorybookBefore };
    },
    async editAsDesign(id) {
      const n = store.get(id);
      if (!n || n.type !== 'code' || !n.code) throw new Error('Select a live component first.');
      const shot = await editor.code.snapshot(id);
      const code = n.code;
      const source = code.source ?? code.relaySource;
      const link = { file: source?.file ?? code.file, exportName: source?.exportName, storyId: code.storyId };
      const title = (code.title || n.name).split(' / ')[0];
      let count = 0;
      const tally = (list: SimpleNode[]) => list.forEach((c) => { count++; if (c.children) tally(c.children); });
      tally(shot.nodes);
      const frame: SimpleNode = { type: 'frame', name: `${title} (design)`, x: n.x, y: n.y + n.h + 60, w: Math.max(1, shot.w), h: Math.max(1, shot.h), fill: 'transparent', codeLink: link, children: shot.nodes };
      const [newId] = store.transact(() => buildNodes(store, [frame], {}, n.parent));
      focusOn([newId]);
      return { id: newId, layers: count, truncated: !!shot.truncated };
    },
    async checkRenders(ids, timeoutMs = 45000) {
      const deadline = Date.now() + timeoutMs;
      const status = () => {
        const ok: string[] = [], failed: { id: string; name: string; error: string }[] = [], waiting: string[] = [];
        for (const id of ids) {
          const n = store.get(id);
          if (!n) continue;
          const info = editor.code.info.get(id);
          if (info?.error) failed.push({ id, name: n.name, error: String(info.error) });
          else if (info?.argTypes || (n.code?.src && info?.measured && info.measured.w > 0)) ok.push(id);
          else waiting.push(id);
        }
        return { ok, failed, waiting };
      };
      for (;;) {
        const s = status();
        if (!s.waiting.length || Date.now() > deadline) {
          for (const id of s.waiting) s.failed.push({ id, name: store.get(id)!.name, error: store.get(id)?.code?.src ? 'It did not finish loading.' : 'Its preview could not be built.' });
          return { ok: s.ok, failed: s.failed };
        }
        await new Promise((r) => setTimeout(r, 400));
      }
    },
    useRelay(id) {
      const n = store.get(id);
      const relay = n?.code?.relaySource;
      if (!n?.code || !relay) return false;
      store.transact(() => {
        n.code = { ...n.code!, storyId: undefined, src: null, source: relay, file: relay.file, relaySource: undefined };
      });
      editor.code.info.delete(id);
      reconnectComponents();
      return true;
    },
    addVariant(id) {
      const n = store.get(id);
      if (!n || n.type !== 'code' || !n.code) return undefined;
      const code = n.code;
      const copy = store.transact(() => {
        // Make room: layers to the right on the same row shift over.
        const siblings = n.parent ? store.get(n.parent)?.children ?? [] : store.doc.root;
        for (const id of siblings) {
          const o = store.get(id);
          if (!o || o.id === n.id || o.x < n.x + n.w || o.y >= n.y + n.h || o.y + o.h <= n.y) continue;
          o.x += n.w + 40;
        }
        const c = store.create('code', { x: n.x + n.w + 40, y: n.y, name: `${n.name} / Variant` }, n.parent);
        c.code = structuredClone({ ...code, args: { ...code.args } });
        return c.id;
      });
      store.select([copy]);
      return copy;
    },
    reconnectComponents,
    async placeStory(storyId, opts = {}) {
      const src = (await storySrc([storyId]))[storyId];
      const id = store.transact(() => {
        const spot = freeSpot(store, opts.nextToSelection ?? store.selection.length > 0);
        const n = store.create('code', { x: spot.x, y: spot.y, name: opts.title ?? storyId });
        n.code = { kind: 'component', src, title: opts.title ?? storyId, hug: true, args: opts.args ?? {}, storyId, file: opts.file };
        return n.id;
      });
      focusOn([id]);
      return id;
    },
    async showPage(url, name) {
      const { src } = await api<{ src: string }>(`/api/preview?url=${encodeURIComponent(url)}`);
      const address = new URL(url).href;
      const existing = store.allIds().map((id) => store.get(id)!).find((n) => n.type === 'code' && n.code?.kind === 'page' && n.code.url && n.code.url === address);
      if (existing?.code) {
        existing.code.src = src;
        store.emit('doc');
        return existing.id;
      }
      const id = store.transact(() => {
        const spot = freeSpot(store, false);
        const n = store.create('code', { x: spot.x, y: spot.y, w: 1280, h: 800, name: name ?? `App · ${new URL(url).pathname}` });
        n.code = { kind: 'page', src, url: address, title: n.name, hug: false, args: {} };
        return n.id;
      });
      focusOn([id]);
      return id;
    },
    comments: () => (store.doc.comments ?? []) as CanvasComment[],
    setComments(list) {
      const next = JSON.stringify(list);
      if (next === JSON.stringify(store.doc.comments ?? [])) return;
      savedComments = commentsScheduled = next;
      store.doc.comments = list;
      if (editor.comments.openId && !list.some((c) => c.id === editor.comments.openId)) editor.comments.close();
      editor.comments.render();
      store.emit('comments');
    },
    previewFrames() {
      const tops = store.doc.root.map((id) => store.get(id)!).filter((n) => n && n.visible !== false && ['frame', 'code', 'group', 'component', 'instance'].includes(n.type));
      const comments = (store.doc.comments ?? []) as CanvasComment[];
      const inside = (id: string, top: string): boolean => {
        for (let n = store.get(id); n; n = n.parent ? store.get(n.parent) : undefined) if (n.id === top) return true;
        return false;
      };
      return tops.map((n) => {
        const box = store.worldBox(n.id);
        const components: PreviewFrame['components'] = [];
        const walk = (id: string) => {
          const c = store.get(id);
          if (!c) return;
          if (c.type === 'code' && c.code?.kind === 'component') components.push({ name: c.code.title || c.name, storyId: c.code.storyId, file: c.code.file });
          else if (c.codeLink && (c.codeLink.storyId || c.codeLink.file)) components.push({ name: c.name, storyId: c.codeLink.storyId, file: c.codeLink.file });
          for (const k of c.children ?? []) walk(k);
        };
        walk(n.id);
        const pins = comments
          .map((c) => ({ c, a: editor.comments.anchor(c) }))
          .filter(({ c, a }) => (c.nodeId && store.get(c.nodeId) ? inside(c.nodeId, n.id) : a.x >= box.x && a.y >= box.y && a.x <= box.x + box.w && a.y <= box.y + box.h))
          .map(({ c, a }) => ({ id: c.id, x: Math.round(a.x - box.x), y: Math.round(a.y - box.y) }));
        return { id: n.id, name: n.name, w: box.w, h: box.h, svg: exportSVG(store, [n.id]), css: cssFor(store, n), components, pins };
      });
    },
    state: () => canvasState(store),
    async measureStory(storyId, timeoutMs = 20000) {
      const { src } = await api<{ src: string }>(`/api/story-src?id=${encodeURIComponent(storyId)}&start=false`);
      return new Promise<Record<string, string>>((resolve, reject) => {
        const f = document.createElement('iframe');
        f.setAttribute('aria-hidden', 'true');
        f.tabIndex = -1;
        f.style.cssText = 'position:fixed;left:-10000px;top:0;width:1024px;height:768px;visibility:hidden;pointer-events:none;border:0';
        let settle: ReturnType<typeof setTimeout> | undefined;
        let last: Record<string, string> | undefined;
        const end = (err?: Error) => {
          clearTimeout(settle);
          clearTimeout(timer);
          window.removeEventListener('message', onMsg);
          f.remove();
          if (last && !err) resolve(last);
          else reject(err ?? new Error('The component did not render.'));
        };
        const onMsg = (e: MessageEvent) => {
          const d = e.data as { source?: string; type?: string; styles?: Record<string, string>; message?: string };
          if (e.source !== f.contentWindow || d?.source !== 'designer-probe') return;
          if (d.type === 'styles' && d.styles) {
            last = d.styles;
            // Wait for it to stop changing (fonts, late renders).
            clearTimeout(settle);
            settle = setTimeout(() => end(), 500);
          } else if (d.type === 'error') end(new Error(d.message ?? 'The component failed to render.'));
        };
        const timer = setTimeout(() => end(last ? undefined : new Error('The component took too long to render.')), timeoutMs);
        window.addEventListener('message', onMsg);
        f.src = src;
        document.body.append(f);
      });
    },
    reloadLive() {
      reconnectComponents(true);
      for (const [id, fr] of editor.code.frames) {
        const n = store.get(id);
        if (n?.type === 'code' && n.code?.src && !n.code.source) fr.iframe.src = n.code.src;
      }
    },
    context: () => selectionContext(store),
  };
  return host;
}

/** Live renders saved in the canvas get their address again once Storybook or the app is running. */
export async function reconnectLive(h: CanvasHost, running: { storybook?: string | null; app?: string | null }) {
  const store = h.editor.store;
  for (const id of store.allIds()) {
    const n = store.get(id);
    if (n?.type !== 'code' || !n.code || n.code.src) continue;
    try {
      if (n.code.kind === 'component' && n.code.storyId && running.storybook) n.code.src = (await api<{ src: string }>(`/api/story-src?id=${encodeURIComponent(n.code.storyId)}`)).src;
      if (n.code.kind === 'page' && n.code.url && running.app && new URL(n.code.url).origin === new URL(running.app).origin) n.code.src = (await api<{ src: string }>(`/api/preview?url=${encodeURIComponent(n.code.url)}`)).src;
    } catch {
      // Leave it as a placeholder; it reconnects next time the server runs.
    }
  }
  store.emit('doc');
}
