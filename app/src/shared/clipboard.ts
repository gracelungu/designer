/**
 * Recognises what another app put on the clipboard, from the text alone, so the same checks run in
 * the browser and in tests.
 */

/**
 * Figma writes copied layers to the clipboard as HTML that carries its own encoded data. Designer
 * doesn't read that data: it only notices that the paste came from Figma, then asks Figma (through
 * the Designer Bridge plugin) for the layers that are selected there.
 */
export function isFigmaClipboard(html: string | undefined | null): boolean {
  if (!html) return false;
  return /<!--\s*\(figma(?:meta)?\)/.test(html) || /data-(?:metadata|buffer)="<!--\(figma/.test(html);
}

/** SVG markup, as "Copy as SVG" in most design tools and icon sites puts it on the clipboard. */
export function svgMarkup(text: string | undefined | null): string | null {
  if (!text) return null;
  const s = text.trim().replace(/^<\?xml[^>]*\?>\s*/, '').replace(/^<!DOCTYPE[^>]*>\s*/i, '');
  return /^<svg[\s>]/i.test(s) && /<\/svg>\s*$/i.test(s) ? s : null;
}
