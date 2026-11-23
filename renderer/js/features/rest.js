// At rest: what the app lets go of when the user is doing something else. Only caches:
// everything here is read or rendered again when it is needed (perf/cpu-ram).
import { registerFeature } from '../features.js';
import { keepEditDocs, settleEditDocs } from '../pdfengine.js';

registerFeature({
  id: 'rest',
  on: { tool: settleEditDocs, 'tab-switch': settleEditDocs },
  init({ app }) {
    // the edit copy (a second parse of the file) stays warm for the document in front while a
    // Text tool is chosen; any other closes after 45 s without use
    keepEditDocs((pdf) => !document.hidden && !!app.isTextTool?.() && !!app.doc?.sources.some((s) => s.pdf === pdf));
    document.addEventListener('visibilitychange', settleEditDocs);
  },
});
