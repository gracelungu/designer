/**
 * Turns Figma nodes, in the JSON shape of Figma's REST API, into Designer canvas layers.
 *
 * Two sources give this shape, so one converter serves both:
 *  - GET /v1/files/:key/nodes (the REST API, with a token), and
 *  - node.exportAsync({ format: 'JSON_REST_V1' }) inside the Designer Bridge plugin (no API limits).
 *
 * Vectors and image fills can't be described as simple layers, so the caller passes their pictures
 * in `assets`: SVG/PNG data URLs by node id, and image-fill URLs by imageRef.
 */
import type { SimpleNode } from './protocol';

/** The parts of a Figma REST node that the converter reads. */
export interface FigmaRestNode {
  id: string;
  name?: string;
  type: string;
  visible?: boolean;
  opacity?: number;
  children?: FigmaRestNode[];
  absoluteBoundingBox?: { x: number; y: number; width: number; height: number } | null;
  size?: { x: number; y: number };
  fills?: Paint[];
  strokes?: Paint[];
  strokeWeight?: number;
  cornerRadius?: number;
  rectangleCornerRadii?: [number, number, number, number];
  effects?: { type: string; visible?: boolean; color?: Rgba; offset?: { x: number; y: number }; radius?: number; spread?: number }[];
  clipsContent?: boolean;
  layoutMode?: 'NONE' | 'HORIZONTAL' | 'VERTICAL' | 'GRID';
  itemSpacing?: number;
  paddingTop?: number;
  paddingRight?: number;
  paddingBottom?: number;
  paddingLeft?: number;
  primaryAxisAlignItems?: 'MIN' | 'CENTER' | 'MAX' | 'SPACE_BETWEEN';
  counterAxisAlignItems?: 'MIN' | 'CENTER' | 'MAX' | 'BASELINE';
  layoutSizingHorizontal?: 'FIXED' | 'HUG' | 'FILL';
  layoutSizingVertical?: 'FIXED' | 'HUG' | 'FILL';
  layoutPositioning?: 'AUTO' | 'ABSOLUTE';
  characters?: string;
  style?: { fontFamily?: string; fontSize?: number; fontWeight?: number; italic?: boolean; textAlignHorizontal?: string; lineHeightPx?: number; letterSpacing?: number };
  componentId?: string;
}

type Rgba = { r: number; g: number; b: number; a?: number };
type Paint = { type: string; visible?: boolean; opacity?: number; color?: Rgba; imageRef?: string; gradientStops?: { color: Rgba }[] };

export interface ConvertAssets {
  /** Pictures of vector-like nodes (data: or http URLs), by node id. */
  vectors?: Record<string, string>;
  /** Image fills, by imageRef (the REST API's GET /v1/files/:key/images, or bytes from the plugin). */
  images?: Record<string, string>;
}

export interface ConvertResult {
  nodes: SimpleNode[];
  /** How many layers were made, and what had to be simplified. */
  count: number;
  notes: string[];
}

const VECTORISH = new Set(['VECTOR', 'STAR', 'POLYGON', 'REGULAR_POLYGON', 'BOOLEAN_OPERATION']);
const FRAMEISH = new Set(['FRAME', 'COMPONENT', 'COMPONENT_SET', 'INSTANCE', 'SECTION']);
/** The node types a picker shows: what someone would call "a design". */
export const PICKABLE = new Set(['FRAME', 'COMPONENT', 'COMPONENT_SET', 'SECTION', 'INSTANCE', 'GROUP']);

const hex2 = (v: number) =>
  Math.round(Math.max(0, Math.min(1, v)) * 255)
    .toString(16)
    .padStart(2, '0');

/** A Figma colour (0–1 channels) times a paint opacity, as #RRGGBB or #RRGGBBAA. */
export function figmaColor(c: Rgba, opacity = 1) {
  const a = (c.a ?? 1) * opacity;
  return `#${hex2(c.r)}${hex2(c.g)}${hex2(c.b)}${a < 0.999 ? hex2(a) : ''}`.toUpperCase();
}

const shown = <T extends { visible?: boolean }>(list: T[] | undefined) => (list ?? []).filter((p) => p.visible !== false);

function solidOf(paints: Paint[] | undefined) {
  for (const p of shown(paints)) {
    if (p.type === 'SOLID' && p.color) return figmaColor(p.color, p.opacity ?? 1);
    // Gradients have no simple-layer form yet: keep their first colour so the layer isn't blank.
    if (p.type.startsWith('GRADIENT') && p.gradientStops?.[0]) return figmaColor(p.gradientStops[0].color, p.opacity ?? 1);
  }
  return undefined;
}

const ALIGN: Record<string, 'start' | 'center' | 'end' | 'space-between'> = { MIN: 'start', CENTER: 'center', MAX: 'end', SPACE_BETWEEN: 'space-between' };
const COUNTER: Record<string, 'start' | 'center' | 'end'> = { MIN: 'start', CENTER: 'center', MAX: 'end', BASELINE: 'end' };
const SIZING: Record<string, 'fixed' | 'hug' | 'fill'> = { FIXED: 'fixed', HUG: 'hug', FILL: 'fill' };
const TEXT_ALIGN: Record<string, 'left' | 'center' | 'right'> = { LEFT: 'left', CENTER: 'center', RIGHT: 'right', JUSTIFIED: 'left' };

/**
 * Converts nodes. Top-level layers keep their Figma positions relative to each other (so a page
 * comes in laid out as it is in Figma); children are placed relative to their parent.
 */
export function convertFigmaNodes(roots: FigmaRestNode[], assets: ConvertAssets = {}, opts: { maxLayers?: number } = {}): ConvertResult {
  const max = opts.maxLayers ?? 4000;
  let count = 0;
  const notes = new Set<string>();
  const boxes = roots.map((r) => r.absoluteBoundingBox).filter((b): b is NonNullable<typeof b> => !!b);
  const ox = boxes.length ? Math.min(...boxes.map((b) => b.x)) : 0;
  const oy = boxes.length ? Math.min(...boxes.map((b) => b.y)) : 0;

  const one = (n: FigmaRestNode, px: number, py: number): SimpleNode | null => {
    if (n.visible === false) return null;
    if (count >= max) {
      notes.add(`Stopped at ${max} layers; the rest of the design was left out.`);
      return null;
    }
    count++;
    const box = n.absoluteBoundingBox ?? { x: px, y: py, width: n.size?.x ?? 0, height: n.size?.y ?? 0 };
    const base = { name: n.name, x: round(box.x - px), y: round(box.y - py), w: round(n.size?.x ?? box.width), h: round(n.size?.y ?? box.height) } as SimpleNode;
    if (n.opacity !== undefined && n.opacity < 1) base.opacity = n.opacity;

    const vector = assets.vectors?.[n.id];
    if (VECTORISH.has(n.type) || (vector && n.type !== 'TEXT' && !FRAMEISH.has(n.type))) {
      if (vector) return { ...base, type: 'image', imageUrl: vector };
      notes.add('Some vector shapes came in as plain shapes (their outlines need the Figma file open in the plugin).');
      return { ...base, type: 'rect', fill: solidOf(n.fills), ...strokeOf(n) };
    }

    if (n.type === 'TEXT') {
      const st = n.style ?? {};
      return {
        ...base,
        type: 'text',
        text: {
          content: n.characters ?? '',
          fontFamily: st.fontFamily,
          fontSize: st.fontSize,
          fontWeight: st.fontWeight,
          color: solidOf(n.fills),
          align: TEXT_ALIGN[st.textAlignHorizontal ?? 'LEFT'],
          lineHeight: st.lineHeightPx ? round(st.lineHeightPx) : undefined,
          letterSpacing: st.letterSpacing && st.fontSize ? round((st.letterSpacing / st.fontSize) * 100) : undefined,
          italic: st.italic || undefined,
        },
      };
    }

    const imageFill = shown(n.fills).find((p) => p.type === 'IMAGE');
    const imageUrl = imageFill?.imageRef ? assets.images?.[imageFill.imageRef] : undefined;
    if (imageFill && !imageUrl) notes.add('Some image fills were left blank (Figma did not send their pictures).');

    const style: Partial<SimpleNode> = { ...strokeOf(n), ...radiusOf(n), ...shadowOf(n) };
    const fill = solidOf(n.fills);
    if (fill) style.fill = fill;

    if (n.type === 'RECTANGLE' && imageUrl) return { ...base, ...style, type: 'image', imageUrl };
    if (n.type === 'RECTANGLE') return { ...base, ...style, type: 'rect' };
    if (n.type === 'ELLIPSE') return { ...base, ...style, type: 'ellipse' };
    if (n.type === 'LINE') return { ...base, type: 'line', stroke: solidOf(n.strokes) ?? '#000000', strokeWidth: n.strokeWeight ?? 1, h: Math.max(base.h ?? 0, 0) };

    const isFrame = FRAMEISH.has(n.type);
    const node: SimpleNode = { ...base, ...style, type: isFrame ? 'frame' : 'group' };
    if (isFrame && n.clipsContent) node.clip = true;
    if (isFrame && (n.layoutMode === 'HORIZONTAL' || n.layoutMode === 'VERTICAL')) {
      const pad = [n.paddingTop ?? 0, n.paddingRight ?? 0, n.paddingBottom ?? 0, n.paddingLeft ?? 0] as [number, number, number, number];
      node.layout = {
        mode: n.layoutMode === 'HORIZONTAL' ? 'horizontal' : 'vertical',
        gap: n.itemSpacing ?? 0,
        padding: pad.every((p) => p === pad[0]) ? pad[0] : pad,
        align: ALIGN[n.primaryAxisAlignItems ?? 'MIN'],
        counterAlign: COUNTER[n.counterAxisAlignItems ?? 'MIN'],
      };
      node.sizing = { h: SIZING[n.layoutSizingHorizontal ?? 'FIXED'], v: SIZING[n.layoutSizingVertical ?? 'FIXED'] };
    }
    if (n.layoutMode === 'GRID') notes.add('Grid auto layout came in as fixed positions.');
    const kids: SimpleNode[] = [];
    // An image-filled frame: the picture goes in as its first layer, under the content.
    if (imageUrl && !node.layout) kids.push({ type: 'image', name: `${n.name ?? 'Image'} fill`, x: 0, y: 0, w: base.w, h: base.h, imageUrl });
    for (const c of n.children ?? []) {
      const k = one(c, box.x, box.y);
      if (!k) continue;
      // Absolutely positioned children of an auto layout frame can't be expressed yet.
      if (node.layout && c.layoutPositioning === 'ABSOLUTE') notes.add('Absolutely positioned layers inside auto layout were placed in the flow.');
      if (node.layout && c.type !== 'TEXT') {
        const h = SIZING[c.layoutSizingHorizontal ?? ''];
        const v = SIZING[c.layoutSizingVertical ?? ''];
        if (h || v) k.sizing = { ...(k.sizing ?? {}), ...(h ? { h } : {}), ...(v ? { v } : {}) };
      }
      kids.push(k);
    }
    if (kids.length) node.children = kids;
    return node;
  };

  const nodes = roots.map((r) => one(r, ox, oy)).filter((n): n is SimpleNode => !!n);
  return { nodes, count, notes: [...notes] };
}

function strokeOf(n: FigmaRestNode): Partial<SimpleNode> {
  const stroke = solidOf(n.strokes);
  return stroke && (n.strokeWeight ?? 1) > 0 ? { stroke, strokeWidth: n.strokeWeight ?? 1 } : {};
}

function radiusOf(n: FigmaRestNode): Partial<SimpleNode> {
  const r = n.rectangleCornerRadii;
  if (r && !r.every((v) => v === r[0])) return { radius: r };
  const v = r?.[0] ?? n.cornerRadius;
  return v ? { radius: v } : {};
}

function shadowOf(n: FigmaRestNode): Partial<SimpleNode> {
  const s = shown(n.effects).find((e) => e.type === 'DROP_SHADOW');
  if (!s) return {};
  const c = s.color ?? { r: 0, g: 0, b: 0, a: 0.25 };
  return { shadow: { x: s.offset?.x ?? 0, y: s.offset?.y ?? 0, blur: s.radius ?? 0, spread: s.spread ?? 0, color: figmaColor({ ...c, a: 1 }), opacity: round(c.a ?? 1, 100) } };
}

const round = (v: number, by = 10) => Math.round(v * by) / by;

/** Ids of vector-like nodes under these roots, which need a picture to look right. */
export function vectorIds(roots: FigmaRestNode[], out: string[] = [], max = 400): string[] {
  for (const n of roots) {
    if (out.length >= max) break;
    if (n.visible === false) continue;
    if (VECTORISH.has(n.type)) out.push(n.id);
    else if (n.children) vectorIds(n.children, out, max);
  }
  return out;
}

/** Image-fill refs used under these roots. */
export function imageRefs(roots: FigmaRestNode[], out = new Set<string>()): Set<string> {
  for (const n of roots) {
    for (const p of n.fills ?? []) if (p.type === 'IMAGE' && p.imageRef) out.add(p.imageRef);
    if (n.children) imageRefs(n.children, out);
  }
  return out;
}
