import { registerFeature } from '../features.js';
import { editableRun, releaseModel, textModelFor } from '../textmodel.js';

const snippet = (text, at, length) => text.slice(Math.max(0, at - 40), at + length + 40);

async function connect(ctx) {
  const [{ agentFillField, agentFormFields }, { start: recognize }] = await Promise.all([import('./form.js'), import('./ocr.js')]);
  const graphemes = new Intl.Segmenter();
  const { app, host, agent, pageOps } = ctx;
  let revision = 0;
  const matches = new Map();
  const state = () => ({ pages: app.doc.pages.length, revision });
  const changed = () => { matches.clear(); revision++; };
  const document = () => {
    if (!app.doc) throw new Error('Open a PDF first.');
    return app.doc;
  };
  const pageAt = (n) => {
    const page = document().pages[n - 1];
    if (!page) throw new Error(`Page ${n} is outside this PDF.`);
    return page;
  };
  const pageRange = ({ from_page = 1, to_page = document().pages.length }) => {
    pageAt(from_page);
    pageAt(to_page);
    if (to_page < from_page) throw new Error('The page range is reversed.');
    return document().pages.slice(from_page - 1, to_page);
  };

  const operations = {
    async open_pdf({ path }) {
      if (app.doc) throw new Error('Close the current PDF before opening another.');
      await agent.openPdf(path);
      return state();
    },
    async find_text(a) {
      const { text: match, limit = 50 } = a;
      const pages = pageRange(a), hits = [];
      matches.clear();
      const collect = (page, target, text) => {
        const first = text.indexOf(match);
        if (first === -1 || hits.length > limit) return;
        const boundaries = new Set(Array.from(graphemes.segment(text), ({ index }) => index));
        boundaries.add(text.length);
        for (let at = first; at !== -1 && hits.length <= limit; at = text.indexOf(match, at + match.length)) {
          if (!boundaries.has(at) || !boundaries.has(at + match.length)) continue;
          const id = crypto.randomUUID();
          matches.set(id, { ...target, page, text, match, offset: at });
          hits.push({ id, page: document().pages.indexOf(page) + 1, excerpt: snippet(text, at, match.length) });
        }
      };
      for (const page of pages) {
        const model = await textModelFor(app, page);
        try {
          for (const line of model.lines) if (editableRun(page, line, true)) collect(page, { lineId: line.id }, line.text);
          for (const object of page.objects) if (object.kind === 'text') {
            object.lines.forEach(({ runs }, index) => collect(page, { object, index }, runs.map((r) => r.text).join('')));
          }
        } finally {
          releaseModel(app, page);
        }
        if (hits.length > limit) break;
      }
      const truncated = hits.length > limit;
      if (truncated) matches.delete(hits.pop().id);
      return { ...state(), matches: hits, truncated };
    },
    async replace_text({ match_id, replacement }) {
      const target = matches.get(match_id);
      if (!target) throw new Error('Match expired. Run find_text again.');
      if (target.match === replacement) return state();
      const { page, lineId } = target;
      try {
        let line;
        if (lineId) {
          const model = await textModelFor(app, page);
          line = model.lines.find((item) => item.id === lineId);
          if (!line || !editableRun(page, line, true)) throw new Error('Match expired. Run find_text again.');
        }
        await agent.replaceText(page, { ...target, line }, replacement);
      } finally {
        releaseModel(app, page);
      }
      changed();
      return state();
    },
    async list_fields({ page }) {
      return { ...state(), fields: await agentFormFields(pageAt(page)) };
    },
    async fill_field({ page, field_id, value }) {
      if (await agentFillField(pageAt(page), field_id, value)) changed();
      return state();
    },
    async rotate_pages({ pages, degrees }) {
      await pageOps.rotatePages(pages.map(pageAt), (degrees + 360) % 360);
      changed();
      return state();
    },
    async move_pages({ pages, before_page }) {
      const moving = [...pages].sort((a, b) => a - b).map(pageAt);
      const before = before_page == null ? null : pageAt(before_page);
      if (moving.includes(before)) throw new Error('The destination page is part of the selection.');
      const old = document().pages;
      await pageOps.movePagesTo(moving, before);
      if (old !== document().pages) changed();
      return state();
    },
    async recognize_text(a) {
      const job = recognize(ctx, pageRange(a));
      await job.promise;
      if (job.error) throw job.error;
      if (job.ocred) changed();
      return { ...state(), recognized: job.ocred, skipped: job.skipped, failed: job.failed };
    },
    async save_copy({ path }) {
      document();
      const warnings = await agent.saveCopy(path);
      return { ...state(), warnings };
    },
  };
  const needsRevision = new Set(['replace_text', 'fill_field', 'rotate_pages', 'move_pages', 'recognize_text', 'save_copy']);
  host.onFeat('agent-request', async ({ id, name, args }) => {
    let result;
    try {
      if (!Object.hasOwn(operations, name)) throw new Error('Unknown operation.');
      if (needsRevision.has(name)) {
        document();
        if (args.revision !== revision) throw new Error(`Stale revision. Current revision is ${revision}.`);
      }
      result = { id, value: await operations[name](args) };
    } catch (error) {
      result = { id, error: error.message || String(error) };
    }
    await host.feat('agent-result', result);
  });
}

registerFeature({
  id: 'agent',
  init(ctx) {
    void (async () => {
      if (!(await ctx.host.feat('agent-enabled'))) return;
      await connect(ctx);
      await ctx.host.feat('agent-ready');
    })().catch(ctx.fail);
  },
});
