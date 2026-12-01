import { spawn } from 'node:child_process';
import { constants, createWriteStream } from 'node:fs';
import { chmod, copyFile, link, mkdir, mkdtemp, open, realpath, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { pipeline } from 'node:stream/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

const { values: options } = parseArgs({ options: {
  input: { type: 'string' },
  output: { type: 'string' },
  development: { type: 'boolean' },
} });
async function directory(path, option) {
  if (!path || !(await stat(path)).isDirectory()) throw new Error(`--${option} must point to an existing folder.`);
  return realpath(path);
}
const [input, output] = await Promise.all([directory(options.input, 'input'), directory(options.output, 'output')]);
const root = fileURLToPath(new URL('..', import.meta.url));
const executable = options.development
  ? join(root, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron')
  : fileURLToPath(new URL('../MacOS/Rodeo%20Reader', import.meta.url));
const server = new McpServer({ name: 'rodeo-reader', version: '1.0.0' });
const transport = new StdioServerTransport(process.stdin, process.stdout, { maxBufferSize: 1024 * 1024 });
const shutdown = new AbortController();
let worker, tail = Promise.resolve();

async function stop() {
  const session = worker;
  worker = undefined;
  if (!session) return;
  try {
    session.pipe.destroy();
    if (await Promise.race([session.exited.then(() => false), delay(1200, true, { ref: false })])) {
      session.child.kill('SIGKILL');
      await session.exited;
    }
  } finally {
    await rm(session.folder, { recursive: true, force: true });
  }
}

function send(session, request, signal) {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const abort = () => finish(signal.reason);
    const gone = () => finish(new Error('The PDF worker exited.'));
    const message = (line) => {
      try {
        const result = JSON.parse(line);
        if (result.error) return finish(new Error(result.error));
        if (request ? result.id !== request.id : !result.ready) throw new Error('Unexpected reply from the PDF worker.');
        finish(null, result.value);
      } catch (error) {
        finish(error);
      }
    };
    function finish(error, value) {
      signal.removeEventListener('abort', abort);
      session.pipe.removeListener('close', gone);
      session.lines.removeListener('line', message);
      if (error) reject(error);
      else resolve(value);
    }
    signal.addEventListener('abort', abort, { once: true });
    session.pipe.once('close', gone);
    session.lines.once('line', message);
    if (session.pipe.destroyed) gone();
    else if (request) session.pipe.write(JSON.stringify(request) + '\n');
  });
}

async function launch(folder, signal) {
  const args = [`--user-data-dir=${join(folder, 'profile')}`, '--rodeo-agent'];
  if (options.development) args.unshift(root);
  const env = { ...process.env, LS_HIDDEN: '1', TMPDIR: folder };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(executable, args, { env, stdio: ['ignore', 'ignore', 'ignore', 'pipe'] });
  const exited = new Promise((resolve) => {
    child.once('exit', resolve);
    child.once('error', resolve);
  });
  const pipe = child.stdio[3];
  pipe.on('error', () => pipe.destroy());
  worker = { child, exited, pipe, lines: createInterface({ input: pipe }), folder, id: 0 };
  await send(worker, null, signal);
}

async function openPdf(file, signal) {
  if (worker) throw new Error('Close the current PDF before opening another.');
  const folder = await mkdtemp(join(tmpdir(), 'rodeo-agent-'));
  try {
    const staged = join(folder, 'input', file);
    await mkdir(join(folder, 'input'));
    const source = await open(join(input, file), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      if (!(await source.stat()).isFile()) throw new Error('The input must be a regular PDF file.');
      await pipeline(source.createReadStream({ autoClose: false }), createWriteStream(staged), { signal });
    } finally {
      await source.close();
    }
    await launch(folder, signal);
    return await ask('open_pdf', { path: staged }, signal);
  } catch (error) {
    if (worker) await stop();
    else await rm(folder, { recursive: true, force: true });
    throw error;
  }
}

async function ask(name, args, signal) {
  if (!worker) throw new Error('Open a PDF first.');
  try {
    return await send(worker, { id: ++worker.id, name, args }, signal);
  } catch (error) {
    if (signal.aborted || worker.pipe.destroyed) await stop();
    throw error;
  }
}

async function saveCopy({ file, revision }, signal) {
  if (!worker) throw new Error('Open a PDF first.');
  const staged = join(worker.folder, 'saved.pdf');
  const result = await ask('save_copy', { path: staged, revision }, signal);
  const temporary = await mkdtemp(join(output, '.rodeo-save-'));
  const path = join(output, file);
  try {
    const copy = join(temporary, 'copy.pdf');
    await copyFile(staged, copy);
    await chmod(copy, 0o600);
    const fd = await open(copy, 'r+');
    try {
      await fd.sync();
    } finally {
      await fd.close();
    }
    signal.throwIfAborted();
    await link(copy, path);
  } catch (error) {
    if (error.code === 'EEXIST') throw new Error(`${file} already exists. Choose a new output filename.`);
    throw error;
  } finally {
    const cleanup = await Promise.allSettled([rm(temporary, { recursive: true, force: true }), rm(staged, { force: true })]);
    if (cleanup.some(({ status }) => status === 'rejected')) result.warnings.push('A temporary save file could not be removed.');
  }
  return { ...result, path };
}

const file = z.string().max(240).regex(/^[^./\\\x00-\x1f][^/\\\x00-\x1f]*\.pdf$/i).describe('PDF filename in the configured folder');
const page = z.number().int().positive().max(Number.MAX_SAFE_INTEGER).describe('1-based page number');
const pages = z.array(page).min(1).max(500);
const revision = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const range = { from_page: page.optional(), to_page: page.optional() };
const tools = {
  open_pdf: ['Open one PDF from the input folder.', { file }],
  find_text: ['Find exact, case-sensitive text within editable lines. A new search replaces the match IDs.', { ...range, text: z.string().min(1).max(1000), limit: z.number().int().min(1).max(100).optional() }],
  replace_text: ['Replace one match returned by find_text. An empty replacement deletes the match.', { match_id: z.uuid(), revision, replacement: z.string().max(5000).regex(/^[^\r\n\x00]*$/) }],
  list_fields: ['List editable PDF form widgets on a page, with values and permitted choices.', { page }],
  fill_field: ['Set a field by widget ID. Use a boolean for checkboxes, true to select a radio option, and export values for choices.', { page, field_id: z.string().min(1).max(512), revision, value: z.union([z.string().max(20000), z.boolean(), z.array(z.string().max(512)).max(100)]) }],
  rotate_pages: ['Rotate the given pages clockwise by 90, 180, or 270 degrees, or counterclockwise by 90 degrees.', { pages, degrees: z.union([z.literal(-90), z.literal(90), z.literal(180), z.literal(270)]), revision }],
  move_pages: ['Move pages in document order before another page. Omit before_page to move them to the end.', { pages, before_page: page.optional(), revision }],
  recognize_text: ['Recognize text on scanned pages without replacing an existing text layer.', { ...range, revision }],
  save_copy: ['Save a new PDF in the output folder. Refuses to overwrite an existing file.', { file, revision }],
  close_pdf: ['Close the working PDF and discard any unsaved edits.', {}],
};
const readOnly = new Set(['find_text', 'list_fields']);
for (const [name, [description, inputSchema]] of Object.entries(tools)) {
  server.registerTool(name, { description, inputSchema, annotations: {
    readOnlyHint: readOnly.has(name),
    destructiveHint: name === 'close_pdf',
    openWorldHint: false,
  } }, (args, context) => {
    const run = tail.then(async () => {
      const signal = AbortSignal.any([shutdown.signal, context.signal, AbortSignal.timeout(name === 'recognize_text' ? 600000 : 180000)]);
      try {
        signal.throwIfAborted();
        let value;
        if (name === 'open_pdf') value = await openPdf(args.file, signal);
        else if (name === 'save_copy') value = await saveCopy(args, signal);
        else if (name === 'close_pdf') { await stop(); value = { closed: true }; }
        else value = await ask(name, args, signal);
        return { structuredContent: value, content: [{ type: 'text', text: JSON.stringify(value) }] };
      } catch (error) {
        return { isError: true, content: [{ type: 'text', text: error.message || String(error) }] };
      }
    });
    tail = run.catch(() => {});
    return run;
  });
}

function disconnect() {
  if (shutdown.signal.aborted) return;
  shutdown.abort();
  tail.then(stop).finally(() => server.close()).catch(() => { process.exitCode = 1; });
}
process.stdin.once('end', disconnect);
process.once('SIGINT', disconnect);
process.once('SIGTERM', disconnect);
server.server.onclose = disconnect;
await server.connect(transport);
