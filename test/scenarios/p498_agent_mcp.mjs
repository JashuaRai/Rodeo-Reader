import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, readlink, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { PDFDocument, PDFHexString, PDFName } from 'pdf-lib';

const text = (file) => execFileSync('pdftotext', [file, '-'], { encoding: 'utf8' });

export default async function () {
  const root = await mkdtemp(join(tmpdir(), 'rodeo-mcp-test-'));
  const input = join(root, 'input'), output = join(root, 'output');
  const clients = [];
  async function connect() {
    const client = new Client({ name: 'rodeo-test', version: '1' });
    const packaged = process.env.PACKAGED;
    const script = packaged
      ? 'dist.noindex/mac-arm64/Rodeo Reader.app/Contents/Resources/rodeo-mcp.mjs'
      : 'scripts/rodeo-mcp.mjs';
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [script, ...(packaged ? [] : ['--development']), '--input', input, '--output', output],
    });
    clients.push(client);
    await client.connect(transport);
    assert.equal((await client.listTools()).tools.length, 10);
    return (name, args = {}) => client.callTool({ name, arguments: args }, undefined, { timeout: 120000 });
  }
  const ok = async (r) => {
    r = await r;
    assert.ok(!r.isError, JSON.stringify(r.content));
    return r.structuredContent;
  };
  const refused = async (r, pattern) => {
    r = await r;
    assert.equal(r.isError, true);
    assert.match(JSON.stringify(r.content), pattern);
  };

  try {
    await Promise.all([mkdir(input), mkdir(output)]);
    const pdf = await PDFDocument.create();
    const first = pdf.addPage([500, 500]);
    first.drawText('Page one', { x: 45, y: 430, size: 14 });
    const second = pdf.addPage([500, 500]);
    second.drawText('Draft item and Draft item', { x: 45, y: 430, size: 14 });
    const field = pdf.getForm().createTextField('name');
    field.setMaxLength(15);
    field.addToPage(second, { x: 45, y: 370, width: 150, height: 20 });
    const source = join(input, 'fixture.pdf');
    const bytes = Buffer.from(await pdf.save());
    await writeFile(source, bytes);
    await symlink(source, join(input, 'link.pdf'));
    await symlink(source, join(output, 'destination-link.pdf'));
    await copyFile('test/fixtures/scanned.pdf', join(input, 'scan.pdf'));
    execFileSync('test/.venv/bin/python', ['-c', [
      'import pikepdf, sys',
      'with pikepdf.open(sys.argv[1]) as pdf:',
      '    pdf.save(sys.argv[2], encryption=pikepdf.Encryption(owner="owner", user="password"))',
    ].join('\n'), source, join(input, 'protected.pdf')]);
    const signed = await PDFDocument.load(bytes);
    const signature = signed.context.obj({ Type: 'Sig', ByteRange: [0, 0, 0, 0], Contents: PDFHexString.of('00') });
    signed.catalog.set(PDFName.of('Perms'), signed.context.obj({ DocMDP: signed.context.register(signature) }));
    await writeFile(join(input, 'signed.pdf'), await signed.save());

    const a = await connect();
    await refused(a('open_pdf', { file: '../fixture.pdf' }), /invalid/i);
    await refused(a('open_pdf', { file: 'link.pdf' }), /ELOOP|symbolic link/);
    await refused(a('open_pdf', { file: 'protected.pdf' }), /Password-protected/);
    await refused(a('open_pdf', { file: 'signed.pdf' }), /Digitally signed/);
    assert.deepEqual(await ok(a('open_pdf', { file: 'fixture.pdf' })), { pages: 2, revision: 0 });
    const search = await ok(a('find_text', { text: 'Draft item', limit: 1 }));
    assert.equal(search.truncated, true);
    const find = await ok(a('find_text', { text: 'Draft item' }));
    assert.equal(find.matches.length, 2);
    const replace = { match_id: find.matches[1].id, revision: 0 };
    await refused(a('replace_text', { ...replace, match_id: search.matches[0].id, replacement: 'Expired' }), /expired/);
    await refused(a('replace_text', { ...replace, replacement: 'W'.repeat(400) }), /does not fit/);
    assert.equal((await ok(a('replace_text', { ...replace, replacement: 'Final item' }))).revision, 1);
    await refused(a('replace_text', { ...replace, replacement: 'Stale' }), /Stale revision/);
    const edited = await ok(a('find_text', { text: 'Final item' }));
    assert.equal(edited.matches.length, 1);
    const fieldId = (await ok(a('list_fields', { page: 2 }))).fields.find(({ name }) => name === 'name').id;
    await refused(a('fill_field', { field_id: fieldId, page: 2, revision: 1, value: 'Way too long for the field' }), /invalid/);
    await ok(a('fill_field', { field_id: fieldId, page: 2, revision: 1, value: 'Rodeo' }));
    await ok(a('rotate_pages', { pages: [2], degrees: 90, revision: 2 }));
    await ok(a('move_pages', { pages: [2], before_page: 1, revision: 3 }));

    const saved = await ok(a('save_copy', { file: 'result.pdf', revision: 4 }));
    assert.equal(saved.revision, 4);
    assert.match(text(saved.path), /Draft item and Final item/);
    const parsed = await PDFDocument.load(await readFile(saved.path));
    assert.equal(parsed.getPages()[0].getRotation().angle, 90);
    assert.equal(parsed.getForm().getTextField('name').getText(), 'Rodeo');
    await refused(a('save_copy', { file: 'result.pdf', revision: 4 }), /already exists/);
    await refused(a('save_copy', { file: 'destination-link.pdf', revision: 4 }), /already exists/);
    assert.equal(await readlink(join(output, 'destination-link.pdf')), source);

    const b = await connect();
    await ok(b('open_pdf', { file: 'fixture.pdf' }));
    const deletion = await ok(b('find_text', { text: ' one', to_page: 1 }));
    await ok(b('replace_text', { match_id: deletion.matches[0].id, revision: 0, replacement: '' }));
    const deleted = await ok(b('save_copy', { file: 'deleted.pdf', revision: 1 }));
    assert.match(text(deleted.path), /\bPage\b/);
    assert.doesNotMatch(text(deleted.path), /Page one/);
    const collision = await Promise.all([
      a('save_copy', { file: 'race.pdf', revision: 4 }),
      b('save_copy', { file: 'race.pdf', revision: 1 }),
    ]);
    assert.equal(collision.filter((r) => !r.isError).length, 1);
    assert.match(JSON.stringify(collision.find((r) => r.isError).content), /already exists/);
    assert.deepEqual(await readFile(source), bytes);
    await ok(a('close_pdf'));
    await ok(a('open_pdf', { file: 'scan.pdf' }));
    const ocr = await ok(a('recognize_text', { revision: 0, from_page: 1, to_page: 1 }));
    assert.equal(ocr.recognized, 1, JSON.stringify(ocr));
    const scanHit = await ok(a('find_text', { text: 'Harborview', to_page: 1 }));
    assert.ok(scanHit.matches.length);
    await ok(a('replace_text', { revision: 1, match_id: scanHit.matches[0].id, replacement: 'Harborfield' }));
    const scan = await ok(a('save_copy', { file: 'scan-result.pdf', revision: 2 }));
    assert.match(text(scan.path), /Harborfield/);
    assert.doesNotMatch(text(scan.path), /Harborview/);
  } finally {
    await Promise.all(clients.map((client) => client.close()));
    await rm(root, { recursive: true, force: true });
  }
}
