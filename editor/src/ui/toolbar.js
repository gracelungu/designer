// The floating tool dock at the bottom of the canvas: the mode switch (Design, Draw, Code) first,
// then the tool groups (Select, Frame, Shape, Pen, Text, Code), each with a dropdown, then Comment
// and Commands. In Draw mode the pen tools sit in their own row (Pen, Brush, Pencil) and a small bar
// of shape actions floats above the selection.

import { h, showMenu, keyLabel } from './dom.js';
import { ICONS } from './icons.js';
import { TOOL_INFO } from '../editor.js';
import { showActions, closeActions, isActionsOpen } from './actions-panel.js';
import * as F from '../core/structure.js';
import * as C from '../core/commands.js';

const GROUPS = {
  move: { label: 'Select and navigate', tools: ['move', 'hand', 'scale'] },
  frame: { label: 'Frames and areas', tools: ['frame', 'section', 'slice'] },
  shape: { label: 'Shapes and media', tools: ['rect', 'line', 'arrow', 'ellipse', 'polygon', 'star', 'image'] },
  draw: { label: 'Pen and pencil', tools: ['pen', 'pencil'] },
  type: { label: 'Text', tools: ['text', 'textpath'] },
  code: { label: 'Code', tools: ['code', 'spec'] },
};
const DESIGN = ['move', 'frame', 'shape', 'draw', 'type', 'code'];
const DRAW = ['move', '|illustration', 'frame', 'shape', 'type', 'code'];

const ICON = (id) => ({ image: ICONS.imageVideo, code: ICONS.braces, spec: ICONS.spec, textpath: ICONS.textpath, slice: ICONS.slice, brush: ICONS.brush }[id] || ICONS[id]);
const LABEL = (id) => (id === 'image' ? 'Image/video…' : TOOL_INFO[id].label);

// Draw mode's pen tools, shown as plain labelled buttons in their own row.
const ART = { pen: ICONS.pen, brush: ICONS.brush, pencil: ICONS.pencil };

export class Toolbar {
  constructor(editor, el, { onAskAI, onDevMode, devMode } = {}) {
    this.editor = editor;
    this.el = el;
    this.onAskAI = onAskAI;
    this.onDevMode = onDevMode || (() => editor.ui('dev-mode'));
    this.devMode = devMode || (() => false);
    el.className = 'dz-toolbar';
    el.setAttribute('role', 'toolbar');
    el.setAttribute('aria-label', 'Tools');
    editor.toolbar = this;
    this.ctx = h('div', { class: 'dz-ctxbar', role: 'toolbar', 'aria-label': 'Selection actions' });
    this.build();
    editor.store.on((ch) => {
      if (ch.has('options')) { if (this.builtFor !== editor.mode) this.build(); else this.update(); }
      else if (ch.has('tool') || ch.has('doc')) this.update();
      if (ch.has('selection') || ch.has('options') || ch.has('doc')) this.updateContext();
    });
  }

  pick(id) {
    if (id === 'image') { this.editor.pickImages(); return; }
    this.editor.setTool(id);
  }

  /** Opens the Actions panel (also Cmd/Ctrl+K). */
  openActions() {
    if (isActionsOpen()) { closeActions(); this.update(); return; }
    showActions(this.editor, this.el, { onAskAI: (q) => this.onAskAI && this.onAskAI(this.actionsBtn, q) });
    this.update();
  }

  build() {
    const ed = this.editor;
    this.builtFor = ed.mode;
    this.el.replaceChildren();
    this.el.classList.toggle('draw', ed.mode === 'draw');
    this.buttons = [];
    this.art = [];
    const tools = h('div', { class: 'dz-tb-tools' });
    for (const key of ed.mode === 'draw' ? DRAW : DESIGN) {
      if (key === '|illustration') {
        const wrap = h('div', { class: 'dz-tb-art' });
        for (const id of ['pen', 'brush', 'pencil']) {
          const b = h('button', { class: 'dz-tb-btn dz-tb-art-btn', 'data-tool': id, 'aria-label': TOOL_INFO[id].label, title: TOOL_INFO[id].label + (TOOL_INFO[id].key ? ` (${keyLabel(TOOL_INFO[id].key)})` : ''), html: ART[id] });
          b.addEventListener('click', () => this.pick(id));
          this.art.push({ id, b });
          wrap.append(b);
        }
        tools.append(h('span', { class: 'dz-tb-sep' }), wrap, h('span', { class: 'dz-tb-sep' }));
        continue;
      }
      const g = GROUPS[key];
      const wrap = h('div', { class: 'dz-tb-group' });
      const main = h('button', { class: 'dz-tb-btn', 'data-group': key });
      main.addEventListener('click', () => this.pick(ed.lastUsed[key] || g.tools[0]));
      const more = h('button', { class: 'dz-tb-more', 'aria-label': g.label, title: g.label, 'aria-haspopup': 'menu', html: ICONS.chevron });
      more.addEventListener('click', () => {
        const r = wrap.getBoundingClientRect();
        more.classList.add('open');
        showMenu(g.tools.map((t) => ({
          label: LABEL(t), icon: ICON(t), shortcut: TOOL_INFO[t].key,
          checked: ed.store.tool === t || (!g.tools.includes(ed.store.tool) && ed.lastUsed[key] === t),
          action: () => this.pick(t),
        })), r.left, r.top, { anchor: 'above', className: 'dz-menu-dark dz-menu-tools' });
        const menu = document.querySelector('.dz-menu-tools');
        const done = () => { more.classList.remove('open'); };
        if (menu) new MutationObserver((_, o) => { if (!menu.isConnected) { done(); o.disconnect(); } }).observe(document.body, { childList: true });
        else done();
      });
      wrap.append(main, more);
      this.buttons.push({ key, g, main });
      tools.append(wrap);
    }
    const comment = h('button', { class: 'dz-tb-btn', 'data-group': 'comment', 'aria-label': 'Comment', title: `Comment (${keyLabel('C')})`, html: ICONS.comment });
    comment.addEventListener('click', () => this.pick('comment'));
    this.comment = comment;
    this.actionsBtn = h('button', { class: 'dz-tb-btn dz-tb-actions', 'aria-label': 'Commands', title: `Commands (${keyLabel('Mod K')})`, html: ICONS.actions });
    this.actionsBtn.addEventListener('click', () => this.openActions());
    tools.append(comment, this.actionsBtn);

    // mode switch at the start of the dock
    const modes = h('div', { class: 'dz-tb-modes', role: 'radiogroup', 'aria-label': 'Mode' });
    const mode = (id, label, icon, onClick, extra = '') => {
      const b = h('button', { class: `dz-tb-mode ${extra}`, role: 'radio', 'data-mode': id, 'aria-label': label, title: label, html: icon });
      b.addEventListener('click', onClick);
      modes.append(b);
      return b;
    };
    this.modeBtns = {
      design: mode('design', 'Design', ICONS.designMode, () => { if (this.devMode()) this.onDevMode(); ed.setMode('design'); }),
      draw: mode('draw', 'Draw', ICONS.drawMode, () => { if (this.devMode()) this.onDevMode(); ed.setMode('draw'); }),
      dev: mode('dev', 'Code', ICONS.codeMode, () => this.onDevMode(), 'dz-tb-dev'),
    };
    // the Code view is a switch so hosts and tests can toggle it directly
    this.dev = this.modeBtns.dev;
    this.dev.setAttribute('role', 'switch');
    this.dev.title = `Code view (${keyLabel('Shift D')})`;
    this.el.append(modes, h('span', { class: 'dz-tb-divider' }), tools);
    if (!this.ctx.isConnected) this.el.after(this.ctx);
    this.update();
    this.updateContext();
  }

  update() {
    const ed = this.editor;
    const tool = ed.store.tool;
    const dev = !!this.devMode();
    for (const [id, b] of Object.entries(this.modeBtns)) {
      const on = id === 'dev' ? dev : !dev && ed.mode === id;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', String(on));
    }
    for (const { key, g, main } of this.buttons) {
      const shown = g.tools.includes(tool) ? tool : ed.lastUsed[key] || g.tools[0];
      const info = TOOL_INFO[shown];
      main.innerHTML = ICON(shown);
      const active = g.tools.includes(tool);
      main.classList.toggle('on', active);
      main.title = `${LABEL(shown)}${info.key ? ' (' + keyLabel(info.key.replace('⌘', 'Mod')) + ')' : ''}`;
      main.setAttribute('aria-label', LABEL(shown));
      main.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
    for (const { id, b } of this.art) { b.classList.toggle('on', tool === id); b.setAttribute('aria-pressed', String(tool === id)); }
    this.comment.classList.toggle('on', tool === 'comment');
    this.actionsBtn.classList.toggle('on', isActionsOpen());
  }

  /** Draw mode's floating bar of shape actions for the selection. */
  updateContext() {
    const ed = this.editor;
    const store = ed.store;
    const show = ed.mode === 'draw' && store.selection.length > 0;
    this.ctx.classList.toggle('on', show);
    if (!show) { this.ctx.replaceChildren(); return; }
    const sel = store.selected();
    const many = sel.length > 1;
    const btn = (label, icon, run, enabled = true) => {
      const b = h('button', { class: 'dz-ctx-btn', 'aria-label': label, title: label, html: icon });
      b.disabled = !enabled;
      b.addEventListener('click', run);
      return b;
    };
    const bool = btn('Boolean operations', ICONS.union, (e) => {
      const r = e.currentTarget.getBoundingClientRect();
      showMenu(F.BOOLEAN_OPS.map((o) => ({ label: o.label, icon: ICONS[o.op], shortcut: o.key, action: () => F.booleanOp(store, o.op) })), r.left, r.top, { anchor: 'above', className: 'dz-menu-dark' });
    }, many || !!sel[0]?.boolean);
    this.ctx.replaceChildren(
      btn('Use as mask', ICONS.mask, () => F.useAsMask(store), many),
      bool,
      btn('Group selection', ICONS.group, () => C.group(store)),
      btn('Flip horizontal', ICONS.flipH, () => C.flip(store, 'x')),
      btn('Create component', ICONS.component, () => F.createComponent(store), !sel.some((n) => n.component)),
    );
  }
}
