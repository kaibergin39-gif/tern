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

async function pdf(name, text, formatting, word, images) {
  const file = path.join(dir, name + '.pdf');
  const bytes = await renderDocument('pdf', text, formatting, word, images);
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
    const lines = [
      'The first ferry',
      'The sky was pale and the water cold.',
      'A low voice',
      '“Come along now.”',
      'A bag',
      'A book',
      'The plan',
      'Walk home',
      'Light the fire',
      'One last thing',
      literal,
    ];
    const text = lines.join('\n');
    const kinds = ['h1', 'p', 'h2', 'quote', 'bullet', 'bullet', 'h3', 'number', 'number', 'number', 'p'];
    const blocks = lines
      .map((line, i) => ({ start: text.indexOf(line), kind: kinds[i] }))
      .filter((b) => b.kind !== 'p');
    const mark = (kind, word) => ({ kind, start: text.indexOf(word), end: text.indexOf(word) + word.length });
    const marks = [
      mark('bold', 'pale'),
      mark('italic', 'cold'),
      mark('italic', 'A book'),
      mark('bold', 'Light the fire'),
      mark('italic', 'Light the fire'),
    ];
    const styled = await pdf('Styled', text, { blocks, marks });
    const prose = (await readDocument(styled)).text.replace(/\s+/gu, ' ');
    for (const line of lines) assert(prose.includes(line), line + ' missing from ' + prose);
    assert.match(prose, /1\.\s*Walk home/);
    assert.match(prose, /3\.\s*One last thing/);
    assert.match(prose, /•\s*A bag/);
    console.log('PASS formatted PDF text, bullets, sequential numbers, isolated markup and cleanup');
    console.log('PASS PDF generation, multi-page text, inert markup, independent drafts and cleanup');
    const { makeWord, note } = require('./word-fixture.cjs');
    const { readWord, readImages } = require('../lib/import-word.cjs');
    const source = makeWord();
    const imported = readWord(source, { preserve: true });
    const { word } = imported;
    const images = readImages(
      source,
      word.objects.map((o) => o.part),
    );
    const illustrated = await pdf('Illustrated', imported.text, imported.formatting, word, images);
    const extracted = (await readDocument(illustrated)).text.replace(/\s+/gu, ' ');
    assert.match(extracted, /1\.\s*Before we leave/);
    assert.match(extracted, /2\.\s*At the channel marker/);
    assert.match(extracted, /Check the wind/);
    assert.ok(extracted.includes('South quay'));
    assert.ok(extracted.includes('07:35'));
    assert.ok(extracted.includes(note), extracted);
    assert.ok(fs.readFileSync(illustrated).includes('/Subtype /Image'));
    const image = word.objects.find((o) => o.kind === 'image');
    const blocked = await pdf('Blocked', imported.text, imported.formatting, word, {
      [image.part]: 'https://invalid.invalid/pixel.png',
    });
    assert.ok((await readDocument(blocked)).text.includes('[' + image.alt + ']'));
    assert.equal(fs.readFileSync(blocked).includes('/Subtype /Image'), false);
    console.log('PASS Word tables, nested lists, footnotes and embedded raster image in PDF');
    app.quit();
  })
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
