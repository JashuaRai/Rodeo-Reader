import { makeBold, BLOCKS } from './lib_boldrun.mjs';
import { assert, select, editorText } from './lib_boldcheck.mjs';

export default async ({ launch }) => {
  const [x, top] = BLOCKS.lv;
  for (const kind of ['two', 'tr2', 'strike']) {
    const t = await launch(await makeBold(kind, 'p492_' + kind));
    await t.tool('text');
    await t.click(0, x + 5, top - 3);
    const text = await editorText(t);
    const body = text.indexOf('07/02');
    assert(body > 0, `${kind}: opened the label and its value`);
    await select(t, body, text.length);
    const regular = await t.eval(() => {
      document.activeElement.dispatchEvent(new ClipboardEvent('copy', { bubbles: true, cancelable: true }));
      return window.__ls.textClip.runs[0].style;
    });
    assert(regular.weight === 400 && !regular.stroke && !regular.strike, `${kind}: copied regular text`);

    const paste = (text) => t.eval((text) => {
      const a = window.__ls;
      if (text) a.testClip = { text };
      a.editor.active.el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true }));
      return a.editor.parse().flatMap((line) => line.runs);
    }, text);
    await select(t, 3, 5);
    const rich = await paste();
    const copied = rich.find((r) => r.text.includes('07/02'));
    assert(copied?.style.weight === 400 && !copied.style.stroke && !copied.style.strike &&
      copied.style.family === regular.family, `${kind}: copied text stays regular inside the label: ${JSON.stringify(rich)}`);

    await t.key('Meta+a');
    const mixed = await editorText(t);
    const multiline = await paste('First line\r\n\r\nLast line');
    assert(await editorText(t) === 'First line\n\nLast line' &&
      multiline.filter((r) => r.text).every((r) => r.style.weight === 400 && !r.style.stroke && !r.style.strike),
      `${kind}: every pasted line stays regular and the blank line is kept`);
    await t.key('Meta+z');
    assert(await editorText(t) === mixed, `${kind}: one Undo restores the mixed text`);
    await t.key('Meta+a');
    const plain = await paste('Replacement value');
    assert(plain.length === 1 && plain[0].text === 'Replacement value' &&
      plain[0].style.weight === 400 && !plain[0].style.stroke && !plain[0].style.strike &&
      plain[0].style.family === regular.family, `${kind}: mixed selection uses its regular face: ${JSON.stringify(plain)}`);
    await t.key('Escape');
    const saved = await t.eval(() => window.__ls.current.objects.at(-1).lines[0].runs[0]);
    assert(saved.text === 'Replacement value' && saved.style.weight === 400 && !saved.style.stroke && !saved.style.strike,
      `${kind}: committed replacement stays regular`);
    await t.close();
  }
};
