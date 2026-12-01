// Pencil (Shift+P): freehand strokes, simplified and smoothed into a vector.

import * as G from '../core/geometry.js';
import { createVectorFromWorld } from './pen.js';

export class PencilTool {
  constructor(editor, { brush = false } = {}) {
    this.editor = editor;
    this.cursor = 'crosshair';
    this.points = null;
    // The brush (Draw mode) lays down a thick, soft, round-capped stroke; the pencil a thin one.
    this.brush = brush;
    this.width = brush ? 8 : 2;
    this.color = brush ? '#1E1E1E' : '#000000';
  }
  get store() { return this.editor.store; }

  onHover() { this.store.setHover(null); }

  onDown(e, p) {
    this.points = [p];
    this.store.setOverlay({ pencil: this.points, pencilWidth: this.width });
  }
  onMove(e, p) {
    if (!this.points) return;
    const last = this.points[this.points.length - 1];
    if (Math.hypot(p.x - last.x, p.y - last.y) * this.store.view.zoom < 1.5) return;
    this.points.push(p);
    this.store.setOverlay({ pencil: this.points });
  }
  onUp() {
    const pts = this.points;
    this.points = null;
    this.store.setOverlay({ pencil: null });
    if (!pts || pts.length < 2) return;
    const simple = G.simplify(pts, 1.2 / this.store.view.zoom);
    const smooth = G.smoothPoints(simple);
    let id;
    this.store.transact(() => {
      const n = createVectorFromWorld(this.store, smooth, false, { strokeWidth: this.width, strokes: [{ type: 'solid', color: this.color, opacity: 1, visible: true }] });
      n.name = this.brush ? 'Brush stroke' : this.store.nextName('vector');
      if (this.brush) { n.strokeLinecap = 'round'; n.strokes[0].opacity = 0.9; }
      id = n.id;
    });
    this.store.select([id]);
  }
}
