import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import {
  beginText, endText, PDFDocument, popGraphicsState, pushGraphicsState, setFontAndSize,
  setTextMatrix, setTextRenderingMode, showText, StandardFonts, TextRenderingMode,
} from 'pdf-lib';
import { TMP } from '../tmp.mjs';
import { py } from '../pdfcheck.mjs';

export default async ({ launch }) => {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const copies = ['Page: 1 of 5', 'Page 002 of 5', 'Page 3 of 005', 'Page 4 of 5', 'Page 5 of 5'];
  for (const [i, copy] of copies.entries()) {
    const page = doc.addPage([612, 792]);
    page.drawText('Keep this body text', { x: 72, y: 600 });
    page.drawText(`Page ${i + 1} of 5`, { font, size: 14, x: 72, y: 40 });
    const key = page.node.newFontDictionary(font.name, font.ref);
    const angle = i === 3 ? 0 : Math.PI / 36;
    const c = Math.cos(angle), s = Math.sin(angle);
    const space = copy.indexOf(' ') + 1;
    const label = copy.slice(0, space);
    const advance = font.widthOfTextAtSize(label, 14);
    const offset = i === 4 ? 6 : 0;
    page.pushOperators(
      pushGraphicsState(), beginText(), setFontAndSize(key, 14),
      setTextMatrix(c, s, -s, c, 250, 40),
      setTextRenderingMode(TextRenderingMode.Invisible),
      showText(font.encodeText(label)),
      setTextMatrix(c, s, -s, c, 250 + c * advance - s * offset, 40 + s * advance + c * offset),
      showText(font.encodeText(copy.slice(space))),
      endText(), popGraphicsState(),
    );
  }
  const input = TMP + 'p213.pdf';
  writeFileSync(input, await doc.save());
  const t = await launch(input);
  await t.eval(() => window.__ls.run('hf.removeNumbers'));
  await t.win.waitForFunction(() => window.__ls.pnReview);
  await t.eval(() => window.__ls.pnReview.done());
  const series = t.win.locator('#modal-root [data-serie]').filter({ hasText: '“Page 1 of 5”' });
  await series.locator('[data-series]').check();
  await t.eval(() => window.__ls.pnReview.done());
  await t.win.locator('#modal-root .modal-actions .btn.primary').click();
  await t.idle();
  const report = await t.eval(() => window.__ls.pnLastRemove);
  const toast = await t.win.locator('#toast').textContent();
  assert.equal(report.textStays, 4, JSON.stringify(report));
  assert.equal(report.removed, 1, 'the parts on different baselines are not a copy');
  assert.match(toast, /4 numbers are erased on the page but still present as text/);

  const body = 'Keep this body text';
  const pagesIn = (output) => execFileSync('pdftotext', ['-raw', output, '-'], { encoding: 'utf8' })
    .split('\f').slice(0, copies.length).map((page) => page.replace(/\s/g, ''));
  const output = TMP + 'p213-saved.pdf';
  await t.save(output);
  assert.deepEqual(pagesIn(output), copies.map((copy) => (body + copy).replace(/\s/g, '')));
  const footerMin = py(`import io, subprocess, sys
from PIL import Image
png = subprocess.check_output(['pdftoppm', '-f', '1', '-l', '1', '-r', '72', '-png', sys.argv[1]])
print(Image.open(io.BytesIO(png)).convert('L').crop((70, 730, 170, 758)).getextrema()[0])`, output);
  assert.ok(footerMin >= 254, `the erased footer must render as blank paper (darkest pixel: ${footerMin})`);
  const flattened = TMP + 'p213-flattened.pdf';
  await t.save(flattened, true);
  assert.deepEqual(pagesIn(flattened), copies.map(() => body.replace(/\s/g, '')));
};
