// Rulers along the top and left of the canvas (Shift+R) and the guides dragged out of them.
// Guides live on the page (doc.page.guides: [{ axis: 'x' | 'y', pos }]); 'x' guides are vertical lines.

const SIZE = 20;
const STEPS = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000];
const GUIDE = '#F24822';

export class Rulers {
  constructor(editor) {
    this.editor = editor;
    const el = document.createElement('div');
    el.className = 'dz-rulers';
    el.innerHTML = '<canvas class="dz-ruler dz-ruler-top"></canvas><canvas class="dz-ruler dz-ruler-left"></canvas><div class="dz-ruler-corner"></div><div class="dz-guide-layer"></div>';
    editor.root.append(el);
    this.el = el;
    this.top = el.querySelector('.dz-ruler-top');
    this.left = el.querySelector('.dz-ruler-left');
    this.guideLayer = el.querySelector('.dz-guide-layer');
    this.top.addEventListener('pointerdown', (e) => this.startNew(e, 'y'));
    this.left.addEventListener('pointerdown', (e) => this.startNew(e, 'x'));
    editor.store.on((ch) => { if (ch.has('view') || ch.has('doc') || ch.has('selection') || ch.has('page') || ch.has('options')) this.render(); });
    new ResizeObserver(() => this.render()).observe(editor.root);
    this.render();
  }

  get store() { return this.editor.store; }
  guides() { return this.store.doc.page.guides || (this.store.doc.page.guides = []); }

  startNew(e, axis) {
    e.preventDefault(); e.stopPropagation();
    this.store.checkpoint();
    const g = { axis, pos: 0 };
    this.guides().push(g);
    this.drag(e, g);
  }

  drag(e, g) {
    const ed = this.editor;
    const target = e.currentTarget || e.target;
    try { target.setPointerCapture(e.pointerId); } catch { /* fine */ }
    const move = (ev) => {
      const w = ed.toWorld(ev.clientX, ev.clientY);
      g.pos = Math.round(g.axis === 'x' ? w.x : w.y);
      this.dragging = { g, x: ev.clientX, y: ev.clientY };
      this.render();
    };
    const up = (ev) => {
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', up);
      this.dragging = null;
      const r = ed.rect();
      const onRuler = g.axis === 'x' ? ev.clientX - r.left < SIZE : ev.clientY - r.top < SIZE;
      if (onRuler || ev.clientX < r.left || ev.clientY < r.top) {
        const list = this.guides();
        list.splice(list.indexOf(g), 1);
      }
      this.store.commit();
      this.render();
    };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', up);
    move(e);
  }

  render() {
    const ed = this.editor;
    const on = !!ed.viewOptions.rulers;
    this.el.classList.toggle('on', on);
    const r = ed.root.getBoundingClientRect();
    if (on) {
      this.draw(this.top, r.width, SIZE, 'x');
      this.draw(this.left, SIZE, r.height, 'y');
    }
    // guides (shown whenever rulers are on, like Figma)
    const v = this.store.view;
    this.guideLayer.replaceChildren();
    if (!on) return;
    for (const g of this.guides()) {
      const d = document.createElement('div');
      d.className = `dz-guide dz-guide-${g.axis}`;
      const p = g.axis === 'x' ? g.pos * v.zoom + v.x : g.pos * v.zoom + v.y;
      if (g.axis === 'x') d.style.left = `${p - 2}px`; else d.style.top = `${p - 2}px`;
      d.title = `${g.pos}`;
      d.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); this.store.checkpoint(); this.drag(e, g); });
      if (this.dragging && this.dragging.g === g) d.dataset.label = String(g.pos);
      this.guideLayer.append(d);
    }
  }

  draw(canvas, w, h, axis) {
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      canvas.style.width = `${w}px`; canvas.style.height = `${h}px`;
    }
    const c = canvas.getContext('2d');
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    const css = getComputedStyle(this.editor.root);
    const bg = css.getPropertyValue('--bg').trim() || '#fff';
    const fg = css.getPropertyValue('--muted').trim() || '#6b6b6b';
    const line = css.getPropertyValue('--line').trim() || '#e6e6e6';
    c.fillStyle = bg; c.fillRect(0, 0, w, h);
    const v = this.store.view;
    const zoom = v.zoom, off = axis === 'x' ? v.x : v.y;
    const len = axis === 'x' ? w : h;
    // selection band
    const box = this.store.selection.length ? this.store.selectionBox() : null;
    if (box) {
      const a = (axis === 'x' ? box.x : box.y) * zoom + off;
      const b = (axis === 'x' ? box.x + box.w : box.y + box.h) * zoom + off;
      c.fillStyle = 'rgba(13,153,255,0.16)';
      if (axis === 'x') c.fillRect(a, 0, b - a, h); else c.fillRect(0, a, w, b - a);
    }
    const step = STEPS.find((s) => s * zoom >= 50) || STEPS[STEPS.length - 1];
    const minor = step / 5;
    const start = Math.floor((-off) / zoom / step) * step;
    c.strokeStyle = fg; c.fillStyle = fg; c.lineWidth = 1;
    c.font = '9px Inter, system-ui, sans-serif';
    c.beginPath();
    for (let wv = start; wv * zoom + off < len; wv += minor) {
      const p = Math.round(wv * zoom + off) + 0.5;
      if (p < SIZE) continue;
      const major = Math.abs(wv / step - Math.round(wv / step)) < 1e-6;
      const t = major ? 6 : 3;
      if (axis === 'x') { c.moveTo(p, h); c.lineTo(p, h - t); } else { c.moveTo(w, p); c.lineTo(w - t, p); }
      if (major) {
        const label = String(Math.round(wv));
        if (box && Math.abs(wv - (axis === 'x' ? box.x : box.y)) * zoom < 24) continue;
        if (box && Math.abs(wv - (axis === 'x' ? box.x + box.w : box.y + box.h)) * zoom < 24) continue;
        if (axis === 'x') c.fillText(label, p + 3, 10);
        else { c.save(); c.translate(10, p - 3); c.rotate(-Math.PI / 2); c.fillText(label, 0, 0); c.restore(); }
      }
    }
    c.stroke();
    if (box) {
      c.fillStyle = '#0D99FF';
      for (const wv of axis === 'x' ? [box.x, box.x + box.w] : [box.y, box.y + box.h]) {
        const p = wv * zoom + off;
        const label = String(Math.round(wv));
        if (axis === 'x') c.fillText(label, p + 3, 10);
        else { c.save(); c.translate(10, p - 3); c.rotate(-Math.PI / 2); c.fillText(label, 0, 0); c.restore(); }
      }
    }
    for (const g of this.guides().filter((q) => q.axis === axis)) {
      const p = g.pos * zoom + off;
      c.fillStyle = GUIDE;
      if (axis === 'x') c.fillRect(p - 0.5, 0, 1, h); else c.fillRect(0, p - 0.5, w, 1);
    }
    c.fillStyle = line;
    if (axis === 'x') c.fillRect(0, h - 1, w, 1); else c.fillRect(w - 1, 0, 1, h);
  }
}
