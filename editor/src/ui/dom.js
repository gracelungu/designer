// Tiny DOM helpers and a popup menu used by the toolbar, context menu and panels.

export const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
export const MOD = IS_MAC ? '⌘' : 'Ctrl+';
export const ALT = IS_MAC ? '⌥' : 'Alt+';
export const SHIFT = IS_MAC ? '⇧' : 'Shift+';

/** Formats "Shift Mod K" style shortcut strings for the platform. */
export function keyLabel(k) {
  if (!k) return '';
  const parts = k.split(' ');
  // Figma's Ctrl+Cmd shortcuts are Ctrl+Alt on Windows and Linux
  const ctrlMod = !IS_MAC && parts.includes('Ctrl') && parts.includes('Mod');
  return parts.map((p) => ({ Shift: SHIFT, Mod: ctrlMod ? ALT : MOD, '⌘': MOD, Alt: ALT, Ctrl: IS_MAC ? '⌃' : 'Ctrl+' })[p] ?? p).join('');
}

export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k === 'html') el.innerHTML = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

let openMenu = null;
let openSubs = [];
export function closeMenu() {
  if (openMenu) { openMenu.remove(); openMenu = null; }
  closeSubs(0);
}
function closeSubs(level) {
  while (openSubs.length > level) openSubs.pop().remove();
}

function buildMenu(items, className, level) {
  const menu = h('div', { class: 'dz-menu ' + className, role: 'menu' });
  for (const it of items) {
    if (!it) continue;
    if (it === '-') { menu.append(h('div', { class: 'dz-menu-sep' })); continue; }
    if (it.header) { menu.append(h('div', { class: 'dz-menu-header' }, it.header)); continue; }
    const sub = it.items && it.items.filter(Boolean).length ? it.items : null;
    const row = h('button', {
      class: 'dz-menu-item' + (it.checked ? ' checked' : '') + (sub ? ' has-sub' : ''),
      role: 'menuitem',
      disabled: it.disabled,
      onclick: (e) => {
        e.stopPropagation();
        if (sub) { openSub(); return; }
        closeMenu(); it.action && it.action();
      },
    },
    h('span', { class: 'dz-menu-check', html: it.checked ? '✓' : '' }),
    it.icon ? h('span', { class: 'dz-menu-icon', html: it.icon }) : null,
    h('span', { class: 'dz-menu-label' }, it.label),
    h('span', { class: 'dz-menu-key' }, sub ? '›' : keyLabel(it.shortcut || '')));
    const openSub = () => {
      closeSubs(level);
      if (!sub || it.disabled) return;
      const m = buildMenu(sub, className, level + 1);
      document.body.append(m);
      const r = row.getBoundingClientRect();
      const mr = m.getBoundingClientRect();
      let left = r.right + 2, top = r.top - 5;
      if (left + mr.width > window.innerWidth - 8) left = r.left - mr.width - 2;
      if (top + mr.height > window.innerHeight - 8) top = Math.max(8, window.innerHeight - mr.height - 8);
      m.style.left = left + 'px';
      m.style.top = top + 'px';
      openSubs.push(m);
    };
    row.addEventListener('pointerenter', () => { clearTimeout(row._t); row._t = setTimeout(sub ? openSub : () => closeSubs(level), sub ? 80 : 120); });
    row.addEventListener('pointerleave', () => clearTimeout(row._t));
    menu.append(row);
  }
  return menu;
}

/**
 * Shows a menu at a screen point. items: { label, icon?, shortcut?, action?, disabled?, checked? } or '-' for a divider.
 */
export function showMenu(items, x, y, { className = '', anchor = null } = {}) {
  closeMenu();
  // collapse doubled or trailing dividers left by filtered items
  items = items.filter(Boolean).filter((it, i, a) => it !== '-' || (i > 0 && i < a.length - 1 && a[i - 1] !== '-'));
  const menu = buildMenu(items, className, 0);
  document.body.append(menu);
  const r = menu.getBoundingClientRect();
  let left = x, top = y;
  if (anchor === 'above') top = y - r.height - 8;
  if (left + r.width > window.innerWidth - 8) left = window.innerWidth - r.width - 8;
  if (top + r.height > window.innerHeight - 8) top = Math.max(8, window.innerHeight - r.height - 8);
  if (left < 8) left = 8;
  menu.style.left = left + 'px';
  menu.style.top = top + 'px';
  openMenu = menu;
  setTimeout(() => {
    const off = (e) => { if (!menu.contains(e.target) && !openSubs.some((m) => m.contains(e.target))) { closeMenu(); document.removeEventListener('pointerdown', off, true); } };
    document.addEventListener('pointerdown', off, true);
  }, 0);
  return menu;
}

export function toast(text) {
  const t = h('div', { class: 'dz-toast' }, text);
  document.body.append(t);
  setTimeout(() => t.classList.add('out'), 1800);
  setTimeout(() => t.remove(), 2200);
}

export function download(name, content, type = 'image/svg+xml') {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = h('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
