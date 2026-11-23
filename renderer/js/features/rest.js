// At rest: what the app lets go of when the user is doing something else. Only caches:
// everything here is read or rendered again when it is needed (perf/cpu-ram).
import { registerFeature } from '../features.js';
import { keepEditDocs, settleEditDocs, trimFonts } from '../pdfengine.js';

// Fonts of pages long gone (pdfengine.js trimFonts): looked at at most every 3 s while pages come
// into view, at once for every open document's reader.
let fontTimer = 0;
function fontsSoon(app) {
  fontTimer ||= setTimeout(async () => {
    fontTimer = 0;
    const pages = () => app.tabs.flatMap((t) => t.doc?.pages || []).filter((p) => p.pdfPage);
    const busy = (p) => app.views.get(p)?.visible || p._textModel || p._textWarm || p._tmBusy || app.editor?.active?.page === p || p === app.current;
    for (const pdf of new Set(pages().map((p) => p.source.pdf))) {
      const keep = () => new Set(pages().filter(busy).map((p) => p.pdfPage));
      let now = keep();
      await trimFonts(pdf, () => ((now = keep()), pages().filter((p) => p.source.pdf === pdf).map((p) => p.pdfPage)), (pp) => now.has(pp)).catch((e) => console.error(e));
    }
  }, 3000);
}

registerFeature({
  id: 'rest',
  on: { tool: settleEditDocs, 'tab-switch': settleEditDocs, 'view-visible': (ctx) => fontsSoon(ctx.app) },
  init({ app }) {
    // the edit copy (a second parse of the file) stays warm for the document in front while a
    // Text tool is chosen; any other closes after 45 s without use
    keepEditDocs((pdf) => !document.hidden && !!app.isTextTool?.() && !!app.doc?.sources.some((s) => s.pdf === pdf));
    document.addEventListener('visibilitychange', settleEditDocs);
  },
});
