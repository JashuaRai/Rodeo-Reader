// Form mode (F): the blanks of a form are highlighted and typed into where they are. A PDF's own
// fields (AcroForm) are filled as fields (page.formEdits, written by exporter.js); on a page that
// has none the printed blanks are found (form-detect.js) and what is typed becomes a text object,
// drawn as type at any zoom whatever the page is made of. A click anywhere else types there.
// Edit Text opens a PDF's own fields too, where they are (nothing is found or typed elsewhere).
// A PDF field with the caret has a frame: its edge moves the field, its handles resize it.
import { registerFeature } from '../features.js';
import { formAnnotations, fieldKey, fieldIndex, rectKey } from '../form-data.js';
import { Util } from '../../vendor/pdf.mjs';
import { baseViewport } from '../pdfengine.js';
import { renderComposite, layoutText, withBox, runWidth, drawObject } from '../render.js';
import { makeCanvas, ctxOf } from '../raster.js';
import { familyStyle } from '../fonts.js';

const DPI = 150, PAD = 2; // (points)
const EDIT_FLAG = 1 << 18; // a combo box that takes typed text
let ctx, app, viewport;
const layers = new Map(); // page view -> { el, fields }
const found = new WeakMap(); // page -> { sig, fields } (a promise of them)
const pt = (page) => 1 / (page.ptPerUnit || 1); // units per point
const filling = () => app.tool === 'form';
const on = () => (filling() || app.tool === 'text') && !!app.doc;

// ---------- a page turned in the app ----------
// a blank's rectangle is the page's own; `turn` (the page's when it was found) is how it is read
const across = (f) => (f.turn % 180 ? f.h : f.w), down = (f) => (f.turn % 180 ? f.w : f.h);
// the page's rectangle of one in the page as it is shown
function unturned(page, { x, y, w, h }) {
  const { width: W, height: H } = page;
  switch (page.userRotation) {
    case 90: return { x: y, y: H - x - w, w: h, h: w };
    case 180: return { x: W - x - w, y: H - y - h, w, h };
    case 270: return { x: W - y - h, y: x, w: h, h: w };
  }
  return { x, y, w, h };
}
const shownAt = (page, { x, y }) => ({ 90: { x: page.height - y, y: x }, 180: { x: page.width - x, y: page.height - y }, 270: { x: y, y: page.width - x } })[page.userRotation] || { x, y };
const turnOf = (page) => (page.userRotation ? { turn: page.userRotation } : {});

// ---------- what there is to fill ----------
// a PDF field's box in page units: where it was moved to (formEdits), else the file's
function where(page, a) {
  const m = baseViewport(page.pdfPage).transform, [x0, y0, x1, y1] = page.formEdits?.[rectKey(a.id)] || a.rect;
  const X = (x, y) => m[0] * x + m[2] * y + m[4], Y = (x, y) => m[1] * x + m[3] * y + m[5];
  const xs = [X(x0, y0), X(x1, y1)], ys = [Y(x0, y0), Y(x1, y1)];
  return { x: Math.min(...xs), y: Math.min(...ys), w: Math.abs(xs[1] - xs[0]), h: Math.abs(ys[1] - ys[0]) };
}
async function nativeFields(page) {
  if (page.source.type !== 'pdf') return [];
  const out = [], list = await formAnnotations(page);
  // (the form's field list only for a widget with no name: its group)
  const { group } = list.some((a) => !a.fieldName) ? await fieldIndex(page.source.pdf).catch(() => ({})) : {};
  for (const a of list) {
    if (a.hidden || a.readOnly || a.pushButton || !['Tx', 'Btn', 'Ch'].includes(a.fieldType)) continue;
    const { x, y, w, h } = where(page, a);
    if (w < 2 || h < 2) continue;
    const kind = a.checkBox ? 'check' : a.radioButton ? 'radio' : a.fieldType === 'Ch' ? 'choice' : 'text';
    out.push({ key: a.id, native: a, name: fieldKey(a, group), label: a.alternativeText || a.fieldName, kind, x, y, w, h, multi: !!a.multiLine });
  }
  return out;
}
// the page's printed text, in points, pieces of one line joined
async function printedWords(page) {
  if (page.source.type !== 'pdf') return [];
  const vp = baseViewport(page.pdfPage), out = [];
  const fonts = page.pdfPage.commonObjs;
  // (a checkbox character, by itself or as a symbol font's letter)
  const isBox = (it) => /^[\u2610\u25a1\u274f-\u2752\u25a2\u25fb]$/.test(it.str) || (/^[opqr\u00a8]$/.test(it.str) && fonts.has(it.fontName) && /dings/i.test(fonts.get(it.fontName).name));
  for (const it of (await page.pdfPage.getTextContent()).items) {
    if (!it.str?.trim()) continue;
    const [a, b, , , x, y] = Util.transform(vp.transform, it.transform), h = Math.hypot(it.transform[2], it.transform[3]);
    if (Math.abs(b) > Math.abs(a) * 0.05) continue;
    const w = it.width, last = out.at(-1), box = isBox(it);
    if (last && !box && !last.box && Math.abs(last.base - y) < 1.5 && x - last.x - last.w < 4 && x > last.x) {
      last.text += (x - last.x - last.w > 1 ? ' ' : '') + it.str;
      last.w = x + w - last.x;
    } else out.push({ x, y: y - h * 0.78, w, h, base: y, text: it.str, box });
  }
  return out;
}
let worker = null, asked = 0;
const answers = new Map();
function stopWorker() {
  worker?.terminate();
  worker = null;
  for (const { fail } of answers.values()) fail(new Error('stopped')); // (looked for again when shown again)
  answers.clear();
}
function detect(msg, pixels) {
  worker ??= Object.assign(new Worker(new URL('../form-worker.js', import.meta.url), { type: 'module' }), {
    onmessage: ({ data }) => (answers.get(data.id)?.done(data.fields), answers.delete(data.id)),
    onerror: (e) => (console.error(e.message || e), stopWorker()), // (the next ask starts another)
  });
  return new Promise((done, fail) => {
    answers.set(++asked, { done, fail });
    worker.postMessage({ ...msg, id: asked, pixels }, [pixels]);
  });
}
async function printedFields(page) {
  const side = page.userRotation % 180, u = pt(page), W = (side ? page.height : page.width) / u, H = (side ? page.width : page.height) / u; // in points
  const k = Math.min(DPI / 72, Math.sqrt(4.5e6 / (W * H))), s = k / u;
  const c = makeCanvas(Math.round(W * k), Math.round(H * k)), g = ctxOf(c);
  const words = await printedWords(page).catch(() => []);
  // (the instructions of a form that has fields: no blanks)
  if (words.length && (await fieldIndex(page.source.pdf).catch(() => null))?.pages.size) return [];
  g.imageSmoothingQuality = 'high';
  const full = await renderComposite(page, s, { objects: false, cache: false }); // (not the picture on screen: the same blanks at every zoom)
  g.translate(c.width / 2, c.height / 2);
  g.rotate((page.userRotation * Math.PI) / 180);
  g.scale(s, s);
  g.translate(-page.width / 2, -page.height / 2);
  g.drawImage(full, 0, 0, page.width, page.height);
  full.width = full.height = 0;
  for (const o of page.objects) if (!o.form) drawObject(g, o, s);
  const pixels = g.getImageData(0, 0, c.width, c.height).data.buffer, { width, height } = c;
  c.width = c.height = 0;
  const turn = turnOf(page);
  const list = await detect({ width, height, pw: W, ph: H, words: side || page.userRotation ? [] : words }, pixels); // (words: where the page's own text stands)
  return list.map((f) => ({ ...f, ...unturned(page, { x: f.x * u, y: f.y * u, w: f.w * u, h: f.h * u }), ...turn, multi: f.kind === 'text' && !f.rule && f.h >= 26 }));
}
const near = (a, b) => Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > Math.min(a.w, b.w) * 0.5 && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > Math.min(a.h, b.h) * 0.5;
// (a moved object is no field's any more)
const inside = (f, x, y) => x >= f.x && x <= f.x + f.w && y >= f.y - f.h * 0.5 && y <= f.y + f.h * 1.5;
const formObjects = (page) => page.objects.filter((o) => o.form && inside(o.form, Math.min(o.x + o.w / 2, o.form.x + o.form.w), o.y + o.h / 2));
async function fieldsOf(page) {
  if (!filling()) return nativeFields(page); // (Edit Text: what the file has)
  const others = page.objects.filter((o) => !o.form), was = found.get(page);
  const same = was && was.layers === page.layers && was.turn === page.userRotation && was.others.length === others.length && was.others.every((o, i) => o === others[i]);
  if (!same) {
    const fields = nativeFields(page).then((f) => (f.length ? f : printedFields(page)));
    found.set(page, { layers: page.layers, turn: page.userRotation, others, fields });
    fields.catch(() => found.delete(page));
  }
  const list = (await found.get(page).fields).map((f) => (f.native ? { ...f, ...where(page, f.native) } : f));
  for (const o of formObjects(page)) if (!list.some((f) => !f.native && near(f, o.form))) list.push({ ...o.form });
  return list;
}

// ---------- values ----------
const objectOf = (page, f) => formObjects(page).find((o) => near(o.form, f));
const textOf = (o) => (o ? o.lines.map((l) => l.runs.map((r) => r.text).join('') + (l.soft ? ' ' : '\n')).join('').replace(/\n$/, '').replace(/ $/, '') : '');
function valueOf(page, f) {
  if (!f.native) return f.kind === 'check' ? !!objectOf(page, f) : textOf(objectOf(page, f));
  const v = page.formEdits && Object.hasOwn(page.formEdits, f.name) ? page.formEdits[f.name] : f.native.fieldValue;
  if (f.kind === 'check') return v === f.native.exportValue;
  if (f.kind === 'radio') return v === f.native.buttonValue;
  if (f.kind === 'choice' && !f.native.multiSelect) return (Array.isArray(v) ? v[0] : v) ?? '';
  return v ?? '';
}
// how far over its line a blank's text stands (less where the lines are close together)
const lift = (page, f) => Math.min(2.2 * pt(page), down(f) * 0.16);
// the style, the size that fits and the wrapped lines of a blank's text
function fit(page, f, text, like) {
  const u = pt(page), base = like?.lines[0]?.runs[0]?.style;
  const style = { ...(base || { ...familyStyle('Helvetica'), color: '#000000' }) };
  const w = across(f) - PAD * 2 * u, tall = down(f), width = (t) => runWidth({ text: t, style });
  if (f.kind === 'check') {
    style.size = Math.min(f.w, f.h) * 1.05;
    return { style, lines: [{ text }] };
  }
  style.size = (f.multi ? 10 * u : f.rule ? Math.min(10.5 * u, (tall - lift(page, f)) / 0.72) : Math.min(11 * u, tall * 0.74));
  const min = 5 * u;
  if (!f.multi) {
    const need = width(text);
    if (need > w) style.size = Math.max(min, (style.size * w) / need);
    return { style, lines: [{ text }] };
  }
  for (;;) {
    const lines = [];
    for (const para of text.split('\n')) {
      let line = '';
      for (const word of para.split(' ')) {
        const next = line ? line + ' ' + word : word;
        if (line && width(next) > w) (lines.push({ text: line, soft: true }), (line = word));
        else line = next;
      }
      lines.push({ text: line });
    }
    if (style.size <= min || lines.length * style.size * 1.2 <= tall - PAD * u) return { style, lines };
    style.size = Math.max(min, style.size - 0.5 * u);
  }
}
function makeObject(page, f, value, old) {
  const u = pt(page), { style, lines } = fit(page, f, value === true ? 'X' : value, old);
  // (laid out upright about the blank's middle, then turned with it)
  const w = across(f), h = down(f), cx = f.x + f.w / 2, cy = f.y + f.h / 2, x = cx - w / 2, y = cy - h / 2;
  let o = ctx.newTextObject(x + PAD * u, y, style);
  o.lineHeight = style.size * 1.2;
  o.lines = lines.map((l) => ({ dx: 0, runs: [{ text: l.text, style }], ...(l.soft && { soft: true }) }));
  o.original = JSON.stringify(o.lines);
  if (f.kind === 'check') Object.assign(o, { align: 'center', ax: cx });
  if (old) o.id = old.id;
  const base = f.multi ? y + PAD * u + style.size * 0.95 : f.rule ? y + h - lift(page, f) : cy + style.size * 0.36;
  o.y = base - layoutText(o).baseOff;
  o = withBox(o);
  const { kind, rule, multi, adhoc, turn } = f;
  o.form = { ...(adhoc ? span(page, f, o.w + PAD * 2 * u) : { x: f.x, y: f.y, w: f.w, h: f.h }), kind, rule, multi, ...(adhoc && { adhoc }), ...(turn && { turn }) };
  if (!turn) return o;
  const a = (-turn * Math.PI) / 180, dx = o.x + o.w / 2 - cx, dy = o.y + o.h / 2 - cy;
  o.ax += Math.cos(a) * dx - Math.sin(a) * dy - dx;
  o.y += Math.sin(a) * dx + Math.cos(a) * dy - dy;
  o.rot = -turn;
  return withBox(o);
}

// One undo step per visit to a field: its later keys amend the first.
function checkpoint(history, visit) {
  if (visit.step === history.stateId) return history.onChange?.();
  history.push();
  visit.step = history.stateId;
}
function put(page, f, value, visit = {}, paint = true) {
  const doc = app.doc;
  return ctx.mutate(async ({ history }) => {
    if (f.native) {
      const was = valueOf(page, f);
      if (JSON.stringify(was) === JSON.stringify(value)) return;
      const set = f.kind === 'check' ? (value ? f.native.exportValue : 'Off') : f.kind === 'radio' ? f.native.buttonValue : value;
      const where = (await fieldIndex(page.source.pdf).catch(() => null))?.pages.get(f.name) ?? new Set([page.index]); // (one field can stand on several pages)
      checkpoint(history, visit);
      for (const p of doc.pages) if (p === page || (p.source.key === page.source.key && where?.has(p.index))) {
        p.formEdits = { ...p.formEdits, [f.name]: set };
        if (paint || p !== page) ctx.refresh(p);
      }
    } else {
      const old = objectOf(page, f);
      const has = f.kind === 'check' ? value : value !== '';
      if (!has && !old) return;
      const o = has && makeObject(page, f, value, old);
      if (o && old && JSON.stringify(o) === JSON.stringify(old)) return;
      checkpoint(history, visit);
      page.objects = !has ? page.objects.filter((x) => x !== old) : old ? page.objects.map((x) => (x === old ? o : x)) : [...page.objects, o];
      ctx.refresh(page);
      if (open?.f === f) hide(page, f, true);
    }
  }, { doc, page });
}
const hide = (page, f, yes) => {
  const o = objectOf(page, f);
  if (o) app.views.get(page)?.hideObject(o.id, yes);
};

export async function agentFormFields(page) {
  return (await nativeFields(page)).filter(({ native }) => !native.password && !native.fileSelect).map((f) => ({
    id: f.key,
    name: f.name,
    label: f.label,
    type: f.kind,
    value: valueOf(page, f),
    ...(f.kind === 'text' && { multiline: f.multi, max_length: f.native.maxLen ?? undefined }),
    ...(f.kind === 'choice' && { options: f.native.options.map((option) => option.exportValue), multiple: !!f.native.multiSelect }),
    ...(f.kind === 'radio' && { option: f.native.buttonValue }),
  }));
}

export async function agentFillField(page, id, value) {
  const f = (await nativeFields(page)).find((field) => field.key === id && !field.native.password && !field.native.fileSelect);
  if (!f) throw new Error('No editable form field has that ID on the specified page.');
  const a = f.native;
  const options = a.options?.map((option) => option.exportValue);
  let valid;
  if (f.kind === 'text') valid = typeof value === 'string' && (!a.maxLen || value.length <= a.maxLen) && (f.multi || !/[\r\n]/.test(value));
  if (f.kind === 'check') valid = typeof value === 'boolean';
  if (f.kind === 'radio') valid = value === true;
  if (f.kind === 'choice') valid = a.multiSelect
    ? Array.isArray(value) && new Set(value).size === value.length && value.every((v) => options.includes(v))
    : typeof value === 'string' && (options.includes(value) || (a.combo && value === ''));
  if (!valid) throw new Error('The value is invalid for this form field.');
  if (JSON.stringify(value) === JSON.stringify(valueOf(page, f))) return false;
  await put(page, f, value);
  return true;
}

// ---------- the controls ----------
let open = null; // the field with the caret: { page, f, el, timer, dirty, step }: a visit
let wasReady = false; // the tab left was one Form mode had come on for by itself
const read = (f, el) => (f.kind === 'check' ? el.checked : el.multiple ? [...el.selectedOptions].map((o) => o.value) : el.value);
function show(page, f, el) {
  const v = valueOf(page, f);
  if (f.kind === 'check' || f.kind === 'radio') el.checked = v;
  else if (el.multiple) for (const o of el.options) o.selected = [].concat(v).includes(o.value);
  else if (el.value !== String(v)) el.value = v;
  size(page, f, el);
}
// the text under the caret looks as it will on the page
function size(page, f, el) {
  if (f.kind === 'check' || f.kind === 'radio') return;
  const u = pt(page), z = (n) => `calc(var(--z) * ${n.toFixed(3)}px)`;
  let fs, pad = PAD * u;
  if (f.native) {
    const a = f.native.defaultAppearanceData?.fontSize || 0;
    fs = a || (f.multi || el.multiple ? Math.min(12, f.h * 0.8) : Math.min(12, f.h * 0.72));
    el.style.textAlign = ['left', 'center', 'right'][f.native.textAlignment] || 'left';
    if (f.native.comb && f.native.maxLen) {
      el.style.fontFamily = 'Menlo, monospace';
      el.style.letterSpacing = z(f.w / f.native.maxLen - fs * 0.602);
      pad = Math.max(0, (f.w / f.native.maxLen - fs * 0.602) / 2);
    }
  } else {
    const { style } = fit(page, f, el.value, objectOf(page, f));
    fs = style.size;
    Object.assign(el.style, { fontFamily: style.family, fontWeight: style.weight, fontStyle: style.italic ? 'italic' : '' });
    if (f.multi) Object.assign(el.style, { lineHeight: '1.2', paddingTop: z(PAD * u * 0.6) });
    else if (f.rule) el.style.paddingTop = z(Math.max(0, 2 * (down(f) / 2 - lift(page, f) - fs * 0.36)));
  }
  el.style.fontSize = z(fs);
  el.style.paddingLeft = el.style.paddingRight = z(pad);
}
function control(page, f) {
  let el;
  if (f.kind === 'check' || f.kind === 'radio') {
    el = document.createElement('input');
    el.type = f.kind === 'check' ? 'checkbox' : 'radio';
    if (f.kind === 'radio') el.name = page.source.key + '\n' + f.name; // (one group per file: two copies of a form combined don't share)
  } else if (f.kind === 'choice' && !(f.native.combo && f.native.fieldFlags & EDIT_FLAG)) {
    el = document.createElement('select');
    el.multiple = !!f.native.multiSelect;
    if (!f.native.combo) el.size = 2;
    const none = !el.multiple && f.native.combo && !f.native.options.some((o) => o.exportValue === '');
    for (const o of [...(none ? [{ exportValue: '', displayValue: '' }] : []), ...f.native.options]) el.add(new Option(o.displayValue, o.exportValue));
  } else {
    el = document.createElement(f.multi ? 'textarea' : 'input');
    if (f.native?.password) el.type = 'password';
    if (f.native?.maxLen) el.maxLength = f.native.maxLen;
    el.spellcheck = false;
    el.autocomplete = 'off';
  }
  el.className = 'form-input';
  el.dataset.kind = f.kind;
  if (!f.native) el.dataset.flat = '';
  if (f.native?.required) el.required = true;
  el.setAttribute('aria-label', f.label || (f.kind === 'check' ? 'Checkbox' : 'Blank'));
  if (f.label) el.title = f.label;
  place(page, f, el);
  show(page, f, el);
  el.addEventListener('focus', () => enter(page, f, el));
  el.addEventListener('blur', () => leave(el));
  el.addEventListener('input', () => typed(page, f, el));
  el.addEventListener('keydown', (e) => keys(e, page, f, el));
  if (f.kind === 'check' || f.kind === 'radio') el.addEventListener('change', () => put(page, f, el.checked));
  return el;
}
function place(page, f, el) {
  const part = (n, of) => (100 * n) / of + '%', w = across(f), h = down(f);
  Object.assign(el.style, { left: part(f.x + (f.w - w) / 2, page.width), top: part(f.y + (f.h - h) / 2, page.height), width: part(w, page.width), height: part(h, page.height), rotate: f.turn ? -f.turn + 'deg' : '' });
}
// a blank made by a click, `w` wide from where it starts: room to type in, then as wide as its text
function span(page, f, w) {
  switch (f.turn) {
    case 90: return { x: f.x, y: f.y + f.h - w, w: f.w, h: w };
    case 180: return { x: f.x + f.w - w, y: f.y, w, h: f.h };
    case 270: return { x: f.x, y: f.y, w: f.w, h: w };
  }
  return { x: f.x, y: f.y, w, h: f.h };
}
const stretch = (page, f, el, w) => (Object.assign(f, span(page, f, w)), place(page, f, el));
// the room there is for one
function room(page, f) {
  const u = pt(page), at = shownAt(page, { 90: { x: f.x, y: f.y + f.h }, 180: { x: f.x + f.w, y: f.y + f.h }, 270: { x: f.x, y: f.y } }[f.turn] || f);
  return Math.max(30 * u, Math.min((f.turn % 180 ? page.height : page.width) - at.x - 12 * u, 260 * u));
}
function enter(page, f, el) {
  if (open && open.el !== el) leave(open.el);
  if (app.editor?.isOpen) app.finishText(); // (Edit Text: the text box open is done)
  open = { page, f, el, timer: 0, dirty: false, step: null };
  showFrame(page, f, el);
  if (f.adhoc) stretch(page, f, el, room(page, f));
  app.formPage = page; // (app.js isPinned: its view stays while it is typed in)
  if (!f.native && f.kind === 'text') hide(page, f, true);
}
function typed(page, f, el) {
  if (f.kind === 'check' || f.kind === 'radio') return;
  size(page, f, el);
  if (open?.el !== el) return put(page, f, read(f, el)); // (changed without the focus: VoiceOver)
  clearTimeout(open.timer);
  if (open.dirty) open.timer = setTimeout(commit, 300);
  else (open.dirty = true), commit(); // (the document is Edited from its first key)
}
function commit(paint = false) {
  if (!open || open.f.kind === 'check' || open.f.kind === 'radio') return;
  clearTimeout(open.timer);
  const v = read(open.f, open.el), s = JSON.stringify(v);
  if (!open.dirty || s === open.last) return; // (put already: closing its tab finds nothing to do)
  open.last = s;
  return put(open.page, open.f, v, open, paint === true);
}
function leave(el) {
  if (open?.el !== el) return;
  const { page, f, dirty } = open;
  const done = commit(true);
  open = null;
  hideFrame();
  app.formPage = null;
  if (f.kind !== 'text' && f.kind !== 'choice') return;
  Promise.resolve(done).then(() => {
    if (open?.f === f) return;
    if (!f.native) hide(page, f, false);
    else if (dirty) ctx.refresh(page), settle(page, el);
    const o = f.adhoc && objectOf(page, f);
    if (o) stretch(page, f, el, across(o.form));
    else if (f.adhoc) {
      for (const L of layers.values()) if (L.fields.includes(f)) L.fields.splice(L.fields.indexOf(f), 1);
      el.remove();
    }
  });
}
// a field's new value stays in its control until the page's picture has it
function settle(page, el) {
  const until = performance.now() + 6000;
  el.classList.add('pending');
  (function look() {
    const v = app.views.get(page);
    if (v?.renderedForms !== page.formEdits && performance.now() < until && el.isConnected) return setTimeout(look, 16);
    el.classList.remove('pending');
  })();
}
function keys(e, page, f, el) {
  if (e.isComposing || e.keyCode === 229) return;
  if (e.key === 'Tab' && !e.ctrlKey && !e.metaKey && !e.altKey) {
    e.preventDefault();
    return void go(page, el, e.shiftKey ? -1 : 1);
  }
  // (arrows scroll the page: they don't move a radio group's answer)
  if ((f.kind === 'radio' || f.kind === 'check') && e.key.startsWith('Arrow')) {
    e.preventDefault();
    return void viewport.focus({ preventScroll: true });
  }
  if (e.key === 'Enter' && el.tagName === 'INPUT') {
    e.preventDefault();
    if (f.kind === 'check' || f.kind === 'radio') el.click();
    else go(page, el, e.shiftKey ? -1 : 1);
  } else if (e.key === 'Escape') {
    e.stopPropagation(); // (finishes, as in a text box; once more leaves Form mode)
    el.blur();
    viewport.focus({ preventScroll: true });
  }
}
// the next blank, over the page's end
async function go(page, from, way) {
  const list = layers.get(app.views.get(page))?.el, all = list ? [...list.children] : [];
  let next = all[all.indexOf(from) + way];
  const doc = app.doc;
  for (let i = doc.pages.indexOf(page) + way, n = 0; !next && doc.pages[i] && n < 12; i += way, n++) {
    if (!(await fieldsOf(doc.pages[i])).length || app.doc !== doc || !on()) continue;
    ctx.scrollToPage(doc.pages[i], false);
    for (let k = 0; k < 100 && !layers.get(app.views.get(doc.pages[i]))?.el.children.length; k++) await new Promise((r) => setTimeout(r, 20));
    const there = layers.get(app.views.get(doc.pages[i]))?.el.children || [];
    next = way > 0 ? there[0] : there[there.length - 1];
  }
  if (next) focus(next);
}
function focus(el) {
  el.focus({ preventScroll: true });
  if (el.select && el.type !== 'checkbox' && el.type !== 'radio') el.select();
  const r = el.getBoundingClientRect(), box = viewport.getBoundingClientRect();
  if (r.top < box.top + 24 || r.bottom > box.bottom - 24 || r.left < box.left || r.right > box.right) el.scrollIntoView({ block: 'center', inline: 'nearest' });
}

// ---------- moving and resizing a PDF field ----------
// (its own text fields: pdf.js lays their value out again in the new box)
const movable = (f) => f.native && f.kind === 'text';
let frame = null; // { el, page, f, input }: the frame round the field with the caret
function showFrame(page, f, input) {
  hideFrame();
  const v = app.views.get(page);
  if (!movable(f) || !v) return;
  // (a layer of its own over the fields: app.js leaves presses in .form-fields to this file)
  const el = document.createElement('div'), box = document.createElement('div');
  el.className = 'form-fields form-frames';
  box.className = 'form-frame';
  for (const h of ['n', 's', 'w', 'e']) box.append(Object.assign(document.createElement('i'), { className: 'edge ' + h }));
  for (const h of ['nw', 'ne', 'sw', 'se', 'n', 's', 'w', 'e']) box.append(Object.assign(document.createElement('i'), { className: 'h ' + h }));
  el.append(box);
  v.inner.append(el);
  frame = { el, box, page, f, input };
  place(page, f, box);
  box.addEventListener('mousedown', (e) => e.preventDefault()); // (the caret stays in the field)
  box.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target === box) return;
    e.preventDefault();
    e.stopPropagation();
    grab(e, page, f, input, e.target.classList.contains('edge') ? '' : e.target.classList[1]);
  });
}
function hideFrame() {
  frame?.el.remove();
  frame = null;
}
// a press on the frame: its edge moves the field, a handle (`h`: n, se, ...) moves those sides
function grab(e, page, f, input, h) {
  const v = app.views.get(page), u0 = v.toUnits(e.clientX, e.clientY), b0 = { x: f.x, y: f.y, w: f.w, h: f.h }, min = 6 * pt(page);
  let moved = false;
  const move = (ev) => {
    const u = v.toUnits(ev.clientX, ev.clientY), dx = u.x - u0.x, dy = u.y - u0.y;
    if (!moved && Math.hypot(dx, dy) * app.zoom < 3) return;
    moved = true;
    let { x, y, w, h: ht } = b0;
    if (!h) (x += dx), (y += dy);
    if (h.includes('w')) (x = Math.min(b0.x + dx, b0.x + b0.w - min)), (w = b0.x + b0.w - x);
    if (h.includes('e')) w = Math.max(min, b0.w + dx);
    if (h.includes('n')) (y = Math.min(b0.y + dy, b0.y + b0.h - min)), (ht = b0.y + b0.h - y);
    if (h.includes('s')) ht = Math.max(min, b0.h + dy);
    // (kept on the page)
    x = Math.max(0, Math.min(x, page.width - Math.min(w, page.width)));
    y = Math.max(0, Math.min(y, page.height - Math.min(ht, page.height)));
    Object.assign(f, { x, y, w: Math.min(w, page.width - x), h: Math.min(ht, page.height - y) });
    place(page, f, input);
    if (frame?.f === f) place(page, f, frame.box);
    size(page, f, input);
  };
  // (on the window: the release counts wherever it lands, whatever happens to the frame meanwhile)
  const up = () => {
    removeEventListener('pointermove', move, true);
    removeEventListener('pointerup', up, true);
    removeEventListener('pointercancel', up, true);
    if (moved) moveField(page, f);
  };
  addEventListener('pointermove', move, true);
  addEventListener('pointerup', up, true);
  addEventListener('pointercancel', up, true);
}
// the field's new box into formEdits (PDF space), one undo step
async function moveField(page, f) {
  await commit(true); // (what was typed first: its own step)
  const vp = baseViewport(page.pdfPage), [x0, y0] = vp.convertToPdfPoint(f.x, f.y), [x1, y1] = vp.convertToPdfPoint(f.x + f.w, f.y + f.h);
  const rect = [Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)].map((n) => Math.round(n * 100) / 100);
  return ctx.mutate(({ history }) => {
    history.push();
    page.formEdits = { ...page.formEdits, [rectKey(f.native.id)]: rect };
    ctx.refresh(page);
  }, { doc: app.doc, page });
}

// ---------- the layer over a page ----------
async function build(v) {
  if (!on() || !v.visible || layers.has(v)) return;
  const el = document.createElement('div'), L = { el, fields: [], turn: v.page.userRotation };
  el.className = 'form-fields';
  el.classList.toggle('edit', !filling());
  el.style.setProperty('--z', app.zoom);
  layers.set(v, L);
  v.inner.append(el);
  try {
    L.fields = await fieldsOf(v.page);
  } catch (e) {
    if (on() && v.visible && layers.get(v) === L) console.error(e);
    return drop(v);
  }
  if (layers.get(v) !== L || !el.isConnected) return;
  el.append(...L.fields.map((f) => control(v.page, f)));
  el.dataset.ready = '';
}
function drop(v) {
  const L = layers.get(v);
  if (!L) return;
  layers.delete(v);
  if (open && L.el.contains(open.el)) leave(open.el);
  L.el.remove();
}
function refreshLayers(again = false) {
  if (!app.views) return;
  if (!on() || again) for (const v of [...layers.keys()]) drop(v);
  if (!on()) return stopWorker();
  for (const v of app.views.values()) if (v.visible) build(v);
}
// undo, redo, a page turned or put back: what the controls show
function sync() {
  for (const [v, L] of layers) if (L.turn !== v.page.userRotation) drop(v), build(v);
  for (const [v, L] of layers) [...L.el.children].forEach((el, i) => {
    const f = L.fields[i];
    if (f?.native) (Object.assign(f, where(v.page, f.native)), place(v.page, f, el)); // (a move undone or redone)
    if (frame?.input === el) place(v.page, f, frame.box);
    if (f && !(open?.el === el && open.dirty)) show(v.page, f, el);
  });
}
// a click on no blank types there (a press that began in one only selects its text)
let pressed = null;
function typeAt(e) {
  const from = pressed;
  if (!filling() || !app.doc || !from || Math.hypot(e.clientX - from.x, e.clientY - from.y) > 4 || app.spaceDown || e.detail > 1) return;
  const hit = app.blockOps.pagePoint(e), L = hit && layers.get(hit.v);
  if (!L || app.blockOps.onScrollbar(e)) return;
  const { page, u: at } = hit, u = pt(page), h = 14 * u;
  if (at.x < 0 || at.y < 0 || at.x > page.width || at.y > page.height) return;
  // a little beside a blank is that blank
  const by = (b) => Math.hypot(Math.max(b.x - at.x, at.x - b.x - b.w, 0), Math.max(b.y - at.y, at.y - b.y - b.h, 0));
  const k = L.fields.reduce((n, b, i) => (by(b) < 4 * u && (n < 0 || by(b) < by(L.fields[n])) ? i : n), -1);
  if (k >= 0) return /^(check|radio)$/.test(L.fields[k].kind) ? L.el.children[k].click() : focus(L.el.children[k]);
  const seen = shownAt(page, at), f = { ...unturned(page, { x: seen.x - PAD * u, y: seen.y - h / 2, w: 30 * u, h }), ...turnOf(page), kind: 'text', rule: false, multi: false, adhoc: true };
  const el = control(page, f);
  L.fields.push(f);
  L.el.append(el);
  el.focus({ preventScroll: true });
}

// ---------- a document with fields of its own opens ready to fill ----------
const ready = new WeakSet(); // documents Form mode came on for, until it is left there
let ours = false; // (the tool is being set here)
function setTool(t) {
  ours = true;
  try { ctx.setTool(t); } finally { ours = false; }
}
async function offer(doc) {
  const page = doc.pages[0];
  if (!page || !(await nativeFields(page).catch(() => [])).length || app.doc !== doc || app.tool !== 'move' || app.drag) return;
  ready.add(doc);
  setTool('form');
}

registerFeature({
  id: 'form',
  css: true,
  init(c) {
    ctx = c;
    app = c.app;
    viewport = document.getElementById('viewport');
    app.commitForm = () => commit(true); // (app.js: before a close asks what is unsaved)
    app.formMode = { fieldsOf, layers, ready: () => [...layers.values()].every((L) => 'ready' in L.el.dataset) }; // tests
    viewport.addEventListener('pointerdown', (e) => (pressed = e.button === 0 && !e.target.closest('.form-input, .form-frames') ? { x: e.clientX, y: e.clientY } : null), true);
    viewport.addEventListener('click', typeAt);
    c.on('stage', (cmd) => {
      if (!open) return;
      commit(true);
      if (cmd === 'undo' || cmd === 'redo') (open.dirty = false), (open.step = null), (open.last = null);
    });
    c.on('view-visible', (page, v) => build(v));
    c.on('view-hidden', (page, v) => drop(v));
    c.on('zoom', () => { for (const { el } of layers.values()) el.style.setProperty('--z', app.zoom); });
    c.on('history-step', sync);
    c.on('history', () => setTimeout(sync)); // (it comes before the change)
    c.on('saved', () => open && (open.step = null));
    c.on('pages-changed', () => refreshLayers(true));
    c.on('doc-open', (doc) => offer(doc).catch(console.error));
    c.on('tool', (t) => {
      if (!ours && t !== 'form') ready.delete(app.doc);
      refreshLayers(true);
    });
    c.on('tab-switch', () => {
      if (app.doc && ready.has(app.doc) && app.tool === 'move') setTool('form');
      else if (app.doc && app.tool === 'form' && !ready.has(app.doc) && wasReady) setTool('move');
      wasReady = !!app.doc && ready.has(app.doc);
      refreshLayers(true);
    });
  },
});
