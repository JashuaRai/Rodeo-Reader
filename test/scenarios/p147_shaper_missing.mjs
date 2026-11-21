// Save always succeeds: with HarfBuzz unable to load (WebAssembly refused),
// an ordinary text edit is saved as a picture with its searchable text layer.
import { qpdfCheck, pdftext } from '../pdfcheck.mjs';
import { pageInfo } from '../realtext.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
export default async ({ launch, OUT }) => {
  const t = await launch('test/fixtures/word_letter.pdf');
  // before anything loads the shaper
  await t.eval(() => {
    const no = () => Promise.reject(new Error('WebAssembly blocked (test)'));
    WebAssembly.instantiateStreaming = no;
    WebAssembly.instantiate = no;
    WebAssembly.compile = no;
    WebAssembly.compileStreaming = no;
  });
  const Y = (y) => 792 - y;
  await t.tool('text');
  await t.click(0, 130, Y(607));
  assert(await t.selectText('Eleanor'), 'no Eleanor');
  await t.type('Margaret');
  await t.key('Escape');
  const out = OUT + 'p147_noshaper.pdf';
  const warnings = await t.eval((p) => window.__ls.writeDoc(p), out);
  console.log('warnings', JSON.stringify(warnings));
  qpdfCheck(out);
  const info = pageInfo(out, 1);
  assert(!Object.values(info.fonts).some((f) => f.subtype === '/Type0' && /OpenType/.test(f.file || '')), 'real text written without a shaper?');
  assert(info.images >= 1, 'the edit was not saved as a picture');
  assert(pdftext(out).includes('Margaret'), 'the edit is not searchable');
};
