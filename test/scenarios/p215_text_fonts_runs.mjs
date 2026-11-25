// Fonts and runs while editing. A character the matched (embedded subset)
// font has no glyph for is drawn by the next installed font in its stack,
// with the same weight and slant, on screen and in the saved file, and only
// that character: the others keep the embedded font. Typing inside a run
// continues in that run's style; plain text pasted takes the style at the
// caret; text copied from another paragraph here keeps its runs.
import { TMP } from '../tmp.mjs';
import { gsRender, pixels } from '../pdfcheck.mjs';
import { assert, select } from './lib_reflow.mjs';

const runsOf = (t, id) => t.eval((id) => {
  const o = window.__ls.doc.pages[0].objects.find((x) => x.id === id);
  return o.lines.flatMap((l) => l.runs.map((r) => ({ text: r.text, color: r.style.color, italic: !!r.style.italic, weight: r.style.weight, family: r.style.family })));
}, id);
const clip = (t, type) => t.eval((type) => document.activeElement.dispatchEvent(new ClipboardEvent(type, { bubbles: true, cancelable: true })), type);

export default async ({ launch }) => {
  const t = await launch('test/fixtures/word_letter.pdf');
  await t.tool('text');
  const Y = (y) => 792 - y;

  // --- glyph fallback ---
  await t.click(0, 130, Y(607)); // "Eleanor Whitfield", Carlito subset
  const fam = await t.eval(() => window.__ls.editor.active.obj.style.family);
  assert(/^"lsr-/.test(fam), 'the embedded subset is the matched font: ' + fam);
  assert(await select(t, 'Whitfield', 9), 'caret');
  // ink of one character drawn with a font list (canvas)
  const ink = (list, ch, weight = 400) => t.eval(([list, ch, weight]) => {
    const c = document.createElement('canvas');
    c.width = 120; c.height = 100;
    const g = c.getContext('2d');
    g.font = `${weight} 60px ${list}`;
    g.fillText(ch, 20, 70);
    const d = g.getImageData(0, 0, 120, 100).data;
    let n = 0, h = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i] > 128) (n++, (h = (h * 31 + i) % 1000003));
    return n + ':' + h;
  }, [list, ch, weight]);
  const rest = fam.split(',').slice(1).join(',');
  // characters the subset doesn't have (it draws them only through its fallback)
  let typed = '';
  for (const ch of '€½ßΩøñ¿ÇQZ') if ((await ink(fam.split(',')[0] + ', monospace', ch)) === (await ink('monospace', ch))) typed += ch;
  assert(typed.length >= 4, 'fixture: characters missing from the subset: ' + typed);
  await t.type(typed);
  for (const ch of typed) {
    assert((await ink(fam, ch)) === (await ink(rest, ch)) && (await ink(fam, ch)).split(':')[0] > 50, `${ch} drawn by the next font in the stack`);
  }
  // (the browser draws each character with the first font that has it)
  assert((await ink(fam.split(',')[0] + ', monospace', 'e')) !== (await ink('monospace', 'e')), 'the other letters keep the embedded font');
  // committed: those characters are in the text, drawn (no blank, no box)
  const id = await t.eval(() => window.__ls.editor.active.obj.id);
  await t.key('Escape');
  const pos = await t.eval(async ([id, typed]) => {
    const { layoutText, textWidth } = await import('./js/render.js');
    const o = window.__ls.doc.pages[0].objects.find((x) => x.id === id);
    const out = [];
    for (const ln of layoutText(o).lines) {
      const full = ln.runs.map((r) => r.text).join(''), at = full.indexOf(typed);
      if (at < 0) continue;
      let off = 0;
      for (const r of ln.runs) {
        for (let k = 0; k < r.text.length; k++) {
          const i = off + k;
          if (i >= at && i < at + typed.length) out.push({ c: r.text[k], x: ln.x + r.x + textWidth(r.text.slice(0, k), r.style), w: textWidth(r.text[k], r.style), y: ln.baseline, size: r.style.size });
        }
        off += r.text.length;
      }
    }
    return out;
  }, [id, typed]);
  assert(pos.length === typed.length, 'typed characters committed: ' + JSON.stringify(pos));
  const pdf = TMP + 'p215.pdf', png = TMP + 'p215.png';
  await t.save(pdf);
  gsRender(pdf, 1, 144, png);
  // dark pixels in each character's box (a 0.5 pt grid: 144 dpi is 2 px per pt)
  for (const p of pos) {
    const pts = [];
    for (let x = p.x + 0.5; x < p.x + p.w - 0.5; x += 0.5) for (let y = p.y - 0.75 * p.size; y < p.y; y += 0.5) pts.push([Math.round(x * 2), Math.round(y * 2)]);
    const n = pixels(png, pts).filter((v) => v[0] + v[1] + v[2] < 420).length;
    assert(n >= 3, `${p.c} drawn in the saved file (${n} dark pixels)`);
  }

  // --- typing continues in the run the caret is in ---
  await t.click(0, 200, Y(335), ['Alt']); // the italic line, one line
  assert(await select(t, 'pricing', 3), 'caret inside the italic run');
  await t.type('X');
  const id2 = await t.eval(() => window.__ls.editor.active.obj.id);
  await t.key('Escape');
  let runs = await runsOf(t, id2);
  assert(runs.some((r) => r.italic && r.text.includes('priXcing')), 'typed in the italic run: ' + JSON.stringify(runs));

  // --- plain paste takes the caret's style; a paragraph's own copy keeps its runs ---
  await t.click(0, 280, Y(312)); // the dark-blue run "Marcus Delgado, will remain"
  assert(await select(t, 'Marcus Delgado'), 'select the blue words');
  const blue = (await t.eval(() => window.__ls.editor.currentStyle())).color;
  await clip(t, 'copy');
  await t.key('Escape');
  await t.click(0, 130, Y(607));
  assert(await select(t, 'Eleanor', 0), 'caret at the start');
  await clip(t, 'paste'); // the copied blue words
  assert(await select(t, 'Eleanor', 3), 'caret inside the black text');
  await t.eval(() => { window.__ls.testClip = { text: 'plain ' }; });
  await clip(t, 'paste'); // plain text from elsewhere
  const id3 = await t.eval(() => window.__ls.editor.active.obj.id);
  await t.key('Escape');
  runs = await runsOf(t, id3);
  const black = runs.find((r) => r.text.includes('Whitfield')).color;
  // The PDF can place each word in its own run even when the colour is identical.
  const pasteEnd = runs.findIndex((r) => r.text.includes('Eleplain anor'));
  const paste = runs.slice(0, pasteEnd).map((r) => (r.color === blue ? r.text : '\n')).join('');
  assert(pasteEnd > 0 && paste.endsWith('Marcus Delgado') && blue !== black, 'pasted words kept their colour: ' + JSON.stringify(runs));
  assert(runs.some((r) => r.text.includes('Eleplain anor') && r.color === black), 'plain paste took the style at the caret: ' + JSON.stringify(runs));
  assert(runs.every((r) => !r.text.includes('Marcus Delgadoplain')), 'not in the pasted run');
  console.log(t.errors().join('\n'));
  await t.close();
};
