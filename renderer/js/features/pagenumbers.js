// Header & Footer / Bates numbers, and Remove Page Numbers (Document menu).
// Stamps are ordinary text objects tagged { kind: 'hf', set, slot }
// (pn-stamp.js); finding numbers is pn-find.js, erasing them pn-erase.js.
// This file is the two dialogs and their page overlays.
import { registerFeature } from '../features.js';
import { FONT_CHOICES } from '../fonts.js';
import { drawObject } from '../render.js';
import { uid } from '../model.js';
import { registerPageExportHook } from '../exporter.js';
import { SLOTS, DEFAULTS, LIMITS, isHf, cleanSettings, settingsErrors, rangePages, totalOf, buildSet, markerHook, parseMarker, locateSaved, MARKER } from './pn-stamp.js';
import { SLOT_NAMES, parseNumbering, findSeries, scanDoc, covered } from './pn-find.js';
import { vectorPlan, rasterPlan, patchFor, removeCandidates } from './pn-erase.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const el = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  for (const k of kids) e.append(k);
  return e;
};
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const settingsOf = (doc) => (doc._hfSettings ||= new Map()); // set id -> settings

// ---------- sets on the document ----------
// Saved stamps (from the file's marker) that a Remove or Update erased are
// remembered with the box they had; they count as gone while it's covered
// (so undo brings them back).
const erased = (it) => it._pg && covered(it._pg, it._box);
function savedItemsOn(doc, page) {
  const m = doc._hfMarker;
  if (!m || m.n !== m.pagesAtOpen || page.source.key !== m.src) return [];
  return m.items.filter((it) => it.i === page.index && !erased(it));
}
// set id -> { stamps: count on the pages now, saved: stamps from the file }
function liveSets(doc) {
  const found = new Map();
  const at = (id) => found.get(id) || found.set(id, { stamps: 0, saved: 0 }).get(id);
  for (const p of doc.pages) for (const o of p.objects) if (isHf(o)) at(o.tag.set).stamps++;
  for (const it of doc._hfMarker?.items || []) if (!erased(it)) at(it.set).saved++;
  return found;
}

async function readMarker(doc) {
  const src = doc.sources?.[0];
  if (doc.sources?.length !== 1 || !src?.pdf?.getMetadata) return;
  const custom = (await src.pdf.getMetadata().catch(() => null))?.info?.Custom;
  const m = parseMarker(custom instanceof Map ? custom.get(MARKER) : custom?.[MARKER]);
  if (!m) return;
  for (const [id, s] of m.sets) settingsOf(doc).set(id, s);
  doc._hfMarker = { ...m, src: src.key, pagesAtOpen: doc.pages.length };
}

// Replace (s = null: remove) a set in one undo step: its stamps on the pages
// go, the saved stamps `located` (locateSaved) are erased where they still
// match exactly, and the new stamps come in. Pages that changed since they
// were read are left alone. Returns { ms, erased, refused, changed, misfit }.
async function applySet(ctx, doc, s, set, located = null) {
  const t0 = performance.now();
  const res = { ms: 0, erased: 0, refused: 0, changed: 0, misfit: [] };
  await ctx.mutate(async () => {
    if (ctx.app.doc !== doc) return;
    const built = s ? buildSet(doc, s, set) : new Map();
    res.misfit = built.misfit || [];
    ctx.history().push();
    try {
      for (const f of located?.found || []) {
        const page = f.page;
        if (!doc.pages.includes(page) || f.layers !== page.layers) {
          res.changed++;
          continue;
        }
        const c = { ...f.m, glyphs: f.m.glyphs };
        const plan = f.m.visible ? vectorPlan(page, c, f.glyphs) : await rasterPlan(page, c);
        const patch = plan.kind ? await patchFor(page, plan) : null;
        if (!patch) {
          res.refused++;
          continue;
        }
        page.layers = [...page.layers, patch];
        Object.assign(f.it, { _pg: page, _box: { x: f.m.x, y: f.m.y, w: f.m.w, h: f.m.h } });
        res.erased++;
        if (ctx.app.views.has(page)) ctx.refresh(page);
      }
      for (const page of doc.pages) {
        const had = page.objects.some((o) => isHf(o, set));
        const add = built.get(page);
        if (!had && !add) continue;
        page.objects = [...(had ? page.objects.filter((o) => !isHf(o, set)) : page.objects), ...(add || [])];
        if (ctx.app.views.has(page)) ctx.refresh(page);
      }
    } catch (err) {
      ctx.history().revertLast();
      throw err;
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
    for (const [id, c] of sets) f('set').append(el('option', { value: id, selected: id === editing, textContent: `Set ${++i} (${c.stamps + c.saved} stamps${c.saved ? ', saved in the file' : ''})` }));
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
  // saved stamps of this set: found on the pages as they are now, or left alone
  let located = null;
  if (editing && doc._hfMarker?.items.some((it) => it.set === editing && !erased(it))) {
    located = await ctx.busy('Finding the saved stamps…', () => locateSaved(doc, doc._hfMarker, editing, { onProgress: progressText('Finding the saved stamps:') }));
    for (const f2 of located.found) f2.layers = f2.page.layers;
  }
  if (res === 'apply') ctx._hfLast = structuredClone(s);
  const r = await applySet(ctx, doc, res === 'apply' ? s : null, set, located);
  ctx.app.hfLast = { ...r, located: located && { found: located.found.length, missing: located.missing.length, total: located.total } }; // tests read it
  const msgs = [];
  const left = located ? located.missing.length + r.refused + r.changed : 0;
  if (left) msgs.push(`${left} of ${located.total} saved stamps no longer match the page and were left as they are.`);
  if (r.misfit.length) msgs.push(`${plural(r.misfit.length, 'page')} got no stamp: it wouldn't fit.`);
  if (msgs.length) ctx.toast(msgs.join(' '), 6000);
}

// ---------- the Remove Page Numbers dialog ----------
const progressText = (label) => (i, n) => {
  const b = document.getElementById('busy-text');
  if (b && (i % 10 === 0 || i === n)) b.textContent = `${label} ${i} of ${n}…`;
};

// Raster plans (scans) for the found numbers; vector ones were made while scanning.
async function planScans(series, { onProgress, signal } = {}) {
  const todo = series.flatMap((s) => s.items).filter((c) => c.exact && !c.plan);
  let k = 0;
  for (const c of todo) {
    if (signal?.aborted) return;
    onProgress?.(++k, todo.length);
    if (c.snap.layers !== c.pg.layers) continue; // changed meanwhile: it'll be dropped
    const plan = await rasterPlan(c.pg, c);
    if (plan.why) (c.exact = false), (c.why = plan.why);
    else c.plan = plan;
  }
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
  // review state, all local to this dialog
  let series = [], excluded = new Set(), dropped = 0, from = 1, to = doc.pages.length, ready = false;
  const idx = (c) => doc.pages.indexOf(c.pg);
  const chosenSeries = new Set();
  const selectable = (c) => c.exact && !!c.plan && !c.stale;
  const selected = (c) => chosenSeries.has(c.series) && selectable(c) && !excluded.has(c) && idx(c) + 1 >= from && idx(c) + 1 <= to;
  const allItems = () => series.flatMap((s) => s.items);
  const primary = () => box.closest('.modal')?.querySelector('.modal-actions .btn.primary');

  const summary = () => {
    if (!ready) return;
    const list = allItems().filter(selected);
    const refused = allItems().filter((c) => !c.exact && !c.stale);
    const why = new Map();
    for (const c of refused) why.set(c.why, (why.get(c.why) || 0) + 1);
    status.textContent = `Will remove ${plural(list.length, 'number')} on ${plural(new Set(list.map((c) => c.pg)).size, 'page')} (highlighted).` +
      (refused.length ? ` ${plural(refused.length, 'number')} can't be removed exactly and will stay: ${[...why].map(([w, n]) => `${w} (${n})`).join('; ')}.` : '') +
      (dropped ? ` ${plural(dropped, 'find')} dropped: the page changed while this was open.` : '');
    if (primary()) primary().disabled = !list.length;
    ctx.redrawOverlays();
  };

  const render = () => {
    const rows = series.map((s) => {
      const items = s.items.filter((c) => !c.stale);
      const texts = items.slice(0, 6).map((c) => c.text).join(', ') + (items.length > 6 ? ', …' : '');
      const cb = el('input', { type: 'checkbox', checked: chosenSeries.has(s.id) });
      cb.dataset.series = s.id;
      cb.onchange = () => (cb.checked ? chosenSeries.add(s.id) : chosenSeries.delete(s.id), summary());
      const list = el('div', { className: 'pn-items' });
      for (const c of items) {
        const ic = el('input', { type: 'checkbox', checked: !excluded.has(c), disabled: !selectable(c) });
        ic.dataset.item = '';
        ic.onchange = () => (ic.checked ? excluded.delete(c) : excluded.add(c), summary());
        c._box = ic;
        list.append(el('label', { title: selectable(c) ? '' : `Stays: ${c.why || 'not checked yet'}` }, ic, ` p. ${idx(c) + 1}: ${c.text}`, selectable(c) ? '' : el('span', { className: 'pn-note', textContent: ` (stays: ${c.why || 'unchecked'})` })));
      }
      const det = el('details', {}, el('summary', { textContent: `${items.length} matches: ${texts}` }), list);
      const row = el('div', { className: 'pn-serie' + (s.sure ? '' : ' maybe') }, el('label', {}, cb, ` ${s.slot}`, el('span', { className: 'pn-tag', textContent: s.sure ? ' page numbers' : ' maybe (check it)' })), det);
      row.dataset.serie = s.id;
      return row;
    });
    const range = el('div', { className: 'pn-row' });
    const fromIn = el('input', { type: 'number', min: 1, max: doc.pages.length, value: from });
    const toIn = el('input', { type: 'number', min: 1, max: doc.pages.length, value: to });
    fromIn.dataset.k = 'from';
    toIn.dataset.k = 'to';
    const onRange = () => {
      from = clamp(Math.round(+fromIn.value) || 1, 1, doc.pages.length);
      to = clamp(Math.round(+toIn.value) || doc.pages.length, from, doc.pages.length);
      summary();
    };
    fromIn.oninput = toIn.oninput = onRange;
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
    body.replaceChildren(el('div', { className: 'pn-series' }, ...rows), range, el('p', { className: 'pn-note', textContent: 'Click a highlight on the page to leave that one as it is.' }));
    summary();
  };

  // a page edited or pages moved while open: finds on those pages are dropped
  const stale = (pred) => {
    let n = 0;
    for (const c of allItems()) if (!c.stale && pred(c)) (c.stale = true), n++;
    if (n) (dropped += n), ready && render();
  };
  // (page-edited waits for running operations, this dialog's own command among
  // them, so pages are compared with what was read: after any undo
  // checkpoint, and every so often)
  const changed = () => stale((c) => c.pg.layers !== c.snap.layers || c.pg.objects !== c.snap.objects);
  const offHist = ctx.on('history', () => setTimeout(changed, 0));
  const poll = setInterval(changed, 400);
  const offEdit = () => (offHist(), clearInterval(poll));
  // pages added, removed or moved: page numbers and the range no longer mean the same
  const offPages = ctx.on('pages-changed', (d) => d === doc && stale(() => true));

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

  const shown = ctx.modal({ title: 'Remove Page Numbers', body: box, buttons: [{ label: 'Cancel', value: null }, { label: 'Remove', value: 'remove', primary: true }], width: 540 });
  primary().disabled = true;
  // clicks on the page (through the light backdrop) toggle a highlight; the wheel scrolls
  const bg = box.closest('.modal-bg');
  bg.addEventListener('pointerdown', (e) => {
    if (e.target !== bg || !ready) return;
    for (const v of ctx.app.views.values()) {
      const r = v.el.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) continue;
      const u = v.toUnits(e.clientX, e.clientY);
      const c = allItems().find((c) => c.pg === v.page && !c.stale && selectable(c) && chosenSeries.has(c.series) && u.x >= c.x - 3 && u.x <= c.x + c.w + 3 && u.y >= c.y - 3 && u.y <= c.y + c.h + 3);
      if (c) excluded.has(c) ? excluded.delete(c) : excluded.add(c);
      if (c?._box) c._box.checked = !excluded.has(c);
      summary();
      e.stopImmediatePropagation(); // a click on a page never closes the dialog
      e.preventDefault();
      return;
    }
  }, true);
  bg.addEventListener('wheel', (e) => e.target === bg && document.getElementById('viewport')?.scrollBy(e.deltaX, e.deltaY), { passive: true });

  // the search, in the background: Stop keeps what it found so far
  stop.onclick = () => stopCtl.abort();
  const t0 = performance.now();
  let scan = null;
  const job = (async () => {
    scan = await scanDoc(ctx, doc, { signal: stopCtl.signal, onProgress: (i, n) => (status.textContent = `Looking for page numbers: page ${i} of ${n}…`) });
    series = findSeries(scan.cands, doc.pages.length);
    for (const s of series) if (s.sure) chosenSeries.add(s.id);
    status.textContent = 'Checking what was found…';
    await planScans(series, { signal: ctl.signal, onProgress: (i, n) => (status.textContent = `Checking what was found: ${i} of ${n}…`) });
  })();
  const res = await Promise.race([shown, job.then(() => null, (e) => (ctx.fail(e), 'error'))]);
  if (res === 'error' || res !== null || !scan) {
    // closed (or failed) while searching
    ctl.abort();
    off(), offEdit(), offPages();
    await job.catch(() => {});
    return;
  }
  ctx.app.pnDetectMs = performance.now() - t0;
  ready = true;
  stop.remove();
  if (!series.length) {
    status.textContent = scan.complete ? 'No page numbers found in the top or bottom margins.' : `Stopped after page ${scan.upto}: no page numbers found so far.`;
  } else {
    render();
    if (!scan.complete) body.prepend(el('p', { className: 'pn-note', textContent: `Stopped: pages after ${scan.upto} were not searched.` }));
    const first = allItems().find(selected);
    if (first) ctx.scrollToPage(first.pg, false);
  }
  ctx.app.pnReview = { series, excluded, chosenSeries, setRange: (a, b) => ((from = a), (to = b), summary()), selected: () => allItems().filter(selected) }; // tests
  const answer = await shown;
  changed();
  const list = allItems().filter(selected);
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
  on: { 'doc-open': (ctx, doc) => readMarker(doc).catch((e) => console.warn('page-number marker', e)) },
  init(ctx) {
    registerPageExportHook((a) => markerHook(a, settingsOf, (page) => savedItemsOn(a.doc, page)));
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
      // the search as the dialog runs it: { series, cands, upto }
      scan: async (opts) => {
        const doc = ctx.app.doc;
        const scan = await scanDoc(ctx, doc, opts);
        const series = findSeries(scan.cands, doc.pages.length);
        await planScans(series);
        return { ...scan, series };
      },
      remove: (cands) => removeCandidates(ctx, ctx.app.doc, cands),
    };
  },
});
