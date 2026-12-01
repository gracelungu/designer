// Designer Bridge: hands the open Figma file to the Designer app on this computer.
// Runs in Figma's plugin sandbox; ui.html does the networking (the sandbox can't).
// It reads only what the person browses or picks in Designer's import window.

figma.showUI(__html__, { width: 300, height: 232, themeColors: true, title: 'Designer Bridge' });

var PICKABLE = { FRAME: 1, COMPONENT: 1, COMPONENT_SET: 1, SECTION: 1, INSTANCE: 1, GROUP: 1 };
var VECTORISH = { VECTOR: 1, STAR: 1, POLYGON: 1, REGULAR_POLYGON: 1, BOOLEAN_OPERATION: 1 };

function brief(n) {
  return { id: n.id, name: n.name, type: n.type, width: 'width' in n ? Math.round(n.width) : undefined, height: 'height' in n ? Math.round(n.height) : undefined };
}

function pageFrames(page) {
  var out = [];
  for (var i = 0; i < page.children.length; i++) {
    var n = page.children[i];
    if (n.visible !== false) out.push(brief(n));
  }
  return out;
}

function pages() {
  return figma.root.children.map(function (p) {
    // With dynamic page loading only the current page's layers are loaded; others load on request.
    return p.id === figma.currentPage.id ? { id: p.id, name: p.name, frames: pageFrames(p) } : { id: p.id, name: p.name };
  });
}

function selection() {
  return figma.currentPage.selection.map(brief);
}

async function hello() {
  var pair = await figma.clientStorage.getAsync('designerPairCode');
  figma.ui.postMessage({
    type: 'hello',
    pair: pair || '',
    body: {
      // The file's key needs Figma's private plugin API, which Designer Bridge doesn't ask for.
      file: { name: figma.root.name },
      currentPageId: figma.currentPage.id,
      pages: pages(),
      selection: selection(),
    },
  });
}

figma.on('selectionchange', function () {
  figma.ui.postMessage({ type: 'state', body: { selection: selection() } });
});
figma.on('currentpagechange', function () {
  figma.ui.postMessage({ type: 'state', body: { currentPageId: figma.currentPage.id, pages: pages(), selection: selection() } });
});

function b64(bytes) {
  return figma.base64Encode(bytes);
}

function mimeOf(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'image/jpeg';
  if (bytes[0] === 0x47 && bytes[1] === 0x49) return 'image/gif';
  return 'image/png';
}

function walk(node, fn) {
  fn(node);
  if ('children' in node) for (var i = 0; i < node.children.length; i++) walk(node.children[i], fn);
}

async function exportNodes(ids) {
  var nodes = [];
  var vectors = {};
  var images = {};
  var vectorCount = 0;
  for (var i = 0; i < ids.length; i++) {
    var node = await figma.getNodeByIdAsync(ids[i]);
    if (!node) continue;
    var json = await node.exportAsync({ format: 'JSON_REST_V1' });
    nodes.push(json.document);
    var todo = [];
    walk(node, function (n) {
      if (n.visible === false) return;
      if (VECTORISH[n.type] && vectorCount < 400) {
        vectorCount++;
        todo.push(n);
      }
      if ('fills' in n && Array.isArray(n.fills)) {
        n.fills.forEach(function (p) {
          if (p.type === 'IMAGE' && p.imageHash && !images[p.imageHash]) images[p.imageHash] = true;
        });
      }
    });
    for (var j = 0; j < todo.length; j++) {
      try {
        var svg = await todo[j].exportAsync({ format: 'SVG' });
        vectors[todo[j].id] = 'data:image/svg+xml;base64,' + b64(svg);
      } catch (e) {
        /* leave it as a plain shape */
      }
    }
  }
  var hashes = Object.keys(images);
  for (var k = 0; k < hashes.length; k++) {
    var img = figma.getImageByHash(hashes[k]);
    if (!img) {
      delete images[hashes[k]];
      continue;
    }
    var bytes = await img.getBytesAsync();
    images[hashes[k]] = 'data:' + mimeOf(bytes) + ';base64,' + b64(bytes);
  }
  return { nodes: nodes, vectors: vectors, images: images };
}

async function run(kind, args) {
  if (kind === 'page') {
    var page = await figma.getNodeByIdAsync(args.pageId);
    if (!page || page.type !== 'PAGE') throw new Error('No such page');
    await page.loadAsync();
    return { id: page.id, name: page.name, frames: pageFrames(page) };
  }
  if (kind === 'thumbs') {
    var out = {};
    for (var i = 0; i < args.ids.length; i++) {
      var n = await figma.getNodeByIdAsync(args.ids[i]);
      if (!n || !('exportAsync' in n)) continue;
      try {
        var w = 'width' in n ? n.width : 400;
        var bytes = await n.exportAsync({ format: 'PNG', constraint: w > 480 ? { type: 'WIDTH', value: 480 } : { type: 'SCALE', value: 1 } });
        out[n.id] = 'data:image/png;base64,' + b64(bytes);
      } catch (e) {
        /* skip */
      }
    }
    return out;
  }
  if (kind === 'export') return exportNodes(args.ids);
  if (kind === 'focus') {
    var node = await figma.getNodeByIdAsync(args.id);
    if (node && node.type !== 'PAGE' && node.type !== 'DOCUMENT') {
      var p = node;
      while (p.parent && p.parent.type !== 'PAGE') p = p.parent;
      if (p.parent) await figma.setCurrentPageAsync(p.parent);
      figma.viewport.scrollAndZoomIntoView([node]);
      figma.currentPage.selection = [node];
    }
    return true;
  }
  throw new Error('Unknown request ' + kind);
}

figma.ui.onmessage = async function (msg) {
  if (msg.type === 'ready') return hello();
  if (msg.type === 'save-pair') {
    // Kept in this plugin's own storage on this computer, so it's only typed once.
    await figma.clientStorage.setAsync('designerPairCode', msg.code || '');
    return;
  }
  if (msg.type === 'send-selection') {
    figma.ui.postMessage({ type: 'state', body: { selection: selection(), push: true } });
    return;
  }
  if (msg.type === 'job') {
    try {
      var data = await run(msg.kind, msg.args || {});
      figma.ui.postMessage({ type: 'reply', id: msg.id, data: data });
    } catch (e) {
      figma.ui.postMessage({ type: 'reply', id: msg.id, error: String((e && e.message) || e) });
    }
  }
};
