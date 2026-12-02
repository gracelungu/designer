// Turns pasted SVG markup into canvas layers. Rectangles, circles, ellipses and text become editable
// shapes, groups stay groups, and a clipped group becomes a frame. Anything the canvas can't draw as
// a simple shape (paths, icons, gradients, image fills) comes in as a picture of exactly that part,
// so the paste looks right and the simple parts can still be edited.
//
// The markup is measured by mounting it, hidden, in the page: the browser works out transforms,
// inherited styles and sizes. Scripts, event handlers and outside links are removed first.
import type { SimpleNode } from '../../shared/protocol';
import { parseColor } from './convert';

export interface SvgPasteResult {
  nodes: SimpleNode[];
  count: number;
  notes: string[];
}

type Box = { x: number; y: number; w: number; h: number };

/** Elements that hold definitions or metadata, never drawn on their own. */
const NOT_DRAWN = new Set(['defs', 'title', 'desc', 'metadata', 'style', 'clippath', 'mask', 'lineargradient', 'radialgradient', 'pattern', 'filter', 'symbol', 'marker', 'script', 'foreignobject', 'switch']);
const CONTAINER = new Set(['g', 'a', 'svg']);
/** Styles a picture must carry, because the element inherited them from outside the picture. */
const INHERITED = ['fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-linecap', 'stroke-linejoin', 'stroke-dasharray', 'font-family', 'font-size', 'font-weight', 'font-style', 'letter-spacing'];

const round = (v: number) => Math.round(v * 100) / 100;

/** Pasted markup is untrusted: drop anything that could run or reach the network. */
function sanitize(root: Element) {
  for (const el of [...root.querySelectorAll('script, foreignObject, iframe')]) el.remove();
  for (const el of [root, ...root.querySelectorAll('*')]) {
    for (const a of [...el.attributes]) {
      if (/^on/i.test(a.name)) el.removeAttribute(a.name);
      else if (/(^|:)href$/i.test(a.name) && !/^\s*(#|data:image\/(png|jpe?g|gif|webp);)/i.test(a.value)) el.removeAttribute(a.name);
    }
  }
}

function size(src: Element): { w: number; h: number } {
  const vb = (src.getAttribute('viewBox') ?? '').split(/[\s,]+/).map(Number);
  const dim = (attr: string, fallback: number | undefined) => {
    const v = src.getAttribute(attr) ?? '';
    return /%$/.test(v.trim()) || !parseFloat(v) ? fallback : parseFloat(v);
  };
  const w = dim('width', vb.length === 4 ? vb[2] : undefined) ?? 300;
  const h = dim('height', vb.length === 4 ? vb[3] : undefined) ?? 150;
  return { w, h };
}

/** A colour from computed style ('rgb(...)', 'none', 'url(#x)') times an opacity, as hex. */
function paint(value: string, opacity: number): { color?: string; url?: boolean } {
  if (!value || value === 'none') return {};
  if (value.startsWith('url(')) return { url: true };
  const c = parseColor(value);
  if (!c) return {};
  const a = c.opacity * opacity;
  return { color: a < 0.999 ? `${c.color}${Math.round(a * 255).toString(16).padStart(2, '0')}`.toUpperCase() : c.color };
}

export function svgToNodes(markup: string, opts: { maxLayers?: number; name?: string } = {}): SvgPasteResult | null {
  const parsed = new DOMParser().parseFromString(markup, 'image/svg+xml');
  const src = parsed.documentElement;
  if (src.nodeName.toLowerCase() !== 'svg' || parsed.getElementsByTagName('parsererror').length) return null;
  sanitize(src);
  const { w, h } = size(src);

  const holder = document.createElement('div');
  holder.style.cssText = 'position:fixed;left:-100000px;top:0;width:0;height:0;overflow:hidden;opacity:0;pointer-events:none';
  const svg = document.importNode(src, true) as unknown as SVGSVGElement;
  svg.setAttribute('width', String(w));
  svg.setAttribute('height', String(h));
  svg.style.cssText = 'position:absolute;left:0;top:0;display:block';
  holder.append(svg);
  document.body.append(holder);

  const max = opts.maxLayers ?? 2000;
  let count = 0;
  const notes = new Set<string>();
  const origin = svg.getBoundingClientRect();
  const byId = new Map<string, Element>();
  for (const el of svg.querySelectorAll('[id]')) byId.set(el.id, el);

  const boxOf = (el: Element): Box => {
    const r = el.getBoundingClientRect();
    return { x: round(r.left - origin.left), y: round(r.top - origin.top), w: round(r.width), h: round(r.height) };
  };
  const ctm = (el: SVGGraphicsElement) => {
    const m = el.getScreenCTM();
    return m ? { a: m.a, b: m.b, c: m.c, d: m.d, e: m.e - origin.left, f: m.f - origin.top } : null;
  };
  const straight = (m: ReturnType<typeof ctm>) => !!m && Math.abs(m.b) < 1e-6 && Math.abs(m.c) < 1e-6 && m.a > 0 && m.d > 0;

  /** Definitions (gradients, clips, patterns...) a piece of markup points at, and what they point at. */
  const defsFor = (text: string) => {
    const seen = new Set<string>();
    const out: string[] = [];
    const queue = [text];
    while (queue.length) {
      const t = queue.pop()!;
      for (const m of t.matchAll(/url\(\s*['"]?#([^'")\s]+)['"]?\s*\)|href="#([^"]+)"/g)) {
        const id = m[1] ?? m[2];
        if (seen.has(id)) continue;
        seen.add(id);
        const el = byId.get(id);
        if (!el) continue;
        const s = new XMLSerializer().serializeToString(el);
        out.push(s);
        queue.push(s);
      }
    }
    return out.join('');
  };

  /** A picture of exactly this element, at its place. */
  const picture = (el: SVGGraphicsElement, name: string): SimpleNode | null => {
    const b = boxOf(el);
    const m = ctm(el);
    if (!m || (b.w <= 0 && b.h <= 0)) return null;
    const cs = getComputedStyle(el);
    const pad = cs.stroke && cs.stroke !== 'none' ? (parseFloat(cs.strokeWidth) || 1) * Math.max(Math.abs(m.a), Math.abs(m.d)) : 0;
    const box = { x: round(b.x - pad), y: round(b.y - pad), w: round(Math.max(b.w, 0.5) + pad * 2), h: round(Math.max(b.h, 0.5) + pad * 2) };
    const clone = el.cloneNode(true) as Element;
    clone.removeAttribute('transform');
    clone.removeAttribute('clip-path');
    for (const p of INHERITED) if (!clone.getAttribute(p)) clone.setAttribute(p, cs.getPropertyValue(p));
    const body = new XMLSerializer().serializeToString(clone);
    const out =
      `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${box.w}" height="${box.h}" viewBox="${box.x} ${box.y} ${box.w} ${box.h}">` +
      `<defs>${defsFor(body)}</defs><g transform="matrix(${[m.a, m.b, m.c, m.d, m.e, m.f].map(round).join(' ')})">${body}</g></svg>`;
    count++;
    return { type: 'image', name, ...box, imageUrl: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(out)}` };
  };

  const labelOf = (el: Element, fallback: string) => el.getAttribute('data-name') ?? el.getAttribute('aria-label') ?? (el.id && !/^(clip|paint|filter|mask|pattern)\d/.test(el.id) ? el.id : fallback);

  const drawn = (el: Element) => {
    const tag = el.tagName.toLowerCase();
    if (NOT_DRAWN.has(tag)) return false;
    const cs = getComputedStyle(el);
    return cs.display !== 'none' && cs.visibility !== 'hidden';
  };

  /** True when a group holds only things that would come in as pictures (an icon, a logo). */
  const allPictures = (el: Element): boolean => {
    for (const c of el.children) {
      if (!drawn(c)) continue;
      const tag = c.tagName.toLowerCase();
      if (tag === 'rect' || tag === 'circle' || tag === 'ellipse' || tag === 'text') return false;
      if (CONTAINER.has(tag) && !allPictures(c)) return false;
    }
    return true;
  };

  /** A clip that is one rectangle, in root units: the box of a frame. */
  const clipBox = (el: SVGGraphicsElement): Box | null => {
    const ref = /url\(\s*['"]?#([^'")\s]+)/.exec(el.getAttribute('clip-path') ?? getComputedStyle(el).clipPath ?? '');
    const clip = ref && byId.get(ref[1]);
    if (!clip) return null;
    const shapes = [...clip.children].filter((c) => c.tagName.toLowerCase() === 'rect') as SVGRectElement[];
    if (shapes.length !== 1 || clip.children.length !== 1) return null;
    const r = shapes[0];
    const m = el.getScreenCTM();
    if (!m) return null;
    const own = r.transform.baseVal.consolidate()?.matrix;
    const full = own ? m.multiply(own) : m;
    const x = r.x.baseVal.value, y = r.y.baseVal.value, rw = r.width.baseVal.value, rh = r.height.baseVal.value;
    const pts = [[x, y], [x + rw, y], [x, y + rh], [x + rw, y + rh]].map(([px, py]) => new DOMPoint(px, py).matrixTransform(full));
    const xs = pts.map((p) => p.x - origin.left), ys = pts.map((p) => p.y - origin.top);
    return { x: round(Math.min(...xs)), y: round(Math.min(...ys)), w: round(Math.max(...xs) - Math.min(...xs)), h: round(Math.max(...ys) - Math.min(...ys)) };
  };

  const shape = (el: SVGGraphicsElement, tag: string): SimpleNode | null => {
    const m = ctm(el);
    const cs = getComputedStyle(el);
    const fill = paint(cs.fill, parseFloat(cs.fillOpacity) || (cs.fillOpacity === '0' ? 0 : 1));
    const stroke = paint(cs.stroke, parseFloat(cs.strokeOpacity) || (cs.strokeOpacity === '0' ? 0 : 1));
    if (!straight(m) || fill.url || stroke.url || (cs.strokeDasharray && cs.strokeDasharray !== 'none')) return picture(el, labelOf(el, tag === 'rect' ? 'Rectangle' : 'Ellipse'));
    const b = boxOf(el);
    const scale = m!.a;
    const node: SimpleNode = { type: tag === 'rect' ? 'rect' : 'ellipse', name: labelOf(el, tag === 'rect' ? 'Rectangle' : 'Ellipse'), ...b, fill: fill.color ?? 'transparent' };
    if (stroke.color) {
      node.stroke = stroke.color;
      node.strokeWidth = round((parseFloat(cs.strokeWidth) || 1) * scale);
    }
    if (tag === 'rect') {
      const rx = parseFloat(el.getAttribute('rx') ?? el.getAttribute('ry') ?? '') || parseFloat(cs.getPropertyValue('rx')) || 0;
      if (rx) node.radius = round(Math.min(rx * scale, b.w / 2, b.h / 2));
    }
    const op = parseFloat(cs.opacity);
    if (op < 1) node.opacity = op;
    count++;
    return node;
  };

  const text = (el: SVGGraphicsElement): SimpleNode | null => {
    const m = ctm(el);
    const cs = getComputedStyle(el);
    const fill = paint(cs.fill, parseFloat(cs.fillOpacity) || (cs.fillOpacity === '0' ? 0 : 1));
    if (!straight(m) || fill.url) return picture(el, labelOf(el, 'Text'));
    // Separately placed lines (tspans with their own y) become lines of one text layer.
    const spans = [...el.querySelectorAll('tspan')];
    const lines = spans.length && spans.every((s) => s.hasAttribute('y')) ? spans.map((s) => s.textContent ?? '') : [el.textContent ?? ''];
    const content = lines.join('\n').replace(/[ \t]+/g, ' ').trim();
    if (!content) return null;
    const b = boxOf(el);
    const fontSize = round((parseFloat(cs.fontSize) || 16) * m!.a);
    count++;
    return {
      type: 'text',
      name: content.slice(0, 40),
      x: b.x,
      y: b.y,
      text: {
        content,
        fontFamily: cs.fontFamily.split(',')[0].replace(/["']/g, '').trim() || undefined,
        fontSize,
        fontWeight: parseInt(cs.fontWeight, 10) || 400,
        color: fill.color ?? '#000000',
        italic: cs.fontStyle === 'italic' || undefined,
        lineHeight: lines.length > 1 && spans.length > 1 ? round(Math.abs((spans[1] as SVGTextPositioningElement).y.baseVal[0]?.value - (spans[0] as SVGTextPositioningElement).y.baseVal[0]?.value) * m!.a) || undefined : undefined,
      },
    };
  };

  const walk = (el: Element): SimpleNode | null => {
    if (!drawn(el)) return null;
    if (count >= max) {
      notes.add(`Stopped at ${max} layers; the rest of the SVG was left out.`);
      return null;
    }
    const g = el as SVGGraphicsElement;
    const tag = el.tagName.toLowerCase();
    if (tag === 'rect' || tag === 'circle' || tag === 'ellipse') return shape(g, tag);
    if (tag === 'text') return text(g);
    if (!CONTAINER.has(tag)) return picture(g, labelOf(el, tag === 'path' ? 'Vector' : tag === 'image' ? 'Image' : 'Shape'));
    if (el.getAttribute('mask') || /url\(/.test(getComputedStyle(el).mask ?? '')) return picture(g, labelOf(el, 'Group'));
    if (el.getAttribute('filter')) notes.add('Shadows and blurs in the SVG were left out.');
    if (el.children.length > 1 && allPictures(el)) return picture(g, labelOf(el, 'Vector'));

    const kids = [...el.children].map(walk).filter((k): k is SimpleNode => !!k);
    const clip = el.getAttribute('clip-path') ? clipBox(g) : null;
    const op = parseFloat(getComputedStyle(el).opacity);
    if (clip) {
      // A clipped group is how SVG exports write a frame. Its first full-size rectangle is the frame's own fill.
      const frame: SimpleNode = { type: 'frame', name: labelOf(el, 'Frame'), ...clip, clip: true, fill: 'transparent', children: kids };
      const first = kids[0];
      if (first?.type === 'rect' && !first.stroke && Math.abs(first.x! - clip.x) < 0.5 && Math.abs(first.y! - clip.y) < 0.5 && Math.abs(first.w! - clip.w) < 0.5 && Math.abs(first.h! - clip.h) < 0.5) {
        frame.fill = first.fill;
        if (first.radius) frame.radius = first.radius;
        kids.shift();
      }
      if (op < 1) frame.opacity = op;
      count++;
      return frame;
    }
    if (!kids.length) return null;
    if (kids.length === 1 && op >= 1) return kids[0];
    const xs = kids.map((k) => k.x!), ys = kids.map((k) => k.y!);
    const x = Math.min(...xs), y = Math.min(...ys);
    const group: SimpleNode = { type: 'group', name: labelOf(el, 'Group'), x, y, w: round(Math.max(...kids.map((k) => k.x! + (k.w ?? 0))) - x), h: round(Math.max(...kids.map((k) => k.y! + (k.h ?? 0))) - y), children: kids };
    if (op < 1) group.opacity = op;
    count++;
    return group;
  };

  try {
    const kids = [...svg.children].map(walk).filter((k): k is SimpleNode => !!k);
    let nodes: SimpleNode[];
    // One frame that fills the whole SVG (a frame exported from a design tool) is the paste itself.
    if (kids.length === 1 && kids[0].type === 'frame' && Math.abs(kids[0].w! - w) < 1 && Math.abs(kids[0].h! - h) < 1) nodes = kids;
    else if (kids.length === 1 && kids[0].type === 'image') nodes = [{ ...kids[0], name: opts.name ?? kids[0].name }];
    else nodes = [{ type: 'frame', name: opts.name ?? labelOf(svg, 'SVG'), x: 0, y: 0, w, h, fill: 'transparent', clip: true, children: kids }];
    return { nodes: relativize(nodes, 0, 0), count, notes: [...notes] };
  } finally {
    holder.remove();
  }
}

/** Boxes were measured from the SVG's top-left; children are placed relative to their parent. */
function relativize(list: SimpleNode[], px: number, py: number): SimpleNode[] {
  return list.map((n) => {
    const x = n.x ?? 0, y = n.y ?? 0;
    const out = { ...n, x: round(x - px), y: round(y - py) };
    if (n.children) out.children = relativize(n.children, x, y);
    return out;
  });
}
