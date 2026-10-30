export default async ({ launch }) => {
  const t = await launch('test/fixtures/scanned.pdf');
  await t.tool('text');
  await t.click(0, 120, 185);
  const d = await t.eval(() => globalThis.__matchDbg.sort((a, b) => b.score - a.score).slice(0, 12));
  console.log(d.map((x) => JSON.stringify(x)).join('\n'));
};
