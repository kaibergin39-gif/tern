'use strict';
// Run with Electron from the repository root. Uses an isolated temporary profile.
const { app, webContents } = require('electron');
const { setTimeout: wait } = require('node:timers/promises');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { renderDocument } = require('../lib/document-formats.cjs');
const { readDocument } = require('../lib/import.cjs');

const dir = fs.mkdtempSync(path.resolve(process.env.TERN_TEST_PATH || '.', 'test-run-'));
for (const key of ['userData', 'sessionData', 'crashDumps']) app.setPath(key, dir);
app.commandLine.appendSwitch('disable-background-networking');
app.commandLine.appendSwitch('disable-component-update');

async function pdf(name, text) {
  const file = path.join(dir, name + '.pdf');
  const bytes = await renderDocument('pdf', text);
  assert.ok(Buffer.isBuffer(bytes));
  assert.equal(bytes.toString('ascii', 0, 5), '%PDF-');
  assert.equal(bytes.includes('file:///'), false);
  assert.equal(bytes.includes('/JavaScript'), false);
  assert.equal(bytes.includes('/URI '), false);
  fs.writeFileSync(file, bytes);
  for (let tries = 0; webContents.getAllWebContents().length && tries < 40; tries++) await wait(25);
  assert.equal(webContents.getAllWebContents().length, 0);
  return file;
}

app
  .whenReady()
  .then(async () => {
    console.log('Temporary profile', dir);
    const opening = '“Café, déjà?” — 17 < 42 & 4 > 1.';
    const literal = '</script><img src="https://invalid.invalid/" onerror="alert(1)">';
    const passage = 'The glass fell.';
    const ending = 'At last the day grew quiet.';
    const file = await pdf('Manuscript', [opening, literal, ...Array(112).fill(passage), ending].join('\n'));
    const document = await readDocument(file);
    assert.ok(document.text.startsWith(opening));
    assert.ok(document.text.includes(literal));
    assert.equal(document.text.split(passage).length - 1, 112);
    assert.ok(document.text.endsWith(ending));
    const other = await pdf('Second', 'A different page.');
    assert.equal((await readDocument(other)).text, 'A different page.');
    await pdf('Empty', '');
    console.log('PASS PDF generation, multi-page text, inert markup, independent drafts and cleanup');
    app.quit();
  })
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
