// Assets tab: the file's local components (and variant sets), searchable, with thumbnails.
// Click to place an instance in the middle of the view, or drag one onto the canvas.

import { h } from './dom.js';
import { ICONS } from './icons.js';
import * as F from '../core/structure.js';
import { exportSVG } from '../render/scene.js';

export class AssetsPanel {
  constructor(editor, el, { extra } = {}) {
    this.editor = editor;
    this.el = el;
    this.query = '';
    this.extra = extra || null;
    el.classList.add('dz-assets');
    this.search = h('input', { class: 'dz-search', placeholder: 'Search assets', 'aria-label': 'Search assets', spellcheck: 'false' });
    this.search.addEventListener('input', () => { this.query = this.search.value.toLowerCase(); this._sig = null; this.render(); });
    this.search.addEventListener('keydown', (e) => e.stopPropagation());
    this.list = h('div', { class: 'dz-asset-list' });
    el.append(h('div', { class: 'dz-assets-head' }, h('span', { class: 'dz-search-icon', html: ICONS.target }), this.search), this.list);
    editor.store.on((ch) => { if (ch.has('commit') || ch.has('page')) this.render(); });
    this.render();
  }
  get store() { return this.editor.store; }

  render() {
    const store = this.store;
    const items = F.localComponents(store).filter((c) => !this.query || c.name.toLowerCase().includes(this.query));
    const sig = JSON.stringify(items.map((c) => [c.id, c.name, store.get(c.id)?.w, store.get(c.id)?.h])) + this.query;
    if (sig === this._sig) return;
    this._sig = sig;
    const out = [h('div', { class: 'dz-asset-group' }, h('span', { html: ICONS.caret, class: 'dz-caret open' }), 'Local components')];
    if (!items.length) {
      out.push(h('div', { class: 'dz-empty' }, this.query ? 'No components match.' : 'No components yet. Select layers and press ⌥⌘K (Create component).'));
    }
    const grid = h('div', { class: 'dz-asset-grid' });
    for (const c of items) {
      let thumb = '';
      try {
        const svg = exportSVG(store, [c.set || c.id]);
        thumb = svg ? 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg) : '';
      } catch { /* other page layers still render */ }
      const tile = h('button', { class: 'dz-asset', draggable: 'true', title: `${c.name}${c.variants ? ` (${c.variants} variants)` : ''}` },
        h('span', { class: 'dz-asset-thumb' }, thumb ? h('img', { src: thumb, alt: '' }) : h('span', { html: ICONS.component })),
        h('span', { class: 'dz-asset-name' }, c.name));
      tile.addEventListener('click', () => {
        const vr = this.editor.viewRect();
        const m = store.get(c.id);
        F.createInstance(store, c.id, { at: { x: Math.round(vr.x + vr.w / 2 - m.w / 2), y: Math.round(vr.y + vr.h / 2 - m.h / 2) } });
      });
      tile.addEventListener('dragstart', (e) => { e.dataTransfer.setData('application/x-dz-component', c.id); e.dataTransfer.effectAllowed = 'copy'; });
      grid.append(tile);
    }
    out.push(grid);
    if (this.extra) out.push(this.extra);
    this.list.replaceChildren(...out);
  }
}
