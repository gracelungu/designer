// Figma sections added to the properties panel: selection actions, component and instance
// properties, layout guides, selection colours, gradients, export settings and the Prototype tab.
// Installed onto PropertiesPanel.prototype by properties.js.

import { h, showMenu, toast } from './dom.js';
import { ICONS } from './icons.js';
import * as F from '../core/figma.js';
import { solid } from '../core/model.js';
import { exportImage, saveBlob } from '../render/export.js';
import { gradientDef } from '../render/scene.js';
import { zoomMenu } from './menus.js';

const same = (vals) => vals.every((v) => JSON.stringify(v) === JSON.stringify(vals[0]));

export const figmaSections = {
  /** Tabs row: Design / Prototype (+ Inspect when the host wants it) and the zoom menu on the right. */
  tabsRow() {
    const tabs = (this.opts.tabs || ['design', 'prototype', 'inspect']).map((t) => h('button', {
      class: 'dz-tab' + (this.tab === t ? ' on' : ''),
      onclick: () => this.setTab(t),
    }, { design: 'Design', prototype: 'Prototype', inspect: 'Inspect' }[t]));
    const zoom = h('button', { class: 'dz-zoom-btn', title: 'Zoom and view options', 'aria-label': 'Zoom and view options' },
      h('span', { class: 'dz-zoom-val' }, `${Math.round(this.store.view.zoom * 100)}%`), h('span', { html: ICONS.chevron }));
    zoom.addEventListener('click', () => {
      const r = zoom.getBoundingClientRect();
      showMenu(zoomMenu(this.editor), r.right - 240, r.bottom + 4, { className: 'dz-menu-dark' });
    });
    this.zoomLabel = zoom.firstChild;
    return [...tabs, h('span', { class: 'dz-tabs-grow' }), zoom];
  },

  setTab(t) {
    this.tab = t;
    this.editor.setViewOption('prototype', t === 'prototype');
    this.renderTabs();
    this._sig = null;
    this.refresh(new Set(['doc']));
  },

  /** Right side of the selection header: create component, mask, boolean groups (multi-select). */
  headerActions(nodes) {
    const store = this.store;
    const out = [];
    const btn = (icon, title, fn) => h('button', { class: 'dz-icon-btn', title, 'aria-label': title, html: icon, onclick: fn });
    if (!nodes.some((n) => n.component)) out.push(btn(ICONS.component, 'Create component (⌥⌘K)', () => F.createComponent(store)));
    if (nodes.length > 1 && nodes.every(F.isMain)) out.push(btn(ICONS.componentSet, 'Combine as variants', () => F.combineAsVariants(store)));
    if (nodes.length > 1 || nodes[0]?.isMask) out.push(btn(ICONS.mask, nodes[0]?.isMask ? 'Remove mask' : 'Use as mask (⌃⌘M)', () => F.useAsMask(store)));
    if (nodes.length > 1 || nodes[0]?.boolean) {
      const cur = nodes.length === 1 ? nodes[0].boolean : null;
      const b = btn(ICONS[cur || 'union'], 'Boolean groups', () => {
        const r = b.getBoundingClientRect();
        showMenu(F.BOOLEAN_OPS.map((o) => ({ label: o.label, icon: ICONS[o.op], shortcut: o.key, checked: cur === o.op, action: () => F.booleanOp(store, o.op) })), r.left - 120, r.bottom + 4, { className: 'dz-menu-dark' });
      });
      out.push(b);
    }
    return out;
  },

  /** Instance: its main component, variant properties, detach and reset. Main: description and variants. */
  componentSection(nodes) {
    if (nodes.length !== 1) return null;
    const n = nodes[0];
    const store = this.store;
    if (F.isInstance(n)) {
      const main = store.get(n.component.main);
      const set = main && F.isSet(store.get(main.parent)) ? store.get(main.parent) : null;
      const rows = [];
      rows.push(h('button', { class: 'dz-comp-link', title: 'Go to main component', onclick: () => {
        const page = F.pageOf(store, main.id);
        if (page && page !== store.doc.pageId) F.switchPage(store, page);
        store.select([main.id]); this.editor.zoomToSelection();
      } }, h('span', { class: 'dz-comp-icon', html: ICONS.component }), h('span', {}, set ? set.name : main ? main.name : 'Missing main component')));
      if (set) {
        const props = F.variantProps(store, set.id);
        const cur = F.parseVariant(main.name);
        for (const [k, values] of Object.entries(props)) {
          rows.push(h('div', { class: 'dz-prop-row' }, h('span', { class: 'dz-prop-label' }, k),
            this.select(values.map((v) => ({ value: v, label: v })), { title: k, get: () => F.parseVariant(store.get(store.get(n.id).component.main)?.name)[k] ?? cur[k], set: (v) => setTimeout(() => F.setVariant(store, n.id, k, v)) })));
        }
      }
      return this.section('Instance', [
        h('button', { class: 'dz-icon-btn', title: 'Reset all changes', 'aria-label': 'Reset all changes', html: '↺', onclick: () => F.resetInstance(store) }),
        h('button', { class: 'dz-icon-btn', title: 'Detach instance (⌥⌘B)', 'aria-label': 'Detach instance', html: ICONS.unlink || '⤫', onclick: () => F.detachInstance(store) }),
      ], ...rows);
    }
    if (F.isMain(n)) {
      const set = F.isSet(store.get(n.parent)) ? store.get(n.parent) : null;
      const desc = h('textarea', { class: 'dz-textarea', placeholder: 'Add a description…', rows: '2' });
      desc.value = n.description || '';
      desc.addEventListener('keydown', (e) => e.stopPropagation());
      desc.addEventListener('change', () => store.transact(() => { n.description = desc.value; }));
      return this.section(set ? 'Variant' : 'Main component', [
        h('button', { class: 'dz-icon-btn', title: 'Create instance', 'aria-label': 'Create instance', html: ICONS.instance, onclick: () => F.createInstance(store, n.id) }),
      ], set ? h('div', { class: 'dz-muted dz-pad' }, n.name) : null, desc);
    }
    if (F.isSet(n)) {
      const props = F.variantProps(store, n.id);
      return this.section('Properties', [
        h('button', { class: 'dz-icon-btn', title: 'Add variant', 'aria-label': 'Add variant', html: ICONS.plus, onclick: () => {
          const last = store.get(n.children[n.children.length - 1]);
          if (!last) return;
          store.transact(() => {
            const [id] = store.insertClones(store.cloneSubtree(last.id), n.id);
            store.get(id).name = `Property 1=Variant${n.children.length}`;
            store.selection = [id];
          });
          store.emit('selection');
        } }),
      ], ...Object.entries(props).map(([k, v]) => h('div', { class: 'dz-prop-row' }, h('span', { class: 'dz-prop-label' }, k), h('span', { class: 'dz-muted' }, v.join(', ')))));
    }
    return null;
  },

  /** Layout guides on frames: columns, rows, uniform grid (Shift+G to show or hide). */
  guidesSection(nodes) {
    if (nodes.length !== 1 || nodes[0].type !== 'frame') return null;
    const store = this.store;
    const n = nodes[0];
    const add = () => store.transact(() => { n.grids = [...(n.grids || []), F.defaultGuide('grid')]; });
    const rows = (n.grids || []).map((g, i) => {
      const T = () => [store.get(n.id).grids[i]].filter(Boolean);
      const type = this.select([{ value: 'grid', label: 'Grid' }, { value: 'columns', label: 'Columns' }, { value: 'rows', label: 'Rows' }], {
        title: 'Guide type', get: () => g.type, set: (v) => { store.get(n.id).grids[i] = { ...F.defaultGuide(v), visible: g.visible }; },
      });
      const eye = h('button', { class: 'dz-icon-btn', title: 'Show or hide', html: g.visible === false ? ICONS.eyeOff : ICONS.eye, onclick: () => store.transact(() => { g.visible = g.visible === false; }) });
      const del = h('button', { class: 'dz-icon-btn', title: 'Remove', html: ICONS.minus, onclick: () => store.transact(() => n.grids.splice(i, 1)) });
      const params = g.type === 'grid'
        ? h('div', { class: 'dz-grid2' }, this.num({ label: 'Size', title: 'Grid size', min: 1, targets: T, getOne: (x) => x.size, setOne: (x, v) => { x.size = v; } }))
        : h('div', { class: 'dz-grid2' },
          this.num({ label: 'Count', title: 'Count', min: 1, max: 100, targets: T, getOne: (x) => x.count, setOne: (x, v) => { x.count = Math.round(v); } }),
          this.select([{ value: 'stretch', label: 'Stretch' }, { value: 'start', label: g.type === 'columns' ? 'Left' : 'Top' }, { value: 'center', label: 'Center' }, { value: 'end', label: g.type === 'columns' ? 'Right' : 'Bottom' }], { title: 'Type', get: () => g.align, set: (v) => { g.align = v; } }),
          this.num({ label: 'Gutter', title: 'Gutter', min: 0, targets: T, getOne: (x) => x.gutter, setOne: (x, v) => { x.gutter = v; } }),
          g.align === 'stretch'
            ? this.num({ label: 'Margin', title: 'Margin', min: 0, targets: T, getOne: (x) => x.margin, setOne: (x, v) => { x.margin = v; } })
            : this.num({ label: g.type === 'columns' ? 'Width' : 'Height', title: 'Size', min: 1, targets: T, getOne: (x) => x.size, setOne: (x, v) => { x.size = v; } }));
      const color = this.colorRow({ get: () => g.color, set: (c) => { g.color = c; }, opacity: () => g.opacity, setOpacity: (o) => { g.opacity = o; } });
      return h('div', { class: 'dz-effect' + (g.visible === false ? ' off' : '') }, h('div', { class: 'dz-paint' }, h('div', { class: 'dz-paint-main' }, type), eye, del), params, color);
    });
    return this.section('Layout guide', [h('button', { class: 'dz-icon-btn', title: 'Add layout guide', 'aria-label': 'Add layout guide', html: ICONS.plus, onclick: add })], ...rows);
  },

  /** Every distinct solid colour inside the selection, editable in one place (Figma's Selection colors). */
  selectionColorsSection(nodes) {
    const store = this.store;
    const colors = new Map();
    const visit = (n) => {
      for (const key of ['fills', 'strokes']) for (const p of n[key] || []) if (p.type === 'solid' && p.visible !== false) colors.set(p.color.toUpperCase(), (colors.get(p.color.toUpperCase()) || 0) + 1);
      for (const c of n.children || []) visit(store.get(c));
    };
    if (!nodes.some((n) => n.children) && nodes.length < 2) return null;
    nodes.forEach(visit);
    if (colors.size < 2) return null;
    const list = [...colors.keys()].slice(0, 12);
    const rows = list.map((c) => {
      let cur = c;
      return this.colorRow({
        title: 'Selection colour',
        get: () => cur,
        set: (next) => {
          const replace = (n) => {
            for (const key of ['fills', 'strokes']) for (const p of n[key] || []) if (p.type === 'solid' && p.color.toUpperCase() === cur) p.color = next;
            for (const ch of n.children || []) replace(store.get(ch));
          };
          this.nodes().forEach(replace);
          cur = next.toUpperCase();
        },
      });
    });
    if (colors.size > 12) rows.push(h('div', { class: 'dz-muted dz-pad' }, `${colors.size - 12} more colours`));
    return this.section('Selection colors', null, ...rows);
  },

  /** Gradient row: type, two stops and the angle. */
  gradientRow(key, i, p) {
    const store = this.store;
    const all = () => this.nodes();
    const paint = (n) => n[key][i];
    const id = `prev-${Math.random().toString(36).slice(2, 7)}`;
    const preview = h('span', { class: 'dz-grad-swatch', html: `<svg width="16" height="16"><defs>${gradientDef(id, p)}</defs><rect width="16" height="16" rx="2" fill="url(#${id})"/></svg>` });
    const stops = (p.stops || []).slice(0, 2).map((s, si) => this.colorRow({
      title: `Stop ${si + 1}`,
      get: () => { const v = all().map((n) => paint(n)?.stops?.[si]?.color); return same(v) ? v[0] : 'mixed'; },
      set: (c) => all().forEach((n) => { const st = paint(n)?.stops?.[si]; if (st) st.color = c; }),
      opacity: () => { const v = all().map((n) => paint(n)?.stops?.[si]?.opacity ?? 1); return same(v) ? v[0] : 'mixed'; },
      setOpacity: (o) => all().forEach((n) => { const st = paint(n)?.stops?.[si]; if (st) st.opacity = o; }),
    }));
    const T = () => all().map(paint).filter(Boolean);
    const angle = p.type === 'linear' ? this.num({ icon: ICONS.rotate, title: 'Gradient angle', suffix: '°', targets: T, getOne: (x) => x.angle ?? 90, setOne: (x, v) => { x.angle = v; } }) : null;
    return h('div', { class: 'dz-grad' }, h('div', { class: 'dz-grad-head' }, preview, h('span', {}, p.type === 'linear' ? 'Linear' : 'Radial')), ...stops, angle);
  },

  /** Paint type menu: Solid, Linear, Radial, Image (Figma's colour picker tabs). */
  paintTypeButton(key, i, p) {
    const store = this.store;
    const all = () => this.nodes();
    const b = h('button', { class: 'dz-icon-btn', title: 'Paint type', 'aria-label': 'Paint type', html: p.type === 'image' ? ICONS.image : p.type === 'solid' ? '<span class="dz-pt-solid"></span>' : '<span class="dz-pt-grad"></span>' });
    const to = (type) => {
      if (type === 'image') { this.chooseImage((asset) => store.transact(() => all().forEach((n) => { n[key][i] = { type: 'image', asset, fit: 'fill', opacity: 1, visible: true }; }))); return; }
      store.transact(() => all().forEach((n) => {
        const cur = n[key][i];
        const base = cur.color || cur.stops?.[0]?.color || '#D9D9D9';
        if (type === 'solid') n[key][i] = { ...solid(base), opacity: cur.opacity ?? 1 };
        else n[key][i] = { type, stops: cur.stops || [{ pos: 0, color: base, opacity: 1 }, { pos: 1, color: '#FFFFFF', opacity: 1 }], angle: cur.angle ?? 90, opacity: cur.opacity ?? 1, visible: cur.visible !== false };
      }));
    };
    b.addEventListener('click', () => {
      const r = b.getBoundingClientRect();
      showMenu([
        { label: 'Solid', checked: p.type === 'solid', action: () => to('solid') },
        { label: 'Linear', checked: p.type === 'linear', action: () => to('linear') },
        { label: 'Radial', checked: p.type === 'radial', action: () => to('radial') },
        key === 'fills' ? { label: 'Image', checked: p.type === 'image', action: () => to('image') } : null,
      ].filter(Boolean), r.left - 100, r.bottom + 4, { className: 'dz-menu-dark' });
    });
    return b;
  },

  /** Export settings: scale, format and suffix rows, then "Export <name>". */
  exportSettingsSection(nodes) {
    const store = this.store;
    const n0 = nodes[0];
    const list = nodes.length === 1 ? n0.exports || [] : [];
    const add = () => store.transact(() => this.nodes().forEach((n) => {
      const last = (n.exports || [])[n.exports?.length - 1];
      n.exports = [...(n.exports || []), last ? { ...last, scale: last.scale + 1, suffix: `@${last.scale + 1}x` } : { scale: 1, format: 'PNG', suffix: '' }];
    }));
    const rows = list.map((e, i) => {
      const scale = this.select(['0.5', '0.75', '1', '1.5', '2', '3', '4'].map((v) => ({ value: v, label: `${v}x` })), { title: 'Scale', get: () => String(e.scale), set: (v) => { store.get(n0.id).exports[i].scale = +v; } });
      const suffix = h('input', { class: 'dz-input', placeholder: 'Suffix', value: e.suffix || '', 'aria-label': 'Suffix' });
      suffix.addEventListener('keydown', (ev) => ev.stopPropagation());
      suffix.addEventListener('change', () => store.transact(() => { store.get(n0.id).exports[i].suffix = suffix.value; }));
      const format = this.select(['PNG', 'JPG', 'SVG'].map((v) => ({ value: v, label: v })), { title: 'Format', get: () => e.format, set: (v) => { store.get(n0.id).exports[i].format = v; } });
      const del = h('button', { class: 'dz-icon-btn', title: 'Remove', html: ICONS.minus, onclick: () => store.transact(() => store.get(n0.id).exports.splice(i, 1)) });
      return h('div', { class: 'dz-export-row' }, scale, suffix, format, del);
    });
    const name = nodes.length === 1 ? n0.name : `${nodes.length} layers`;
    const go = h('button', { class: 'dz-btn dz-wide-btn', onclick: async () => {
      try {
        for (const n of this.nodes()) {
          const settings = n.exports && n.exports.length ? n.exports : [{ scale: 1, format: 'PNG', suffix: '' }];
          for (const e of settings) saveBlob(`${n.name}${e.suffix || ''}.${e.format.toLowerCase()}`, await exportImage(store, [n.id], e));
        }
      } catch (err) { toast(`Export failed: ${err.message}`); }
    } }, `Export ${name}`);
    return this.section('Export', [h('button', { class: 'dz-icon-btn', title: 'Add export setting', 'aria-label': 'Add export setting', html: ICONS.plus, onclick: add })], ...rows, list.length || nodes.length ? go : null);
  },

  /** Prototype tab: interactions on the selection, or the flow starting point and the page's frames. */
  prototype() {
    const store = this.store;
    const nodes = this.nodes();
    const frames = F.topFrames(store);
    const present = h('button', { class: 'dz-btn dz-wide-btn', onclick: () => this.editor.ui('present') }, h('span', { html: ICONS.play }), 'Present');
    if (!nodes.length) {
      const start = this.select([{ value: '', label: 'None' }, ...frames.map((f) => ({ value: f.id, label: f.name }))], {
        title: 'Flow starting point', get: () => store.doc.page.flowStart || '', set: (v) => { store.doc.page.flowStart = v || undefined; },
      });
      return [
        this.section('Flow starting point', null, start, h('div', { class: 'dz-hint' }, h('p', {}, 'Select a layer and add an interaction to link frames. Press Present (⌥⌘↵) to click through them.'))),
        this.section('Prototype settings', null, present),
      ];
    }
    if (nodes.length !== 1) return [this.section('Interactions', null, h('div', { class: 'dz-muted dz-pad' }, 'Select one layer to add interactions.'))];
    const n = nodes[0];
    const top = F.topFrameOf(store, n.id);
    const add = () => store.transact(() => {
      const dest = frames.find((f) => f.id !== top?.id);
      n.reactions = [...(n.reactions || []), { trigger: 'click', action: 'navigate', dest: dest ? dest.id : null, transition: 'instant' }];
    });
    const rows = (n.reactions || []).map((r, i) => {
      const reaction = () => store.get(n.id).reactions[i];
      return h('div', { class: 'dz-effect' },
        h('div', { class: 'dz-paint' }, h('div', { class: 'dz-paint-main' },
          this.select([['click', 'On click'], ['hover', 'While hovering'], ['press', 'While pressing'], ['drag', 'On drag']].map(([value, label]) => ({ value, label })), { title: 'Trigger', get: () => r.trigger, set: (v) => { reaction().trigger = v; } })),
        h('button', { class: 'dz-icon-btn', title: 'Remove', html: ICONS.minus, onclick: () => store.transact(() => store.get(n.id).reactions.splice(i, 1)) })),
        this.select([['navigate', 'Navigate to'], ['back', 'Back'], ['url', 'Open link']].map(([value, label]) => ({ value, label })), { title: 'Action', get: () => r.action || 'navigate', set: (v) => { reaction().action = v; } }),
        r.action === 'back' ? null : r.action === 'url'
          ? (() => { const u = h('input', { class: 'dz-input', placeholder: 'https://', value: r.url || '' }); u.addEventListener('keydown', (e) => e.stopPropagation()); u.addEventListener('change', () => store.transact(() => { reaction().url = u.value; })); return u; })()
          : this.select([{ value: '', label: 'None' }, ...frames.filter((f) => f.id !== top?.id).map((f) => ({ value: f.id, label: f.name }))], { title: 'Destination', get: () => r.dest || '', set: (v) => { reaction().dest = v || null; } }),
        this.select(F.TRANSITIONS.map(([value, label]) => ({ value, label })), { title: 'Animation', get: () => r.transition || 'instant', set: (v) => { reaction().transition = v; } }));
    });
    return [
      this.section('Interactions', [h('button', { class: 'dz-icon-btn', title: 'Add interaction', 'aria-label': 'Add interaction', html: ICONS.plus, onclick: add })], ...rows,
        rows.length ? null : h('div', { class: 'dz-muted dz-pad' }, 'Click + to link this layer to another frame.')),
      top && n.id === top.id ? this.section('Flow starting point', null, h('label', { class: 'dz-check' },
        h('input', { type: 'checkbox', checked: store.doc.page.flowStart === n.id, onchange: (e) => store.transact(() => { store.doc.page.flowStart = e.target.checked ? n.id : undefined; }) }), 'Start the prototype here')) : null,
      this.section('Prototype settings', null, present),
    ].filter(Boolean);
  },
};
