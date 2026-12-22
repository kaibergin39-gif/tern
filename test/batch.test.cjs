'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Harness } = require('../lib/harness.cjs');
const { buildPrompt } = require('../lib/voice.cjs');

const id = 'essays';
const instructions = (harness) => harness.input({ voice: true, voiceId: id }).instructions;
const edits = (snapshot) =>
  snapshot.files.map(({ key, token }) => ({
    key,
    token,
    enabled: true,
    text: '# ' + key + '\n- Use ' + key + ' deliberately.\n',
  }));
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tern-batch-'));
  t.after(() => fs.rmSync(root, { force: true, recursive: true }));
  const open = () => {
    const harness = new Harness(root);
    harness.load({ harnessVersion: 1, voices: [{ id }, { id: 'work' }] });
    return harness;
  };
  const harness = open();
  const original = harness.start(id);
  const filename = (key) => path.join(original.folder, key + '.md');
  const files = edits(original);
  return { harness, original, files, filename, open };
}

test('setup starts with an empty seed and preview cannot activate proposed instructions', (t) => {
  const { harness, original, files, filename, open } = fixture(t);
  const active = instructions(harness);
  assert.equal(active.length, 6);
  assert.ok(active.every((f) => f.text === '' && f.enabled));
  const other = harness.get('work');
  assert.deepEqual(harness.start('work'), other);
  assert.ok(other.files.every((f) => f.text));
  for (const method of ['start', 'candidate', 'publish'])
    assert.throws(() => harness[method]('unknown', files), /Save this voice/);
  const preview = harness.candidate(
    id,
    [...files].reverse().map((f) => ({ ...f, version: 400, source: 'test' })),
  );
  assert.deepEqual(
    preview,
    files.map(({ key, text, enabled }) => ({ key, text, enabled, version: 2 })),
  );
  assert.deepEqual(instructions(open()), active);
  const input = harness.input({ voice: true, voiceId: id, instructions: preview, brief: 'Write a poem.' });
  assert.deepEqual(buildPrompt(input).applied, []);
  assert.deepEqual(harness.get(id), original);
  for (const f of files) assert.equal(fs.readFileSync(filename(f.key), 'utf8'), '');
});

test('one commit publishes all reviewed files, records prior revisions and retains unchanged versions', (t) => {
  const { harness, original, files, filename, open } = fixture(t);
  const preview = harness.candidate(id, files);
  const observer = t.mock.method(harness.instructions, 'commit');
  const result = harness.publish(id, files);
  assert.equal(observer.mock.callCount(), 1);
  assert.deepEqual(instructions(open()), preview);
  assert.deepEqual(result, open().start(id));
  assert.deepEqual(
    harness.get('work').files.map((f) => f.version),
    [1, 1, 1, 1, 1, 1],
  );
  for (const [i, f] of result.files.entries()) {
    assert.equal(f.text, files[i].text);
    assert.equal(f.version, 2);
    assert.equal(f.pending, null);
    assert.notEqual(f.token, files[i].token);
    assert.deepEqual(f.history, [{ text: '', version: 1, enabled: true, at: original.files[i].at }]);
    assert.equal(fs.readFileSync(filename(f.key), 'utf8'), f.text);
  }
  assert.throws(() => harness.publish(id, files), /changed during setup/);
  const next = edits(result);
  next[1].enabled = false;
  const accepted = harness.publish(id, next);
  assert.equal(accepted.files[1].version, 3);
  assert.equal(accepted.files[1].enabled, false);
  assert.deepEqual(accepted.files[0], result.files[0]);
  for (let n = 0; n < 12; n++) {
    const draft = edits(harness.get(id));
    draft[0].text = 'Style ' + n;
    harness.publish(id, draft);
  }
  assert.deepEqual(
    harness.get(id).files[0].history.map((f) => f.version),
    [13, 12, 11, 10, 9, 8, 7, 6, 5, 4],
  );
});

test('preview and publish share validation of all six files, tokens, flags, text encoding and byte limits', (t) => {
  const { harness, original, files, filename } = fixture(t);
  const swapLast = (patch) => [...files.slice(0, -1), { ...files.at(-1), ...patch }];
  const other = harness.start('work');
  for (const [bad, message] of [
    [null, /six/],
    [files.slice(1), /six/],
    [new Array(6), /six/],
    [swapLast({ key: 'style' }), /six/],
    [swapLast({ key: '../other' }), /six/],
    [swapLast({ enabled: 1 }), /six/],
    [swapLast({ token: other.files.at(-1).token }), /changed during setup/],
    [swapLast({ text: 'a\0b' }), /UTF-8/],
    [swapLast({ text: '\ud800' }), /UTF-8/],
    [swapLast({ text: 2 }), /UTF-8/],
    [swapLast({ text: '🌊'.repeat(3001), enabled: false }), /12,000/],
    [swapLast({ text: '🌊'.repeat(2000) }), /8,000/],
  ]) {
    for (const method of ['candidate', 'publish']) assert.throws(() => harness[method](id, bad), message);
  }
  assert.deepEqual(harness.get(id), original);
  for (const f of files) assert.equal(fs.readFileSync(filename(f.key), 'utf8'), '');
  const max = files.map((f, i) => ({ ...f, text: '🌊'.repeat(i ? 320 : 400) }));
  const first = harness.publish(id, max);
  const moved = edits(first).map((f, i) => ({
    ...f,
    text: '🌊'.repeat(i === 0 ? 2000 : 3000),
    enabled: i === 0,
  }));
  const second = harness.publish(id, moved);
  assert.equal(second.files[0].text, moved[0].text);
  assert.equal(second.files[1].enabled, false);
  assert.equal(second.files[1].text, moved[1].text);
});

test('a pending proposal on any file blocks even a new setup preview with current tokens', (t) => {
  const { harness, files, filename } = fixture(t);
  const pending = harness.update(id, { ...files[4], op: 'stage', text: 'From the draft editor.' });
  for (const method of ['candidate', 'publish']) {
    assert.throws(() => harness[method](id, files), /pending change to dialogue.md/);
    assert.throws(() => harness[method](id, edits(pending)), /pending change to dialogue.md/);
  }
  assert.deepEqual(harness.get(id), pending);
  const next = harness.update(id, { key: 'dialogue', op: 'reject', token: pending.files[4].token });
  assert.throws(() => harness.publish(id, files), /dialogue.md changed/);
  assert.doesNotThrow(() => harness.candidate(id, edits(next)));
  fs.writeFileSync(filename('editing'), 'Outside revision');
  assert.throws(() => harness.publish(id, edits(next)), /pending change to editing.md/);
  const current = harness.get(id);
  assert.equal(current.files[5].pending.text, 'Outside revision');
  assert.ok(instructions(harness).every((f) => !f.text));
  assert.equal(fs.readFileSync(filename('editing'), 'utf8'), 'Outside revision');
});

for (const failing of ['structure.md', '.json']) {
  test('a failed ' + failing + ' publish restores the earlier set and leaves no partial approval', (t) => {
    const { harness, files, filename, open } = fixture(t);
    const original = harness.publish(id, files);
    const draft = edits(original).map((f) => ({ ...f, text: f.text + '- Use plain language.' }));
    const rename = fs.renameSync;
    const mock = t.mock.method(fs, 'renameSync', function (source, dest) {
      if (dest.endsWith(failing)) throw Error('Full disk');
      rename(source, dest);
    });
    assert.throws(() => harness.publish(id, draft), /Full disk/);
    mock.mock.restore();
    for (const f of files) assert.equal(fs.readFileSync(filename(f.key), 'utf8'), f.text);
    assert.deepEqual(open().get(id), original);
    assert.equal(fs.readdirSync(original.folder).length, 6);
  });
}

test('an outside edit during publication survives rollback while the original set stays active', (t) => {
  const { harness, files, filename, open } = fixture(t);
  const rename = fs.renameSync;
  const mock = t.mock.method(fs, 'renameSync', function (source, dest) {
    rename(source, dest);
    if (dest === filename('editing')) fs.writeFileSync(filename('style'), 'Newer disk text');
  });
  assert.throws(() => harness.publish(id, files), /changed/);
  mock.mock.restore();
  assert.equal(fs.readFileSync(filename('style'), 'utf8'), 'Newer disk text');
  const current = open().get(id);
  assert.ok(current.files.every((f) => f.version === 1 && f.text === ''));
  assert.equal(current.files[0].pending.external, true);
  assert.equal(current.files[0].pending.text, 'Newer disk text');
  for (const f of current.files.slice(1)) assert.equal(f.pending, null);
});
