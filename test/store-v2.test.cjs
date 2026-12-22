'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Store } = require('../lib/store.cjs');

const fresh = () => ({
  schema: 1,
  started: false,
  voices: [{ id: 'a', name: 'Fiction', samples: [], notes: [] }],
  drafts: [],
});
const original = 'A 🪴 on the sill.';
const v1 = () => ({
  ...fresh(),
  started: true,
  drafts: [{ id: 'draft', title: 'The pot', text: original, brief: '', reference: '' }],
});
const version2 = () => {
  const state = v1();
  const draft = state.drafts[0];
  const note = { id: 'first', start: 2, end: 4, quote: '🪴', body: 'Which plant?', resolved: false };
  draft.review = {
    original,
    originalComments: [note],
    start: 2,
    end: 4,
    action: 'rewrite',
    warning: 'Check the details.',
  };
  draft.text = 'A lemon tree on the sill.';
  draft.comments = [
    { ...note, end: 12, quote: 'lemon tree', resolved: true },
    { ...note, id: 'second', start: -1, end: -1, quote: 'today', body: 'Change the tense.' },
  ];
  return state;
};
function library(t, initial) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tern-migration-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = new Store(dir);
  const raw = JSON.stringify(initial, null, 2);
  if (initial) fs.writeFileSync(store.filename, raw, { mode: 0o644 });
  return { dir, store, raw, backup: path.join(dir, 'studio-v1.json') };
}

test('migrates only on first save, preserving exact private V1 bytes and a review across restart', (t) => {
  const { dir, store, backup, raw } = library(t, v1());
  assert.deepEqual(store.read(), v1());
  assert.equal(fs.existsSync(backup), false);
  store.write(version2());
  assert.equal(fs.readFileSync(backup, 'utf8'), raw);
  assert.equal(fs.statSync(backup).mode & 0o077, 0);
  assert.equal(fs.statSync(store.filename).mode & 0o077, 0);
  const reopened = new Store(dir);
  const state = reopened.read();
  assert.deepEqual(state, { ...version2(), editorVersion: 2 });
  state.drafts[0].review = null;
  reopened.write(state);
  assert.equal(fs.readFileSync(backup, 'utf8'), raw);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['studio-v1.json', 'studio.json']);
});

test('never overwrites a previous backup, even if a V1 user restored the original', (t) => {
  const { store, backup } = library(t, v1());
  fs.writeFileSync(backup, 'previous backup');
  store.write(version2());
  assert.equal(fs.readFileSync(backup, 'utf8'), 'previous backup');
  assert.equal(store.read().editorVersion, 2);
});

test('failed backup blocks migration without changing the last good library or leaving temp files', (t) => {
  const { dir, store, backup, raw } = library(t, v1());
  fs.mkdirSync(backup);
  assert.throws(() => store.write(version2()));
  assert.equal(fs.readFileSync(store.filename, 'utf8'), raw);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['studio-v1.json', 'studio.json']);
  fs.rmdirSync(backup);
  store.write(version2());
  assert.equal(fs.readFileSync(backup, 'utf8'), raw);
});

test('a fresh V2 library gets no backup, even after reopening it', (t) => {
  const { dir, store, backup } = library(t);
  store.write(fresh());
  new Store(dir).write(version2());
  assert.equal(fs.existsSync(backup), false);
});

test('only an explicit reset can clear a V1 backup and no new backup appears on restart', (t) => {
  const { dir, store, backup, raw } = library(t, v1());
  store.write(fresh());
  assert.equal(fs.readFileSync(backup, 'utf8'), raw);
  assert.throws(() => store.write({ ...v1(), eraseBackup: true }));
  assert.equal(fs.readFileSync(backup, 'utf8'), raw);
  store.write({ ...fresh(), eraseBackup: true });
  assert.equal(fs.existsSync(backup), false);
  assert.deepEqual(JSON.parse(fs.readFileSync(store.filename)), { ...fresh(), editorVersion: 2 });
  new Store(dir).write(version2());
  assert.equal(fs.existsSync(backup), false);
});

test('explicit reset on first use skips migration altogether', (t) => {
  const { store, backup } = library(t, v1());
  store.write({ ...fresh(), eraseBackup: true });
  assert.equal(fs.existsSync(backup), false);
  assert.deepEqual(store.read(), { ...fresh(), editorVersion: 2 });
});

test('rejects invalid current or original annotations before modifying either file', (t) => {
  const { store, backup, raw } = library(t, v1());
  for (const corrupt of [
    (d) => (d.comments = {}),
    (d) => d.comments.push(d.comments[0]),
    (d) => (d.comments[0].end = 12.5),
    (d) => (d.comments[0].quote = 'wrong passage'),
    (d) => (d.comments[0].body = 'x'.repeat(2001)),
    (d) => (d.comments[1].quote = 'x'.repeat(400001)),
    (d) => (d.comments[0].resolved = 'true'),
    (d) => (d.comments[0].id = '"'),
    (d) => (d.comments[1].end = 3),
    (d) => (d.comments[1].quote = ''),
    (d) => (d.review.original = 'x'.repeat(400001)),
    (d) => (d.review.originalComments[0].end = 3),
    (d) => (d.review.end = original.length + 1),
    (d) => (d.review.start = -1),
    (d) => (d.review.start = 10),
    (d) => (d.review.action = 'unexpected'),
    (d) => (d.review.warning = false),
  ]) {
    const state = version2();
    corrupt(state.drafts[0]);
    assert.throws(() => store.write(state), String(corrupt));
  }
  assert.equal(fs.existsSync(backup), false);
  assert.equal(fs.readFileSync(store.filename, 'utf8'), raw);
});

test('reviews have a separate character budget and support insertion at end', (t) => {
  const { store } = library(t);
  const state = fresh();
  const text = 'a'.repeat(400000);
  const draft = {
    ...v1().drafts[0],
    text,
    review: { action: 'continue', original: text, start: text.length, end: text.length },
  };
  state.drafts = Array.from({ length: 20 }, (_, i) => ({ ...draft, id: 'd' + i }));
  store.write(state);
  state.drafts.push({ ...draft, id: 'last', text: '' });
  assert.throws(() => store.write(state), /Review storage limit/);
});
