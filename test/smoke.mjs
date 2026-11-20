// Launch the app, open a file, screenshot. Usage: node test/smoke.mjs <file> [out.png]
import { _electron as electron } from 'playwright';
import { TMP } from './tmp.mjs';
const [file, out = `${TMP}ls-smoke.png`] = process.argv.slice(2);
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({ args: ['.', file].filter(Boolean), cwd: new URL('..', import.meta.url).pathname, env });
const win = await app.firstWindow();
const logs = [];
win.on('console', (m) => logs.push(`[${m.type()}] ${m.text()}`));
win.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
await win.waitForTimeout(4000);
await win.screenshot({ path: out });
console.log(logs.join('\n'));
await app.close();
