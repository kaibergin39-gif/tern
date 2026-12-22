'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { InstructionStore } = require('../lib/instructions.cjs');
const headings = ['style', 'tone', 'punctuation', 'structure', 'dialogue', 'editing'];
const seed = { style: '# Style\n\n- Avoid clichés.\n', tone: '- Be specific.\n' };
const entry = (state, key = 'style') => state.files.find((f) => f.key === key);
function fixture(t, initial = seed) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tern-instructions-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const store = new InstructionStore(root);
  const { folder } = store.get('essays', initial);
  const markdown = path.join(folder, 'style.md');
  const get = (key = 'style') => entry(store.get('essays'), key);
  const change = (op, data = {}, f = get()) =>
    entry(store.change('essays', { op, token: f.token, key: f.key, ...data }), f.key);
  return { store, root, folder, markdown, get, change };
}

test('creates six private UTF-8 files once, with separate approval state per voice', (t) => {
  const { store, root, folder, get } = fixture(t);
  assert.deepEqual(
    store.get('essays').files.map((f) => f.key),
    headings,
  );
  assert.deepEqual(fs.readdirSync(folder).sort(), headings.map((key) => key + '.md').sort());
  assert.equal(folder, path.join(root, 'Instructions', 'essays'));
  assert.equal(fs.statSync(folder).mode & 0o777, 0o700);
  for (const key of headings) {
    const file = path.join(folder, key + '.md');
    assert.equal(fs.readFileSync(file, 'utf8'), seed[key] ?? '');
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    const f = get(key);
    assert.deepEqual(
      [f.text, f.version, f.enabled, f.pending, f.history],
      [seed[key] ?? '', 1, true, null, []],
    );
  }
  const old = get();
  assert.throws(() => store.get('work'), /No instructions yet/);
  const work = entry(store.get('work', { style: '- Address the customer directly.' }));
  assert.notEqual(work.token, old.token);
  assert.notEqual(work.text, old.text);
  assert.deepEqual(entry(store.get('essays', { style: '- Replace me.' })), old);
  assert.throws(
    () => store.change('work', { op: 'stage', key: 'style', text: 'Surprise', token: old.token }),
    /changed/,
  );
});

test('manual proposals stay private across restarts, then approve only the reviewed text', (t) => {
  const { root, store, markdown, get, change } = fixture(t);
  const original = get();
  const data = {
    text: '# Style\n\n- Include one sensory detail.\n',
    enabled: false,
    source: 'Editor',
    reason: 'Your note',
  };
  const proposal = change('stage', data);
  assert.equal(proposal.text, seed.style);
  assert.equal(proposal.enabled, true);
  assert.equal(proposal.version, original.version);
  assert.deepEqual(proposal.pending, data);
  assert.notEqual(proposal.token, original.token);
  assert.equal(fs.readFileSync(markdown, 'utf8'), seed.style);
  assert.deepEqual(entry(new InstructionStore(root).get('essays')), proposal);
  assert.throws(() => change('approve', {}, original), /changed/);
  assert.throws(() => change('reject', {}, original), /changed/);
  // Renderer fields on approve cannot smuggle a new proposal past the reviewed token.
  const approved = change('approve', { text: 'Unreviewed replacement', enabled: true }, proposal);
  assert.equal(approved.text, data.text);
  assert.equal(approved.enabled, false);
  assert.equal(approved.version, 2);
  assert.equal(approved.pending, null);
  assert.deepEqual(approved.history, [{ text: seed.style, version: 1, enabled: true, at: original.at }]);
  assert.equal(fs.readFileSync(markdown, 'utf8'), data.text);
  assert.throws(() => change('approve', {}, proposal), /changed/);
  assert.throws(() => change('approve'), /no pending/);
  assert.deepEqual(entry(store.get('essays')), approved);
});

test('stale requests fail, proposals from another file do not invalidate this one, history is bounded', (t) => {
  const { store, get, change } = fixture(t);
  const first = change('stage', { enabled: false });
  assert.equal(first.pending.text, seed.style);
  const replacement = change('stage', { text: 'Update before approval' });
  assert.equal(replacement.pending.enabled, false);
  assert.throws(() => change('approve', {}, first), /changed/);
  assert.equal(change('reject').pending, null);
  const tone = get('tone');
  for (let i = 0; i < 13; i++) {
    change('stage', { text: '- Style ' + i });
    change('approve');
  }
  assert.equal(get().version, 14);
  assert.deepEqual(
    get().history.map((f) => f.version),
    [13, 12, 11, 10, 9, 8, 7, 6, 5, 4],
  );
  assert.equal(get().history[0].text, '- Style 11');
  assert.equal(get().history.at(-1).text, '- Style 2');
  const old = get().history.at(-1);
  change('stage', old);
  assert.equal(get().text, '- Style 12');
  assert.equal(change('approve').text, old.text);
  assert.equal(get().version, 15);
  assert.equal(change('stage', { text: 'Gentle and informal.' }, tone).pending.text, 'Gentle and informal.');
  assert.equal(entry(store.get('essays')).version, 15);
});

test('outside edits require review, and a concurrent app edit is returned for separate approval', (t) => {
  const { get, change, markdown, root } = fixture(t);
  const staged = change('stage', { text: 'From the writing editor' });
  const outside = '# Style\r\n\r\n- Use concrete examples. 🏡\r\n';
  fs.writeFileSync(markdown, outside);
  assert.throws(() => change('approve', {}, staged), /changed/);
  const conflict = get();
  assert.equal(conflict.text, seed.style);
  assert.equal(conflict.pending.text, outside);
  assert.equal(conflict.pending.hasQueuedChange, true);
  assert.equal(conflict.pending.source, 'External edit');
  assert.deepEqual(entry(new InstructionStore(root).get('essays')), conflict);
  const accepted = change('approve');
  assert.equal(accepted.text, outside);
  assert.equal(accepted.pending.text, staged.pending.text);
  assert.equal(accepted.version, 2);
  assert.equal(change('reject').pending, null);
  assert.equal(fs.readFileSync(markdown, 'utf8'), outside);
  fs.writeFileSync(markdown, '- New external edit');
  const one = get();
  fs.writeFileSync(markdown, '- Another edit');
  assert.throws(() => change('approve', {}, one), /changed/);
  assert.equal(get().pending.text, '- Another edit');
  assert.equal(change('reject').text, outside);
  assert.equal(fs.readFileSync(markdown, 'utf8'), outside);
  assert.equal(get().history.length, 1);
});

test('reverting an external file before review restores an earlier in-app proposal', (t) => {
  const { get, change, markdown } = fixture(t);
  change('stage', { text: 'Private draft' });
  fs.writeFileSync(markdown, 'External draft');
  assert.equal(get().pending.text, 'External draft');
  fs.writeFileSync(markdown, seed.style);
  assert.equal(get().pending.text, 'Private draft');
  assert.equal(change('approve').text, 'Private draft');
  assert.equal(get().history.length, 1);
  fs.unlinkSync(markdown);
  assert.equal(get().pending, null);
  assert.equal(fs.readFileSync(markdown, 'utf8'), 'Private draft');
});

test('limits count UTF-8 bytes and never truncate pending text or silently disable files', (t) => {
  const { get, change, markdown } = fixture(t, { tone: 'é'.repeat(100) });
  const full = '🌊'.repeat(1950);
  change('stage', { text: full });
  assert.equal(change('approve').text, full);
  change('stage', { text: full + 'x' });
  assert.throws(() => change('approve'), /8,000/);
  assert.equal(get().pending.text, full + 'x');
  assert.equal(fs.readFileSync(markdown, 'utf8'), full);
  assert.throws(() => change('stage', { text: 'é'.repeat(6001) }), /12,000/);
  assert.equal(get().pending.text, full + 'x');
  const lengthy = '🌊'.repeat(3000);
  change('stage', { text: lengthy, enabled: false });
  assert.equal(change('approve').text, lengthy);
  assert.equal(get().enabled, false);
  assert.throws(() => change('stage', { text: '\uD800' }), /UTF-8/);
  assert.throws(() => change('stage', { text: 'a\0b' }), /UTF-8/);
  assert.throws(() => change('stage', { enabled: 'no' }), /Check the proposed/);
  fs.writeFileSync(markdown, Buffer.from([0xc0, 0xc0]));
  assert.throws(() => get(), /UTF-8/);
  fs.writeFileSync(markdown, 'x'.repeat(12001));
  assert.throws(() => get(), /12,000/);
  assert.equal(fs.statSync(markdown).size, 12001);
});

test('an oversized migrated set can be brought below budget in stages', (t) => {
  const { change, get } = fixture(t, {
    style: 'A'.repeat(5000),
    tone: 'B'.repeat(5000),
    editing: 'C'.repeat(5000),
  });
  for (const key of ['tone', 'editing']) {
    change('stage', { enabled: false }, get(key));
    assert.equal(change('approve', {}, get(key)).enabled, false);
  }
  change('stage', { text: 'D'.repeat(7900) });
  assert.equal(change('approve').version, 2);
});

test('rejects unknown keys, unsafe paths and symbolic or hard links', (t) => {
  const { store, root, change, markdown, folder } = fixture(t);
  for (const id of ['', '.', '..', '../voices', 'a/b', 'a.b', 'abc\0', 'A', 'a'.repeat(65), false, []]) {
    assert.throws(() => store.get(id, seed), /Unknown/);
    assert.throws(() => store.erase(id), /Unknown/);
  }
  assert.throws(() => change('stage', { key: '../secret', text: 'outside' }), /Choose/);
  assert.throws(() => change('promote'), /Choose/);
  const target = path.join(root, 'target');
  fs.writeFileSync(target, 'untouched');
  fs.unlinkSync(markdown);
  fs.symlinkSync(target, markdown);
  assert.throws(() => store.get('essays'), /links/);
  fs.unlinkSync(markdown);
  fs.linkSync(target, markdown);
  assert.throws(() => store.get('essays'), /links/);
  fs.unlinkSync(markdown);
  fs.symlinkSync(root, path.join(path.dirname(folder), 'work'));
  assert.throws(() => store.get('work', seed), /links/);
  assert.throws(() => store.erase('work'), /links/);
  assert.equal(fs.readFileSync(target, 'utf8'), 'untouched');
});

test('externally supplied files at first use start as pending, never as the approved baseline', (t) => {
  const { store, folder } = fixture(t);
  const working = path.join(path.dirname(folder), 'work');
  fs.mkdirSync(working);
  fs.writeFileSync(path.join(working, 'style.md'), 'Unreviewed');
  const work = entry(store.get('work', seed));
  assert.equal(work.text, seed.style);
  assert.equal(work.pending.text, 'Unreviewed');
  assert.equal(work.pending.source, 'External edit');
});

test('an interrupted approval cannot activate a new instruction before the approval record commits', (t) => {
  const { get, change, markdown, root } = fixture(t);
  const proposal = change('stage', { text: 'My revision', enabled: false });
  const rename = fs.renameSync;
  const mock = t.mock.method(fs, 'renameSync', function (source, dest) {
    if (dest.endsWith('.json')) throw Error('Simulated full disk');
    rename(source, dest);
  });
  assert.throws(() => change('approve', {}, proposal), /full disk/);
  mock.mock.restore();
  assert.equal(fs.readFileSync(markdown, 'utf8'), 'My revision');
  const restarted = entry(new InstructionStore(root).get('essays'));
  assert.equal(restarted.text, seed.style);
  assert.equal(restarted.pending.text, 'My revision');
  assert.equal(restarted.pending.enabled, false);
  assert.equal(get().version, 1);
  assert.equal(change('approve').version, 2);
  assert.equal(get().pending, null);
});

test('voice removal and full erase remove managed files, revisions and proposals only', (t) => {
  const { store, folder, change, root } = fixture(t);
  const work = store.get('work', seed);
  change('stage', { text: 'A private tag' });
  change('approve');
  change('stage', { text: 'A second private tag' });
  const other = path.join(folder, 'unrelated.md');
  fs.writeFileSync(other, 'keep me');
  store.erase('essays');
  assert.deepEqual(fs.readdirSync(folder), ['unrelated.md']);
  assert.throws(() => store.get('essays'), /No instructions/);
  assert.deepEqual(store.get('work'), work);
  store.erase('essays');
  store.eraseAll();
  store.eraseAll();
  assert.equal(fs.readFileSync(other, 'utf8'), 'keep me');
  assert.deepEqual(fs.readdirSync(path.join(root, 'Instructions')), ['essays']);
});

test('interrupted initialisation reuses the saved seed and does not erase unrelated files', (t) => {
  const { root, store } = fixture(t);
  const rename = fs.renameSync;
  const mock = t.mock.method(fs, 'renameSync', function (source, dest) {
    if (dest.endsWith('punctuation.md')) throw Error('Interrupt initial setup');
    rename(source, dest);
  });
  const first = { ...seed, dialogue: 'First version.' };
  assert.throws(() => store.get('work', first), /Interrupt initial setup/);
  mock.mock.restore();
  const recovered = store.get('work', { dialogue: 'Second version.' });
  assert.equal(entry(recovered, 'dialogue').text, first.dialogue);
  assert.equal(fs.readFileSync(path.join(recovered.folder, 'dialogue.md'), 'utf8'), first.dialogue);
  const unrelated = path.join(root, 'Instructions', '.notes.json');
  fs.writeFileSync(unrelated, '{}');
  store.eraseAll();
  assert.deepEqual(fs.readdirSync(path.dirname(unrelated)), ['.notes.json']);
});

test('missing approval data cannot turn a changed .md into an approved file', (t) => {
  const { folder, store, markdown } = fixture(t);
  const root = path.dirname(folder);
  const ledger = path.join(
    root,
    fs.readdirSync(root).find((name) => name.endsWith('.json')),
  );
  fs.writeFileSync(markdown, 'External text');
  fs.writeFileSync(ledger, '{}');
  assert.throws(() => store.get('essays', seed), /damaged/);
  fs.unlinkSync(ledger);
  assert.throws(() => store.get('essays'), /No instructions/);
  const recovered = entry(store.get('essays', seed));
  assert.equal(recovered.text, seed.style);
  assert.equal(recovered.pending.text, 'External text');
});
