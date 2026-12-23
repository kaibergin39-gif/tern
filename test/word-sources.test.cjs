'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { zipSync, unzipSync } = require('fflate');
const { WordSources, preflight } = require('../lib/word-sources.cjs');
const { readDocument } = require('../lib/import.cjs');
const { readWord } = require('../lib/import-word.cjs');
const { DraftFiles } = require('../lib/draft-files.cjs');
const { makeWord, body, note } = require('../scripts/word-fixture.cjs');
const { validate, remap } = require('../ui/word-state.js');
const { remap: style } = require('../ui/format-state.js');

function sample(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tern-docx-'));
  t.after(() => fs.rmSync(home, { force: true, recursive: true }));
  const file = path.join(home, 'Original.docx'),
    bytes = makeWord();
  fs.writeFileSync(file, bytes);
  const library = path.join(home, 'Library');
  fs.mkdirSync(library);
  const sources = new WordSources(library);
  return { home, library, file, bytes, sources, project: true };
}
test('Word snapshots are private, deduplicated and retained until the last draft or attachment goes away', async (t) => {
  const ctx = sample(t),
    { file, bytes, sources } = ctx;
  const draft = await readDocument(file, ctx);
  const { word } = draft;
  validate(body, word);
  const snapshot = sources.filename(word.source);
  assert.equal(fs.statSync(snapshot).mode & 0o777, 0o600);
  assert.equal(fs.statSync(sources.dir).mode & 0o777, 0o700);
  assert.equal(sources.put(bytes), word.source);
  assert.deepEqual(fs.readdirSync(sources.dir), [path.basename(snapshot)]);
  assert.throws(() => sources.read('../Original'), /missing or damaged/);
  const trainingSample = await readDocument(file, { project: false, sources });
  assert.equal(trainingSample.word, undefined);
  assert(!trainingSample.text.includes(note));
  fs.unlinkSync(file);
  const previews = await sources.images(word);
  assert.match(previews[word.objects[0].part], /^data:image\/png;base64,/);
  sources.prune({ projects: [{ files: [draft] }], drafts: [] });
  sources.prune({ projects: [], drafts: [draft, { word }] });
  sources.prune({ projects: [], drafts: [{ review: { originalWord: word } }] });
  assert.deepEqual(await sources.render(draft), bytes);
  sources.prune({ projects: [], drafts: [] });
  assert(!fs.existsSync(snapshot));
  assert.throws(() => sources.render(draft), /missing or damaged/);
});

test('Corrupt snapshots cannot overwrite saved work and a verified reimport repairs them', async (t) => {
  const ctx = sample(t),
    { home, file, sources, bytes } = ctx;
  const draft = { ...(await readDocument(file, ctx)), id: 'copy' };
  const snapshot = sources.filename(draft.word.source);
  const target = path.join(home, 'Saved.docx');
  const files = new DraftFiles(ctx.library);
  const output = () => sources.render(draft);
  await files.save(draft, 'docx', async () => target, output);
  fs.writeFileSync(snapshot, 'broken');
  draft.word.notes['7'] = 'Edited note';
  assert(files.info(draft).changed);
  await assert.rejects(files.save(draft, null, null, output), /missing or damaged/);
  assert.deepEqual(fs.readFileSync(target), bytes);
  assert.equal((await readDocument(file, ctx)).word.source, draft.word.source);
  await files.save(draft, null, null, output);
  assert.equal(readWord(fs.readFileSync(target), { preserve: true }).word.notes['7'], 'Edited note');
  assert.deepEqual(fs.readFileSync(file), bytes);
  fs.unlinkSync(snapshot);
  fs.symlinkSync(file, snapshot);
  assert.throws(() => sources.read(draft.word.source), /missing or damaged/);
  assert.throws(() => sources.put(bytes), /missing or damaged/);
});

test('Active Word content and ambiguous archive names fail before any snapshot is created', async (t) => {
  const ctx = sample(t);
  const parts = unzipSync(ctx.bytes);
  const manifest = Buffer.from(
    '<Types><Override ContentType="application/vnd.ms-word.document.macroEnabled.main+xml"/></Types>',
  );
  assert.throws(() => preflight(zipSync({ ...parts, '[Content_Types].xml': manifest })), /macro/);
  for (const name of [
    'word/vbaProject.bin',
    'word/embeddings/file.bin',
    'word/activeX/control.xml',
    '../outside',
    'word/Document.xml',
  ]) {
    const bad = zipSync({ ...parts, [name]: new Uint8Array([0]) });
    assert.throws(() => preflight(bad), /Word|macro/);
    fs.writeFileSync(ctx.file, bad);
    await assert.rejects(readDocument(ctx.file, ctx), /Word|macro/);
    assert(!fs.existsSync(ctx.sources.dir));
  }
});

test('Rewriting a sentence retains its footnote beside the surviving phrase and blocks a lost reference', async (t) => {
  const ctx = sample(t),
    draft = await readDocument(ctx.file, ctx);
  const start = body.indexOf('The first ferry'),
    end = body.indexOf('\n', start);
  assert(start > 0);
  const replace = (s) => body.slice(0, start) + s + body.slice(end);
  const text = replace('Just before sunrise, Nell checked the tide and waved us toward the ferry.');
  const word = remap(draft.word, body, text, [start, end]);
  assert.equal(word.objects[1].at, text.indexOf('tide') + 4);
  const formatting = style(draft.formatting, body, text, [start, end]);
  const saved = await ctx.sources.render({ word, formatting, text });
  const read = readWord(saved, { preserve: true });
  assert.equal(read.word.objects[1].at, text.indexOf('tide') + 4);
  assert.equal(read.word.notes['7'], note);
  assert.throws(() => remap(draft.word, body, replace('Nothing left'), [start, end]), /image or footnote/);
});

test('UTF-16 offsets follow new paragraphs without merging table cells, deleting references or reordering anchors', async (t) => {
  const ctx = sample(t),
    { word } = await readDocument(ctx.file, ctx);
  const prefix = '🪶 A field journal\n';
  const moved = remap(word, body, prefix + body, [0, 0]);
  assert.deepEqual(moved.map, [-1, ...word.map]);
  assert.equal(moved.objects[1].at, word.objects[1].at + prefix.length);
  validate(prefix + body, moved);
  assert.deepEqual(remap(moved, prefix + body, body, [0, prefix.length]), word);
  assert.throws(() => remap(word, body, body.replace('Landing\nDepart', 'LandingDepart')), /table cell/);
  assert.throws(() => remap(word, body, body.replace('\n\n', '\n')), /image and footnote/);
  assert.throws(() => validate(body, { ...word, objects: word.objects.slice().reverse() }), /Invalid Word/);
  assert.throws(() => validate(body, { ...word, map: word.map.map(() => -2) }), /Invalid Word/);
  assert.throws(() => validate(body, { ...word, source: '../outside' }), /Invalid Word/);
});

test('PDF file state includes footnote and image changes after restarting', async (t) => {
  const ctx = sample(t);
  const draft = { ...(await readDocument(ctx.file, ctx)), id: 'copy' };
  const files = new DraftFiles(ctx.library);
  await files.save(
    draft,
    'pdf',
    async () => path.join(ctx.home, 'copy.pdf'),
    async () => Buffer.from('%PDF-'),
  );
  const restarted = new DraftFiles(ctx.library);
  assert.equal(restarted.info(draft).changed, false);
  draft.word.notes['7'] = 'New note';
  assert.equal(restarted.info(draft).changed, true);
  draft.word.notes['7'] = note;
  draft.word.objects[0].width = 74;
  assert.equal(restarted.info(draft).changed, true);
});

test('Live Word list preview continues nested items, renumbers after insertions and clears changed bullets', () => {
  const { displayRows } = require('../ui/word-state.js');
  const row = (kind, level, label) => ({ list: { id: '3', kind, level, label } });
  const rows = [row('number', 0, '3.'), row('bullet', 1, '◦'), row('number', 0, '4.')];
  const displayed = displayRows({ rows, map: [0, -1, 1, -1, 2] }, [
    'number',
    'number',
    'bullet',
    'bullet',
    'number',
  ]);
  assert.deepEqual(
    displayed.map((r) => r.list.label),
    ['3.', '4.', '◦', '◦', '5.'],
  );
  assert.deepEqual(
    displayed.map((r) => r.list.level),
    [0, 0, 1, 1, 0],
  );
  assert.equal(displayRows({ rows, map: [0, 1, 2] }, ['number', 'p', 'number'])[1].list, null);
  assert.equal(displayRows({ rows, map: [1, 2] }, ['bullet', 'number'])[1].list.label, '3.');
  assert.equal(rows[2].list.label, '4.');
});
