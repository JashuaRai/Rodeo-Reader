// One word edited on a scan leaves every other word its own ink (batch review A: one digit
// changed, the untouched words gained 14.7% ink). post_scan_edits.pdf: a lossless gray scan,
// a grainy JPEG on tinted paper, the same at a slope, a 1-bit page. Per page: a digit (same
// width), a word in the second line of a paragraph (other width, its line), the first word of
// a line, the last word deleted. Each saved, rasterized at the scan's own resolution by
// Poppler and compared with the original: every pixel outside the edited word (or from it to
// its line's end, when the words after it move) is the same, bit for bit; inside, the old ink
// is gone and the new is there. In the session: the same for the page's composite; Undo and
// Redo; typed back to what it was, the whole page is the original again; moved, the whole
// line goes (its old place blank, all its words at the new one) and back; deleted, the line
// is blank; a piece erased beside it (which bakes it) changes nothing else. Find has each
// word of the line once, where it is drawn, in the session and in the saved file.
// Fails on ec6985c.
import { execFileSync } from 'node:child_process';
import { settled, findCount } from './lib_find.mjs';
import { py } from '../pdfcheck.mjs';
const FILE = 'test/fixtures/post_scan_edits.pdf';
const DPI = [288, 200, 200, 300];
const png = (pdf, page, out) => (execFileSync('pdftoppm', ['-r', String(DPI[page]), '-f', String(page + 1), '-l', String(page + 1), '-singlefile', '-png', pdf, out]), out + '.png');
// [bounding box of what differs (pt) or null, pixels that differ outside box (pt)]
const differ = (a, b, dpi, box) => py(`import sys,json,numpy as np
from PIL import Image
a,b=[np.asarray(Image.open(f).convert('RGB')).astype(int) for f in sys.argv[1:3]]
k=72/float(sys.argv[3]);d=np.abs(a-b).max(axis=2)>0;box=json.loads(sys.argv[4])
ys,xs=np.nonzero(d);bb=[float(xs.min()*k),float(ys.min()*k),float((xs.max()+1)*k),float((ys.max()+1)*k)] if len(xs) else None
if box: d[max(0,int(box[1]/k)):int(box[3]/k)+1,max(0,int(box[0]/k)):int(box[2]/k)+1]=False
print(json.dumps([bb,int(d.sum())]))`, a, b, String(dpi), JSON.stringify(box));

export default async ({ launch, OUT }) => {
  const fails = [];
  let n = 0;
  const check = (what, ok, got) => { n++; console.log(`${ok ? 'ok  ' : 'BAD '} ${what}: ${JSON.stringify(got)}`); if (!ok) fails.push(`${what}: ${JSON.stringify(got)}`); };
  const EDITS = [
    { name: 'a digit', line: 'Scanned intake', from: '0523', to: '8523', alone: true, find: ['intake 8523 completed', '8523', 'Scanned', 'desk'], gone: '0523' },
    { name: 'a word of a paragraph', line: 'morning round', from: 'answered', to: 'took', find: ['every question that was', 'took every', 'Pulse 72'], gone: 'answered' },
    { name: 'the first word', line: 'Floor review', from: 'Floor', to: 'Ward', find: ['Ward review 0421', 'for training'], gone: 'Floor' },
    { name: 'the last word gone', line: 'Next assessment', from: ' scheduled.', to: '', find: ['Next assessment 0723 is'], gone: 'scheduled' },
  ];
  const only = process.env.LP_PAGE ? [+process.env.LP_PAGE] : [0, 1, 2, 3];
  for (const page of only) {
    const base = png(FILE, page, `${OUT}p451_base_${page}`);
    const t = await launch(FILE);
    await t.tool('text');
    await t.eval(async (i) => { const j = window.__lsOcr.start([window.__ls.doc.pages[i]]); await j.promise; }, page);
    // (the same pixels in the app: its composite at the scan's resolution, hashed outside boxes)
    const shot = (what) => t.eval(async ([i, dpi]) => {
      const { renderComposite } = await import('./js/render.js');
      const c = await renderComposite(window.__ls.doc.pages[i], dpi / 72);
      window.__shots ||= {};
      return [c.width, c.height, c.getContext('2d').getImageData(0, 0, c.width, c.height)].slice(0, 2).concat(((window.__last = c), 0));
    }, [page, DPI[page]]);
    const keep = (name) => t.eval((name) => { (window.__kept ||= {})[name] = window.__last.getContext('2d').getImageData(0, 0, window.__last.width, window.__last.height); }, name);
    // pixels that differ from a kept shot outside box, and ink (dark pixels) inside a box
    const against = (name, box = null) => t.eval(([name, box, k]) => {
      const a = window.__kept[name], b = window.__last.getContext('2d').getImageData(0, 0, a.width, a.height);
      let out = 0;
      for (let y = 0; y < a.height; y++) for (let x = 0; x < a.width; x++) {
        if (box && x >= box[0] * k - 1 && x <= box[2] * k && y >= box[1] * k - 1 && y <= box[3] * k) continue;
        const i = (y * a.width + x) * 4;
        if (a.data[i] !== b.data[i] || a.data[i + 1] !== b.data[i + 1] || a.data[i + 2] !== b.data[i + 2]) out++;
      }
      return out;
    }, [name, box, DPI[page] / 72]);
    const ink = (box, name = null) => t.eval(([box, k, name]) => {
      const d = name ? window.__kept[name] : window.__last.getContext('2d').getImageData(0, 0, window.__last.width, window.__last.height);
      let m = 0;
      for (let y = Math.max(0, Math.floor(box[1] * k)); y < box[3] * k; y++) for (let x = Math.max(0, Math.floor(box[0] * k)); x < box[2] * k; x++) m += d.data[(y * d.width + x) * 4] < 128 ? 1 : 0;
      return m;
    }, [box, DPI[page] / 72, name]);
    const pad = (b, p) => [b[0] - p, b[1] - p, b[2] + p, b[3] + p];
    // a word's box and its line's, as recognized
    const boxes = (line, word) => t.eval(([i, line, word]) => {
      const L = window.__ls.doc.pages[i].ocr.lines.find((l) => l.text.startsWith(line)), w = L.words.find((w) => w.text === word), b = (q) => [q.x, q.y, q.x + q.w, q.y + q.h];
      return { word: b(w), line: b(L) };
    }, [page, line, word]);
    await shot();
    await keep('base');
    const edit = async (line, from, to) => {
      await t.eval(([i]) => window.__ls.scrollToPage(window.__ls.doc.pages[i], false), [page]);
      await t.idle(150);
      const at = await t.eval(([i, line]) => { const o = window.__ls.doc.pages[i].objects.find((o) => o.kind === 'text' && o.lines.some((l) => l.runs.some((r) => r.text.includes(line.split(' ')[1])))); const L = o || window.__ls.doc.pages[i].ocr.lines.find((l) => l.text.startsWith(line)); return [L.x + Math.min(20, L.w / 2), L.y + L.h / 2]; }, [page, line]);
      await t.click(page, ...at);
      if (!(await t.eval(() => window.__ls.editor.isOpen))) throw new Error(`page ${page + 1}: no editor on "${line}"`);
      if (!(await t.selectText(from))) throw new Error(`page ${page + 1}: no "${from}"`);
      if (to) await t.type(to);
      else await t.key('Backspace');
      await t.key('Escape');
      await t.win.waitForFunction(() => !window.__ls.pending, null, { polling: 20 });
    };
    for (const e of EDITS) {
      const what = `page ${page + 1}, ${e.name}`, b = await boxes(e.line, e.from.trim()), last = e.alone && (await boxes(e.line, 'desk.'));
      const steep = page === 2 ? 4 : 0; // (the sloping line's own height)
      const box = pad(e.alone ? b.word : [b.word[0], b.line[1], Math.max(b.line[2], b.word[2]) + 20, b.line[3]], 3.5 + (e.alone ? 0 : steep));
      (box[1] -= 2), (box[3] += 2); // (the specks a JPEG leaves above and below its letters go with them: p454)
      if (e.name === 'the first word') box[0] -= 2.3; // (and left of a line's first letter: 9 scan pixels and the patch's ring; which of them are specks depends on the decoder, libjpeg's since perf/ready)
      await edit(e.line, e.from, e.to);
      await shot();
      await keep('edited');
      const out = await against('base', box);
      check(`${what}: in the session, nothing else changed`, out === 0, out);
      check(`${what}: in the session, the word itself did`, (await against('base')) > 20, await against('base'));
      const f = `${OUT}p451_${page}_${EDITS.indexOf(e)}.pdf`;
      await t.eval((f) => window.__ls.writeDoc(f), f);
      const [bb, off] = differ(base, png(f, page, `${OUT}p451_now_${page}`), DPI[page], box);
      check(`${what}: saved, nothing else changed`, off === 0 && !!bb, { off, bb: bb?.map(Math.round), box: box.map(Math.round) });
      // Find, in the session and in the saved file
      const found = (q) => t.eval(([i, q]) => (window.__ls.search.countPages(q).find(([p]) => p === i) || [0, 0])[1], [page, q]);
      await findCount(t, e.find[0]);
      await settled(t);
      const live = [];
      for (const q of [...e.find, e.gone]) live.push(await found(q));
      check(`${what}: Find in the session`, live.every((v, k) => v === (k < e.find.length ? 1 : 0)), live);
      const text = execFileSync('pdftotext', ['-f', String(page + 1), '-l', String(page + 1), page === 2 ? '-raw' : '-layout', f, '-'], { encoding: 'utf8' }).replace(/\s+/g, ' '); // (Poppler's columns cut sloping lines)
      check(`${what}: saved text`, e.find.every((q) => text.split(q).length === 2) && !text.includes(e.gone), text.slice(0, 300));
      if (e.alone) {
        // the highlight on what is drawn
        await findCount(t, e.to);
        const q = await t.eval(async (i) => (await window.__ls.search.geometry(i))[0]?.quads[0], page);
        const c = q && [(q[0] + q[4]) / 2, (q[1] + q[5]) / 2];
        check(`${what}: its highlight on it`, !!c && Math.abs(c[0] - (b.word[0] + b.word[2]) / 2) < 1.5 && Math.abs(c[1] - (b.word[1] + b.word[3]) / 2) < 4, { c, word: b.word });
        await findCount(t, 'Scanned');
        // Undo, Redo
        await t.eval(() => window.__ls.run('search.close'));
        await t.eval(() => window.__ls.commands.undo());
        await shot();
        check(`${what}: undone, the original`, (await against('base')) === 0, await against('base'));
        await t.eval(() => window.__ls.commands.redo());
        await shot();
        check(`${what}: redone`, (await against('edited')) === 0, await against('edited'));
        // typed back
        await edit('Scanned intake', e.to, e.from);
        await shot();
        check(`${what}: typed back, the original`, (await against('base')) === 0, await against('base'));
        await t.eval(() => window.__ls.commands.undo());
        // (the sloping page's three lines are one box: the next line moves into its place)
        // moved: the whole line; moved back by Undo
        const id = await t.eval((i) => window.__ls.doc.pages[i].objects.at(-1).id, page);
        const L = pad(b.line, 1);
        await t.tool('move');
        const c0 = [(b.line[0] + b.line[2]) / 2, (b.line[1] + b.line[3]) / 2];
        await t.drag(page, [c0, [c0[0] + 10, c0[1] - 36]]);
        await t.win.waitForFunction(() => !window.__ls.pending, null, { polling: 20 });
        await shot();
        if (process.env.LP_DUMP) (await import('node:fs')).writeFileSync('/tmp/kocr-x/moved.png', Buffer.from(await t.eval(() => window.__last.toDataURL('image/png').split(',')[1]), 'base64'));
        const left = await ink(L), there = await ink([L[0] + 10, L[1] - 36, L[2] + 10, L[3] - 36]), had = await ink(L, 'edited');
        check(`${what}: moved, all of the line went`, (page === 2 || left < 0.02 * had) && there > 0.8 * had && there < 1.3 * had, { left, there, had });
        await t.eval(() => window.__ls.commands.undo());
        await shot();
        check(`${what}: moved back`, (await against('edited')) === 0, await against('edited'));
        // deleted
        await t.eval(([i, id]) => { const a = window.__ls, p = a.doc.pages[i]; a.selectObject(p, p.objects.find((o) => o.id === id)); }, [page, id]);
        await t.eval(() => window.__ls.commands.delete());
        await t.win.waitForFunction(() => !window.__ls.pending, null, { polling: 20 });
        await shot();
        check(`${what}: deleted, the line is blank`, (await ink(L)) < 0.02 * had, { left: await ink(L), had });
        await t.eval(() => window.__ls.commands.undo());
        // baked by an erase over its last word
        await t.eval(() => window.__ls.selectObject(null));
        await t.tool('marquee');
        const cut = [last.word[0] - 1, last.word[1] - 1, last.word[2] + 25, last.word[3] + 4];
        await t.drag(page, [[cut[2], cut[3]], [cut[0], cut[1]]]); // (from off the object: a press on it would move it)
        await t.eval(() => window.__ls.eraseSelection());
        await t.win.waitForFunction(() => !window.__ls.pending, null, { polling: 20 });
        await shot();
        const baked = await t.eval((i) => window.__ls.doc.pages[i].objects.length, page);
        check(`${what}: baked by an erase, the other words as they were`, (await against('edited', pad(cut, 4))) === 0, { off: await against('edited', pad(cut, 4)), objects: baked });
        await t.eval(() => window.__ls.commands.undo());
        await t.tool('text');
      }
      await t.eval(() => window.__ls.commands.undo());
      await shot();
      check(`${what}: undone, the original`, (await against('base')) === 0, await against('base'));
    }
    const logs = t.logs.filter((l) => /pageerror/.test(l));
    check(`page ${page + 1}: nothing thrown`, !logs.length, logs.slice(0, 2));
    await t.close();
  }
  console.log(`${n} checks, ${fails.length} failed`);
  if (fails.length) throw new Error(fails.join('\n'));
  console.log('p451 ok');
};
