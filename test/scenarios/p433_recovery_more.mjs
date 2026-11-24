// More of crash recovery (batch D, the hands-on review):
// 1. two states of one file restored side by side: the second Save doesn't replace the first's
//    without asking (Cancel leaves the file, Save As… goes elsewhere, Replace replaces); a Save
//    over a file nobody touched, and one right after another, never asks. A state whose file
//    has changed since is offered as a copy: no file of its own, Save asks for a name.
// 2. the app killed 0.7 s after the last key in an open text box: its text comes back.
// 3. a file opened while the first window is still loading (Finder, at launch): that window takes
//    it, no second one comes up in front of the recovery sheet.
// 4. never tested before: header and footer settings, a password-protected file, a document
//    opened from a picture, a clean tab beside them, the renderer killed; and the same with the
//    whole app killed, the sheet holding two documents, both restored one after the other.
// 5. closing asks about the files by name, whichever tab is in front.
// 6. a scan's line edited, and a recognized block moved with its words: restored, the page looks as
//    it did (untouched words in the scan's own pixels) and Save has the same text.
// Fails on ec6985c (1, 2, 3, 5).
import { profile, copyOf, settled, killApp, killRenderer, inPage, journals, until, assert, sleep } from './lib_recovery.mjs';
import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import { TMP } from '../tmp.mjs';
process.env.LS_RECOVERY = '1';
const PY = new URL('../.venv/bin/python', import.meta.url).pathname;
export default async ({ launch }) => {
  const text = (f) => execFileSync('pdftotext', ['-layout', f, '-']).toString();
  const add = (t, text) => t.eval((text) => { const a = window.__ls, f = a.features; return f.mutate(({ history, page }) => {
    history.push();
    const o = f.newTextObject(300, 90, { family: 'Helvetica, sans-serif', weight: 400, size: 14, color: '#aa0000' });
    page.objects = [...page.objects, { ...o, lines: [{ dx: 0, runs: [{ text, style: o.style }] }] }];
    f.refresh(page);
  }, { doc: a.doc, page: a.doc.pages[0] }); }, text);
  const rows = (t) => t.eval(() => [...document.querySelectorAll('[data-recovery]')].map((x) => x.textContent));
  const sheet = (t, n) => until(async () => (await rows(t)).length === n && rows(t), 'the sheet with ' + n);
  const press = (t, k, label) => t.eval(([k, label]) => [...[...document.querySelectorAll('[data-recovery]')][k].querySelectorAll('button')].find((b) => b.textContent === label).click(), [k, label]);
  const dialog = (t) => t.eval(() => document.querySelector('#modal-root h2')?.textContent || null);
  const button = (t, label) => t.eval((label) => [...document.querySelectorAll('#modal-root button')].find((b) => b.textContent === label).click(), label);
  const save = (t) => t.eval(() => window.__ls.run('save'));
  const saved = (t) => until(() => t.eval(() => !window.__ls.features.docDirty(window.__ls.doc)), 'saved');

  // 1
  {
    const userData = profile('p433a'), file = copyOf('word_letter.pdf', TMP + 'p433.pdf'), as = TMP + 'p433-as.pdf';
    rmSync(as, { force: true });
    for (const word of ['OLDERWORK', 'NEWERWORK']) {
      const t = await launch(word === 'OLDERWORK' ? file : null, { userData });
      if (word === 'NEWERWORK') {
        await sheet(t, 1);
        await button(t, 'Not Now');
        await t.eval((f) => window.__ls.openPath(f), file);
      }
      await t.idle();
      await add(t, word);
      await settled(t);
      await killApp(t);
    }
    const t = await launch(null, { userData });
    await sheet(t, 2);
    await press(t, 0, 'Restore');
    await sheet(t, 1);
    await press(t, 0, 'Restore');
    await until(() => t.eval(() => window.__ls.tabs.filter((x) => x.doc).length === 2 && !document.querySelector('[data-recovery]')), 'both restored');
    await t.idle();
    const at = await t.eval(() => window.__ls.tabs.findIndex((x) => x.doc.pages[0].objects.some((o) => o.lines?.[0].runs[0].text === 'NEWERWORK')));
    await t.eval((k) => window.__ls.showTab(k), at);
    await t.idle();
    await save(t);
    await saved(t);
    assert(text(file).includes('NEWERWORK') && !(await dialog(t)), 'the newer saved, nothing asked');
    await add(t, 'ONEMORE');
    await save(t);
    await saved(t);
    assert(text(file).includes('ONEMORE'), 'saved again, nothing asked');
    await t.eval((k) => window.__ls.showTab(k), 1 - at);
    await t.idle();
    await save(t);
    await until(() => dialog(t), 'asked before the older one replaces it');
    console.log('asked:', await t.eval(() => document.querySelector('#modal-root').textContent.trim()));
    await button(t, 'Cancel');
    await t.idle();
    assert(text(file).includes('NEWERWORK') && (await t.eval(() => window.__ls.features.docDirty(window.__ls.doc))), 'Cancel: the file as it was, the tab Edited');
    await t.app.evaluate(({ dialog }, f) => (dialog.showSaveDialog = async () => ({ canceled: false, filePath: f })), as);
    await save(t);
    await until(() => dialog(t), 'asked again');
    await button(t, 'Save As…');
    await saved(t);
    assert(text(as).includes('OLDERWORK') && text(file).includes('NEWERWORK'), 'Save As: both kept');
    // (and changed by another program: Replace)
    await add(t, 'LATER');
    execFileSync(PY, ['-I', '-c', 'import sys,pikepdf; p=pikepdf.open(sys.argv[1],allow_overwriting_input=True); p.docinfo["/X"]="y"; p.save(sys.argv[1])', as]);
    await save(t);
    await until(() => dialog(t), 'asked: another program');
    await button(t, 'Replace');
    await saved(t);
    assert(text(as).includes('LATER'), 'replaced');
    await add(t, 'UNSAVED');
    await settled(t);
    await killApp(t);
    execFileSync(PY, ['-I', '-c', 'import sys,pikepdf; p=pikepdf.open(sys.argv[1],allow_overwriting_input=True); p.docinfo["/X"]="z"; p.save(sys.argv[1])', as]);
    const u = await launch(null, { userData });
    const r = await sheet(u, 1);
    assert(/changed by something else/.test(r[0]) && /Restore as Copy/.test(r[0]), r[0]);
    const bytes = readFileSync(as);
    await press(u, 0, 'Restore as Copy');
    await until(() => u.eval(() => !!window.__ls.doc), 'restored as a copy');
    await u.idle();
    assert((await u.eval(() => [window.__ls.doc.name, window.__ls.doc.savePath, window.__ls.features.docDirty(window.__ls.doc)])).join() === 'p433-as (recovered).pdf,,true', 'a copy of no file: ' + (await u.eval(() => [window.__ls.doc.name, window.__ls.doc.savePath])));
    const copy = TMP + 'p433-copy.pdf';
    let offered = null;
    await u.app.evaluate(({ dialog }, f) => (dialog.showSaveDialog = async (_w, o) => ((globalThis.__offered = (o || _w).defaultPath), { canceled: false, filePath: f })), copy);
    await save(u);
    await saved(u);
    offered = await u.app.evaluate(() => globalThis.__offered);
    assert(text(copy).includes('UNSAVED') && readFileSync(as).equals(bytes), 'saved elsewhere, the file as it was: ' + offered);
    await u.close();
    console.log('1 ok');
  }
  // 2
  {
    const userData = profile('p433b'), file = copyOf('word_letter.pdf', TMP + 'p433b.pdf');
    let t = await launch(file, { userData });
    await add(t, 'COMMITTED');
    await settled(t);
    await t.tool('addtext');
    await t.click(0, 300, 300);
    for (const ch of 'ACTIVEDRAFT6') await t.win.keyboard.type(ch, { delay: 60 });
    await sleep(700);
    await killApp(t);
    t = await launch(null, { userData });
    await sheet(t, 1);
    await press(t, 0, 'Restore');
    await until(() => t.eval(() => !!window.__ls.doc), 'restored');
    const got = await t.eval(() => window.__ls.doc.pages[0].objects.flatMap((o) => (o.lines || []).flatMap((l) => l.runs.map((r) => r.text))));
    assert(got.includes('COMMITTED') && got.includes('ACTIVEDRAFT6'), 'the open text came back: ' + got);
    await t.close();
    console.log('2 ok');
  }
  // 3
  {
    const userData = profile('p433c'), file = copyOf('word_letter.pdf', TMP + 'p433c.pdf');
    let t = await launch(file, { userData });
    await add(t, 'KEPT');
    await settled(t);
    await killApp(t);
    // (opened later, after the sheet was left for another time: offered again with the file)
    t = await launch(null, { userData });
    await sheet(t, 1);
    await button(t, 'Not Now');
    await t.eval(() => { const real = performance.now.bind(performance); performance.now = () => real() + 120000; });
    await t.eval((f) => window.__ls.openPath(f), file);
    await sheet(t, 1);
    await killApp(t);
    t = await launch(null, { userData });
    await sheet(t, 1);
    const n = await t.app.evaluate(({ app, BrowserWindow }, f) => { BrowserWindow.getAllWindows()[0].webContents.reload(); app.emit('open-file', { preventDefault() {} }, f); return BrowserWindow.getAllWindows().length; }, file);
    assert(n === 1, `${n} windows`);
    await until(() => t.eval((f) => window.__ls.tabs.some((x) => x.doc?.path === f), file), 'the window that was loading opened it');
    await t.close();
    console.log('3 ok');
  }
  // 4
  const locked = TMP + 'p433-locked.pdf', image = copyOf('scanned_page.jpg', TMP + 'p433.jpg');
  execFileSync(PY, ['-I', '-c', 'import sys,pikepdf; p=pikepdf.open(sys.argv[1]); p.save(sys.argv[2],encryption=pikepdf.Encryption(owner="o",user="secret"))', new URL('../fixtures/invoice.pdf', import.meta.url).pathname, locked]);
  const password = async (t, inp) => { await until(() => inp(() => !!document.querySelector('#modal-root input[type=password], #modal-root input')), 'asked for the password'); await inp(() => { const i = document.querySelector('#modal-root input'); i.value = 'secret'; i.dispatchEvent(new Event('input', { bubbles: true })); [...document.querySelectorAll('#modal-root button')].find((b) => b.classList.contains('primary')).click(); }); };
  const HF = [['setA', { header: 'Page <<1>>', size: 9 }]];
  const setUp = async (userData, clean) => {
    const file = copyOf('word_letter.pdf', TMP + 'p433d.pdf');
    const t = await launch(file, { userData });
    await add(t, 'with settings');
    await t.eval((v) => { window.__ls.doc._hfSettings = new Map(v); }, HF);
    const opening = t.eval((f) => window.__ls.openPath(f), locked);
    await password(t, (fn) => t.eval(fn));
    await opening;
    await t.idle();
    await add(t, 'in the locked file');
    await t.eval((f) => window.__ls.openPath(f), image);
    await t.idle();
    await add(t, 'on the picture');
    if (clean) {
      await t.eval((f) => window.__ls.openPath(f), clean);
      await t.idle();
    }
    await settled(t);
    return t;
  };
  const said = (x) => x.map(([, o]) => o).flat().join('|');
  const all = () => window.__ls.tabs.filter((x) => x.doc).map((x) => [x.doc.name, x.doc.pages[0].objects.flatMap((o) => (o.lines || []).flatMap((l) => l.runs.map((r) => r.text))), window.__ls.features.docDirty(x.doc), x.doc._hfSettings ? [...x.doc._hfSettings] : null]);
  {
    const userData = profile('p433d'), clean = copyOf('invoice.pdf', TMP + 'p433-clean.pdf');
    const t = await setUp(userData, clean);
    assert(journals(userData).filter((j) => j.state).length === 3, 'three journals');
    assert(journals(userData).every((j) => !JSON.stringify(j.state || {}).includes('secret')), 'no password in them');
    await killRenderer(t); // (at once: main may not have heard yet which tab has which journal)
    await password(t, (fn) => inPage(t, fn));
    const got = await until(async () => { const v = await inPage(t, all); return v.length === 4 && v; }, 'four tabs back');
    console.log(JSON.stringify(got));
    await sleep(1500);
    assert((await inPage(t, all)).length === 4, 'four tabs and no more');
    assert(['with settings', 'in the locked file', 'on the picture'].every((s) => said(got).includes(s)), 'every change is back');
    assert(JSON.stringify(got.find((g) => g[0] === 'p433d.pdf')[3]) === JSON.stringify(HF), 'the header and footer settings');
    assert(got.find((g) => g[0] === 'p433-clean.pdf')?.[2] === false, 'the clean tab is clean');
    // (each saves, where it was: the locked one asks for another name, the picture as it was)
    await inPage(t, () => window.__ls.writeDoc(window.__ls.tabs.find((x) => x.doc.name === 'p433d.pdf').doc.path, { doc: window.__ls.tabs.find((x) => x.doc.name === 'p433d.pdf').doc }).then(() => 1));
    assert(text(TMP + 'p433d.pdf').includes('with settings'), 'it saves');
    await t.close();
    console.log('4 renderer ok');
  }
  {
    const userData = profile('p433e');
    let t = await setUp(userData, null);
    await killApp(t);
    t = await launch(null, { userData });
    const first = await sheet(t, 3);
    console.log(JSON.stringify(first));
    assert(first.every((r) => r.includes('Restore')), 'all can be restored: ' + JSON.stringify(first));
    for (let n = 3; n > 0; n--) {
      const name = (await rows(t))[0];
      await press(t, 0, 'Restore');
      if (name.includes('p433-locked')) await password(t, (fn) => t.eval(fn));
      await until(() => t.eval((n) => window.__ls.tabs.filter((x) => x.doc).length === n, 4 - n), 'restored ' + name);
      if (n > 1) await sheet(t, n - 1);
    }
    const got = await t.eval(all);
    assert(['with settings', 'in the locked file', 'on the picture'].every((s) => said(got).includes(s)) && got.every((g) => g[2]), 'every change is back, Edited: ' + JSON.stringify(got));
    // 5. the question on closing names them
    const q = await t.app.evaluate(({ BrowserWindow, dialog }) => { let m = null; dialog.showMessageBoxSync = (_w, o) => ((m = o), 2); BrowserWindow.getAllWindows()[0].close(); return m && m.message + ' ' + m.detail; });
    console.log(q);
    assert(q && ['p433d.pdf', 'p433-locked.pdf', 'p433.jpg'].every((n) => q.includes(n)), 'the close question names them: ' + q);
    await t.close();
    console.log('4 app, 5 ok');
  }
  // 6
  {
    const userData = profile('p433f'), file = copyOf('post_scan_edits.pdf', TMP + 'p433f.pdf'), N = 3;
    let t = await launch(file, { userData });
    await t.tool('text');
    await t.eval(async (n) => { const j = window.__lsOcr.start([window.__ls.doc.pages[n]]); await j.promise; window.__ls.scrollToPage(window.__ls.doc.pages[n], false); }, N);
    const at = (s) => t.eval(([n, s]) => { const l = window.__ls.doc.pages[n].ocr.lines.find((l) => l.text.startsWith(s)); return [l.x + 20, l.y + l.h / 2]; }, [N, s]);
    await t.idle(300);
    const block = await at('Floor review');
    await t.click(N, ...(await at('Scanned intake')));
    await t.selectText('0523');
    await t.type('8523');
    await t.key('Escape');
    await t.idle(300);
    const box = await t.eval(([n, y]) => window.__lsEditBoxes.boxes(n).find((b) => y > b.y && y < b.y + b.h), [N, block[1]]);
    const { grabPoint, dragBy } = await import('./lib_blocks.mjs');
    await dragBy(t, N, await grabPoint(t, N, box), [20, 250], { after: ['Control'] });
    // (the saved page drawn: the window draws a restored picture with another resampler)
    const look = (k) => execFileSync('pdftoppm', ['-r', '300', '-f', '4', '-l', '4', '-singlefile', `${TMP}p433f-${k}.pdf`, `${TMP}p433f-${k}`]);
    await settled(t);
    await t.save(TMP + 'p433f-a.pdf');
    await killApp(t);
    t = await launch(null, { userData });
    await sheet(t, 1);
    await press(t, 0, 'Restore');
    await until(() => t.eval(() => !!window.__ls.doc), 'restored');
    await t.idle(500);
    await t.save(TMP + 'p433f-b.pdf');
    ['a', 'b'].forEach(look);
    // (the drawn digit's edges may be a level or three off; an untouched word redrawn is not)
    const d = JSON.parse(execFileSync(PY, ['-I', '-c', "import sys,json,numpy as np\nfrom PIL import Image\na,b=[np.asarray(Image.open(f).convert('RGB')).astype(int) for f in sys.argv[1:3]]\nd=np.abs(a-b).max(axis=2)\nprint(json.dumps([int((d>0).sum()),int(d.max())]))", TMP + 'p433f-a.ppm', TMP + 'p433f-b.ppm']).toString());
    assert(d[0] < 200 && d[1] <= 4, 'the page looks as it did: ' + d);
    const [a, b] = ['a', 'b'].map((k) => text(TMP + `p433f-${k}.pdf`));
    assert(a === b && a.includes('8523') && a.includes('Floor review 0421'), 'the saved text: ' + b.slice(0, 200));
    await t.close();
    console.log('6 ok');
  }
};
