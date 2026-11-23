// Header & Footer / Bates numbers, and Remove Page Numbers (Document menu).
// Stamps are ordinary text objects tagged { kind: 'hf', set, slot }
// (pn-stamp.js); finding numbers is pn-find.js, erasing them pn-erase.js.
// This file is the two dialogs and their page overlays.
import { registerFeature } from '../features.js';
import { ICONS } from '../icons.js';
import { PAPER } from '../papercolors.js';
import { FONT_CHOICES } from '../fonts.js';
import { drawObject } from '../render.js';
import { uid } from '../model.js';
import { SLOTS, DEFAULTS, LIMITS, isHf, cleanSettings, settingsErrors, rangePages, totalOf, buildSet } from './pn-stamp.js';
import { SLOT_NAMES, parseNumbering, findSeries, scanDoc, pageGlyphs, checkCandidate, annotRects } from './pn-find.js';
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

// Every page's annotation rects (links, form fields): no stamp may cover one
const allAnnots = async (doc) => new Map(await Promise.all(doc.pages.map(async (p) => [p, await annotRects(p)])));

// Replace (s = null: remove) a set in one undo step: its stamps go and the
// new ones come in. Returns { ms, misfit, blocked }.
async function applySet(ctx, doc, s, set, annots) {
  const t0 = performance.now();
  const res = { ms: 0, misfit: [], blocked: [] };
  // one queued edit owned by `doc`, captured when the user pressed the button
  await ctx.mutate(() => {
    const built = s ? buildSet(doc, s, set, null, annots) : new Map();
    res.misfit = built.misfit || [];
    res.blocked = built.blocked || [];
    // (an undo step only once a page really changes: an Apply that places
    // nothing and removes nothing adds none)
    let pushed = false;
    for (const page of doc.pages) {
      const had = page.objects.some((o) => isHf(o, set));
      const add = built.get(page);
      if (!had && !add?.length) continue;
      if (!pushed) (pushed = true), ctx.history().push();
      page.objects = [...(had ? page.objects.filter((o) => !isHf(o, set)) : page.objects), ...(add || [])];
      if (ctx.app.views.has(page)) ctx.refresh(page);
    }
    if (s) settingsOf(doc).set(set, structuredClone(s));
    res.ms = performance.now() - t0;
  }, { doc });
  return res;
}

// ---------- the Header & Footer dialog ----------
const fl = (label, control, cls = '') => `<label class="fl ${cls}"><span>${label}</span>${control}</label>`;
const numIn = (k, attrs) => `<input data-k="${k}" type="number" ${attrs}>`;
const textIn = (k, max) => `<input data-k="${k}" type="text" maxlength="${max}">`;
const FORM = `
  <div class="pn-grid" data-setrow hidden>${fl('Set', '<select data-k="set"></select>')}</div>
  <div class="pn-grid">${SLOTS.map((k) => fl(SLOT_NAMES[k], textIn('slot.' + k, LIMITS.text))).join('')}</div>
  <div class="pn-row pn-tokens"><span>Insert</span>
    <button class="btn" data-tok="{page}">Page number</button><button class="btn" data-tok="{total}">Total</button>
    <button class="btn" data-tok="{date}">Date</button><button class="btn" data-tok="{file}">File name</button>
  </div><hr>
  <div class="pn-grid four">${fl('Start at', numIn('start', `min="0" max="${LIMITS.start}" step="1"`))}${fl('Digits', numIn('pad', `min="0" max="${LIMITS.pad}" step="1"`))}${fl('Prefix', textIn('prefix', LIMITS.affix))}${fl('Suffix', textIn('suffix', LIMITS.affix))}</div>
  <div class="pn-row pn-line">
    <label><input type="radio" name="pn-count" data-k="countFrom" value="range">Count from the first page of the range</label>
    <label><input type="radio" name="pn-count" data-k="countFrom" value="page">Use the page's own number</label>
  </div>
  <div class="pn-grid four">${fl('Total', numIn('total', 'min="1" step="1" placeholder="auto"'))}<span class="pn-note pn-end pn-wide" data-totalnote></span></div><hr>
  <div class="pn-grid four">${fl('Pages', numIn('from', 'min="1" step="1"'))}${fl('To', numIn('to', 'min="1" step="1"'))}${fl('Which', '<select data-k="parity"><option value="all">All pages</option><option value="odd">Odd pages</option><option value="even">Even pages</option></select>')}<label class="pn-end"><input type="checkbox" data-k="skipFirst">Skip first page</label></div>
  <div class="pn-grid four">${fl('Font', '<select data-k="font"></select>', 'two')}${fl('Size', numIn('size', `min="${LIMITS.size[0]}" max="${LIMITS.size[1]}" step="0.5"`))}${fl('Color', '<input data-k="color" type="color">')}</div>
  <div class="pn-grid four">${['top', 'bottom', 'left', 'right'].map((k, i) => fl(i ? k[0].toUpperCase() + k.slice(1) : 'Top margin', `<span class="field">${numIn('m.' + k, `class="plain" min="0" max="${LIMITS.margin}" step="0.05"`)}<span class="unit">in</span></span>`)).join('')}</div>
  <div class="pn-row pn-step"><span class="pn-note">Preview</span>
    <button class="ib" data-step="-1" title="Previous page" aria-label="Previous page">${ICONS.left}</button><input data-k="pv" type="number" class="plain" min="1" step="1"><span class="pn-note" data-of></span><button class="ib" data-step="1" title="Next page" aria-label="Next page">${ICONS.right}</button>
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
  g.strokeStyle = PAPER.stamp;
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
  let s = start, page = null, objs = [], blockedObjs = [], problems = [], switchTo, misfit = [], blocked = [], annots = null;
  let focused = f('slot.bc');
  const primary = () => box.closest('.modal')?.querySelector('.modal-actions .btn.primary');
  const check = () => {
    const raw = readForm(box);
    problems = settingsErrors(raw, n);
    const clean = !problems.length && cleanSettings(raw);
    if (clean) s = clean;
    page = doc.pages[clamp(Math.round(Number(pv.value)) || 1, 1, n) - 1];
    const one = clean ? buildSet(doc, s, 'preview', page, annots) : null;
    objs = one?.get(page) || [];
    blockedObjs = one?.blockedObjs?.get(page) || [];
    const all = clean ? buildSet(doc, s, 'check', null, annots) : null;
    misfit = all?.misfit || [];
    blocked = all?.blocked || [];
    note.textContent = clean && !rangePages(n, s).includes(doc.pages.indexOf(page)) ? 'Not in the range' : '';
    box.querySelector('[data-totalnote]').textContent = clean ? `{total} prints ${totalOf(s, n)}: ${s.total ? 'typed in' : s.countFrom === 'range' ? 'the last number in the range' : 'the pages in the document'}` : '';
    const lines = [...problems];
    if (!annots) lines.push('Looking for links and form fields on the pages…');
    if (blocked.length) lines.push(`Not placed on ${plural(blocked.length, 'page')} (${blocked.slice(0, 8).map((i) => i + 1).join(', ')}${blocked.length > 8 ? ', …' : ''}): it would cover a link or form field, which Save would flatten. Another place or margin avoids it.`);
    if (misfit.length) lines.push(`Doesn't fit on ${plural(misfit.length, 'page')} (${misfit.slice(0, 8).map((i) => i + 1).join(', ')}${misfit.length > 8 ? ', …' : ''}): those get no stamp. Smaller margins or text fix it.`);
    errs.replaceChildren(...lines.map((t) => el('div', { textContent: t })));
    if (primary()) primary().disabled = !!problems.length || !annots;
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
    // a stamp that won't be placed (it would cover a link or form field): a red outline only
    for (const o of blockedObjs) {
      g.save();
      g.strokeStyle = PAPER.blocked;
      g.lineWidth = 1.5 * unit;
      g.strokeRect(o.x, o.y, o.w, o.h);
      g.restore();
    }
  }, cancelButton(box));
  const buttons = [{ label: 'Cancel', value: null }];
  if (editing) buttons.push({ label: 'Remove', value: 'remove' });
  buttons.push({ label: editing ? 'Update' : 'Apply', value: 'apply', primary: true });
  const shown = ctx.modal({ title: 'Header & Footer', body: box, buttons, width: 580 });
  check();
  let open = true;
  allAnnots(doc).then((a) => open && ((annots = a), check()), (e) => open && ctx.fail(e));
  const res = await shown;
  open = false;
  clearTimeout(timer);
  off();
  // the form as it was when closed (the debounced check may not have run)
  const raw = readForm(box);
  problems = settingsErrors(raw, n);
  if (!problems.length) s = cleanSettings(raw) || s;
  if (ctx.app.doc !== doc) return;
  if (switchTo !== undefined) return hfDialog(ctx, switchTo);
  if (res !== 'remove' && (res !== 'apply' || problems.length || !annots)) return;
  const set = editing || 'hf' + uid();
  if (res === 'apply') ctx._hfLast = structuredClone(s);
  const r = await applySet(ctx, doc, res === 'apply' ? s : null, set, annots);
  ctx.app.hfLast = r; // tests read it
  const msgs = [];
  if (r.misfit.length) msgs.push(`${plural(r.misfit.length, 'page')} got no stamp: it wouldn't fit.`);
  if (r.blocked.length) msgs.push(`${plural(r.blocked.length, 'page')} got no stamp there: it would cover a link or form field.`);
  if (msgs.length) ctx.toast(msgs.join(' '), 6000);
}

// ---------- the Remove Page Numbers dialog ----------
const progressText = (label) => (i, n) => {
  const b = document.getElementById('busy-text'), bar = document.getElementById('busy-bar');
  if (!b || (i % 10 && i !== n)) return;
  b.textContent = `${label} ${i} of ${n}…`;
  bar.hidden = false;
  bar.firstChild.style.width = (100 * i) / n + '%';
};

// The search behind the dialog. `searchDone`: the quick search (text
// content; margin OCR of pages with no text). Then nothing runs until asked:
// `check(items)` checks numbers exactly (the dialog asks for the series the
// user ticks), `lookHarder()` reads the margins of pages with text from their
// pixels (numbers printed in scanned parts) and recomputes the series.
// After `signal` aborts (the dialog closed) nothing calls back.
function searchJob(ctx, doc, { onChange, signal, stopSignal } = {}) {
  const state = { stage: 'search', done: 0, total: doc.pages.length, series: [], cands: [], upto: 0, complete: false, checking: 0, checked: 0, rastered: false };
  const changed = () => !signal?.aborted && onChange?.();
  const cache = new Map(); // page -> its glyphs, while its numbers are checked
  const glyphsOf = async (p) => cache.get(p) || cache.set(p, await pageGlyphs(p)).get(p);
  // The check queue. One worker at a time, started only when there is work;
  // `running` is cleared only by the worker it belongs to. Invariant: when no
  // worker runs, the queue is empty.
  const queue = [];
  let running = null;
  const worker = async () => {
    let last = null;
    while (queue.length && !signal?.aborted) {
      const c = queue.shift();
      if (c.checkedOnce) continue;
      c.checkedOnce = true;
      if (last && last !== c.pg) cache.delete(last);
      last = c.pg;
      await checkCandidate(ctx, c, glyphsOf, signal);
      if (signal?.aborted) break;
      state.checked++;
      changed();
    }
    cache.clear();
  };
  const run = () => {
    if (running || !queue.length) return running || Promise.resolve();
    const me = worker().finally(() => {
      if (running === me) running = null;
      if (queue.length && !signal?.aborted) run(); // asked for while it was finishing
      changed();
    });
    return (running = me);
  };
  state.queued = () => queue.length;
  state.check = (items) => {
    const todo = items.filter((c) => !c.checkedOnce && !queue.includes(c)).sort((a, b) => a.i - b.i);
    queue.unshift(...todo); // what was just asked for goes first
    changed();
    return run();
  };
  // an unticked series: its pending checks leave the queue
  state.uncheck = (items) => {
    const drop = new Set(items);
    for (let k = queue.length - 1; k >= 0; k--) if (drop.has(queue[k])) queue.splice(k, 1);
    changed();
  };
  state.idle = async () => {
    await state.searchDone;
    while (running) await running;
  };
  state.searchDone = (async () => {
    const t0 = performance.now();
    const scan = await scanDoc(ctx, doc, { signal: stopSignal, onProgress: (i, n) => ((state.done = i), (state.total = n), changed()) });
    Object.assign(state, { cands: scan.cands, pages: scan.pages, upto: scan.upto, complete: scan.complete, series: findSeries(scan.cands, doc.pages.length), stage: 'ready', searchMs: performance.now() - t0 });
    changed();
  })();
  state.lookHarder = async () => {
    await state.searchDone;
    if (state.rastered || signal?.aborted) return;
    state.rastered = true;
    state.stage = 'raster';
    state.done = 0;
    changed();
    const textPages = state.pages.slice(0, state.upto).filter((p) => p.source.type === 'pdf');
    const more = await scanDoc(ctx, doc, { raster: true, pages: textPages, signal, onProgress: (i, n) => ((state.done = i), (state.total = n), changed()) });
    if (signal?.aborted) return;
    if (more.cands.length) {
      state.cands = [...state.cands, ...more.cands];
      state.series = findSeries(state.cands, doc.pages.length);
    }
    state.stage = 'ready';
    changed();
  };
  return state;
}

async function removeDialog(ctx) {
  const doc = ctx.app.doc;
  const box = el('div', { className: 'pn-dialog' });
  const status = el('p', { className: 'pn-count' });
  const stop = el('button', { className: 'btn', textContent: 'Stop' });
  const harder = el('button', { className: 'btn', textContent: 'Look harder', title: 'Also read the margins of pages that have text from their pixels (numbers printed in scanned parts). Slower.', hidden: true });
  const body = el('div');
  const scanBar = el('span', { className: 'bar', hidden: true }, el('i'));
  box.append(el('div', { className: 'pn-row' }, status, scanBar, stop), body);
  const ctl = new AbortController(), stopCtl = new AbortController(); // closed / Stop (ends the search only)
  ctl.signal.addEventListener('abort', () => stopCtl.abort());
  const closed = () => ctl.signal.aborted;
  // Nothing starts ticked: the user ticks a series, and only then are its
  // items selected, checked and highlighted. Choices are kept by series key
  // (series are recomputed when "Look harder" finds more) and per item.
  const chosen = new Set(), choice = new Map();
  let dropped = 0, from = 1, to = doc.pages.length, job = null;
  const idx = (c) => doc.pages.indexOf(c.pg);
  const series = () => job?.series || [];
  const allItems = () => series().flatMap((s) => s.items);
  const keyOf = (c) => series().find((s) => s.items.includes(c))?.key;
  // the one rule for an item's state, whenever it arrives: on, unless its
  // total is 1 ("Page 1 of 1" is as often a form's own count), until ticked by hand
  const itemOn = (c) => (choice.has(c) ? choice.get(c) : c.of !== 1);
  const selectable = (c) => c.exact && !!c.plan && !c.stale;
  const selected = (c) => chosen.has(keyOf(c)) && selectable(c) && itemOn(c) && idx(c) + 1 >= from && idx(c) + 1 <= to;
  const primary = () => box.closest('.modal')?.querySelector('.modal-actions .btn.primary');

  const summary = () => {
    if (!job || closed()) return;
    const list = allItems().filter(selected);
    const ticked = allItems().filter((c) => chosen.has(keyOf(c)) && itemOn(c) && !c.stale);
    const refused = ticked.filter((c) => c.checkedOnce && !c.exact);
    const pending = ticked.filter((c) => !c.checkedOnce).length;
    const why = new Map();
    for (const c of refused) why.set(c.why, (why.get(c.why) || 0) + 1);
    const stage = job.stage === 'search' ? `Looking for page numbers: page ${job.done} of ${job.total}…` : job.stage === 'raster' ? `Looking harder at the margins: page ${job.done} of ${job.total}…` : pending ? `Checking: ${pending} to go…` : '';
    status.textContent = job.stage === 'search' ? stage : !chosen.size ? `Nothing is ticked. Tick a series below if it is page numbering.${stage ? ' ' + stage : ''}` :
      `Will remove ${plural(list.length, 'number')} on ${plural(new Set(list.map((c) => c.pg)).size, 'page')} (highlighted).` +
      (refused.length ? ` ${plural(refused.length, 'number')} can't be removed exactly and will stay: ${[...why].map(([w, n]) => `${w} (${n})`).join('; ')}.` : '') +
      (dropped ? ` ${plural(dropped, 'find')} dropped: the page changed while this was open.` : '') + (stage ? ` ${stage}` : '');
    scanBar.hidden = !['search', 'raster'].includes(job.stage) || !job.total;
    scanBar.firstChild.style.width = job.total ? (100 * job.done) / job.total + '%' : '0';
    stop.hidden = job.stage !== 'search' || stopCtl.signal.aborted;
    harder.hidden = job.stage === 'search' || job.rastered;
    if (primary()) primary().disabled = !list.length || pending > 0;
    ctx.redrawOverlays();
  };

  const rowsEl = el('div', { className: 'pn-series' });
  const render = () => {
    if (closed()) return;
    const row = (s) => {
      const items = s.items.filter((c) => !c.stale);
      const pages = items.map((c) => idx(c) + 1);
      const cb = el('input', { type: 'checkbox', checked: chosen.has(s.key) });
      cb.dataset.series = s.id;
      cb.onchange = () => {
        if (cb.checked) chosen.add(s.key), job.check(items);
        else chosen.delete(s.key), job.uncheck(items);
        render();
      };
      const list = el('div', { className: 'pn-items' });
      for (const c of items) {
        const on = chosen.has(s.key);
        const ic = el('input', { type: 'checkbox', checked: on && itemOn(c), disabled: !on || (c.checkedOnce && !selectable(c)) });
        ic.dataset.item = '';
        ic.onchange = () => (choice.set(c, ic.checked), summary());
        c._box = ic;
        const note = !on ? '' : !c.checkedOnce ? ' (checking…)' : !selectable(c) ? ` (stays: ${c.why})` : c.of === 1 && !choice.has(c) ? ' (a total of 1: tick it by hand)' : '';
        list.append(el('label', {}, ic, ` p. ${idx(c) + 1}: ${c.text}`, note ? el('span', { className: 'pn-note', textContent: note }) : ''));
      }
      const samples = items.slice(0, 5).map((c) => `p. ${idx(c) + 1} “${c.text}”`).join(', ');
      const head = el('label', {}, cb, ` ${s.slot}: ${s.pattern}`);
      const info = el('div', { className: 'pn-note', textContent: `${plural(items.length, 'page')} (p. ${pages[0]}–${pages.at(-1)}): ${samples}${items.length > 5 ? ', …' : ''}` });
      const det = el('details', {}, el('summary', { textContent: 'Each match' }), list);
      const r = el('div', { className: 'pn-serie' + (s.sure ? '' : ' maybe') }, head, info, det);
      r.dataset.serie = s.id;
      return r;
    };
    const likely = series().filter((s) => s.sure), other = series().filter((s) => !s.sure);
    rowsEl.replaceChildren(
      ...(likely.length ? [el('h3', { className: 'pn-group', textContent: 'Looks like page numbering' }), ...likely.map(row)] : []),
      ...(other.length ? [el('h3', { className: 'pn-group', textContent: 'Other repeating numbers' }), ...other.map(row)] : []),
    );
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
  const prev = el('button', { className: 'btn', innerHTML: ICONS.left + 'Found', title: 'The page with a number before this one', onclick: step(-1) }), nextB = el('button', { className: 'btn', innerHTML: 'Found' + ICONS.right, title: 'The next page with a number', onclick: step(1) });
  prev.dataset.step = '-1';
  nextB.dataset.step = '1';
  range.append(el('label', {}, 'Pages ', fromIn), el('label', {}, 'to ', toIn), prev, nextB);
  const stoppedNote = el('p', { className: 'pn-note' });
  body.append(stoppedNote, rowsEl, range, el('div', { className: 'pn-row' }, harder, el('span', { className: 'pn-note', textContent: 'Click a highlight on the page to leave that one as it is.' })));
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

  const off = dialogHooks(ctx, (g, page) => {
    if (ctx.app.doc !== doc || closed()) return;
    const unit = 1 / g.getTransform().a;
    for (const c of allItems()) {
      if (c.pg !== page || c.stale || !chosen.has(keyOf(c))) continue; // only ticked series are shown
      const on = selected(c);
      if (on && c.plan?.kind === 'raster') g.drawImage(c.plan.preview, c.plan.u.x, c.plan.u.y, c.plan.u.w, c.plan.u.h); // the exact fill
      const boxes = c.plan?.kind === 'vector' ? c.glyphs.map((gl) => gl.core) : [{ x0: c.x, y0: c.y, x1: c.x + c.w, y1: c.y + c.h }];
      g.fillStyle = on ? PAPER.erase : PAPER.keep;
      g.strokeStyle = on ? PAPER.eraseLine : PAPER.keepLine;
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
      if (c) choice.set(c, !itemOn(c));
      if (c?._box) c._box.checked = itemOn(c);
      summary();
      e.stopImmediatePropagation(); // a click on a page never closes the dialog
      e.preventDefault();
      return;
    }
  }, true);
  bg.addEventListener('wheel', (e) => e.target === bg && document.getElementById('viewport')?.scrollBy(e.deltaX, e.deltaY), { passive: true });

  stop.onclick = () => stopCtl.abort();
  let lastSeries = null, lastChecked = -1, scrolled = false;
  job = searchJob(ctx, doc, {
    signal: ctl.signal,
    stopSignal: stopCtl.signal,
    onChange: () => {
      if (closed()) return;
      if (job.stage !== 'search') body.hidden = false;
      if (job.series !== lastSeries) {
        // new series (Look harder): items new to a ticked series are checked too
        lastSeries = job.series;
        for (const s of job.series) if (chosen.has(s.key)) job.check(s.items);
        render();
      } else if (job.checked !== lastChecked && (job.checked % 25 === 0 || job.queued() === 0)) {
        lastChecked = job.checked;
        render();
      } else summary();
      if (job.stage !== 'search' && !job.complete) stoppedNote.textContent = `Stopped: pages after ${job.upto} were not searched.`;
      // the first selected number, once, while open
      if (!scrolled && !closed()) {
        const first = allItems().find(selected);
        if (first) (scrolled = true), ctx.scrollToPage(first.pg, false);
      }
    },
  });
  harder.onclick = () => job.lookHarder().catch((e) => !closed() && ctx.fail(e));
  job.searchDone.catch((e) => !closed() && ctx.fail(e));
  ctx.app.pnReview = { get series() { return series(); }, job, chosen, choice, setRange: (a, b) => ((from = a), (to = b), summary()), selected: () => allItems().filter(selected), done: () => job.idle() }; // tests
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
  if (r.textStays) parts.push(`${plural(r.textStays, 'number is', 'numbers are')} erased on the page but still present as text; Export Flattened PDF removes them.`);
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
        return applySet(ctx, ctx.app.doc, clean, set || 'hf' + uid(), await allAnnots(ctx.app.doc));
      },
      // the search, then every series checked (as if all were ticked); raster:
      // true also looks harder. Returns the job ({ series, cands, upto, searchMs })
      scan: async ({ raster = false } = {}) => {
        const t0 = performance.now();
        const job = searchJob(ctx, ctx.app.doc);
        await job.searchDone;
        if (raster) await job.lookHarder();
        await job.check(job.series.flatMap((s) => s.items));
        job.allMs = performance.now() - t0;
        return job;
      },
      remove: (cands) => removeCandidates(ctx, ctx.app.doc, cands),
    };
  },
});
