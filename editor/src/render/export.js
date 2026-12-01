// PNG, JPG and SVG export of layers, at a scale, like Figma's Export section.

import { exportSVG } from './scene.js';

export async function exportImage(store, ids, { scale = 1, format = 'PNG' } = {}) {
  // A slice exports everything on the page inside its area, like Figma.
  const slice = ids.length === 1 && store.get(ids[0])?.type === 'slice' ? store.get(ids[0]) : null;
  const box = slice ? store.worldBox(slice.id) : store.selectionBox(ids);
  const svg = slice ? exportSVG(store, store.doc.root.filter((id) => id !== slice.id), box) : exportSVG(store, ids);
  if (!svg) return null;
  if (format === 'SVG') return new Blob([svg], { type: 'image/svg+xml' });
  const w = Math.max(1, Math.ceil(box.w * scale)), h = Math.max(1, Math.ceil(box.h * scale));
  const img = new Image();
  img.decoding = 'sync';
  const url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  await new Promise((resolve, reject) => { img.onload = resolve; img.onerror = () => reject(new Error('Could not render the layer')); img.src = url; });
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const c = canvas.getContext('2d');
  if (format === 'JPG') { c.fillStyle = '#FFFFFF'; c.fillRect(0, 0, w, h); }
  c.drawImage(img, 0, 0, w, h);
  const type = format === 'JPG' ? 'image/jpeg' : 'image/png';
  return new Promise((resolve, reject) => {
    try { canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Export failed'))), type, 0.92); } catch (e) { reject(e); }
  });
}

export function saveBlob(name, blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Copies the selection to the clipboard as a PNG (Shift+Cmd+C). */
export async function copyAsPNG(store, ids = store.selection) {
  const blob = await exportImage(store, ids, { scale: 2, format: 'PNG' });
  if (!blob) return false;
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
  return true;
}

export async function exportSelection(store, ids = store.selection) {
  const done = [];
  for (const id of ids) {
    const n = store.get(id);
    const list = n.exports && n.exports.length ? n.exports : [{ scale: 1, format: 'PNG', suffix: '' }];
    for (const e of list) {
      const blob = await exportImage(store, [id], e);
      if (!blob) continue;
      const suffix = e.suffix || (e.scale !== 1 ? `@${e.scale}x` : '');
      saveBlob(`${n.name}${suffix}.${e.format.toLowerCase()}`, blob);
      done.push(n.name);
    }
  }
  return done;
}
