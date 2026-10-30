// Signature studio: draw, import (with paper/lighting cleanup), or type.
import { makeCanvas, ctxOf } from './raster.js';

export const SCRIPT_FONTS = ['Snell Roundhand', 'Savoye LET', 'Apple Chancery', 'Bradley Hand', 'Brush Script MT', 'Zapfino', 'Noteworthy'];
const INKS = { Black: '#111111', Blue: '#1b3a9a', Navy: '#0b2265' };

export function trimCanvas(src, pad = 6) {
  const ctx = ctxOf(src);
  const { width: W, height: H } = src;
  const d = ctx.getImageData(0, 0, W, H).data;
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (d[(y * W + x) * 4 + 3] > 12) {
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (x1 < 0) return null;
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad);
  x1 = Math.min(W - 1, x1 + pad); y1 = Math.min(H - 1, y1 + pad);
  const c = makeCanvas(x1 - x0 + 1, y1 - y0 + 1);
  c.getContext('2d').drawImage(src, -x0, -y0);
  return c;
}

// Photo of a signature on paper -> transparent ink.
export function cleanSignature(img, { strength = 0.5, ink = 'original' } = {}) {
  const maxDim = 1800;
  const k = Math.min(1, maxDim / Math.max(img.width, img.height));
  const W = Math.round(img.width * k), H = Math.round(img.height * k);
  const c = makeCanvas(W, H);
  const ctx = ctxOf(c);
  ctx.drawImage(img, 0, 0, W, H);
  const im = ctx.getImageData(0, 0, W, H);
  const d = im.data;
  // already transparent (e.g. a PNG signature): keep its alpha, just recolor
  let clear = 0;
  for (let i = 3; i < d.length; i += 4) if (d[i] < 200) clear++;
  if (clear > (W * H) / 50) {
    const rgb = ink !== 'original' ? hexRgb(INKS[ink] || ink) : null;
    if (rgb) for (let i = 0; i < d.length; i += 4) { d[i] = rgb[0]; d[i + 1] = rgb[1]; d[i + 2] = rgb[2]; }
    ctx.putImageData(im, 0, 0);
    return trimCanvas(c, 4) || c;
  }
  // paper estimate: bright percentile per tile, smoothly interpolated
  const T = 48;
  const tw = Math.ceil(W / T), th = Math.ceil(H / T);
  const tiles = new Float32Array(tw * th * 3);
  for (let ty = 0; ty < th; ty++) for (let tx = 0; tx < tw; tx++) {
    const lum = [];
    for (let y = ty * T; y < Math.min(H, ty * T + T); y += 2) for (let x = tx * T; x < Math.min(W, tx * T + T); x += 2) {
      const i = (y * W + x) * 4;
      lum.push([0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2], i]);
    }
    lum.sort((a, b) => b[0] - a[0]);
    const top = lum.slice(0, Math.max(1, Math.floor(lum.length * 0.3)));
    let r = 0, g = 0, b = 0;
    for (const [, i] of top) { r += d[i]; g += d[i + 1]; b += d[i + 2]; }
    const o = (ty * tw + tx) * 3;
    tiles[o] = r / top.length; tiles[o + 1] = g / top.length; tiles[o + 2] = b / top.length;
  }
  const bgAt = (x, y, ch) => {
    const fx = Math.max(0, Math.min(tw - 1, x / T - 0.5)), fy = Math.max(0, Math.min(th - 1, y / T - 0.5));
    const x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(tw - 1, x0 + 1), y1 = Math.min(th - 1, y0 + 1);
    const ax = fx - x0, ay = fy - y0;
    const v = (xx, yy) => tiles[(yy * tw + xx) * 3 + ch];
    return (v(x0, y0) * (1 - ax) + v(x1, y0) * ax) * (1 - ay) + (v(x0, y1) * (1 - ax) + v(x1, y1) * ax) * ay;
  };
  const t0 = 0.06 + (1 - strength) * 0.04 + strength * 0.14;
  const t1 = t0 + 0.22;
  const inkRgb = ink !== 'original' ? hexRgb(INKS[ink] || ink) : null;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    const br = bgAt(x, y, 0), bgc = bgAt(x, y, 1), bb = bgAt(x, y, 2);
    const bl = 0.299 * br + 0.587 * bgc + 0.114 * bb || 1;
    const l = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    const dark = (bl - l) / bl;
    const a = Math.max(0, Math.min(1, (dark - t0) / (t1 - t0)));
    if (inkRgb) {
      d[i] = inkRgb[0]; d[i + 1] = inkRgb[1]; d[i + 2] = inkRgb[2];
    } else if (a > 0) {
      // un-mix the paper color out of the ink
      const aa = Math.max(a, 0.35);
      d[i] = Math.max(0, Math.min(255, (d[i] - br * (1 - aa)) / aa));
      d[i + 1] = Math.max(0, Math.min(255, (d[i + 1] - bgc * (1 - aa)) / aa));
      d[i + 2] = Math.max(0, Math.min(255, (d[i + 2] - bb * (1 - aa)) / aa));
    }
    d[i + 3] = a * 255;
  }
  ctx.putImageData(im, 0, 0);
  return trimCanvas(c, 4) || c;
}

function hexRgb(h) {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// Typed signatures are drawn at 450 dpi for the width they're stamped at
// (`widthPt`), like retyped text; raster pages scale them down to the scan.
export function typedSignature(text, font, color, widthPt = 150) {
  const m = makeCanvas(1, 1).getContext('2d');
  m.font = `100px "${font}"`;
  const tw = m.measureText(text).width || 100;
  const size = Math.min(400, Math.max(40, (100 * widthPt * (450 / 72)) / (tw + 16)));
  const c = makeCanvas(Math.ceil(((tw + 60) * size) / 100), Math.ceil(size * 3));
  const ctx = c.getContext('2d');
  ctx.font = `${size}px "${font}"`;
  ctx.fillStyle = color;
  ctx.textBaseline = 'middle';
  ctx.fillText(text, (size * 30) / 100, c.height / 2);
  return trimCanvas(c, Math.round((size * 8) / 140));
}

// ---------- modal ----------
export function openSignatureModal({ pickImage }) {
  return new Promise((resolve) => {
    const root = document.getElementById('modal-root');
    root.innerHTML = `
      <div class="modal-bg"><div class="modal">
        <h2>New signature</h2>
        <div class="tabs">
          <button class="btn on" data-tab="draw">Draw</button>
          <button class="btn" data-tab="image">From image / photo</button>
          <button class="btn" data-tab="type">Type</button>
        </div>
        <div data-pane="draw">
          <canvas class="sig-pad" width="1360" height="440"></canvas>
          <div class="modal-actions" style="justify-content:flex-start">
            <div class="swatches">${Object.entries(INKS).map(([n, c], i) => `<button class="swatch ${i ? '' : 'on'}" data-ink="${c}" title="${n}" style="background:${c}"></button>`).join('')}</div>
            <span class="spacer"></span>
            <button class="btn" data-act="undo-stroke">Undo stroke</button>
            <button class="btn" data-act="clear">Clear</button>
          </div>
        </div>
        <div data-pane="image" hidden>
          <div class="sig-preview" data-drop><span style="color:#666">Choose or drop a photo or scan of your signature</span></div>
          <div class="row" style="margin-top:12px">
            <button class="btn" data-act="choose">Choose image…</button>
            <label style="min-width:auto;margin-left:12px">Clean-up</label>
            <input type="range" min="0" max="1" step="0.05" value="0.5" data-k="strength" />
            <select data-k="ink"><option value="original">Original ink</option><option>Black</option><option>Blue</option><option>Navy</option></select>
          </div>
        </div>
        <div data-pane="type" hidden>
          <div class="row"><input type="text" data-k="name" placeholder="Your name" value="" /></div>
          <div class="row"><select data-k="font">${SCRIPT_FONTS.map((f) => `<option>${f}</option>`).join('')}</select>
            <select data-k="tcolor">${Object.entries(INKS).map(([n, c]) => `<option value="${c}">${n}</option>`).join('')}</select></div>
          <div class="type-preview" data-preview>Your name</div>
        </div>
        <div class="modal-actions">
          <span class="note" style="flex:1;background:none;padding:0">Saved signatures stay in Lasso Studio for next time.</span>
          <button class="btn" data-act="cancel">Cancel</button>
          <button class="btn primary" data-act="save">Save signature</button>
        </div>
      </div></div>`;
    const $ = (s) => root.querySelector(s);
    let tab = 'draw';
    let imported = null;
    const close = (v) => {
      root.innerHTML = '';
      resolve(v);
    };
    root.querySelectorAll('[data-tab]').forEach((b) =>
      b.addEventListener('click', () => {
        tab = b.dataset.tab;
        root.querySelectorAll('[data-tab]').forEach((x) => x.classList.toggle('on', x === b));
        root.querySelectorAll('[data-pane]').forEach((p) => (p.hidden = p.dataset.pane !== tab));
      }),
    );
    // --- draw ---
    const pad = $('.sig-pad');
    const pctx = pad.getContext('2d');
    let ink = Object.values(INKS)[0];
    const strokes = [];
    let current = null;
    const redraw = () => {
      pctx.clearRect(0, 0, pad.width, pad.height);
      pctx.strokeStyle = '#d8d8d8';
      pctx.lineWidth = 2;
      pctx.beginPath();
      pctx.moveTo(60, 340);
      pctx.lineTo(pad.width - 60, 340);
      pctx.stroke();
      for (const s of strokes) drawStroke(pctx, s);
    };
    const toPad = (e) => {
      const r = pad.getBoundingClientRect();
      return { x: ((e.clientX - r.left) / r.width) * pad.width, y: ((e.clientY - r.top) / r.height) * pad.height, t: e.timeStamp, p: e.pressure };
    };
    pad.addEventListener('pointerdown', (e) => {
      pad.setPointerCapture(e.pointerId);
      current = { color: ink, pts: [toPad(e)] };
      strokes.push(current);
    });
    pad.addEventListener('pointermove', (e) => {
      if (!current) return;
      for (const ce of e.getCoalescedEvents?.() || [e]) current.pts.push(toPad(ce));
      redraw();
    });
    pad.addEventListener('pointerup', () => (current = null));
    redraw();
    root.querySelectorAll('[data-ink]').forEach((b) =>
      b.addEventListener('click', () => {
        ink = b.dataset.ink;
        root.querySelectorAll('[data-ink]').forEach((x) => x.classList.toggle('on', x === b));
      }),
    );
    $('[data-act=clear]').onclick = () => { strokes.length = 0; redraw(); };
    $('[data-act=undo-stroke]').onclick = () => { strokes.pop(); redraw(); };
    // --- image ---
    const preview = $('.sig-preview');
    const strength = $('[data-k=strength]'), inkSel = $('[data-k=ink]');
    let srcImg = null;
    const updateImport = () => {
      if (!srcImg) return;
      imported = cleanSignature(srcImg, { strength: +strength.value, ink: inkSel.value });
      preview.innerHTML = '';
      preview.appendChild(imported);
    };
    const loadImage = async (blobOrCanvas) => {
      srcImg = blobOrCanvas instanceof Blob ? await createImageBitmap(blobOrCanvas) : blobOrCanvas;
      updateImport();
    };
    strength.oninput = updateImport;
    inkSel.onchange = updateImport;
    $('[data-act=choose]').onclick = async () => {
      const img = await pickImage();
      if (img) loadImage(img);
    };
    preview.addEventListener('dragover', (e) => e.preventDefault());
    preview.addEventListener('drop', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const f = e.dataTransfer.files[0];
      if (f) loadImage(f);
    });
    // --- type ---
    const nameIn = $('[data-k=name]'), fontSel = $('[data-k=font]'), colSel = $('[data-k=tcolor]'), tprev = $('[data-preview]');
    const updType = () => {
      tprev.textContent = nameIn.value || 'Your name';
      tprev.style.fontFamily = `"${fontSel.value}"`;
      tprev.style.color = colSel.value;
    };
    nameIn.oninput = fontSel.onchange = colSel.onchange = updType;
    updType();

    $('[data-act=cancel]').onclick = () => close(null);
    $('.modal-bg').addEventListener('pointerdown', (e) => e.target === e.currentTarget && close(null));
    $('[data-act=save]').onclick = () => {
      let out = null;
      if (tab === 'draw') {
        const c = makeCanvas(pad.width, pad.height);
        const cx = c.getContext('2d');
        for (const s of strokes) drawStroke(cx, s);
        out = trimCanvas(c, 6);
      } else if (tab === 'image') out = imported;
      else if (nameIn.value.trim()) out = typedSignature(nameIn.value.trim(), fontSel.value, colSel.value);
      if (!out) return;
      close(out);
    };
    (tab === 'type' ? nameIn : pad).focus();
  });
}

// Smooth, speed-sensitive pen stroke.
function drawStroke(ctx, s) {
  const p = s.pts;
  ctx.fillStyle = ctx.strokeStyle = s.color;
  ctx.lineCap = ctx.lineJoin = 'round';
  if (p.length < 2) {
    ctx.beginPath();
    ctx.arc(p[0].x, p[0].y, 3, 0, Math.PI * 2);
    ctx.fill();
    return;
  }
  let w = 6;
  for (let i = 1; i < p.length; i++) {
    const a = p[i - 1], b = p[i];
    const dist = Math.hypot(b.x - a.x, b.y - a.y);
    const dt = Math.max(1, b.t - a.t);
    const target = Math.max(2.4, Math.min(8, 8.5 - (dist / dt) * 1.6));
    w = w * 0.7 + target * 0.3;
    const m0 = i > 1 ? { x: (p[i - 2].x + a.x) / 2, y: (p[i - 2].y + a.y) / 2 } : a;
    const m1 = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    ctx.lineWidth = w;
    ctx.beginPath();
    ctx.moveTo(m0.x, m0.y);
    ctx.quadraticCurveTo(a.x, a.y, m1.x, m1.y);
    ctx.stroke();
  }
}
