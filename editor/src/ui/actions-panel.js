// The command menu (Cmd/Ctrl+K and the dock's Commands button): type to find any command, a
// component from the library, or send the text to Claude.

import { h, keyLabel } from './dom.js';
import { actions } from './menus.js';
import { ICONS } from './icons.js';
import * as F from '../core/structure.js';

let open = null;

export function closeActions() {
  if (open) { open.close(); open = null; }
}

export function isActionsOpen() { return !!open; }

/** Opens the panel above `anchor` (the toolbar). `onAskAI(text)` sends a prompt to Claude. */
export function showActions(editor, anchor, { onAskAI } = {}) {
  if (open) { closeActions(); return; }
  const store = editor.store;
  const A = actions(editor);
  let tab = 'all';
  let active = 0;
  let rows = [];

  const input = h('input', { class: 'dz-act-search', type: 'search', placeholder: 'Type a command or a question for Claude', 'aria-label': 'Search commands', spellcheck: 'false' });
  const tabs = h('div', { class: 'dz-act-tabs', role: 'tablist' });
  const list = h('div', { class: 'dz-act-list', role: 'listbox' });
  const panel = h('div', { class: 'dz-actions', role: 'dialog', 'aria-label': 'Commands', 'data-ui': '' },
    h('div', { class: 'dz-act-head' }, h('span', { class: 'dz-act-icon', html: ICONS.search || '' }), input), tabs, list);

  const TABS = [['all', 'Commands'], ['assets', 'Library'], ['claude', 'Claude']];
  for (const [id, label] of TABS) {
    const b = h('button', { class: 'dz-act-tab', role: 'tab', 'data-tab': id }, label);
    b.addEventListener('click', () => { tab = id; active = 0; render(); input.focus(); });
    tabs.append(b);
  }

  const actionRows = () => Object.values(A)
    .filter((a) => a.enabled())
    .map((a) => ({ label: a.label, key: a.key, run: a.run }));
  const assetRows = () => F.localComponents(store).map((c) => ({
    label: c.name, key: c.set ? `${c.variants} variants` : 'Component', icon: c.set ? ICONS.componentSet : ICONS.component,
    run: () => {
      const vr = editor.viewRect();
      const id = F.createInstance(store, c.id, { at: { x: Math.round(vr.x + vr.w / 2 - 40), y: Math.round(vr.y + vr.h / 2 - 20) } });
      if (id) store.select([id]);
    },
  }));
  const claudeRows = (q) => onAskAI ? [{
    label: q ? `Ask Claude: “${q}”` : 'Ask Claude about the selection', key: '/', icon: ICONS.ai,
    run: () => onAskAI(q),
  }] : [];

  function render() {
    for (const b of tabs.children) b.classList.toggle('on', b.dataset.tab === tab);
    const q = input.value.trim().toLowerCase();
    const match = (r) => !q || r.label.toLowerCase().includes(q);
    if (tab === 'all') rows = [...actionRows().filter(match), ...assetRows().filter(match), ...(q ? claudeRows(input.value.trim()) : [])];
    else if (tab === 'assets') rows = assetRows().filter(match);
    else rows = claudeRows(input.value.trim());
    active = Math.min(active, Math.max(0, rows.length - 1));
    list.replaceChildren();
    if (!rows.length) {
      list.append(h('div', { class: 'dz-act-empty' }, tab === 'assets' ? 'No components in this file yet. Select layers and press ⌥⌘K to make one.' : 'No matching actions'));
      return;
    }
    rows.slice(0, 60).forEach((r, i) => {
      const el = h('button', { class: `dz-act-row ${i === active ? 'on' : ''}`, role: 'option', 'aria-selected': String(i === active) },
        h('span', { class: 'dz-act-row-icon', html: r.icon || '' }),
        h('span', { class: 'dz-act-row-label' }, r.label),
        h('span', { class: 'dz-act-row-key' }, r.key && /^[A-Z]|Mod|Shift|Alt|Ctrl|^[\]\[/]$/.test(r.key) ? keyLabel(r.key) : r.key || ''));
      el.addEventListener('mousemove', () => { if (active !== i) { active = i; paint(); } });
      el.addEventListener('click', () => runRow(r));
      list.append(el);
    });
  }
  function paint() {
    [...list.children].forEach((el, i) => { el.classList.toggle('on', i === active); });
    list.children[active]?.scrollIntoView({ block: 'nearest' });
  }
  function runRow(r) {
    closeActions();
    try { r.run(); } catch (e) { console.error(e); }
  }

  input.addEventListener('input', () => { active = 0; render(); });
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); closeActions(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); active = Math.min(rows.length - 1, active + 1); paint(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); active = Math.max(0, active - 1); paint(); }
    else if (e.key === 'Enter') { e.preventDefault(); if (rows[active]) runRow(rows[active]); }
    else if (e.key === 'Tab') { e.preventDefault(); const i = TABS.findIndex(([id]) => id === tab); tab = TABS[(i + (e.shiftKey ? TABS.length - 1 : 1)) % TABS.length][0]; active = 0; render(); }
  });

  document.body.append(panel);
  const place = () => {
    const r = (anchor || editor.root).getBoundingClientRect();
    const w = Math.max(480, r.width);
    panel.style.width = `${Math.min(w, window.innerWidth - 16)}px`;
    panel.style.left = `${Math.max(8, Math.min(r.left + r.width / 2 - w / 2, window.innerWidth - w - 8))}px`;
    panel.style.bottom = `${Math.max(8, window.innerHeight - r.top + 8)}px`;
  };
  place();
  render();
  input.focus();
  const outside = (e) => { if (!panel.contains(e.target) && !(anchor && anchor.contains(e.target))) closeActions(); };
  setTimeout(() => document.addEventListener('pointerdown', outside, true));
  window.addEventListener('resize', place);
  open = {
    close() {
      document.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('resize', place);
      panel.remove();
    },
  };
  return panel;
}
