// Fixture: text drawn fill+stroke (render mode 2, 0.25pt), like Quartz-printed PDFs.
// node test/fixtures/gen/stroked_text.mjs
import { PDFDocument, StandardFonts, rgb, pushGraphicsState, popGraphicsState, setTextRenderingMode, setLineWidth, TextRenderingMode } from 'pdf-lib';
import { writeFileSync } from 'node:fs';
const doc = await PDFDocument.create();
const page = doc.addPage([612, 792]);
const font = await doc.embedFont(StandardFonts.Helvetica);
const lines = ['-Start Date-', '08/10/2026 2300', '-D/C Date-', '08/31/2026 1038', 'Vital Signs every shift for 3 Days'];
page.pushOperators(pushGraphicsState(), setTextRenderingMode(TextRenderingMode.FillAndOutline), setLineWidth(0.25));
lines.forEach((t, i) => page.drawText(t, { x: 72, y: 700 - i * 16, size: 11, font, color: rgb(0, 0, 0) }));
page.pushOperators(popGraphicsState());
page.drawText('plain fill text for comparison 08/31/2026', { x: 72, y: 560, size: 11, font, color: rgb(0, 0, 0) });
writeFileSync(new URL('../stroked_text.pdf', import.meta.url), await doc.save());
console.log('wrote stroked_text.pdf');
