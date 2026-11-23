// Editing helpers for the W5-I gap scenarios (p311, p312). Not a scenario itself.
// The open editor's text: its blocks joined by "\n" (a hard break); soft lines are inside a block.
// (a block joined softly to the one before it, data-soft: no break between them)
export const editorText = (t) => t.eval(() => [...document.querySelector('.text-editor').children].map((d, i) => (i && !d.dataset.soft ? '\n' : '') + d.textContent).join(''));
// the open object's lines as the text it was opened with: each line's start in that text
export const openLines = (t) => t.eval(() => {
  const L = window.__ls.editor.active.obj.lines;
  let s = '';
  return L.map((l, i) => {
    const text = l.runs.map((r) => r.text).join(''), at = s.length;
    s += text + (i < L.length - 1 && !l.soft ? '\n' : '');
    return { text, at, gap: l.gap || 0, dx: l.dx || 0, soft: !!l.soft };
  });
});
// select [a, b) of the editor's text (a == b: the caret there)
export const select = (t, a, b = a) => t.eval(([a, b]) => {
  const ed = document.querySelector('.text-editor'), blocks = [...ed.children];
  const point = (n) => {
    for (const d of blocks) {
      const len = d.textContent.length, next = blocks[blocks.indexOf(d) + 1];
      // (at a soft join the end of one block is the next one's start: the caret goes to the start)
      if (n < len || (n === len && !next?.dataset.soft)) {
        const w = document.createTreeWalker(d, NodeFilter.SHOW_TEXT);
        for (let x = w.nextNode(); x; x = w.nextNode()) {
          if (n <= x.data.length) return [x, n];
          n -= x.data.length;
        }
        return [d, d.childNodes.length && d.lastChild.nodeName === 'BR' ? 0 : d.childNodes.length];
      }
      n -= len;
      if (next && !next.dataset.soft) n -= 1;
    }
    const d = blocks.at(-1);
    return [d, d.childNodes.length];
  };
  const [n1, o1] = point(a), [n2, o2] = point(b);
  ed.focus();
  getSelection().setBaseAndExtent(n1, o1, n2, o2);
}, [a, b]);
// the committed object's lines: text, gap, dx, laid-out baseline and start, and each line's
// start in the joined text
export const committed = (t) => t.eval(async () => {
  const { layoutText } = await import('./js/render.js');
  const o = window.__ls.doc.pages[0].objects.find((x) => x.kind === 'text');
  if (!o) return null;
  const lay = layoutText(o);
  let s = '';
  return o.lines.map((l, i) => {
    const text = l.runs.map((r) => r.text).join(''), at = s.length;
    s += text + (i < o.lines.length - 1 && !l.soft ? '\n' : '');
    return { text, at, gap: l.gap || 0, dx: l.dx || 0, soft: !!l.soft, base: lay.lines[i].baseline, x: lay.lines[i].x, right: lay.lines[i].x + lay.lines[i].width, ext: i ? null : +(lay.lines[0].baseline - o.y).toFixed(3), pageW: window.__ls.doc.pages[0].width, size: Math.max(...l.runs.map((r) => r.style.size || 0)) };
  });
});
