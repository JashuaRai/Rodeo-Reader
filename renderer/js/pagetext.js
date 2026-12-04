import { selectableLines } from './features/search-index.js';

let measure;

export function clearPageText(view) {
  view.textLayer?.remove();
  view.textLayer = null;
}

export async function showPageText(view, refresh = false) {
  if (!refresh && view.textLayer?.layers === view.page.layers) return;
  clearPageText(view);
  const layer = document.createElement('div');
  layer.className = 'page-text';
  layer.layers = view.page.layers;
  view.textLayer = layer;
  view.base.after(layer);
  let lines;
  try {
    lines = await selectableLines(view.page);
  } catch (error) {
    if (view.textLayer === layer) {
      clearPageText(view);
      throw error;
    }
    return;
  }
  if (view.textLayer !== layer || !lines.length) return;
  measure ||= document.createElement('canvas').getContext('2d');
  const content = document.createDocumentFragment();
  for (const line of lines) {
    if (content.childNodes.length) content.append('\n');
    for (const [i, { text, quad: [x, y, rx, ry, , , lx, ly], space }] of line.entries()) {
      const width = Math.hypot(rx - x, ry - y);
      const height = Math.hypot(lx - x, ly - y);
      if (!width || !height) continue;
      if (i && space) content.append(' ');
      const span = document.createElement('span');
      span.dir = 'auto';
      span.textContent = text;
      measure.font = `${height}px Arial, sans-serif`;
      const advance = measure.measureText(text).width;
      if (!advance) continue;
      Object.assign(span.style, {
        left: `calc(${x}px * var(--page-zoom))`,
        top: `calc(${y}px * var(--page-zoom))`,
        fontSize: `calc(${height}px * var(--page-zoom))`,
        transform: `rotate(${Math.atan2(ry - y, rx - x)}rad) scaleX(${width / advance})`,
      });
      content.append(span);
    }
  }
  layer.append(content, '\n');
}

export function pageTextSelection() {
  const selection = getSelection();
  if (!selection.rangeCount || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  const layerOf = (node) => (node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement)?.closest('.page-text');
  return layerOf(range.startContainer) && layerOf(range.endContainer) ? selection : null;
}
