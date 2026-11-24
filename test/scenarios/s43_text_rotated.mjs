// Rotated text (vector, scanned, scanned on a /Rotate 270 page) is edited at
// its own angle, font and size, and stays anchored where it was.
const assert = (c, m) => { if (!c) throw new Error(m); };
const near = (a, b, tol) => Math.abs(a - b) <= tol;
export default async ({ launch }) => {
  const t = await launch('test/fixtures/text_rotated.pdf');
  await t.eval(() => (window.__ls.textCaretAtEnd = true)); // (written for the caret at the end of the text; w4-h puts it at the click, p296)
  await t.tool('text');
  // truth from the generator: baseline start, angle (y-down degrees), size
  const ROT = { x: 72, y: 792 - 560, rot: -12, size: 20 };
  const SIDE = { x: 520, y: 792 - 200, rot: -90, size: 16 };
  const cases = [
    [0, 'Rotate original text', ROT, { pos: 0.5, rot: 0.1, size: 0.1 }],
    [0, 'Sideways label here', SIDE, { pos: 0.5, rot: 0.1, size: 0.1 }],
    [1, 'Rotate original text', ROT, { pos: 2.5, rot: 0.6, size: 1.5 }],
    [2, 'Rotate original text', ROT, { pos: 2.5, rot: 0.6, size: 1.5 }],
    [2, 'Plain upright line', { x: 72, y: 792 - 700, rot: 0, size: 16 }, { pos: 2.5, rot: 0, size: 2.5 }],
  ];
  for (const [p, text, want, tol] of cases) {
    // the line's middle in page units, from the text model
    const ln = await t.eval(async ([p, text]) => {
      const a = window.__ls, pg = a.doc.pages[p];
      const m = await (await import('./js/textmodel.js')).getTextModel(a, pg, { ocr: pg.source.type !== 'pdf' || p > 0 });
      const l = m.lines.find((l) => l.text === text);
      if (!l) return null;
      const cx = l.x + l.w / 2, cy = (l.top + l.bottom) / 2, A = l.angle;
      return { x: cx * Math.cos(A) - cy * Math.sin(A), y: cx * Math.sin(A) + cy * Math.cos(A), src: l.source, angle: (A * 180) / Math.PI };
    }, [p, text]);
    assert(ln, `p${p} "${text}" found`);
    // dark pixels under the line, base + erase patches only (whole: on a scan the words the edit left as
    // they were keep their own ink, p451; what the edit took is the whole patch)
    const ink = () => t.eval(async ([p, x, y]) => {
      const { renderFresh, drawLayers } = await import('./js/render.js');
      const s = 2, pg = window.__ls.doc.pages[p], c = await renderFresh(pg, s);
      drawLayers(c.getContext('2d'), pg, s, pg.layers, true);
      const d = c.getContext('2d').getImageData((x - 70) * s, (y - 14) * s, 140 * s, 28 * s).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] < 300) n++;
      return n;
    }, [p, ln.x, ln.y]);
    const before = await ink();
    await t.eval(([p, y]) => { const c = window.__ls.toClient(p, 0, y); document.getElementById('viewport').scrollBy(0, c.y - 400); }, [p, ln.y]);
    await t.click(p, ln.x, ln.y);
    const ed = await t.eval(() => { const o = window.__ls.editor.active?.obj; return o && { rot: o.rot, size: o.style.size, family: o.style.family, text: o.lines.map((l) => l.runs.map((r) => r.text).join('')).join('\n') }; });
    assert(ed && ed.text === text, `p${p} opened "${text}": ` + JSON.stringify(ed));
    await t.type('!');
    await t.key('Escape');
    const o = await t.eval(async (p) => {
      const { anchorOf } = await import('./js/texteditor.js');
      const o = window.__ls.doc.pages[p].objects.at(-1);
      return { rot: o.rot, size: o.lines[0].runs[0].style.size, family: o.lines[0].runs[0].style.family, at: anchorOf(o), text: o.lines[0].runs.map((r) => r.text).join('') };
    }, p);
    const after = await ink();
    console.log(`p${p} ${ln.src} "${text}" model ${ln.angle.toFixed(2)}° -> rot ${o.rot.toFixed(2)} size ${o.size.toFixed(2)} ${o.family} anchor ${o.at.x.toFixed(1)},${o.at.y.toFixed(1)} ink ${before}->${after}`);
    assert(o.text === text + '!', 'committed text: ' + o.text);
    assert(near(o.rot, want.rot, tol.rot), `p${p} rotation ${o.rot} want ${want.rot}`);
    assert(near(o.size, want.size, tol.size), `p${p} size ${o.size} want ${want.size}`);
    assert(/Times/.test(o.family), `p${p} serif font kept: ${o.family}`);
    assert(near(o.at.x, want.x, tol.pos) && near(o.at.y, want.y, tol.pos), `p${p} anchor ${o.at.x},${o.at.y} want ${want.x},${want.y}`);
    assert(after < 0.1 * before, `p${p} old text erased: ${before} -> ${after}`);
  }
  console.log(t.errors().join('\n'));
  await t.close();
};
