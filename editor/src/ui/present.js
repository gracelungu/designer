// Presentation view: plays the page's prototype full screen, following the interactions set in the
// Prototype tab (click, hover, back, open link) with instant, dissolve, slide and push transitions.

import { renderNodes } from '../render/scene.js';
import * as F from '../core/figma.js';
import { h } from './dom.js';

export class Presenter {
  constructor(editor) {
    this.editor = editor;
  }
  get store() { return this.editor.store; }

  open(startId) {
    const store = this.store;
    const frames = F.topFrames(store);
    const sel = store.selection[0] && F.topFrameOf(store, store.selection[0]);
    const start = (startId && store.get(startId)) || sel || (store.doc.page.flowStart && store.get(store.doc.page.flowStart)) || frames[0];
    if (!start) return false;
    this.history = [];
    this.el = h('div', { class: 'dz-present', role: 'dialog', 'aria-label': 'Presentation view', tabindex: '-1' });
    this.bar = h('div', { class: 'dz-present-bar' });
    this.stage = h('div', { class: 'dz-present-stage' });
    this.el.append(this.bar, this.stage);
    document.body.append(this.el);
    this.key = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); this.close(); }
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault(); e.stopPropagation();
        const list = F.topFrames(store);
        const i = list.findIndex((f) => f.id === this.current);
        const next = list[(i + (e.key === 'ArrowRight' ? 1 : -1) + list.length) % list.length];
        if (next) this.show(next.id, 'instant', true);
      }
      if (e.key === 'r' || e.key === 'R') this.show(start.id, 'instant', false);
    };
    window.addEventListener('keydown', this.key, true);
    this.resize = () => this.layout();
    window.addEventListener('resize', this.resize);
    this.show(start.id, 'instant', false);
    this.el.focus();
    return true;
  }

  close() {
    window.removeEventListener('keydown', this.key, true);
    window.removeEventListener('resize', this.resize);
    this.el?.remove();
    this.el = null;
  }

  show(id, transition = 'instant', push = true) {
    const store = this.store;
    const frame = store.get(id);
    if (!frame) return;
    if (push && this.current) this.history.push(this.current);
    this.current = id;
    const { defs, body } = renderNodes(store, [id], { exporting: true });
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${frame.x} ${frame.y} ${frame.w} ${frame.h}" width="${frame.w}" height="${frame.h}"><defs>${defs}</defs>${body}</svg>`;
    const screen = h('div', { class: 'dz-present-screen', html: svg });
    const old = [...this.stage.children];
    this.stage.append(screen);
    this.layout();
    const anim = { dissolve: 'dz-p-fade', 'slide-left': 'dz-p-slide', 'push-left': 'dz-p-push', smart: 'dz-p-fade' }[transition];
    if (anim) {
      screen.classList.add(anim);
      if (transition === 'push-left') old.forEach((o) => o.classList.add('dz-p-push-out'));
      setTimeout(() => old.forEach((o) => o.remove()), 320);
    } else old.forEach((o) => o.remove());
    // hotspots
    for (const nid of [id, ...store.descendants(id)]) {
      const n = store.get(nid);
      if (!n?.reactions?.length) continue;
      const g = screen.querySelector(`g[data-id="${nid}"]`);
      if (!g) continue;
      g.style.cursor = 'pointer';
      for (const r of n.reactions) {
        const run = () => {
          if (r.action === 'back') { const prev = this.history.pop(); if (prev) this.show(prev, r.transition, false); return; }
          if (r.action === 'url') { if (r.url) window.open(r.url, '_blank', 'noopener'); return; }
          if (r.dest) this.show(r.dest, r.transition);
        };
        if (r.trigger === 'hover') g.addEventListener('pointerenter', run);
        else if (r.trigger === 'press') g.addEventListener('pointerdown', run);
        else g.addEventListener('click', (e) => { e.stopPropagation(); run(); });
      }
    }
    // clicking anywhere else flashes the hotspots, like Figma
    screen.addEventListener('click', () => { screen.classList.remove('dz-p-hint'); void screen.offsetWidth; screen.classList.add('dz-p-hint'); });
    const list = F.topFrames(store);
    this.bar.replaceChildren(
      h('span', { class: 'dz-present-title' }, frame.name),
      h('span', { class: 'dz-present-count' }, `${list.findIndex((f) => f.id === id) + 1} / ${list.length}`),
      h('span', { class: 'grow' }),
      h('button', { class: 'dz-present-btn', onclick: () => { const prev = this.history.pop(); if (prev) this.show(prev, 'instant', false); } }, 'Back'),
      h('button', { class: 'dz-present-btn', onclick: () => this.close() }, 'Close (Esc)'),
    );
  }

  layout() {
    const frame = this.store.get(this.current);
    if (!frame || !this.stage) return;
    const r = this.stage.getBoundingClientRect();
    const scale = Math.min(1, (r.width - 48) / frame.w, (r.height - 48) / frame.h);
    for (const s of this.stage.children) {
      const svg = s.querySelector('svg');
      if (svg) { svg.setAttribute('width', String(frame.w * scale)); svg.setAttribute('height', String(frame.h * scale)); }
    }
  }
}
