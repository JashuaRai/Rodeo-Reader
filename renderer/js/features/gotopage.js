// Go to Page…: the sample feature (docs/ARCHITECTURE.md walks through it).
import { registerFeature } from '../features.js';

registerFeature({
  id: 'gotopage',
  menu: [{ menu: 'View', label: 'Go to Page…', accelerator: 'CmdOrCtrl+Alt+G', cmd: 'page.goto', separatorBefore: true }],
  commands: {
    'page.goto': async (ctx, arg) => {
      const { app } = ctx;
      const n = app.doc.pages.length;
      const cur = app.doc.pages.indexOf(app.current) + 1;
      const answer = typeof arg === 'number' ? arg : await ctx.askText(`Go to page (1–${n}):`, String(cur));
      if (answer == null || !app.doc) return;
      const i = Math.round(Number(answer));
      if (!Number.isFinite(i) || i < 1 || i > app.doc.pages.length) return ctx.toast(`No page ${answer}. This file has ${app.doc.pages.length} pages.`);
      ctx.scrollToPage(app.doc.pages[i - 1], false);
    },
  },
});
