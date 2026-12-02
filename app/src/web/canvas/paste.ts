// Pastes from other apps onto the canvas: layers copied in Figma, and SVG markup from anywhere.
//
// Figma's clipboard says only that the paste came from Figma. The layers themselves are read from
// what is selected in Figma (the layers that were just copied) through the Designer Bridge plugin,
// which gives editable layers. Without the plugin, the Figma desktop app's MCP server gives
// pictures; failing both, a picture or SVG on the clipboard is used, or the person is told how to
// set up the plugin.
import { toast, type Editor } from '../../../../editor/src/index.js';
import { isFigmaClipboard, svgMarkup } from '../../shared/clipboard';
import type { SimpleNode } from '../../shared/protocol';
import { api } from '../api';
import { buildNodes, placeAt } from './convert';
import { svgToNodes } from './svgPaste';

export interface FigmaPasteAnswer {
  source: 'bridge' | 'desktop' | 'none';
  nodes: SimpleNode[];
  layers: number;
  notes: string[];
  reason?: string;
}

/** Places layers in the middle of the view, selects them and returns their ids. */
export function placeInView(editor: Editor, nodes: SimpleNode[]): string[] {
  const store = editor.store;
  const ids = store.transact(() => {
    const made = buildNodes(store, nodes, {});
    // Auto layout frames take their real size first, so the paste is centred as it will look.
    store.finalize();
    const b = store.selectionBox(made);
    const v = editor.viewRect();
    if (b) placeAt(store, made, Math.round(v.x + v.w / 2 - b.w / 2), Math.round(v.y + v.h / 2 - b.h / 2));
    store.selection = made;
    return made;
  });
  store.emit('selection');
  const b = store.selectionBox(ids);
  const v = editor.viewRect();
  // Zoom out only when the paste is bigger than the view.
  if (b && (b.w > v.w || b.h > v.h)) editor.zoomToBox(b, { max: store.view.zoom });
  return ids;
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/**
 * The canvas's paste handler for other apps' clipboards. It reads the clipboard right away (the
 * browser only allows that during the paste event) and returns true when it takes the paste.
 */
export function externalPaste(editor: Editor, ask: () => Promise<FigmaPasteAnswer> = () => api<FigmaPasteAnswer>('/api/figma/paste', {})) {
  let busy = false;
  return (data: DataTransfer): boolean => {
    const html = data.getData('text/html');
    const svg = svgMarkup(data.getData('text/plain')) ?? svgMarkup(data.getData('image/svg+xml'));
    const images = [...data.files].filter((f) => f.type.startsWith('image/'));

    if (isFigmaClipboard(html)) {
      if (busy) return true;
      busy = true;
      toast('Getting the layers from Figma…');
      void ask()
        .then((r) => {
          if (r.nodes.length) {
            placeInView(editor, r.nodes);
            toast(r.source === 'bridge' ? `Pasted ${plural(r.layers, 'layer')} from Figma` : (r.notes[0] ?? 'Pasted from Figma'));
            if (r.source === 'bridge' && r.notes.length) setTimeout(() => toast(r.notes.join(' ')), 1800);
            return;
          }
          // Figma can also put a picture or SVG on the clipboard (Copy as PNG / Copy as SVG).
          if (svg && pasteSvg(editor, svg)) return;
          if (images.length) return void editor.insertImages(images);
          toast(r.reason ?? 'Could not read the layers from Figma.');
        })
        .catch((e: Error) => toast(`Could not paste from Figma: ${e.message}`))
        .finally(() => (busy = false));
      return true;
    }

    if (svg && !images.length) return pasteSvg(editor, svg);
    return false;
  };
}

function pasteSvg(editor: Editor, markup: string): boolean {
  let r: ReturnType<typeof svgToNodes>;
  try {
    r = svgToNodes(markup, { name: 'Pasted SVG' });
  } catch {
    r = null;
  }
  if (!r || !r.nodes.length) return false;
  placeInView(editor, r.nodes);
  toast(`Pasted SVG as ${plural(r.count, 'layer')}${r.notes.length ? `. ${r.notes.join(' ')}` : ''}`);
  return true;
}
