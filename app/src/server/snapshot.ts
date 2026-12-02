// Runs inside every live component frame (the relay's preview pages and Storybook stories) and, when the canvas
// asks, describes what the component rendered as plain design layers: boxes with their fills, borders, corners
// and shadows, text with its font, and images. "Edit as design" builds editable layers from this, then Claude
// tidies them. Positions are relative to the component; wrappers that draw nothing are left out.
export const SNAPSHOT_JS = String.raw`(function () {
  if (window.__designerSnapshot) return;
  window.__designerSnapshot = true;
  var MAX = 500;
  function visible(color) { return color && color !== 'transparent' && !/rgba\([^)]*,\s*0\)$/.test(color); }
  function px(v) { return Math.round(parseFloat(v) || 0); }
  function round(v) { return Math.round(v * 10) / 10; }
  function shadowOf(s) {
    if (!s || s === 'none') return undefined;
    var color = (s.match(/rgba?\([^)]*\)|#[0-9a-f]{3,8}/i) || [])[0];
    var nums = s.replace(/rgba?\([^)]*\)|#[0-9a-f]{3,8}/ig, '').trim().split(/\s+/).map(parseFloat).filter(function (n) { return !isNaN(n); });
    if (/inset/.test(s) || nums.length < 2) return undefined;
    return { x: nums[0], y: nums[1], blur: nums[2] || 0, spread: nums[3] || 0, color: color || 'rgba(0,0,0,0.25)' };
  }
  function rootOf() {
    return document.getElementById('designer-component') || document.getElementById('storybook-root') || document.getElementById('root') || document.body;
  }
  function describe(root) {
    var origin = root.getBoundingClientRect();
    var count = 0;
    function textNodes(el, ox, oy, cs, out) {
      for (var c = el.firstChild; c; c = c.nextSibling) {
        if (c.nodeType !== 3 || !c.textContent.trim() || count >= MAX) continue;
        var range = document.createRange();
        range.selectNodeContents(c);
        var r = range.getBoundingClientRect();
        if (!r.width || !r.height) continue;
        count++;
        out.push({
          type: 'text', name: c.textContent.trim().slice(0, 40),
          x: round(r.left - ox), y: round(r.top - oy), w: Math.ceil(r.width) + 2,
          text: {
            content: c.textContent.replace(/\s+/g, ' ').trim(),
            fontFamily: cs.fontFamily.split(',')[0].replace(/["']/g, '').trim(),
            fontSize: px(cs.fontSize), fontWeight: parseInt(cs.fontWeight, 10) || 400,
            color: cs.color, italic: cs.fontStyle === 'italic',
            align: cs.textAlign === 'center' ? 'center' : cs.textAlign === 'right' || cs.textAlign === 'end' ? 'right' : 'left',
            lineHeight: cs.lineHeight === 'normal' ? undefined : px(cs.lineHeight),
            letterSpacing: cs.letterSpacing === 'normal' ? undefined : round(parseFloat(cs.letterSpacing) / (parseFloat(cs.fontSize) || 16) * 100),
          },
        });
      }
    }
    function walk(el, ox, oy, out) {
      if (count >= MAX) return;
      var cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) === 0) return;
      var r = el.getBoundingClientRect();
      var tag = el.localName;
      var fill = visible(cs.backgroundColor) ? cs.backgroundColor : undefined;
      var bw = px(cs.borderTopWidth);
      var stroke = bw && visible(cs.borderTopColor) && cs.borderTopStyle !== 'none' ? cs.borderTopColor : undefined;
      var shadow = shadowOf(cs.boxShadow);
      var radius = [cs.borderTopLeftRadius, cs.borderTopRightRadius, cs.borderBottomRightRadius, cs.borderBottomLeftRadius].map(px);
      var isImage = tag === 'img' || tag === 'svg' || tag === 'canvas' || tag === 'video';
      var isField = tag === 'input' || tag === 'textarea' || tag === 'select';
      var draws = fill || stroke || shadow || isImage || isField;
      var node, kids = out, nx = ox, ny = oy;
      if (draws && r.width && r.height) {
        count++;
        node = {
          type: isImage ? 'image' : 'frame',
          name: (el.getAttribute('aria-label') || el.id || (typeof el.className === 'string' && el.className.split(/\s+/)[0]) || tag).slice(0, 40),
          x: round(r.left - ox), y: round(r.top - oy), w: round(r.width), h: round(r.height),
          fill: fill || 'transparent', opacity: parseFloat(cs.opacity) < 1 ? parseFloat(cs.opacity) : undefined,
          radius: radius.every(function (v) { return v === radius[0]; }) ? radius[0] : radius,
          clip: cs.overflow === 'hidden' || undefined,
          children: [],
        };
        if (stroke) { node.stroke = stroke; node.strokeWidth = bw; }
        if (shadow) node.shadow = shadow;
        if (tag === 'img' && el.currentSrc) node.imageUrl = new URL(el.currentSrc, location.href).href;
        if (tag === 'svg') {
          try { node.imageUrl = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(el)); } catch (e) {}
        }
        out.push(node);
        kids = node.children; nx = r.left; ny = r.top;
      }
      if (isField) {
        var value = el.value || el.getAttribute('placeholder') || '';
        if (value && count < MAX) {
          count++;
          var pad = px(cs.paddingLeft);
          kids.push({ type: 'text', name: el.value ? 'Value' : 'Placeholder', x: round(r.left - nx + pad + bw), y: round(r.top - ny + (r.height - px(cs.lineHeight === 'normal' ? cs.fontSize : cs.lineHeight) * 1.2) / 2), w: Math.max(1, round(r.width - pad * 2)),
            text: { content: value, fontFamily: cs.fontFamily.split(',')[0].replace(/["']/g, '').trim(), fontSize: px(cs.fontSize), fontWeight: parseInt(cs.fontWeight, 10) || 400, color: el.value ? cs.color : 'rgba(0,0,0,0.45)' } });
        }
        return;
      }
      if (isImage) return;
      textNodes(el, nx, ny, cs, kids);
      for (var c = el.firstElementChild; c; c = c.nextElementSibling) walk(c, nx, ny, kids);
    }
    var nodes = [];
    var rcs = getComputedStyle(root);
    textNodes(root, origin.left, origin.top, rcs, nodes);
    for (var c = root.firstElementChild; c; c = c.nextElementSibling) walk(c, origin.left, origin.top, nodes);
    var w = Math.ceil(Math.max(origin.width, root.scrollWidth));
    var h = Math.ceil(Math.max(origin.height, root.scrollHeight));
    return { w: w, h: h, nodes: nodes, truncated: count >= MAX };
  }
  addEventListener('message', function (e) {
    var d = e.data;
    if (e.source !== parent || !d || d.target !== 'designer-probe' || d.type !== 'snapshot') return;
    var result;
    try { result = describe(rootOf()); } catch (err) { result = { error: String(err && err.message || err) }; }
    result.source = 'designer-probe';
    result.type = 'snapshot';
    result.requestId = d.requestId;
    parent.postMessage(result, '*');
  });
})();`;
