// Pages list at the top of the left sidebar, like Figma: add, switch, rename, duplicate, delete.

import { h, showMenu } from './dom.js';
import { ICONS } from './icons.js';
import * as F from '../core/figma.js';

export class PagesPanel {
  constructor(editor, el) {
    this.editor = editor;
    this.el = el;
    this.collapsed = false;
    el.classList.add('dz-pages');
    editor.store.on((ch) => { if (ch.has('page') || ch.has('doc') || ch.has('commit')) this.render(); });
    this.render();
  }
  get store() { return this.editor.store; }

  render() {
    if (this.el.querySelector('input.dz-rename')) return;
    const list = F.pages(this.store);
    const sig = JSON.stringify([list, this.collapsed]);
    if (sig === this._sig) return;
    this._sig = sig;
    const head = h('div', { class: 'dz-pages-head' },
      h('button', { class: 'dz-pages-title', 'aria-expanded': String(!this.collapsed), onclick: () => { this.collapsed = !this.collapsed; this._sig = null; this.render(); } },
        h('span', {}, 'Pages'), h('span', { class: 'dz-caret' + (this.collapsed ? '' : ' open'), html: ICONS.caret })),
      h('button', { class: 'dz-icon-btn', title: 'Add new page', 'aria-label': 'Add new page', html: ICONS.plus, onclick: () => { const id = F.addPage(this.store); setTimeout(() => this.rename(id), 0); } }));
    const rows = this.collapsed ? [] : list.map((p) => {
      const row = h('div', { class: 'dz-page' + (p.current ? ' on' : ''), 'data-page': p.id, role: 'button', tabindex: '0' },
        h('span', { class: 'dz-page-check', html: p.current ? ICONS.check : '' }),
        h('span', { class: 'dz-page-name' }, p.name));
      row.addEventListener('click', () => F.switchPage(this.store, p.id));
      row.addEventListener('dblclick', () => this.rename(p.id));
      row.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        showMenu([
          { label: 'Copy link to page', action: () => navigator.clipboard?.writeText(`${location.href.split('#')[0]}#page=${p.id}`) },
          '-',
          { label: 'Rename page', action: () => this.rename(p.id) },
          { label: 'Duplicate page', action: () => F.duplicatePage(this.store, p.id) },
          { label: 'Delete page', disabled: list.length < 2, action: () => F.deletePage(this.store, p.id) },
        ], e.clientX, e.clientY);
      });
      return row;
    });
    this.el.replaceChildren(head, h('div', { class: 'dz-page-list' }, ...rows));
  }

  rename(id) {
    this._sig = null;
    this.render();
    const row = this.el.querySelector(`[data-page="${id}"] .dz-page-name`);
    if (!row) return;
    const page = F.pages(this.store).find((p) => p.id === id);
    const input = h('input', { class: 'dz-rename', value: page.name, 'aria-label': 'Page name' });
    row.replaceWith(input);
    input.focus(); input.select();
    let done = false;
    const finish = (save) => {
      if (done) return; done = true;
      if (save && input.value.trim()) F.renamePage(this.store, id, input.value.trim());
      this._sig = null;
      input.remove();
      this.render();
    };
    input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') finish(true); if (e.key === 'Escape') finish(false); });
    input.addEventListener('blur', () => finish(true));
  }
}
