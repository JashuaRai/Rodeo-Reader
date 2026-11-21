// Edges of paragraph editing. An editor whose page view is hidden when it
// commits (nothing laid out to read the wraps from) still commits wrapped
// lines with all the text. Pressing on text and dragging while it loads
// edits that text: no new-box frame appears. A paragraph on a page the user
// turned (Rotate) re-wraps and lays out where the editor showed it.
import { assert, FIX, truth, shown, select, commitSame, objLines } from './lib_reflow.mjs';

const joined = (lines) => lines.map((l) => l.text).join(' ').replace(/\s+/g, ' ').trim();

export default async ({ launch }) => {
  const T = (await truth()).p1;
  const t = await launch(FIX);
  await t.tool('text');
  const Y = (y) => 792 - y;

  // --- commit with the page view hidden ---
  await t.click(0, 100, Y(T.ragged[1].y));
  assert(await select(t, 'The quarterly', 0), 'caret');
  await t.type('Before anything else, ');
  const want = joined((await shown(t)).lines);
  const id = await t.eval(() => window.__ls.editor.active.obj.id);
  await t.eval(() => { window.__ls.editor.active.view.inner.style.display = 'none'; window.__ls.commitText(); });
  await t.eval(() => { window.__ls.views.get(window.__ls.doc.pages[0]).inner.style.display = ''; });
  const o = await objLines(t, 0, id);
  assert(joined(o.lines) === want, 'all the text committed: ' + joined(o.lines).slice(0, 80));
  assert(o.lines.length >= T.ragged.length && o.lines.slice(0, -1).every((l) => l.soft), 'committed as wrapped lines: ' + JSON.stringify(o.lines));
  const widths = await t.eval(async (id) => {
    const { layoutText } = await import('./js/render.js');
    const ob = window.__ls.doc.pages[0].objects.find((x) => x.id === id);
    return { wrap: ob.wrap, w: layoutText(ob).lines.map((l) => l.width) };
  }, id);
  assert(widths.w.every((w) => w <= widths.wrap + 0.01), 'every line inside the box: ' + JSON.stringify(widths));

  // --- press on text and drag while it loads: edits the text, no frame ---
  await t.eval(() => (window.__ls.textDelay = 800));
  const a = await t.pt(0, 100, Y(T.justified[1].y)), b = await t.pt(0, 250, Y(T.justified[1].y));
  await t.win.mouse.move(a.x, a.y);
  await t.win.mouse.down();
  await t.win.mouse.move(b.x, b.y, { steps: 5 });
  const frame = await t.eval(() => !!document.querySelector('.text-drag-box'));
  await t.win.mouse.up();
  await t.idle();
  await t.eval(() => (window.__ls.textDelay = 0));
  assert(!frame, 'no new-box frame over text');
  const s = await shown(t);
  assert(s && s.align === 'justify' && s.lines.length === T.justified.length, 'the paragraph opened: ' + JSON.stringify(s));
  await t.key('Escape');

  // --- a page the user turned ---
  await t.eval(() => window.__ls.run('rotatePage'));
  await t.idle();
  assert((await t.eval(() => window.__ls.doc.pages[0].userRotation)) === 90, 'page turned');
  await t.click(0, 300, Y(T.center[1].y));
  const c = await shown(t);
  assert(c && c.align === 'center' && c.lines.length === T.center.length, 'centred paragraph opens on the turned page: ' + JSON.stringify(c));
  assert(await select(t, 'Centred', 0), 'caret');
  await t.type('Now the ');
  const after = await shown(t);
  assert(after.lines.length >= T.center.length && after.lines[0].text.startsWith('Now the Centred'), 're-wrapped: ' + JSON.stringify(after.lines));
  await commitSame(t, 0, 'turned page');
  console.log(t.errors().join('\n'));
  await t.close();
};
