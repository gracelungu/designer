// Figma document features beyond plain shapes: pages, components (main, instance, variants),
// boolean operations, masks, layout guides and prototype links. Each exported command is one undo step.
//
// Components are frames with a `component` marker, so they keep every frame behaviour (auto layout,
// clipping, fills):
//   main:     { kind: 'main' }
//   set:      { kind: 'set' }                      a frame holding variants (mains named "Prop=Value, …")
//   instance: { kind: 'instance', main: <id> }     its descendants carry `src` (the main's node id)
// An instance follows its main except for properties the user changed on the instance (overrides).
// `_base` remembers what the main looked like at the last sync, so a value that differs from it is an override.

import * as G from './geometry.js';
import { createNode, uid, solid } from './model.js';

const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const paintOrder = (store, ids) => {
  const order = store.allIds();
  return ids.slice().sort((a, b) => order.indexOf(a) - order.indexOf(b));
};

// ---------------------------------------------------------------- pages

export function ensurePages(doc) {
  if (!doc.page) doc.page = { name: 'Page 1', background: '#F5F5F5' };
  if (!doc.pages || !doc.pages.length) {
    doc.pages = [{ id: 'pg-' + uid(), name: doc.page.name || 'Page 1' }];
    doc.pageId = doc.pages[0].id;
  }
  if (!doc.pages.some((p) => p.id === doc.pageId)) doc.pageId = doc.pages[0].id;
  if (!doc.page.guides) doc.page.guides = [];
  return doc;
}

export function pages(store) {
  const doc = ensurePages(store.doc);
  return doc.pages.map((p) => (p.id === doc.pageId ? { ...p, name: doc.page.name, current: true } : { ...p, current: false }));
}

function stash(store) {
  const doc = store.doc;
  const cur = doc.pages.find((p) => p.id === doc.pageId);
  Object.assign(cur, { name: doc.page.name, background: doc.page.background, guides: doc.page.guides, flowStart: doc.page.flowStart, root: doc.root, view: { ...store.view } });
}
function unstash(store, page) {
  const doc = store.doc;
  doc.pageId = page.id;
  doc.root = page.root || [];
  doc.page = { name: page.name, background: page.background || '#F5F5F5', guides: page.guides || [], flowStart: page.flowStart };
  delete page.root;
  store.selection = [];
  if (page.view) Object.assign(store.view, page.view);
}

export function switchPage(store, id) {
  ensurePages(store.doc);
  if (id === store.doc.pageId) return;
  const page = store.doc.pages.find((p) => p.id === id);
  if (!page) return;
  if (store.editingText) store.editingText = null;
  store.transact(() => { stash(store); unstash(store, page); });
  store.emit('selection'); store.emit('view'); store.emit('page');
}

export function addPage(store, name) {
  ensurePages(store.doc);
  const n = name || `Page ${store.doc.pages.length + 1}`;
  const page = { id: 'pg-' + uid(), name: n, background: '#F5F5F5', root: [], guides: [] };
  store.transact(() => {
    stash(store);
    store.doc.pages.push(page);
    unstash(store, page);
    store.view.x = 0; store.view.y = 0; store.view.zoom = 1;
  });
  store.emit('selection'); store.emit('view'); store.emit('page');
  return page.id;
}

export function renamePage(store, id, name) {
  ensurePages(store.doc);
  if (!name) return;
  store.transact(() => {
    const p = store.doc.pages.find((q) => q.id === id);
    if (p) p.name = name;
    if (id === store.doc.pageId) store.doc.page.name = name;
  });
  store.emit('page');
}

export function deletePage(store, id) {
  ensurePages(store.doc);
  const list = store.doc.pages;
  if (list.length < 2) return;
  store.transact(() => {
    if (id === store.doc.pageId) {
      const next = list.find((p) => p.id !== id);
      stash(store);
      unstash(store, next);
    }
    const page = list.find((p) => p.id === id);
    for (const rid of page.root || []) { for (const d of store.descendants(rid)) delete store.doc.nodes[d]; delete store.doc.nodes[rid]; }
    list.splice(list.indexOf(page), 1);
  });
  store.emit('selection'); store.emit('view'); store.emit('page');
}

export function duplicatePage(store, id) {
  ensurePages(store.doc);
  const src = store.doc.pages.find((p) => p.id === id);
  if (!src) return;
  const roots = id === store.doc.pageId ? store.doc.root : src.root || [];
  const list = roots.flatMap((r) => store.cloneSubtree(r));
  const newId = addPage(store, `${id === store.doc.pageId ? store.doc.page.name : src.name} copy`);
  store.transact(() => { store.insertClones(list, null); });
  return newId;
}

/** Which page holds a node (for "Go to main component" across pages). */
export function pageOf(store, id) {
  ensurePages(store.doc);
  let n = store.get(id);
  while (n && n.parent) n = store.get(n.parent);
  if (!n) return null;
  if (store.doc.root.includes(n.id)) return store.doc.pageId;
  const p = store.doc.pages.find((q) => (q.root || []).includes(n.id));
  return p ? p.id : null;
}

// ---------------------------------------------------------------- components

export const isMain = (n) => !!n && n.component?.kind === 'main';
export const isSet = (n) => !!n && n.component?.kind === 'set';
export const isInstance = (n) => !!n && n.component?.kind === 'instance';

export const COMPONENT = '#9747FF';

/** Wraps the selection in a component, or turns each selected frame into one (Figma's Create component). */
export function createComponent(store) {
  const sel = paintOrder(store, store.selection).map((id) => store.get(id)).filter(Boolean);
  if (!sel.length) return [];
  const made = [];
  store.transact(() => {
    const convertible = sel.every((n) => n.type === 'frame' && !n.component);
    if (convertible) {
      for (const n of sel) { n.component = { kind: 'main' }; if (/^Frame \d+$/.test(n.name)) n.name = nextComponentName(store); made.push(n.id); }
    } else {
      const top = sel[sel.length - 1];
      const parentId = top.parent;
      const idx = store.indexInParent(top.id);
      const box = store.selectionBox(sel.map((n) => n.id));
      const inv = G.invert(store.spaceMatrix(parentId));
      const p = G.apply(inv, { x: box.x, y: box.y });
      const c = createNode('frame', { fills: [], clip: false, x: Math.round(p.x), y: Math.round(p.y), w: Math.round(box.w), h: Math.round(box.h) });
      c.component = { kind: 'main' };
      c.name = sel.length === 1 ? sel[0].name : nextComponentName(store);
      store.insert(c, parentId, idx + 1);
      for (const n of sel) store.reparent(n.id, c.id);
      made.push(c.id);
    }
    store.selection = made;
  });
  store.emit('selection');
  return made;
}

function nextComponentName(store) {
  let max = 0;
  for (const id in store.doc.nodes) { const m = /^Component (\d+)$/.exec(store.doc.nodes[id].name); if (m) max = Math.max(max, +m[1]); }
  return `Component ${max + 1}`;
}

/** All main components in the file (every page), for the Assets panel. */
export function localComponents(store) {
  const out = [];
  for (const id in store.doc.nodes) {
    const n = store.doc.nodes[id];
    if (isMain(n) && !isSet(store.get(n.parent))) out.push({ id, name: n.name, set: null });
    if (isSet(n)) out.push({ id: n.children.find((c) => isMain(store.get(c))) || id, name: n.name, set: id, variants: n.children.length });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

const SYNC_KEYS = ['fills', 'strokes', 'strokeWidth', 'strokeAlign', 'dashes', 'effects', 'opacity', 'visible', 'radius', 'radii', 'textStyle', 'textContent', 'name', 'pointCount', 'innerRatio', 'points', 'closed', 'strokeCap', 'clip', 'layout', 'blend', 'isMask', 'boolean', 'grids', 'code'];
const getKey = (n, k) => (k === 'textStyle' ? (n.text ? { ...n.text, content: undefined } : undefined) : k === 'textContent' ? n.text?.content : n[k]);
function setKey(n, k, v) {
  if (k === 'textStyle') { if (v) n.text = { ...clone(v), content: n.text?.content ?? '' }; return; }
  if (k === 'textContent') { if (n.text) n.text.content = v; return; }
  if (v === undefined) delete n[k]; else n[k] = clone(v);
}
const pick = (n) => { const o = {}; for (const k of SYNC_KEYS) o[k] = clone(getKey(n, k)); return o; };

function cloneForInstance(store, srcId, parentId, dx, dy) {
  const s = store.get(srcId);
  const n = clone(s);
  n.id = uid();
  n.parent = parentId;
  n.src = srcId;
  delete n.component;
  n.x += dx; n.y += dy;
  n._base = pick(s);
  store.doc.nodes[n.id] = n;
  if (s.children) n.children = s.children.map((c) => cloneForInstance(store, c, n.id, dx, dy).id);
  return n;
}

/** Places an instance of a main component. `at` is a world point for its top-left (default: beside the main). */
export function createInstance(store, mainId, { parentId = null, at = null, index = null } = {}) {
  const main = store.get(mainId);
  if (!isMain(main)) return null;
  let inst;
  store.transact(() => {
    const mb = store.worldBox(mainId);
    const target = at || { x: mb.x + mb.w + 40, y: mb.y };
    const local = G.apply(G.invert(store.spaceMatrix(parentId)), target);
    const dx = Math.round(local.x - main.x), dy = Math.round(local.y - main.y);
    inst = clone(main);
    inst.id = uid();
    inst.component = { kind: 'instance', main: mainId };
    inst.x = main.x + dx; inst.y = main.y + dy;
    inst._base = pick(main);
    inst.parent = null;
    inst.children = [];
    store.insert(inst, parentId, index);
    inst.children = main.children.map((c) => cloneForInstance(store, c, inst.id, dx, dy).id);
    inst.rotation = 0;
    store.selection = [inst.id];
  });
  store.emit('selection');
  return inst.id;
}

/** Brings every instance up to date with its main component, keeping overrides. Runs inside finalize. */
export function syncInstances(store) {
  const nodes = store.doc.nodes;
  let any = false;
  for (const id in nodes) {
    const n = nodes[id];
    if (!isInstance(n)) continue;
    any = true;
    const main = nodes[n.component.main];
    if (!main) continue;
    syncNode(n, main);
    // geometry: an instance follows its main's size until it is resized itself
    if (n._size && (Math.abs(n._size.w - n.w) > 0.01 || Math.abs(n._size.h - n.h) > 0.01)) n._resized = true;
    if (!n._resized && n.sizing?.h !== 'fill') n.w = main.w;
    if (!n._resized && n.sizing?.v !== 'fill') n.h = main.h;
    n._size = { w: n.w, h: n.h };
    const dx = n.x - main.x, dy = n.y - main.y;
    syncChildren(store, n, main, dx, dy);
  }
  return any;
}

function syncNode(n, m) {
  const base = n._base || {};
  for (const k of SYNC_KEYS) {
    if (k === 'name' && n.component) continue;
    const cur = getKey(n, k);
    if (same(cur, base[k]) && !same(cur, getKey(m, k))) setKey(n, k, getKey(m, k));
  }
  n._base = pick(m);
}

function syncChildren(store, inst, main, dx, dy) {
  const nodes = store.doc.nodes;
  const existing = new Map();
  for (const cid of inst.children || []) { const c = nodes[cid]; if (c && c.src) existing.set(c.src, c); }
  const next = [];
  for (const mid of main.children || []) {
    const m = nodes[mid];
    if (!m) continue;
    let c = existing.get(mid);
    if (c) {
      existing.delete(mid);
      syncNode(c, m);
      if (c._off && (Math.abs(c.x - dx - c._off.x) > 0.01 || Math.abs(c.y - dy - c._off.y) > 0.01)) c._moved = true;
      if (!c._moved && !inst._resized) { c.x = m.x + dx; c.y = m.y + dy; }
      c._off = { x: c.x - dx, y: c.y - dy };
      if (!c._moved && !inst._resized && !(c.type === 'text' && c.text?.autoResize !== 'fixed')) { c.w = m.w; c.h = m.h; }
      c.rotation = m.rotation; c.flipX = m.flipX; c.flipY = m.flipY;
      c.constraints = clone(m.constraints); c.sizing = clone(m.sizing); c.absolute = m.absolute;
      if (c.type !== m.type) { c.type = m.type; }
      if (m.children) { c.children = c.children || []; syncChildren(store, c, m, dx, dy); }
    } else {
      c = cloneForInstance(store, mid, inst.id, dx, dy);
    }
    next.push(c.id);
  }
  for (const gone of existing.values()) {
    for (const d of store.descendants(gone.id)) delete nodes[d];
    delete nodes[gone.id];
  }
  // keep instance-only layers out (Figma does not allow adding layers to instances)
  inst.children = next;
}

export function detachInstance(store) {
  const targets = store.selected().filter(isInstance);
  if (!targets.length) return;
  store.transact(() => {
    for (const t of targets) {
      delete t.component; delete t._base; delete t._resized; delete t._size;
      for (const d of store.descendants(t.id)) { const n = store.get(d); delete n.src; delete n._base; delete n._moved; delete n._off; }
      if (/^Component \d+$/.test(t.name)) t.name = store.nextName('frame');
    }
  });
  store.emit('selection');
}

export function resetInstance(store) {
  const targets = store.selected().filter(isInstance);
  if (!targets.length) return;
  store.transact(() => {
    for (const t of targets) {
      const all = [t.id, ...store.descendants(t.id)];
      for (const id of all) {
        const n = store.get(id);
        const m = store.get(id === t.id ? t.component.main : n.src);
        if (!m) continue;
        for (const k of SYNC_KEYS) if (!(k === 'name' && n.component)) setKey(n, k, getKey(m, k));
        n._base = pick(m);
        delete n._moved; delete n._off;
      }
      delete t._resized; delete t._size;
    }
  });
}

export function mainOf(store, id) {
  let n = store.get(id);
  while (n && !isInstance(n)) n = n.parent ? store.get(n.parent) : null;
  return n ? store.get(n.component.main) : null;
}

/** Puts main components side by side in a component set, naming them "Property 1=…" like Figma. */
export function combineAsVariants(store) {
  const sel = paintOrder(store, store.selection).map((id) => store.get(id)).filter(isMain);
  if (sel.length < 2) return null;
  let set;
  store.transact(() => {
    const top = sel[sel.length - 1];
    const parentId = top.parent;
    const idx = store.indexInParent(top.id);
    const box = store.selectionBox(sel.map((n) => n.id));
    const pad = 20;
    set = createNode('frame', {
      x: Math.round(box.x - pad), y: Math.round(box.y - pad), w: Math.round(box.w + pad * 2), h: Math.round(box.h + pad * 2),
      fills: [], strokes: [{ type: 'solid', color: COMPONENT, opacity: 1, visible: true }], dashes: '4 3', strokeAlign: 'inside', radius: 5, clip: false,
      layout: { mode: 'horizontal', gap: 20, padding: { t: pad, r: pad, b: pad, l: pad }, primary: 'start', counter: 'start' },
      sizing: { h: 'hug', v: 'hug' },
    });
    set.component = { kind: 'set' };
    const base = sel[0].name.split('=')[0].includes(',') ? sel[0].name : sel[0].name;
    set.name = sel.every((n) => n.name.includes('=')) ? nextComponentName(store) : base;
    store.insert(set, parentId, idx + 1);
    sel.forEach((n, i) => {
      store.reparent(n.id, set.id);
      if (!n.name.includes('=')) n.name = `Property 1=${i === 0 ? 'Default' : `Variant${i + 1}`}`;
    });
    store.selection = [set.id];
  });
  store.emit('selection');
  return set.id;
}

export function parseVariant(name) {
  const out = {};
  for (const part of String(name).split(',')) {
    const [k, v] = part.split('=');
    if (v !== undefined) out[k.trim()] = v.trim();
  }
  return out;
}

/** Variant properties of a set: { prop: [values] }. */
export function variantProps(store, setId) {
  const set = store.get(setId);
  const props = {};
  for (const c of set?.children || []) {
    for (const [k, v] of Object.entries(parseVariant(store.get(c)?.name))) {
      props[k] = props[k] || [];
      if (!props[k].includes(v)) props[k].push(v);
    }
  }
  return props;
}

/** Switches an instance to the variant that matches `prop=value`, keeping text overrides. */
export function setVariant(store, instId, prop, value) {
  const inst = store.get(instId);
  const main = store.get(inst?.component?.main);
  const set = main && store.get(main.parent);
  if (!isSet(set)) return;
  const want = { ...parseVariant(main.name), [prop]: value };
  const target = set.children.map((c) => store.get(c)).find((c) => same(Object.entries(parseVariant(c.name)).sort(), Object.entries(want).sort()))
    || set.children.map((c) => store.get(c)).find((c) => parseVariant(c.name)[prop] === value);
  if (!target || target.id === main.id) return;
  store.transact(() => {
    // map old sources to the new variant by layer name path, keep text overrides
    const texts = new Map();
    const path = (id, root) => { const out = []; let n = store.get(id); while (n && n.id !== root) { out.unshift(n.name); n = store.get(n.parent); } return out.join('/'); };
    for (const d of store.descendants(inst.id)) {
      const n = store.get(d);
      if (n.text && n._base && n.text.content !== n._base.textContent) texts.set(path(d, inst.id), n.text.content);
    }
    for (const d of store.descendants(inst.id)) delete store.doc.nodes[d];
    inst.children = [];
    inst.component.main = target.id;
    inst._base = pick(target);
    for (const k of SYNC_KEYS) if (k !== 'name') setKey(inst, k, getKey(target, k));
    inst.w = target.w; inst.h = target.h;
    const dx = inst.x - target.x, dy = inst.y - target.y;
    inst.children = target.children.map((c) => cloneForInstance(store, c, inst.id, dx, dy).id);
    for (const d of store.descendants(inst.id)) {
      const n = store.get(d);
      const t = texts.get(path(d, inst.id));
      if (n.text && t !== undefined) n.text.content = t;
    }
  });
  store.emit('selection');
}

// ---------------------------------------------------------------- boolean operations and masks

export const BOOLEAN_OPS = [
  { op: 'union', label: 'Union', key: 'Alt Shift U' },
  { op: 'subtract', label: 'Subtract', key: 'Alt Shift S' },
  { op: 'intersect', label: 'Intersect', key: 'Alt Shift I' },
  { op: 'exclude', label: 'Exclude', key: 'Alt Shift E' },
];
export const BOOLEAN_LABEL = { union: 'Union', subtract: 'Subtract', intersect: 'Intersect', exclude: 'Exclude' };

/** Combines the selection into a boolean group (non-destructive, like Figma). */
export function booleanOp(store, op) {
  const sel = store.selected();
  if (sel.length === 1 && sel[0].type === 'group' && sel[0].boolean) {
    store.transact(() => { sel[0].boolean = op; sel[0].name = BOOLEAN_LABEL[op]; });
    return sel[0].id;
  }
  const ids = paintOrder(store, store.selection);
  if (ids.length < 2) return null;
  const bottom = store.get(ids[0]);
  const top = ids[ids.length - 1];
  const parentId = store.get(top).parent;
  let g;
  store.transact(() => {
    const idx = store.indexInParent(top);
    g = createNode('group', { name: BOOLEAN_LABEL[op], boolean: op });
    g.fills = clone(bottom.fills && bottom.fills.length ? bottom.fills : [solid('#D9D9D9')]);
    g.strokes = clone(bottom.strokes || []);
    g.strokeWidth = bottom.strokeWidth;
    store.insert(g, parentId, idx + 1);
    for (const id of ids) store.reparent(id, g.id);
    store.selection = [g.id];
  });
  store.emit('selection');
  return g.id;
}

/** Groups the selection and uses its bottom layer as the mask (Figma's Use as mask). */
export function useAsMask(store) {
  const sel = store.selected();
  // toggling off: a selected mask layer stops being a mask
  if (sel.length === 1 && sel[0].isMask) {
    store.transact(() => { sel[0].isMask = false; });
    return;
  }
  const ids = paintOrder(store, store.selection);
  if (!ids.length) return;
  const top = ids[ids.length - 1];
  const parentId = store.get(top).parent;
  store.transact(() => {
    const idx = store.indexInParent(top);
    const g = createNode('group', { name: 'Mask group' });
    store.insert(g, parentId, idx + 1);
    for (const id of ids) store.reparent(id, g.id);
    store.get(ids[0]).isMask = true;
    store.selection = [g.id];
  });
  store.emit('selection');
}

// ---------------------------------------------------------------- layout guides

export function defaultGuide(kind = 'columns') {
  if (kind === 'grid') return { type: 'grid', size: 10, color: '#FF0000', opacity: 0.1, visible: true };
  if (kind === 'rows') return { type: 'rows', count: 5, align: 'stretch', gutter: 20, margin: 0, size: 60, offset: 0, color: '#FF0000', opacity: 0.1, visible: true };
  return { type: 'columns', count: 5, align: 'stretch', gutter: 20, margin: 0, size: 60, offset: 0, color: '#FF0000', opacity: 0.1, visible: true };
}

/** Bands for one column/row guide along a length: [{start, size}]. */
export function guideBands(g, length) {
  const count = Math.max(1, Math.round(g.count || 1));
  const gutter = g.gutter || 0;
  if (g.align === 'stretch') {
    const margin = g.margin || 0;
    const size = (length - margin * 2 - gutter * (count - 1)) / count;
    return Array.from({ length: count }, (_, i) => ({ start: margin + i * (size + gutter), size }));
  }
  const size = g.size || 60;
  const total = size * count + gutter * (count - 1);
  const offset = g.offset || 0;
  const start = g.align === 'center' ? (length - total) / 2 : g.align === 'end' ? length - total - offset : offset;
  return Array.from({ length: count }, (_, i) => ({ start: start + i * (size + gutter), size }));
}

// ---------------------------------------------------------------- prototype

export const TRANSITIONS = [['instant', 'Instant'], ['dissolve', 'Dissolve'], ['slide-left', 'Slide in'], ['push-left', 'Push'], ['smart', 'Smart animate']];

export function topFrameOf(store, id) {
  let n = store.get(id);
  while (n && n.parent) n = store.get(n.parent);
  return n && n.type === 'frame' ? n : null;
}

export function topFrames(store) {
  return store.doc.root.map((id) => store.get(id)).filter((n) => n && n.type === 'frame');
}
