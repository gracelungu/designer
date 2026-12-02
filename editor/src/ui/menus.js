// Menus: the main menu (Edit, View, Object, Text, Arrange…), the zoom/view menu and the
// context menu all come from one list of actions so labels and shortcuts stay the same everywhere.

import * as C from '../core/commands.js';
import * as F from '../core/structure.js';
import { toast } from './dom.js';
import { copyAsPNG, exportSelection, exportImage, saveBlob } from '../render/export.js';
import { exportSVG } from '../render/scene.js';
import { cssFor } from './inspect.js';

export function actions(editor) {
  const store = editor.store;
  const sel = () => store.selected();
  const has = () => store.selection.length > 0;
  const texts = () => sel().filter((n) => n.type === 'text');
  const textSet = (fn) => store.transact(() => texts().forEach(fn));
  const instance = () => sel().some(F.isInstance);
  const inInstance = () => store.selection.length === 1 && !!F.mainOf(store, store.selection[0]);
  const vo = editor.viewOptions;
  const a = (label, key, run, enabled = () => true, checked) => ({ label, key, run, enabled, checked });
  return {
    undo: a('Undo', 'Mod Z', () => store.undo(), () => store.undoStack.length > 0),
    redo: a('Redo', 'Shift Mod Z', () => store.redo(), () => store.redoStack.length > 0),
    copy: a('Copy', 'Mod C', () => document.execCommand('copy'), has),
    cut: a('Cut', 'Mod X', () => document.execCommand('cut'), has),
    paste: a('Paste', 'Mod V', () => editor.pasteClipboard && editor.pasteClipboard()),
    duplicate: a('Duplicate', 'Mod D', () => C.duplicate(store), has),
    delete: a('Delete', 'Delete', () => C.deleteSelection(store), has),
    selectAll: a('Select all', 'Mod A', () => C.selectAll(store)),
    selectInverse: a('Select inverse', 'Shift Mod A', () => {
      const parent = sel()[0]?.parent ?? null;
      store.select(store.childIds(parent).filter((id) => !store.selection.includes(id)));
    }, has),
    selectMatching: a('Select all with same properties', 'Alt Mod A', () => {
      const n = sel()[0];
      const key = (m) => JSON.stringify([m.type, m.fills, m.strokes, m.radius, m.text && { ...m.text, content: '' }]);
      store.select(store.allIds().filter((id) => key(store.get(id)) === key(n)));
    }, () => store.selection.length === 1),
    selectNone: a('Select none', 'Esc', () => store.select([]), has),
    copyProps: a('Copy properties', 'Alt Mod C', () => { C.copyProperties(store); toast('Properties copied'); }, has),
    pasteProps: a('Paste properties', 'Alt Mod V', () => C.pasteProperties(store), has),
    copyPNG: a('Copy as PNG', 'Shift Mod C', () => copyAsPNG(store).then(() => toast('Copied as PNG'), () => toast('Could not copy as PNG')), has),
    copySVG: a('Copy as SVG', '', () => navigator.clipboard.writeText(exportSVG(store, store.selection)).then(() => toast('Copied as SVG')), has),
    copyCSS: a('Copy as code', '', () => navigator.clipboard.writeText(sel().map((n) => cssFor(store, n)).join('\n\n')).then(() => toast('CSS copied')), has),
    copyLink: a('Copy link to selection', '', () => { navigator.clipboard.writeText(`${location.href.split('#')[0]}#node=${store.selection[0]}`); toast('Link copied'); }, has),
    pasteReplace: a('Paste to replace', 'Shift Mod R', () => editor.pasteToReplace && editor.pasteToReplace(), has),
    rename: a('Rename', 'Mod R', () => editor.renameSelected && editor.renameSelected(), () => store.selection.length === 1),

    group: a('Group selection', 'Mod G', () => C.group(store), has),
    ungroup: a('Ungroup', 'Shift Mod G', () => C.ungroup(store), () => sel().some((n) => n.children)),
    frame: a('Frame selection', 'Alt Mod G', () => C.frameSelection(store), has),
    autoLayout: a('Add auto layout', 'Shift A', () => C.addAutoLayout(store), has),
    removeAutoLayout: a('Remove auto layout', 'Alt Shift A', () => C.removeAutoLayout(store), () => sel().some((n) => n.layout)),
    component: a('Create component', 'Alt Mod K', () => F.createComponent(store), () => has() && !sel().some((n) => n.component)),
    variants: a('Combine as variants', '', () => F.combineAsVariants(store), () => sel().length > 1 && sel().every(F.isMain)),
    detach: a('Detach instance', 'Alt Mod B', () => F.detachInstance(store), instance),
    reset: a('Reset all changes', '', () => F.resetInstance(store), instance),
    goToMain: a('Go to main component', '', () => goToMain(editor), inInstance),
    mask: a('Use as mask', 'Ctrl Mod M', () => F.useAsMask(store), has),
    union: a('Union selection', 'Alt Shift U', () => F.booleanOp(store, 'union'), () => sel().length > 1 || sel()[0]?.boolean),
    subtract: a('Subtract selection', 'Alt Shift S', () => F.booleanOp(store, 'subtract'), () => sel().length > 1 || sel()[0]?.boolean),
    intersect: a('Intersect selection', 'Alt Shift I', () => F.booleanOp(store, 'intersect'), () => sel().length > 1 || sel()[0]?.boolean),
    exclude: a('Exclude selection', 'Alt Shift E', () => F.booleanOp(store, 'exclude'), () => sel().length > 1 || sel()[0]?.boolean),
    flipH: a('Flip horizontal', 'Shift H', () => C.flip(store, 'x'), has),
    flipV: a('Flip vertical', 'Shift V', () => C.flip(store, 'y'), has),
    rotate180: a('Rotate 180°', '', () => store.transact(() => sel().forEach((n) => { n.rotation = ((n.rotation + 180 + 180) % 360) - 180; })), has),
    rotateCW: a('Rotate 90° right', '', () => store.transact(() => sel().forEach((n) => { n.rotation = ((n.rotation - 90 + 540) % 360) - 180; })), has),
    rotateCCW: a('Rotate 90° left', '', () => store.transact(() => sel().forEach((n) => { n.rotation = ((n.rotation + 90 + 540) % 360) - 180; })), has),
    swapFillStroke: a('Swap fill and stroke', 'Shift X', () => store.transact(() => sel().forEach((n) => { const f = n.fills; n.fills = n.strokes || []; n.strokes = f || []; if (n.strokes.length && !n.strokeWidth) n.strokeWidth = 1; })), has),
    hide: a('Show/hide selection', 'Shift Mod H', () => C.toggle(store, 'visible'), has),
    lock: a('Lock/unlock selection', 'Shift Mod L', () => C.toggle(store, 'locked'), has),

    bold: a('Bold', 'Mod B', () => textSet((n) => { n.text.fontWeight = n.text.fontWeight >= 600 ? 400 : 700; }), () => texts().length > 0),
    italic: a('Italic', 'Mod I', () => textSet((n) => { n.text.italic = !n.text.italic; }), () => texts().length > 0),
    underline: a('Underline', 'Mod U', () => textSet((n) => { n.text.underline = !n.text.underline; }), () => texts().length > 0),
    strike: a('Strikethrough', 'Shift Mod X', () => textSet((n) => { n.text.strike = !n.text.strike; }), () => texts().length > 0),
    alignTextLeft: a('Text align left', 'Alt Mod L', () => textSet((n) => { n.text.align = 'left'; }), () => texts().length > 0),
    alignTextCenter: a('Text align center', 'Alt Mod T', () => textSet((n) => { n.text.align = 'center'; }), () => texts().length > 0),
    alignTextRight: a('Text align right', 'Alt Mod R', () => textSet((n) => { n.text.align = 'right'; }), () => texts().length > 0),
    upper: a('Uppercase', '', () => textSet((n) => { n.text.textCase = n.text.textCase === 'upper' ? 'none' : 'upper'; }), () => texts().length > 0),
    lower: a('Lowercase', '', () => textSet((n) => { n.text.textCase = n.text.textCase === 'lower' ? 'none' : 'lower'; }), () => texts().length > 0),

    front: a('Bring to front', ']', () => C.reorder(store, 'front'), has),
    forward: a('Bring forward', 'Mod ]', () => C.reorder(store, 'forward'), has),
    backward: a('Send backward', 'Mod [', () => C.reorder(store, 'backward'), has),
    back: a('Send to back', '[', () => C.reorder(store, 'back'), has),
    alignLeft: a('Align left', 'Alt A', () => C.align(store, 'left'), has),
    alignHCenter: a('Align horizontal centers', 'Alt H', () => C.align(store, 'hcenter'), has),
    alignRight: a('Align right', 'Alt D', () => C.align(store, 'right'), has),
    alignTop: a('Align top', 'Alt W', () => C.align(store, 'top'), has),
    alignVCenter: a('Align vertical centers', 'Alt V', () => C.align(store, 'vcenter'), has),
    alignBottom: a('Align bottom', 'Alt S', () => C.align(store, 'bottom'), has),
    distH: a('Distribute horizontal spacing', 'Alt Shift H', () => C.distribute(store, 'h'), () => store.selection.length > 2),
    distV: a('Distribute vertical spacing', 'Alt Shift V', () => C.distribute(store, 'v'), () => store.selection.length > 2),
    tidy: a('Tidy up', 'Ctrl Alt T', () => C.tidyUp(store), () => store.selection.length > 1),

    zoomIn: a('Zoom in', 'Mod +', () => editor.zoomStep(1)),
    zoomOut: a('Zoom out', 'Mod -', () => editor.zoomStep(-1)),
    zoomFit: a('Zoom to fit', 'Shift 1', () => editor.zoomToFit()),
    zoomSel: a('Zoom to selection', 'Shift 2', () => editor.zoomToSelection(), has),
    zoom50: a('Zoom to 50%', '', () => editor.zoomAt(0.5)),
    zoom100: a('Zoom to 100%', 'Shift 0', () => editor.zoomAt(1)),
    zoom200: a('Zoom to 200%', '', () => editor.zoomAt(2)),
    prevFrame: a('Previous frame', 'Shift N', () => frameStep(editor, -1)),
    nextFrame: a('Next frame', 'N', () => frameStep(editor, 1)),
    pixelGrid: a('Pixel grid', "Shift '", () => editor.setViewOption('pixelGrid'), undefined, () => vo.pixelGrid),
    snapPixel: a('Snap to pixel grid', "Shift Mod '", () => editor.setViewOption('snapToPixel'), undefined, () => vo.snapToPixel),
    layoutGuides: a('Layout guides', 'Shift G', () => editor.setViewOption('layoutGuides'), undefined, () => vo.layoutGuides),
    rulers: a('Rulers', 'Shift R', () => editor.setViewOption('rulers'), undefined, () => vo.rulers),
    outlines: a('Outlines', 'Mod Y', () => editor.setViewOption('outlines'), undefined, () => vo.outlines),
    comments: a('Comments', 'Shift C', () => { editor.comments.showAlways = !editor.comments.showAlways; editor.comments.render(); }, undefined, () => editor.comments.showAlways),
    minimize: a('Minimize UI', 'Shift Mod \\', () => editor.ui('minimize-ui')),
    hideUI: a('Show/hide UI', 'Mod \\', () => editor.ui('hide-ui')),
    devMode: a('Code view', 'Shift D', () => editor.ui('dev-mode')),
    present: a('Present', 'Alt Mod Enter', () => editor.ui('present')),
    exportSel: a('Export…', 'Shift Mod E', () => exportSelection(store).then((d) => d.length && toast(`Exported ${d.length} file${d.length > 1 ? 's' : ''}`)), has),
    exportPage: a('Export frames to PNG', '', async () => {
      for (const n of F.topFrames(store)) saveBlob(`${n.name}.png`, await exportImage(store, [n.id], { scale: 1, format: 'PNG' }));
    }, () => F.topFrames(store).length > 0),
    placeImage: a('Place image…', 'Shift Mod K', () => editor.pickImages()),
    shortcuts: a('Keyboard shortcuts', 'Ctrl Shift ?', () => editor.showShortcuts && editor.showShortcuts()),
    addPage: a('Add new page', '', () => F.addPage(store)),
  };
}

const item = (A, id) => {
  const x = A[id];
  return { label: x.label, shortcut: x.key, action: x.run, disabled: !x.enabled(), checked: x.checked ? x.checked() : false };
};

export function zoomMenu(editor) {
  const A = actions(editor);
  const i = (id) => item(A, id);
  return [
    i('zoomIn'), i('zoomOut'), i('zoomFit'), i('zoomSel'), i('zoom50'), i('zoom100'), i('zoom200'),
    '-', i('prevFrame'), i('nextFrame'),
    '-', i('pixelGrid'), i('snapPixel'), i('layoutGuides'), i('rulers'), i('outlines'), i('comments'),
  ];
}

/** The main menu: host items (File) first, then the editor's own menus. */
export function mainMenu(editor, { file = [], help = [], backToFiles } = {}) {
  const A = actions(editor);
  const i = (id) => item(A, id);
  return [
    { label: 'Back to files', disabled: !backToFiles, action: backToFiles },
    { label: 'Commands…', shortcut: 'Mod K', action: () => (editor.toolbar ? editor.toolbar.openActions() : editor.ui('actions')) },
    '-',
    { label: 'File', items: [...file, file.length ? '-' : null, i('placeImage'), i('exportSel'), i('exportPage')] },
    { label: 'Edit', items: [i('undo'), i('redo'), '-', i('copy'), i('cut'), i('paste'), i('pasteReplace'), i('duplicate'), i('delete'), '-', i('copyPNG'), i('copySVG'), i('copyCSS'), i('copyProps'), i('pasteProps'), '-', i('selectAll'), i('selectMatching'), i('selectInverse'), i('selectNone')] },
    { label: 'View', items: [i('pixelGrid'), i('snapPixel'), i('layoutGuides'), i('rulers'), i('outlines'), i('comments'), '-', i('minimize'), i('hideUI'), i('devMode'), '-', i('zoomIn'), i('zoomOut'), i('zoom100'), i('zoomFit'), i('zoomSel'), '-', i('prevFrame'), i('nextFrame')] },
    { label: 'Object', items: [i('group'), i('ungroup'), i('frame'), '-', i('autoLayout'), i('removeAutoLayout'), '-', i('component'), i('variants'), i('detach'), i('reset'), i('goToMain'), '-', i('mask'), { label: 'Boolean groups', items: [i('union'), i('subtract'), i('intersect'), i('exclude')] }, '-', i('flipH'), i('flipV'), i('rotate180'), i('rotateCW'), i('rotateCCW'), '-', i('swapFillStroke'), i('hide'), i('lock')] },
    { label: 'Text', items: [i('bold'), i('italic'), i('underline'), i('strike'), '-', i('alignTextLeft'), i('alignTextCenter'), i('alignTextRight'), '-', i('upper'), i('lower')] },
    { label: 'Arrange', items: [i('front'), i('forward'), i('backward'), i('back'), '-', i('alignLeft'), i('alignHCenter'), i('alignRight'), i('alignTop'), i('alignVCenter'), i('alignBottom'), '-', i('distH'), i('distV'), i('tidy')] },
    '-',
    { label: 'Preferences', items: [
      { label: 'Snap to pixel grid', checked: editor.viewOptions.snapToPixel, action: () => editor.setViewOption('snapToPixel') },
      { label: 'Theme', items: ['light', 'dark', 'system'].map((t) => ({ label: t[0].toUpperCase() + t.slice(1), checked: (document.documentElement.dataset.theme || 'system') === t, action: () => setTheme(t) })) },
    ] },
    { label: 'Help and account', items: [i('shortcuts'), ...help] },
  ];
}

export function setTheme(t) {
  if (t === 'system') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = t;
  try { localStorage.setItem('dz.theme', t); } catch { /* private mode */ }
}
try { const t = localStorage.getItem('dz.theme'); if (t && t !== 'system') document.documentElement.dataset.theme = t; } catch { /* private mode */ }

/** Right-click menu on a layer (or the canvas), with submenus. */
export function contextMenu(editor, { paste, pasteHere, selectLayer = [], editAsDesign } = {}) {
  const A = actions(editor);
  const i = (id) => item(A, id);
  const store = editor.store;
  const sel = store.selected();
  const has = sel.length > 0;
  if (!has) {
    return [
      { label: 'Paste here', disabled: !paste, action: pasteHere },
      '-',
      i('pixelGrid'), i('rulers'), i('layoutGuides'), i('outlines'),
      '-',
      i('zoomFit'), i('zoom100'),
    ];
  }
  const inst = sel.some(F.isInstance);
  const live = sel.length === 1 && sel[0].type === 'code' && sel[0].code?.kind === 'component' ? sel[0] : null;
  return [
    live && editAsDesign ? { label: 'Edit as design', shortcut: 'Alt Mod E', action: () => editAsDesign(live.id) } : null,
    live && editAsDesign ? '-' : null,
    i('copy'), i('cut'), { label: 'Paste here', disabled: !paste, action: pasteHere }, i('pasteReplace'),
    { label: 'Copy/Paste as', items: [i('copyPNG'), i('copySVG'), i('copyCSS'), i('copyLink'), '-', i('copyProps'), i('pasteProps')] },
    selectLayer.length ? { label: 'Select layer', items: selectLayer } : null,
    '-',
    i('front'), i('forward'), i('backward'), i('back'),
    '-',
    i('group'), i('ungroup'), i('frame'),
    '-',
    i('autoLayout'), sel.some((n) => n.layout) ? i('removeAutoLayout') : null,
    '-',
    inst ? i('goToMain') : null, inst ? i('detach') : null, inst ? i('reset') : null,
    !sel.some((n) => n.component) ? i('component') : null,
    sel.length > 1 && sel.every(F.isMain) ? i('variants') : null,
    sel.length === 1 && sel[0].isMask ? { label: 'Remove mask', shortcut: 'Ctrl Mod M', action: A.mask.run } : i('mask'),
    sel.length > 1 ? { label: 'Boolean groups', items: [i('union'), i('subtract'), i('intersect'), i('exclude')] } : null,
    '-',
    i('flipH'), i('flipV'),
    '-',
    { ...i('hide'), label: sel.every((n) => !n.visible) ? 'Show' : 'Hide' },
    { ...i('lock'), label: sel.every((n) => n.locked) ? 'Unlock' : 'Lock' },
    i('rename'),
    '-',
    i('zoomSel'), { ...i('exportSel'), label: 'Export…' },
  ];
}

export function goToMain(editor) {
  const store = editor.store;
  const main = F.mainOf(store, store.selection[0]);
  if (!main) return;
  const page = F.pageOf(store, main.id);
  if (page && page !== store.doc.pageId) F.switchPage(store, page);
  store.select([main.id]);
  editor.zoomToSelection();
}

function frameStep(editor, dir) {
  const store = editor.store;
  const frames = F.topFrames(store).sort((a, b) => a.y - b.y || a.x - b.x);
  if (!frames.length) return;
  const cur = frames.findIndex((f) => store.selection.includes(f.id) || F.topFrameOf(store, store.selection[0])?.id === f.id);
  const next = frames[(cur + dir + frames.length) % frames.length];
  store.select([next.id]);
  editor.zoomToSelection();
}
