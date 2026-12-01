// Tools from Figma's toolbar that are not plain shapes:
// Text on path (click a shape to run text along its outline), Code (B) and Spec (D).

import { hitTest, frameAt } from '../core/hittest.js';
import { pathFor } from '../core/paths.js';
import { solid } from '../core/model.js';

const PATHABLE = new Set(['ellipse', 'rect', 'polygon', 'star', 'line', 'arrow', 'vector']);

/** The outline of a shape in its own box (0,0 at its top-left), for text on path. */
export function outlineOf(n) {
  return pathFor({ ...n, x: 0, y: 0, rotation: 0 });
}

export class TextPathTool {
  constructor(editor) {
    this.editor = editor;
    this.cursor = 'text';
  }
  get store() { return this.editor.store; }

  target(p) {
    const chain = hitTest(this.store, p, 4);
    const last = chain && this.store.get(chain[chain.length - 1]);
    return last && PATHABLE.has(last.type) ? last : null;
  }

  onHover(e, p) { const t = this.target(p); this.store.setHover(t ? t.id : null); }

  onDown(e, p) {
    const store = this.store;
    const shape = this.target(p);
    store.checkpoint();
    let n;
    if (shape) {
      n = store.create('text', { x: shape.x, y: shape.y, w: Math.max(1, shape.w), h: Math.max(1, shape.h), rotation: shape.rotation || 0, name: 'Text on path' }, shape.parent);
      n.textPath = outlineOf(shape);
    } else {
      // No shape under the pointer: start from a gentle arc, like Figma's empty-canvas default.
      const parent = frameAt(store, p);
      const lp = store.worldToParent(parent, p);
      n = store.create('text', { x: Math.round(lp.x - 100), y: Math.round(lp.y - 30), w: 200, h: 60, name: 'Text on path' }, parent);
      n.textPath = 'M0 60Q100 -20 200 60';
    }
    n.text.content = 'Type along the path';
    n.text.autoResize = 'fixed';
    store.finalize();
    store.selection = [n.id];
    store.emit('selection');
    store.commit();
    this.editor.setTool('move');
  }
  onMove() {}
  onUp() {}
}

/** Code (B): drop a box where a code component goes; the host app fills it from its component list. */
export class CodeTool {
  constructor(editor) { this.editor = editor; this.cursor = 'crosshair'; }
  get store() { return this.editor.store; }
  onHover() { this.store.setHover(null); }
  onDown(e, p) {
    this.editor.setTool('move');
    this.editor.ui('code-components', { at: { x: Math.round(p.x), y: Math.round(p.y) } });
  }
  onMove() {}
  onUp() {}
}

/** Spec (D): a written spec card on the canvas, next to the designs it explains. */
export class SpecTool {
  constructor(editor) { this.editor = editor; this.cursor = 'crosshair'; }
  get store() { return this.editor.store; }
  onHover() { this.store.setHover(null); }
  onDown(e, p) {
    const store = this.store;
    store.checkpoint();
    const parent = frameAt(store, p);
    const lp = store.worldToParent(parent, p);
    const card = store.create('frame', { x: Math.round(lp.x), y: Math.round(lp.y), w: 400, h: 260, name: 'Spec', radius: 12 }, parent);
    card.fills = [solid('#FFFFFF')];
    card.strokes = [solid('#E6E6E6')];
    card.strokeWidth = 1;
    card.spec = true;
    card.layout = { mode: 'vertical', gap: 12, padding: { t: 24, r: 24, b: 24, l: 24 }, primary: 'start', counter: 'start' };
    card.sizing = { h: 'fixed', v: 'hug' };
    const add = (content, size, weight, color) => {
      const t = store.create('text', { x: 24, y: 24, w: 352, h: 20, name: content.split('\n')[0].slice(0, 30) }, card.id);
      Object.assign(t.text, { content, fontSize: size, fontWeight: weight, autoResize: 'height' });
      t.fills = [solid(color)];
      t.sizing = { h: 'fill', v: 'hug' };
    };
    add('SPEC', 11, 600, '#8A8A8A');
    add('Title', 24, 700, '#1E1E1E');
    add('What this is for, who it helps, and what done looks like.', 14, 400, '#444444');
    add('Requirements\n• \n• ', 14, 400, '#444444');
    store.finalize();
    store.selection = [card.id];
    store.emit('selection');
    store.commit();
    this.editor.setTool('move');
  }
  onMove() {}
  onUp() {}
}
