// Header & Footer / Bates numbers, and Remove Page Numbers (Document menu).
// Stamps are ordinary text objects tagged { kind: 'hf', set, slot }
// (pn-stamp.js); finding numbers is pn-find.js, erasing them pn-erase.js.
// This file is the two dialogs and their page overlays.
import { registerFeature } from '../features.js';
import { FONT_CHOICES } from '../fonts.js';
import { drawObject } from '../render.js';
import { uid } from '../model.js';
import { SLOTS, DEFAULTS, LIMITS, isHf, cleanSettings, settingsErrors, rangePages, totalOf, buildSet } from './pn-stamp.js';
import { SLOT_NAMES, parseNumbering, findSeries, scanDoc, pageGlyphs, checkCandidate } from './pn-find.js';
import { removeCandidates } from './pn-erase.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const el = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  for (const k of kids) e.append(k);
  return e;
};
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const settingsOf = (doc) => (doc._hfSettings ||= new Map()); // set id -> settings

// ---------- sets on the document ----------
// Sets are found by their stamps' tags, in this session only: a saved file's
// stamps are page text (Remove Page Numbers finds "Page N of M" ones). The
// tag stays on every stamp so a future text writer can mark its content.
// set id -> number of stamps on the pages now
function liveSets(doc) {
  const found = new Map();
  for (const p of doc.pages) for (const o of p.objects) if (isHf(o)) found.set(o.tag.set, (found.get(o.tag.set) || 0) + 1);
  return found;
}

// Replace (s = null: remove) a set in one undo step: its stamps go and the
// new ones come in. Returns { ms, misfit }.
async function applySet(ctx, doc, s, set) {
  const t0 = performance.now();
  const res = { ms: 0, misfit: [] };
  await ctx.mutate(() => {
    if (ctx.app.doc !== doc) return;
    const built = s ? buildSet(doc, s, set) : new Map();
    res.misfit = built.misfit || [];
    ctx.history().push();
    for (const page of doc.pages) {
      const had = page.objects.some((o) => isHf(o, set));
      const add = built.get(page);
      if (!had && !add) continue;
      page.objects = [...(had ? page.objects.filter((o) => !isHf(o, set)) : page.objects), ...(add || [])];
      if (ctx.app.views.has(page)) ctx.refresh(page);
    }
    if (s) settingsOf(doc).set(set, structuredClone(s));
    res.ms = performance.now() - t0;
  });
  return res;
}

// ---------- the Header & Footer dialog ----------
const FORM = `
  <div class="pn-row" data-setrow hidden><label>Set <select data-k="set"></select></label></div>
  <div class="pn-grid">${SLOTS.map((k) => `<label>${SLOT_NAMES[k]}<input data-k="slot.${k}" type="text" maxlength="${LIMITS.text}"></label>`).join('')}</div>
  <div class="pn-row pn-tokens">Insert:
    <button class="btn" data-tok="{page}">Page number</button><button class="btn" data-tok="{total}">Total</button>
    <button class="btn" data-tok="{date}">Date</button><button class="btn" data-tok="{file}">File name</button>
  </div>
  <div class="pn-row">
    <label>Start at <input data-k="start" type="number" min="0" max="${LIMITS.start}" step="1"></label>
    <label>Digits <input data-k="pad" type="number" min="0" max="${LIMITS.pad}" step="1"></label>
    <label>Prefix <input data-k="prefix" type="text" maxlength="${LIMITS.affix}"></label>
    <label>Suffix <input data-k="suffix" type="text" maxlength="${LIMITS.affix}"></label>
  </div>
  <div class="pn-row">
    <label><input type="radio" name="pn-count" data-k="countFrom" value="range"> Count from the first page of the range</label>
    <label><input type="radio" name="pn-count" data-k="countFrom" value="page"> Use the page's own number</label>
  </div>
  <div class="pn-row"><label>Total <input data-k="total" type="number" min="1" step="1" placeholder="auto"></label><span class="pn-note" data-totalnote></span></div>
  <div class="pn-row">
    <label>Pages <input data-k="from" type="number" min="1" step="1"></label>
    <label>to <input data-k="to" type="number" min="1" step="1"></label>
    <select data-k="parity"><option value="all">All pages</option><option value="odd">Odd pages</option><option value="even">Even pages</option></select>
    <label><input type="checkbox" data-k="skipFirst"> Skip first page</label>
  </div>
  <div class="pn-row">
    <select data-k="font"></select>
    <label>Size <input data-k="size" type="number" min="${LIMITS.size[0]}" max="${LIMITS.size[1]}" step="0.5"></label>
    <label>Color <input data-k="color" type="color"></label>
  </div>
  <div class="pn-row">Margins (in)${['top', 'bottom', 'left', 'right'].map((k) => `<label>${k[0].toUpperCase() + k.slice(1)} <input data-k="m.${k}" type="number" min="0" max="${LIMITS.margin}" step="0.05"></label>`).join('')}</div>
  <div class="pn-row pn-step">Preview
    <button class="btn" data-step="-1">‹</button><input data-k="pv" type="number" min="1" step="1"><span data-of></span><button class="btn" data-step="1">›</button>
    <span class="pn-note" data-note></span>
  </div>
  <div class="pn-errors" data-errors></div>`;

// The form, filled through the DOM (no settings or file strings in HTML).
function hfForm(doc, s, sets, editing) {
  const box = el('div', { className: 'pn-dialog' });
  box.innerHTML = FORM;
  const f = (k) => box.querySelector(`[data-k="${k}"]`);
  const n = doc.pages.length;
  if (sets.size) {
    box.querySelector('[data-setrow]').hidden = false;
    let i = 0;
    for (const [id, c] of sets) f('set').append(el('option', { value: id, selected: id === editing, textContent: `Set ${++i} (${c} stamps)` }));
    f('set').append(el('option', { value: '', selected: !editing, textContent: 'New set' }));
  }
  for (const k of SLOTS) f('slot.' + k).value = s.slots[k];
  for (const k of ['start', 'pad', 'prefix', 'suffix', 'parity', 'size', 'color']) f(k).value = s[k];
  f('total').value = s.total ?? '';
  for (const r of box.querySelectorAll('[data-k="countFrom"]')) r.checked = r.value === s.countFrom;
  f('from').value = s.from;
  f('to').value = s.to || n;
  for (const k of ['from', 'to', 'pv']) f(k).max = n;
  f('skipFirst').checked = s.skipFirst;
  for (const name of FONT_CHOICES) f('font').append(el('option', { value: name, textContent: name, selected: name === s.font }));
  for (const k of ['top', 'bottom', 'left', 'right']) f('m.' + k).value = s.margins[k];
  box.querySelector('[data-of]').textContent = `of ${n}`;
  return box;
}

function readForm(box) {
  const f = (k) => box.querySelector(`[data-k="${k}"]`);
  const num = (k) => (f(k).value.trim() === '' ? NaN : Number(f(k).value));
  return {
    slots: Object.fromEntries(SLOTS.map((k) => [k, f('slot.' + k).value])),
    start: num('start'), pad: num('pad'), prefix: f('prefix').value, suffix: f('suffix').value,
    countFrom: box.querySelector('[data-k="countFrom"]:checked')?.value || 'range',
    total: f('total').value.trim() === '' ? null : num('total'),
    from: num('from'), to: num('to'), parity: f('parity').value, skipFirst: f('skipFirst').checked,
    font: f('font').value, size: num('size'), color: f('color').value,
    margins: Object.fromEntries(['top', 'bottom', 'left', 'right'].map((k) => [k, num('m.' + k)])),
  };
}

// a stamp's outline (rotated with it), for the preview
function outline(g, o, unit) {
  g.save();
  g.setLineDash([4 * unit, 3 * unit]);
  g.strokeStyle = 'rgba(47,111,224,.9)';
  g.lineWidth = unit;
  if (o.rot) {
    const cx = o.x + o.w / 2, cy = o.y + o.h / 2;
    g.translate(cx, cy);
    g.rotate((o.rot * Math.PI) / 180);
    g.translate(-cx, -cy);
  }
  g.strokeRect(o.x, o.y, o.w, o.h);
  g.restore();
}

// While a dialog is open: its painter, and Cancel on a tab switch.
// Returns the function that undoes both.
function dialogHooks(ctx, painter, cancel) {
  const offPaint = ctx.addOverlayPainter(painter);
  const offTab = ctx.on('tab-switch', cancel);
  return () => (offPaint(), offTab());
}
const cancelButton = (box) => () => box.closest('.modal')?.querySelector('.modal-actions .btn')?.click();

// `chosen`: the set to edit (undefined: the newest one, '': a new set)
async function hfDialog(ctx, chosen) {
  const doc = ctx.app.doc;
  const n = doc.pages.length;
  const sets = liveSets(doc);
  const editing = chosen === undefined ? ([...sets.keys()].pop() ?? null) : chosen || null;
  const start = cleanSettings((editing && settingsOf(doc).get(editing)) || ctx._hfLast || DEFAULTS) || structuredClone(DEFAULTS);
  const box = hfForm(doc, start, sets, editing);
  const f = (k) => box.querySelector(`[data-k="${k}"]`);
  const pv = f('pv'), note = box.querySelector('[data-note]'), errs = box.querySelector('[data-errors]');
  let s = start, page = null, objs = [], problems = [], switchTo, misfit = [];
  let focused = f('slot.bc');
  const primary = () => box.closest('.modal')?.querySelector('.modal-actions .btn.primary');
  const check = () => {
    const raw = readForm(box);
    problems = settingsErrors(raw, n);
    const clean = !problems.length && cleanSettings(raw);
    if (clean) s = clean;
    page = doc.pages[clamp(Math.round(Number(pv.value)) || 1, 1, n) - 1];
    objs = clean ? buildSet(doc, s, 'preview', page).get(page) || [] : [];
    misfit = clean ? buildSet(doc, s, 'check').misfit : [];
    note.textContent = clean && !rangePages(n, s).includes(doc.pages.indexOf(page)) ? 'Not in the range' : '';
    box.querySelector('[data-totalnote]').textContent = clean ? `{total} prints ${totalOf(s, n)}: ${s.total ? 'typed in' : s.countFrom === 'range' ? 'the last number in the range' : 'the pages in the document'}` : '';
    const lines = [...problems];
    if (misfit.length) lines.push(`Doesn't fit on ${plural(misfit.length, 'page')} (${misfit.slice(0, 8).map((i) => i + 1).join(', ')}${misfit.length > 8 ? ', …' : ''}): those get no stamp. Smaller margins or text fix it.`);
    errs.replaceChildren(...lines.map((t) => el('div', { textContent: t })));
    if (primary()) primary().disabled = !!problems.length;
    ctx.redrawOverlays();
  };
  const goto = (i) => {
    pv.value = clamp(i, 1, n);
    ctx.scrollToPage(doc.pages[pv.value - 1], false);
    check();
  };
  pv.value = doc.pages.indexOf(ctx.app.current) + 1;
  let timer = 0;
  const later = () => (clearTimeout(timer), (timer = setTimeout(check, 120)));
  box.addEventListener('input', later);
  box.addEventListener('change', later);
  box.addEventListener('focusin', (e) => e.target.dataset.k?.startsWith('slot.') && (focused = e.target));
  box.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (b?.dataset.tok) {
      const i = focused.selectionStart ?? focused.value.length, j = focused.selectionEnd ?? i;
      focused.value = focused.value.slice(0, i) + b.dataset.tok + focused.value.slice(j);
      focused.focus();
      focused.setSelectionRange(i + b.dataset.tok.length, i + b.dataset.tok.length);
      check();
    } else if (b?.dataset.step) goto(Number(pv.value) + Number(b.dataset.step));
  });
  pv.addEventListener('change', () => goto(Number(pv.value)));
  f('set').addEventListener('change', (e) => {
    switchTo = e.target.value;
    cancelButton(box)();
  });
  const off = dialogHooks(ctx, (g, p, view) => {
    if (p !== page || ctx.app.doc !== doc) return;
    const unit = 1 / g.getTransform().a;
    for (const o of objs) drawObject(g, o, 1 / unit), outline(g, o, unit);
  }, cancelButton(box));
  const buttons = [{ label: 'Cancel', value: null }];
  if (editing) buttons.push({ label: 'Remove', value: 'remove' });
  buttons.push({ label: editing ? 'Update' : 'Apply', value: 'apply', primary: true });
  const shown = ctx.modal({ title: 'Header & Footer', body: box, buttons, width: 580 });
  check();
  const res = await shown;
  clearTimeout(timer);
  off();
  // the form as it was when closed (the debounced check may not have run)
  const raw = readForm(box);
  problems = settingsErrors(raw, n);
  if (!problems.length) s = cleanSettings(raw) || s;
  if (ctx.app.doc !== doc) return;
  if (switchTo !== undefined) return hfDialog(ctx, switchTo);
  if (res !== 'remove' && (res !== 'apply' || problems.length)) return;
  const set = editing || 'hf' + uid();
  if (res === 'apply') ctx._hfLast = structuredClone(s);
  const r = await applySet(ctx, doc, res === 'apply' ? s : null, set);
  ctx.app.hfLast = r; // tests read it
  const msgs = [];
  if (r.misfit.length) msgs.push(`${plural(r.misfit.length, 'page')} got no stamp: it wouldn't fit.`);
  if (msgs.length) ctx.toast(msgs.join(' '), 6000);
}

// ---------- the Remove Page Numbers dialog ----------
const progressText = (label) => (i, n) => {
  const b = document.getElementById('busy-text');
  if (b && (i % 10 === 0 || i === n)) b.textContent = `${label} ${i} of ${n}…`;
};

// The search as the dialog runs it, in three stages, each updating `state`:
// 1. the quick search (text content; margin OCR of pages with no text);
// 2. the exact check of each found number, sure series first (a maybe the
//    user ticks moves to the front);
// 3. the margins of pages with text read from their pixels (numbers printed
//    in scanned parts), then their check.
// `state.series` is recomputed after stage 3; choices are kept by series key.
function searchJob(ctx, doc, { onChange, signal, stopSignal } = {}) {
  const state = { stage: 'search', done: 0, total: doc.pages.length, series: [], cands: [], upto: 0, complete: false, checking: 0, checked: 0, front: [] };
  const cache = new Map(); // page -> its glyphs, while its numbers are checked
  const glyphsOf = async (p) => cache.get(p) || cache.set(p, await pageGlyphs(p)).get(p);
  const check = async (list) => {
    state.checking += list.length;
    onChange?.();
    let lastPage = null;
    for (let k = 0; k < list.length; k++) {
      // a series the user ticked meanwhile goes first
      const hurry = state.front.shift();
      const c = hurry || list[k];
      if (hurry) k--;
      if (c.checkedOnce) continue;
      if (signal?.aborted) return;
      c.checkedOnce = true;
      if (lastPage && lastPage !== c.pg) cache.delete(lastPage);
      lastPage = c.pg;
      await checkCandidate(ctx, c, glyphsOf);
      state.checked++;
      onChange?.();
    }
    cache.clear();
  };
  const order = (series) => [...series.filter((s) => s.sure), ...series.filter((s) => !s.sure)].flatMap((s) => [...s.items].sort((a, b) => a.i - b.i));
  state.promise = (async () => {
    const t0 = performance.now();
    const scan = await scanDoc(ctx, doc, { signal: stopSignal, onProgress: (i, n) => ((state.done = i), (state.total = n), onChange?.()) });
    Object.assign(state, { cands: scan.cands, upto: scan.upto, complete: scan.complete, series: findSeries(scan.cands, doc.pages.length), stage: 'check', searchMs: performance.now() - t0 });
    onChange?.();
    await check(order(state.series));
    if (signal?.aborted) return;
    // stage 3, pages with text only (pages without were read from pixels already)
    state.stage = 'raster';
    state.done = 0;
    onChange?.();
    const textPages = scan.pages.slice(0, scan.upto).filter((p) => p.source.type === 'pdf');
    const more = await scanDoc(ctx, doc, { raster: true, pages: textPages, signal: stopSignal, onProgress: (i, n) => ((state.done = i), (state.total = n), onChange?.()) });
    if (more.cands.length) {
      state.cands = [...state.cands, ...more.cands];
      state.series = findSeries(state.cands, doc.pages.length);
      onChange?.();
      await check(order(state.series));
    }
    state.stage = 'done';
    state.allMs = performance.now() - t0;
    onChange?.();
  })();
  return state;
}

async function removeDialog(ctx) {
  const doc = ctx.app.doc;
  const box = el('div', { className: 'pn-dialog' });
  const status = el('p', { className: 'pn-count' });
  const stop = el('button', { className: 'btn', textContent: 'Stop' });
  const body = el('div');
  box.append(el('div', { className: 'pn-row' }, status, stop), body);
  const ctl = new AbortController(), stopCtl = new AbortController(); // closed / Stop (ends the search only)
  ctl.signal.addEventListener('abort', () => stopCtl.abort());
  // review state, all local to this dialog; series choices by key (series are
  // recomputed when the pixel pass finds more)
  const chosen = new Set(), seen = new Set(), excluded = new Set();
  let dropped = 0, from = 1, to = doc.pages.length, job = null;
  const idx = (c) => doc.pages.indexOf(c.pg);
  const series = () => job?.series || [];
  const allItems = () => series().flatMap((s) => s.items);
  const keyOf = (c) => series().find((s) => s.items.includes(c))?.key;
  const selectable = (c) => c.exact && !!c.plan && !c.stale;
  const selected = (c) => chosen.has(keyOf(c)) && selectable(c) && !excluded.has(c) && idx(c) + 1 >= from && idx(c) + 1 <= to;
  const primary = () => box.closest('.modal')?.querySelector('.modal-actions .btn.primary');

  const summary = () => {
    if (!job) return;
    const list = allItems().filter(selected);
    const chosenItems = allItems().filter((c) => chosen.has(keyOf(c)) && !c.stale);
    const refused = chosenItems.filter((c) => c.checkedOnce && !c.exact);
    const pending = chosenItems.filter((c) => !c.checkedOnce).length;
    const why = new Map();
    for (const c of refused) why.set(c.why, (why.get(c.why) || 0) + 1);
    const stage = job.stage === 'search' ? `Looking for page numbers: page ${job.done} of ${job.total}…` : job.stage === 'check' || (job.stage === 'raster' && job.checked < job.checking) ? `Checking what was found: ${job.checked} of ${job.checking}…` : job.stage === 'raster' ? `Looking at scanned margins: page ${job.done} of ${job.total}…` : '';
    status.textContent = (job.stage === 'search' ? stage : `Will remove ${plural(list.length, 'number')} on ${plural(new Set(list.map((c) => c.pg)).size, 'page')} (highlighted).` +
      (pending ? ` ${pending} still being checked.` : '') +
      (refused.length ? ` ${plural(refused.length, 'number')} can't be removed exactly and will stay: ${[...why].map(([w, n]) => `${w} (${n})`).join('; ')}.` : '') +
      (dropped ? ` ${plural(dropped, 'find')} dropped: the page changed while this was open.` : '') + (stage ? ` ${stage}` : ''));
    stop.hidden = job.stage === 'done' || stopCtl.signal.aborted;
    if (primary()) primary().disabled = !list.length || pending > 0;
    ctx.redrawOverlays();
  };

  const rowsEl = el('div', { className: 'pn-series' });
  const render = () => {
    for (const s of series()) if (!seen.has(s.key)) {
      seen.add(s.key);
      if (s.sure) chosen.add(s.key);
      for (const c of s.items) if (c.off) excluded.add(c);
    }
    const rows = series().map((s) => {
      const items = s.items.filter((c) => !c.stale);
      const pages = items.map((c) => idx(c) + 1);
      const cb = el('input', { type: 'checkbox', checked: chosen.has(s.key) });
      cb.dataset.series = s.id;
      cb.onchange = () => {
        if (cb.checked) chosen.add(s.key), job.front.push(...items.filter((c) => !c.checkedOnce));
        else chosen.delete(s.key);
        summary();
      };
      const list = el('div', { className: 'pn-items' });
      for (const c of items) {
        const ic = el('input', { type: 'checkbox', checked: !excluded.has(c), disabled: c.checkedOnce && !selectable(c) });
        ic.dataset.item = '';
        ic.onchange = () => (ic.checked ? excluded.delete(c) : excluded.add(c), summary());
        c._box = ic;
        const note = !c.checkedOnce ? ' (checking…)' : !selectable(c) ? ` (stays: ${c.why})` : c.off ? ' (total of 1: unchecked)' : '';
        list.append(el('label', {}, ic, ` p. ${idx(c) + 1}: ${c.text}`, note ? el('span', { className: 'pn-note', textContent: note }) : ''));
      }
      const samples = items.slice(0, 5).map((c) => `p. ${idx(c) + 1} “${c.text}”`).join(', ');
      const head = el('label', {}, cb, ` ${s.slot}: ${s.pattern}`, el('span', { className: 'pn-tag', textContent: s.sure ? '  page numbers' : '  maybe: tick it only if these are page numbers' }));
      const info = el('div', { className: 'pn-note', textContent: `${plural(items.length, 'page')} (p. ${pages[0]}–${pages.at(-1)}): ${samples}${items.length > 5 ? ', …' : ''}` });
      const det = el('details', {}, el('summary', { textContent: 'Each match' }), list);
      const row = el('div', { className: 'pn-serie' + (s.sure ? '' : ' maybe') }, head, info, det);
      row.dataset.serie = s.id;
      return row;
    });
    rowsEl.replaceChildren(...rows);
    summary();
  };

  const range = el('div', { className: 'pn-row' });
  const fromIn = el('input', { type: 'number', min: 1, max: doc.pages.length, value: from });
  const toIn = el('input', { type: 'number', min: 1, max: doc.pages.length, value: to });
  fromIn.dataset.k = 'from';
  toIn.dataset.k = 'to';
  fromIn.oninput = toIn.oninput = () => {
    from = clamp(Math.round(+fromIn.value) || 1, 1, doc.pages.length);
    to = clamp(Math.round(+toIn.value) || doc.pages.length, from, doc.pages.length);
    summary();
  };
  const step = (dir) => () => {
    const cur = doc.pages.indexOf(ctx.app.current);
    const pages = [...new Set(allItems().filter(selected).map(idx))].sort((a, b) => a - b);
    const next = dir > 0 ? pages.find((p) => p > cur) : pages.reverse().find((p) => p < cur);
    if (next != null) ctx.scrollToPage(doc.pages[next], false);
  };
  const prev = el('button', { className: 'btn', textContent: '‹ Found', onclick: step(-1) }), nextB = el('button', { className: 'btn', textContent: 'Found ›', onclick: step(1) });
  prev.dataset.step = '-1';
  nextB.dataset.step = '1';
  range.append(el('label', {}, 'Pages ', fromIn), el('label', {}, 'to ', toIn), prev, nextB);
  const stoppedNote = el('p', { className: 'pn-note' });
  body.append(stoppedNote, rowsEl, range, el('p', { className: 'pn-note', textContent: 'Click a highlight on the page to leave that one as it is.' }));
  body.hidden = true;

  // a page edited, or pages moved, while open: finds on those pages are dropped
  const stale = (pred) => {
    let n = 0;
    for (const c of allItems()) if (!c.stale && pred(c)) (c.stale = true), n++;
    if (n) (dropped += n), render();
  };
  const changed = () => stale((c) => c.pg.layers !== c.snap.layers || c.pg.objects !== c.snap.objects);
  const offEdit = ctx.on('page-edited', (p) => p && stale((c) => c.pg === p && (c.pg.layers !== c.snap.layers || c.pg.objects !== c.snap.objects)));
  const offPages = ctx.on('pages-changed', (d) => d === doc && stale(() => true));
  const poll = setInterval(changed, 400);

  let lastSeries = null, lastChecked = -1;
  const off = dialogHooks(ctx, (g, page) => {
    if (ctx.app.doc !== doc) return;
    const unit = 1 / g.getTransform().a;
    for (const c of allItems()) {
      if (c.pg !== page || c.stale) continue;
      const on = selected(c);
      if (on && c.plan?.kind === 'raster') g.drawImage(c.plan.preview, c.plan.u.x, c.plan.u.y, c.plan.u.w, c.plan.u.h); // the exact fill
      const boxes = c.plan?.kind === 'vector' ? c.glyphs.map((gl) => gl.core) : [{ x0: c.x, y0: c.y, x1: c.x + c.w, y1: c.y + c.h }];
      g.fillStyle = on ? 'rgba(255,196,0,.35)' : 'rgba(120,120,120,.12)';
      g.strokeStyle = on ? 'rgba(230,120,0,.95)' : 'rgba(120,120,120,.8)';
      g.lineWidth = 1.5 * unit;
      if (!on) g.setLineDash([3 * unit, 2 * unit]);
      for (const b of boxes) g.fillRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
      const x0 = Math.min(...boxes.map((b) => b.x0)), y0 = Math.min(...boxes.map((b) => b.y0));
      g.strokeRect(x0 - 2 * unit, y0 - 2 * unit, Math.max(...boxes.map((b) => b.x1)) - x0 + 4 * unit, Math.max(...boxes.map((b) => b.y1)) - y0 + 4 * unit);
      g.setLineDash([]);
    }
  }, cancelButton(box));

  const shown = ctx.modal({ title: 'Remove Page Numbers', body: box, buttons: [{ label: 'Cancel', value: null }, { label: 'Remove', value: 'remove', primary: true }], width: 560 });
  primary().disabled = true;
  // clicks on the page (through the light backdrop) toggle a highlight; the wheel scrolls
  const bg = box.closest('.modal-bg');
  bg.addEventListener('pointerdown', (e) => {
    if (e.target !== bg || !job) return;
    for (const v of ctx.app.views.values()) {
      const r = v.el.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) continue;
      const u = v.toUnits(e.clientX, e.clientY);
      const c = allItems().find((c) => c.pg === v.page && !c.stale && selectable(c) && chosen.has(keyOf(c)) && u.x >= c.x - 3 && u.x <= c.x + c.w + 3 && u.y >= c.y - 3 && u.y <= c.y + c.h + 3);
      if (c) excluded.has(c) ? excluded.delete(c) : excluded.add(c);
      if (c?._box) c._box.checked = !excluded.has(c);
      summary();
      ctx.redrawOverlays();
      e.stopImmediatePropagation(); // a click on a page never closes the dialog
      e.preventDefault();
      return;
    }
  }, true);
  bg.addEventListener('wheel', (e) => e.target === bg && document.getElementById('viewport')?.scrollBy(e.deltaX, e.deltaY), { passive: true });

  stop.onclick = () => stopCtl.abort();
  let scrolled = false;
  job = searchJob(ctx, doc, {
    signal: ctl.signal,
    stopSignal: stopCtl.signal,
    onChange: () => {
      if (job.stage !== 'search') body.hidden = false;
      // re-render the rows when the series change, or every so often while checking
      if (job.series !== lastSeries || (job.checked !== lastChecked && (job.checked % 25 === 0 || job.checked === job.checking))) {
        lastSeries = job.series;
        lastChecked = job.checked;
        render();
        ctx.redrawOverlays();
      } else summary();
      if (job.stage !== 'search' && !job.complete) stoppedNote.textContent = `Stopped: pages after ${job.upto} were not searched.`;
      if (!scrolled && job.stage !== 'search') {
        const first = allItems().find(selected);
        if (first) (scrolled = true), ctx.scrollToPage(first.pg, false);
      }
    },
  });
  job.promise.catch((e) => ctx.fail(e));
  ctx.app.pnReview = { get series() { return series(); }, job, excluded, chosen, setRange: (a, b) => ((from = a), (to = b), summary()), selected: () => allItems().filter(selected), done: () => job.promise }; // tests
  const answer = await shown;
  changed();
  const list = allItems().filter(selected);
  ctl.abort();
  clearInterval(poll);
  off(), offEdit(), offPages();
  ctx.app.pnReview = null;
  if (answer !== 'remove' || ctx.app.doc !== doc || !list.length) return;
  const t1 = performance.now();
  const r = await ctx.busy('Removing page numbers…', () => removeCandidates(ctx, doc, list, { onProgress: progressText('Removing page numbers: page') }));
  ctx.app.pnRemoveMs = performance.now() - t1;
  ctx.app.pnLastRemove = r;
  const parts = [`Removed ${plural(r.removed, 'page number')}.`];
  if (r.textStays) parts.push(`${plural(r.textStays, 'number is', 'numbers are')} covered but still present as hidden text; Export Flattened PDF removes them.`);
  if (r.changed) parts.push(`${plural(r.changed, 'number')} left: the page changed.`);
  if (r.refused) parts.push(`${plural(r.refused, 'number')} left: couldn't be removed exactly.`);
  ctx.toast(parts.join(' '), 7000);
}

registerFeature({
  id: 'pagenumbers',
  css: true,
  menu: [
    { menu: 'Document', label: 'Header & Footer…', cmd: 'hf.dialog' },
    { menu: 'Document', label: 'Remove Page Numbers…', cmd: 'hf.removeNumbers' },
  ],
  commands: {
    'hf.dialog': (ctx) => hfDialog(ctx),
    'hf.removeNumbers': (ctx) => removeDialog(ctx),
  },
  init(ctx) {
    // test hooks
    ctx.pagenumbers = {
      buildSet,
      parseNumbering,
      findSeries,
      applySet: async (s, set) => {
        const clean = cleanSettings({ slots: {}, ...s });
        if (!clean) throw new Error('bad settings');
        return applySet(ctx, ctx.app.doc, clean, set || 'hf' + uid());
      },
      // the search as the dialog runs it, all three stages: { series, cands, upto, searchMs, allMs }
      scan: async () => {
        const job = searchJob(ctx, ctx.app.doc);
        await job.promise;
        return job;
      },
      remove: (cands) => removeCandidates(ctx, ctx.app.doc, cands),
    };
  },
});
