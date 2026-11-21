// Find helpers for the integ scenarios (p243-p247). Not a scenario itself.
export const findCount = async (t, q) => {
  await t.eval(() => window.__ls.run('search.find'));
  await t.win.fill('#find-q', q);
  await t.win.waitForFunction((q) => { const s = window.__ls.search.state(); return s.query === q && s.done; }, q, { timeout: 30000, polling: 75 });
  await t.win.waitForTimeout(300);
  return t.eval(() => window.__ls.search.state().total);
};
