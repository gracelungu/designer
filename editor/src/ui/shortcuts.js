// Keyboard shortcuts (the common design-tool set), clipboard and the context menu.

import * as C from '../core/commands.js';
import { showMenu, closeMenu, toast } from './dom.js';
import { hitTest } from '../core/hittest.js';
import { pickTarget } from '../tools/select.js';
import { actions, contextMenu } from './menus.js';
import * as F from '../core/structure.js';

// Keys typed in fields, or anywhere inside an element marked data-canvas-keys="off" (a host app's chat, say), stay there.
const isTyping = (t) => t && (t.closest?.('input, textarea, select, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"], [data-canvas-keys="off"]'));
const hasTextSelection = () => { try { return !!String(window.getSelection() || '').trim(); } catch { return false; } };

export const SHORTCUTS = [
  ['Tools', [
    ['Move', 'V'], ['Scale', 'K'], ['Hand (or hold Space)', 'H'], ['Frame', 'F'], ['Section', 'Shift S'],
    ['Rectangle', 'R'], ['Ellipse', 'O'], ['Line', 'L'], ['Arrow', 'Shift L'], ['Pen', 'P'], ['Pencil', 'Shift P'],
    ['Text', 'T'], ['Comment', 'C'], ['Place image', 'Shift Mod K'], ['Show comments', 'Shift C'],
  ]],
  ['Edit', [
    ['Undo', 'Mod Z'], ['Redo', 'Shift Mod Z'], ['Copy', 'Mod C'], ['Cut', 'Mod X'], ['Paste', 'Mod V'],
    ['Duplicate', 'Mod D'], ['Duplicate while dragging', 'Alt drag'], ['Delete', 'Delete'], ['Rename', 'Mod R'],
    ['Copy properties', 'Alt Mod C'], ['Paste properties', 'Alt Mod V'], ['Opacity 10%…100%', '1…0'],
  ]],
  ['Selection', [
    ['Select all', 'Mod A'], ['Select deepest layer', 'Mod click'], ['Add to selection', 'Shift click'],
    ['Select children', 'Enter'], ['Select parent', 'Shift Enter'], ['Next / previous layer', 'Tab'],
    ['Deselect / exit', 'Esc'], ['Measure distances', 'Alt hover'],
  ]],
  ['Arrange', [
    ['Group', 'Mod G'], ['Ungroup', 'Shift Mod G'], ['Frame selection', 'Alt Mod G'], ['Add auto layout', 'Shift A'],
    ['Remove auto layout', 'Alt Shift A'], ['Bring forward', 'Mod ]'], ['Send backward', 'Mod ['], ['Bring to front', ']'], ['Send to back', '['],
    ['Align left / right', 'Alt A / Alt D'], ['Align top / bottom', 'Alt W / Alt S'], ['Align centers', 'Alt H / Alt V'],
    ['Distribute', 'Alt Shift H / V'], ['Tidy up', 'Ctrl Alt T'], ['Flip horizontal / vertical', 'Shift H / Shift V'],
    ['Show / hide', 'Shift Mod H'], ['Lock / unlock', 'Shift Mod L'], ['Nudge', 'Arrows (Shift for 10)'],
  ]],
  ['Components', [
    ['Create component', 'Alt Mod K'], ['Edit live component as design', 'Alt Mod E'], ['Detach instance', 'Alt Mod B'], ['Use as mask', 'Ctrl Mod M'],
    ['Union / subtract', 'Alt Shift U / S'], ['Intersect / exclude', 'Alt Shift I / E'], ['Swap fill and stroke', 'Shift X'],
  ]],
  ['View', [
    ['Zoom in / out', 'Mod + / Mod -'], ['Zoom to 100%', 'Shift 0'], ['Zoom to fit', 'Shift 1'], ['Zoom to selection', 'Shift 2'],
    ['Zoom with the wheel', 'Mod scroll'], ['Pan', 'Space drag'], ['Next / previous frame', 'N / Shift N'],
    ['Rulers', 'Shift R'], ['Layout guides', 'Shift G'], ['Pixel grid', "Shift '"], ['Outlines', 'Mod Y'],
    ['Minimize UI', 'Shift Mod \\'], ['Show / hide UI', 'Mod \\'], ['Code view', 'Shift D'], ['Present', 'Alt Mod Enter'],
  ]],
  ['Export', [['Copy as PNG', 'Shift Mod C'], ['Export selection', 'Shift Mod E'], ['Paste to replace', 'Shift Mod R']]],
  ['While drawing or resizing', [
    ['Keep proportions / 45°', 'Shift'], ['From the center', 'Alt'], ['Ignore snapping', 'Mod'], ['Rotate in 15° steps', 'Shift'],
  ]],
  ['Text', [['Bold / italic / underline', 'Mod B / I / U'], ['Finish editing', 'Esc']]],
];

export function bindShortcuts(editor, { layers, onShortcuts, onAskAI, onEditAsDesign } = {}) {
  const store = editor.store;
  let clipboard = null;

  const viewportRect = () => editor.viewRect();
  const offs = [];
  const A = actions(editor);
  if (!editor.showShortcuts) editor.showShortcuts = () => import('./sheet.js').then((m) => m.showShortcutsSheet());
  if (!onShortcuts) onShortcuts = () => editor.showShortcuts();
  editor.renameSelected = () => layers && layers.renameSelected();
  editor.pasteClipboard = () => clipboard && C.paste(store, clipboard, { viewportRect: viewportRect() });
  editor.pasteToReplace = () => {
    if (!clipboard || !store.selection.length) return;
    const targets = store.selected();
    store.transact(() => {
      const out = [];
      for (const t of targets) {
        const ids = store.insertClones(clipboard.nodes.map((n) => (clipboard.roots.includes(n.id) ? { ...n, parent: null } : n)), t.parent, store.indexInParent(t.id) + 1);
        const b = store.selectionBox(ids);
        const tb = store.worldBox(t.id);
        for (const id of ids) store.moveBy(id, Math.round(tb.x + tb.w / 2 - (b.x + b.w / 2)), Math.round(tb.y + tb.h / 2 - (b.y + b.h / 2)));
        store.remove(t.id);
        out.push(...ids);
      }
      store.selection = out;
    });
    store.emit('selection');
  };
  const listen = (target, type, fn) => { target.addEventListener(type, fn); offs.push(() => target.removeEventListener(type, fn)); };

  listen(window, 'keydown', (e) => {
    if (editor.root.closest('[inert]') || isTyping(e.target)) return;
    const mod = e.metaKey || e.ctrlKey;
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    const code = e.code;
    const tool = editor.tool;

    if (k === ' ' || code === 'Space') {
      if (!editor.keys.space) { editor.keys.space = true; editor.updateCursor(); }
      e.preventDefault();
      return;
    }
    editor.keys.alt = e.altKey;
    if (e.key === 'Alt') { store.emit('overlay'); }
    if (tool.onKey && tool.onKey(e)) { e.preventDefault(); return; }

    const run = (fn) => { e.preventDefault(); closeMenu(); fn(); };

    // ---- with Cmd/Ctrl ----
    if (mod) {
      if (code === 'KeyK' && e.altKey) return run(A.component.run);
      if (code === 'KeyK' && !e.shiftKey) return run(() => (editor.toolbar ? editor.toolbar.openActions() : editor.ui('actions')));
      if (code === 'KeyB' && e.altKey) return run(A.detach.run);
      if (code === 'KeyM' && (e.ctrlKey && (e.metaKey || e.altKey))) return run(A.mask.run);
      if (code === 'KeyY' && !e.shiftKey) return run(A.outlines.run);
      if (code === 'Backslash') return run(e.shiftKey ? A.minimize.run : A.hideUI.run);
      if (code === 'KeyC' && e.shiftKey) return run(A.copyPNG.run);
      if (code === 'KeyE' && e.altKey && !e.shiftKey && onEditAsDesign) {
        const sel = store.selected();
        if (sel.length === 1 && sel[0].type === 'code' && sel[0].code?.kind === 'component') return run(() => onEditAsDesign(sel[0].id));
      }
      if (code === 'KeyE' && e.shiftKey) return run(A.exportSel.run);
      if (code === 'KeyR' && e.shiftKey) return run(A.pasteReplace.run);
      if (code === 'Quote' && e.shiftKey) return run(A.snapPixel.run);
      if (code === 'KeyA' && e.shiftKey) return run(A.selectInverse.run);
      if (code === 'KeyA' && e.altKey) return run(A.selectMatching.run);
      if (code === 'KeyX' && e.shiftKey) return run(A.strike.run);
      if (e.key === 'Enter' && e.altKey) return run(A.present.run);
      if (code === 'KeyL' && e.altKey && !e.shiftKey) return run(A.alignTextLeft.run);
      if (code === 'KeyT' && e.altKey && !e.ctrlKey) return run(A.alignTextCenter.run);
      if (code === 'KeyR' && e.altKey) return run(A.alignTextRight.run);
      if (k === 'z' && !e.shiftKey) return run(() => store.undo());
      if ((k === 'z' && e.shiftKey) || k === 'y') return run(() => store.redo());
      if (k === 'd') return run(() => C.duplicate(store));
      if (k === 'a' && !e.shiftKey) return run(() => C.selectAll(store));
      if (k === 'g' && e.altKey) return run(() => C.frameSelection(store));
      if (code === 'KeyG' && e.altKey) return run(() => C.frameSelection(store));
      if (k === 'g' && e.shiftKey) return run(() => C.ungroup(store));
      if (k === 'g') return run(() => C.group(store));
      if (code === 'BracketRight') return run(() => C.reorder(store, e.altKey ? 'front' : 'forward'));
      if (code === 'BracketLeft') return run(() => C.reorder(store, e.altKey ? 'back' : 'backward'));
      if (code === 'KeyH' && e.shiftKey) return run(() => C.toggle(store, 'visible'));
      if (code === 'KeyL' && e.shiftKey) return run(() => C.toggle(store, 'locked'));
      if (code === 'KeyK' && e.shiftKey) return run(() => editor.pickImages());
      if (code === 'KeyC' && e.altKey) return run(() => { C.copyProperties(store); toast('Properties copied'); });
      if (code === 'KeyV' && e.altKey) return run(() => C.pasteProperties(store));
      if (k === 'r') return run(() => layers && layers.renameSelected());
      if (k === '=' || k === '+') return run(() => editor.zoomStep(1));
      if (k === '-' || k === '_') return run(() => editor.zoomStep(-1));
      if (k === '0') return run(() => editor.zoomAt(1));
      if (k === 's') return run(() => toast('Saved in this browser'));
      if (code === 'KeyT' && e.altKey && e.ctrlKey) return run(() => C.tidyUp(store));
      if (['b', 'i', 'u'].includes(k)) {
        const texts = store.selected().filter((n) => n.type === 'text');
        if (texts.length) return run(() => store.transact(() => texts.forEach((n) => {
          if (k === 'b') n.text.fontWeight = n.text.fontWeight >= 600 ? 400 : 700;
          if (k === 'i') n.text.italic = !n.text.italic;
          if (k === 'u') n.text.underline = !n.text.underline;
        })));
      }
      if (code === 'Slash' && e.shiftKey) return run(() => onShortcuts && onShortcuts());
      return;
    }

    // ---- with Alt ----
    if (e.altKey) {
      if (e.shiftKey && code === 'KeyU') return run(A.union.run);
      if (e.shiftKey && code === 'KeyS') return run(A.subtract.run);
      if (e.shiftKey && code === 'KeyI') return run(A.intersect.run);
      if (e.shiftKey && code === 'KeyE') return run(A.exclude.run);
      if (/^Digit[1-3]$/.test(code)) return run(() => editor.ui('panel', { tab: { Digit1: 'file', Digit2: 'assets', Digit3: 'libraries' }[code] }));
      const map = { KeyA: 'left', KeyD: 'right', KeyH: 'hcenter', KeyW: 'top', KeyS: 'bottom', KeyV: 'vcenter' };
      if (e.shiftKey && code === 'KeyH') return run(() => C.distribute(store, 'h'));
      if (e.shiftKey && code === 'KeyV') return run(() => C.distribute(store, 'v'));
      if (e.shiftKey && code === 'KeyA') return run(() => C.removeAutoLayout(store));
      if (map[code]) return run(() => C.align(store, map[code]));
    }

    // ---- plain keys ----
    if (e.key === 'Escape') {
      return run(() => {
        if (editor.code && editor.code.interacting) { editor.code.interact(null); return; }
        if (store.overlay.editingPath) { editor.tools.move.exitPathEdit(); return; }
        if (store.tool !== 'move') { editor.setTool('move'); return; }
        const parents = [...new Set(store.selected().map((n) => n.parent).filter(Boolean))];
        if (parents.length) store.select(parents);
        else store.select([]);
      });
    }
    if (e.key === 'Enter') {
      return run(() => {
        const sel = store.selected();
        if (e.shiftKey) { C.selectParent(store); return; }
        if (sel.length === 1 && sel[0].type === 'text') { editor.textEditor.start(sel[0].id); return; }
        if (sel.length === 1 && sel[0].type === 'vector') { editor.tools.move.enterPathEdit(sel[0].id); return; }
        C.selectChildren(store);
      });
    }
    if (e.key === 'Tab') return run(() => C.selectSibling(store, e.shiftKey ? -1 : 1));
    if (e.key === 'Backspace' || e.key === 'Delete') return run(() => C.deleteSelection(store));
    if (e.key.startsWith('Arrow')) {
      const step = e.shiftKey ? 10 : 1;
      const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
      return run(() => C.nudge(store, d[0], d[1]));
    }
    if (e.shiftKey) {
      if (code === 'Digit0') return run(() => editor.zoomAt(1));
      if (code === 'Digit1') return run(() => editor.zoomToFit());
      if (code === 'Digit2') return run(() => editor.zoomToSelection());
      if (code === 'KeyA') return run(() => C.addAutoLayout(store));
      if (code === 'KeyS') return run(() => editor.setTool('section'));
      if (code === 'KeyL') return run(() => editor.setTool('arrow'));
      if (code === 'KeyP') return run(() => editor.setTool('pencil'));
      if (code === 'KeyH') return run(() => C.flip(store, 'x'));
      if (code === 'KeyV') return run(() => C.flip(store, 'y'));
      if (code === 'KeyR') return run(A.rulers.run);
      if (code === 'KeyG') return run(A.layoutGuides.run);
      if (code === 'Quote') return run(A.pixelGrid.run);
      if (code === 'KeyD') return run(A.devMode.run);
      if (code === 'KeyX') return run(A.swapFillStroke.run);
      if (code === 'KeyN') return run(A.prevFrame.run);
      if (code === 'KeyC') return run(() => { editor.comments.showAlways = !editor.comments.showAlways; editor.comments.render(); toast(editor.comments.showAlways ? 'Showing comments' : 'Comments hidden outside comment mode'); });
      if (code === 'Slash') return run(() => onShortcuts && onShortcuts());
      if (code === 'Enter') return;
      return;
    }
    const tools = { v: 'move', k: 'scale', h: 'hand', f: 'frame', a: 'frame', s: 'slice', r: 'rect', o: 'ellipse', l: 'line', p: 'pen', t: 'text', c: 'comment', b: 'code', d: 'spec' };
    if (tools[k]) return run(() => editor.setTool(tools[k]));
    if (k === 'n') return run(A.nextFrame.run);
    if (code === 'BracketRight') return run(() => C.reorder(store, 'front'));
    if (code === 'BracketLeft') return run(() => C.reorder(store, 'back'));
    if (/^[0-9]$/.test(k) && store.selection.length) return run(() => C.setOpacity(store, k === '0' ? 1 : +k / 10));
    if (k === '/' && onAskAI) return run(() => onAskAI());
  });

  listen(window, 'keyup', (e) => {
    if (e.key === ' ' || e.code === 'Space') { editor.keys.space = false; editor.updateCursor(); }
    if (e.key === 'Alt') { editor.keys.alt = false; store.emit('overlay'); }
  });
  listen(window, 'blur', () => { editor.keys.space = false; editor.keys.alt = false; });

  // ---- clipboard ----
  listen(document, 'copy', (e) => {
    if (editor.root.closest('[inert]') || isTyping(e.target) || isTyping(document.activeElement) || hasTextSelection() || !store.selection.length) return;
    clipboard = C.copy(store);
    e.clipboardData.setData('text/plain', JSON.stringify(clipboard));
    e.preventDefault();
  });
  listen(document, 'cut', (e) => {
    if (editor.root.closest('[inert]') || isTyping(e.target) || isTyping(document.activeElement) || hasTextSelection() || !store.selection.length) return;
    clipboard = C.copy(store);
    e.clipboardData.setData('text/plain', JSON.stringify(clipboard));
    e.preventDefault();
    C.deleteSelection(store);
  });
  listen(document, 'paste', (e) => {
    if (editor.root.closest('[inert]') || isTyping(e.target) || isTyping(document.activeElement)) return;
    e.preventDefault();
    // A host can take pastes it understands (another app's clipboard format, SVG markup...).
    // Handlers read the clipboard now, while the event lasts, and return true to take it.
    if (e.clipboardData) for (const handle of editor.pasteHandlers) if (handle(e.clipboardData)) return;
    const files = [...(e.clipboardData?.files || [])].filter((f) => f.type.startsWith('image/'));
    if (files.length) { editor.insertImages(files); return; }
    const text = e.clipboardData?.getData('text/plain') || '';
    let payload = null;
    try { const p = JSON.parse(text); if (p && p.kind === 'designer/nodes') payload = p; } catch { /* not ours */ }
    if (!payload && !text && clipboard) payload = clipboard;
    if (payload) { C.paste(store, payload, { viewportRect: viewportRect() }); return; }
    if (text.trim()) {
      const vr = viewportRect();
      store.transact(() => {
        const n = store.create('text', { x: Math.round(vr.x + vr.w / 2 - 50), y: Math.round(vr.y + vr.h / 2 - 10), name: text.slice(0, 40) });
        n.text.content = text;
        store.selection = [n.id];
      });
      store.emit('selection');
    }
  });

  // ---- context menu ----
  editor.root.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    const p = editor.toWorld(e.clientX, e.clientY);
    const chain = hitTest(store, p, 4 / store.view.zoom);
    const target = pickTarget(store, chain, e.metaKey || e.ctrlKey);
    if (target && !store.selection.includes(target)) store.select([target]);
    const pasteHere = () => {
      const ids = C.paste(store, clipboard, { viewportRect: viewportRect(), intoSelection: false });
      const b = store.selectionBox(ids);
      if (b) store.transact(() => ids.forEach((id) => store.moveBy(id, Math.round(p.x - b.x), Math.round(p.y - b.y))));
    };
    const selectLayer = (chain || []).slice().reverse().map((id) => ({ label: store.get(id).name, checked: store.selection.includes(id), action: () => store.select([id]) }));
    const items = contextMenu(editor, { paste: clipboard, pasteHere, selectLayer: selectLayer.length > 1 ? selectLayer : [], editAsDesign: onEditAsDesign });
    showMenu(items, e.clientX, e.clientY);
  });

  return { getClipboard: () => clipboard, unbind: () => offs.forEach((off) => off()) };
}
