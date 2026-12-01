// Standalone editor page: wires the canvas, toolbar, layers, properties, shortcuts and saving.

import { Editor } from './editor.js';
import { Toolbar } from './ui/toolbar.js';
import { LayersPanel } from './ui/layers.js';
import { PropertiesPanel } from './ui/properties.js';
import { bindShortcuts } from './ui/shortcuts.js';
import { h, showMenu, toast, download } from './ui/dom.js';
import { ICONS } from './ui/icons.js';
import { seedDocument } from './seed.js';
import { emptyDoc } from './core/store.js';
import { exportSVG } from './render/scene.js';
import { PagesPanel } from './ui/pages.js';
import { AssetsPanel } from './ui/assets.js';
import { Presenter } from './ui/present.js';
import { mainMenu } from './ui/menus.js';
import { showShortcutsSheet } from './ui/sheet.js';

const SAVE_KEY = 'designer-editor:v1';

const editor = new Editor(document.getElementById('canvas'));
const store = editor.store;
window.designer = editor; // handy for debugging and tests

// ---------- load ----------
let loaded = false;
try {
  const raw = localStorage.getItem(SAVE_KEY);
  if (raw) {
    const saved = JSON.parse(raw);
    if (saved && saved.doc && saved.doc.nodes) { store.load(saved.doc, saved.assets || {}); loaded = true; }
  }
} catch { /* storage unavailable */ }
if (!loaded) seedDocument(store);
store.finalize();
store.undoStack = [];
store.emit('doc');

// ---------- save ----------
let saveTimer = null;
store.on((ch) => {
  if (!ch.has('commit')) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try { localStorage.setItem(SAVE_KEY, JSON.stringify({ doc: store.doc, assets: store.assets })); } catch { /* full or blocked */ }
  }, 400);
});

// ---------- panels ----------
const layers = new LayersPanel(editor, document.getElementById('layers'));
new PagesPanel(editor, document.getElementById('pages'));
new AssetsPanel(editor, document.getElementById('assets'));
new PropertiesPanel(editor, document.getElementById('props'), { layers });
let devMode = false;
const toolbar = new Toolbar(editor, document.getElementById('toolbar'), { onAskAI: (btn) => askAI(btn), devMode: () => devMode });
const presenter = new Presenter(editor);

// ---------- left sidebar ----------
const fileName = document.getElementById('file-name');
fileName.value = store.doc.name || 'Untitled';
fileName.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') fileName.blur(); });
fileName.addEventListener('change', () => store.transact(() => { store.doc.name = fileName.value.trim() || 'Untitled'; }));

const showTab = (tab) => {
  document.querySelectorAll('.left-tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
  document.querySelector('.left-file').hidden = tab !== 'file';
  document.getElementById('assets').hidden = tab !== 'assets';
};
document.querySelectorAll('.left-tabs button').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));

const app = document.querySelector('.app');
document.getElementById('minimize').addEventListener('click', () => app.classList.toggle('minimized'));
document.getElementById('present').addEventListener('click', () => presenter.open());
document.getElementById('share').addEventListener('click', () => {
  try { navigator.clipboard.writeText(location.href); toast('Link copied'); } catch { toast(location.href); }
});

// Requests from the canvas that need the page around it.
editor.root.addEventListener('dz:ui', (e) => {
  const { action, tab } = e.detail;
  if (action === 'minimize-ui') app.classList.toggle('minimized');
  if (action === 'hide-ui') app.classList.toggle('ui-hidden');
  if (action === 'present') presenter.open();
  if (action === 'dev-mode') { devMode = !devMode; app.classList.toggle('dev', devMode); store.emit('options'); toast(devMode ? 'Dev Mode: the Inspect tab shows CSS' : 'Design mode'); }
  if (action === 'panel' && (tab === 'file' || tab === 'assets')) { app.classList.remove('minimized'); showTab(tab); }
  if (action === 'actions') askAI();
});

document.getElementById('main-menu').addEventListener('click', (e) => {
  const r = e.currentTarget.getBoundingClientRect();
  showMenu(mainMenu(editor, {
    file: [
      { label: 'New blank file', action: () => { if (confirmInline('Start a blank file? This browser keeps only one file.')) { store.load(emptyDoc(), {}); fileName.value = 'Untitled'; } } },
      { label: 'Reset to sample file', action: () => { store.load(emptyDoc(), {}); seedDocument(store); store.finalize(); store.undoStack = []; store.emit('doc'); store.emit('commit'); fileName.value = store.doc.name; } },
      { label: 'Export page as SVG', action: () => download(`${store.doc.name}.svg`, exportSVG(store, store.doc.root)) },
    ],
  }), r.left, r.bottom + 6, { className: 'dz-menu-dark' });
});

function confirmInline(text) {
  // window.confirm keeps this simple and works everywhere the editor runs
  return window.confirm(text);
}

// ---------- shortcuts sheet ----------
const showShortcuts = () => showShortcutsSheet();
editor.showShortcuts = showShortcuts;

// ---------- Ask AI (placeholder for the workspace's Claude Code bridge) ----------
function askAI(anchor) {
  const old = document.querySelector('.dz-ask');
  if (old) { old.remove(); return; }
  const sel = store.selected();
  const box = h('div', { class: 'dz-ask', role: 'dialog', 'aria-label': 'Ask AI' },
    h('div', { class: 'dz-ask-title', html: `${ICONS.ai}<span>${sel.length ? `Ask about ${sel.length === 1 ? sel[0].name : sel.length + ' layers'}` : 'Ask AI'}</span>` }),
    h('textarea', { rows: 2, placeholder: 'Make this denser, add an empty state, turn this into code…' }),
    h('div', { class: 'dz-ask-foot' },
      h('span', { class: 'dz-muted' }, 'In the Designer app this goes to your local Claude Code.'),
      h('button', { class: 'dz-btn primary', onclick: () => { toast('Sent. Connect the Designer app to run it with Claude Code.'); box.remove(); } }, 'Send')));
  box.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') box.remove(); });
  document.body.append(box);
  const r = (anchor || document.getElementById('toolbar')).getBoundingClientRect();
  box.style.left = Math.max(12, Math.min(window.innerWidth - 372, r.left + r.width / 2 - 180)) + 'px';
  box.style.top = r.top - box.offsetHeight - 10 + 'px';
  box.querySelector('textarea').focus();
}

bindShortcuts(editor, { layers, onShortcuts: showShortcuts, onAskAI: () => askAI() });

// ---------- first view ----------
requestAnimationFrame(() => {
  editor.zoomToFit();
});
void toolbar;

