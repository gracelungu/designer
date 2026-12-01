// Keyboard shortcuts sheet (Ctrl+Shift+? in Figma).

import { h, MOD, SHIFT, ALT } from './dom.js';
import { ICONS } from './icons.js';
import { SHORTCUTS } from './shortcuts.js';

const fmtKey = (k) => k.replace(/Mod /g, MOD).replace(/Shift /g, SHIFT).replace(/Alt /g, ALT);

export function showShortcutsSheet() {
  const old = document.querySelector('.dz-sheet');
  if (old) { old.remove(); return; }
  const sheet = h('div', { class: 'dz-sheet', role: 'dialog', 'aria-label': 'Keyboard shortcuts' },
    h('div', { class: 'dz-sheet-head' }, h('span', {}, 'Keyboard shortcuts'), h('button', { class: 'dz-icon-btn', 'aria-label': 'Close', html: ICONS.close, onclick: () => sheet.remove() })),
    h('div', { class: 'dz-sheet-body' }, ...SHORTCUTS.map(([group, list]) => h('div', { class: 'dz-sheet-group' },
      h('div', { class: 'dz-sheet-title' }, group),
      ...list.map(([label, key]) => h('div', { class: 'dz-sheet-row' }, h('span', {}, label), h('kbd', {}, fmtKey(key))))))),
  );
  sheet.addEventListener('keydown', (e) => { if (e.key === 'Escape') sheet.remove(); });
  document.body.append(sheet);
}
