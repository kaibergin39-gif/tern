'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Harness, starters } = require('../lib/harness.cjs');
const { buildPrompt } = require('../lib/voice.cjs');

function fixture(t, state) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tern-harness-'));
  t.after(() => fs.rmSync(root, { force: true, recursive: true }));
  const open = () => {
    const harness = new Harness(root);
    harness.load(state);
    return harness;
  };
  return { root, open, harness: open() };
}
const request = (harness, voiceId, fields = {}) =>
  harness.input({ voice: true, voiceId, brief: 'Describe a canal.', ...fields });
const style = (data) => data.files.find((f) => f.key === 'style');
const change = (harness, id, op, extra = {}) => {
  const { key, token } = style(harness.get(id));
  return style(harness.update(id, { key, token, op, ...extra }));
};

test('V2 migration groups enabled notes once and never reinstates replaced instructions on restart', (t) => {
  const notes = [
    { id: 'person', text: 'Write in first person.' },
    { id: 'contractions', text: 'Use contractions.', enabled: true },
    { id: 'punctuation', text: 'No ellipses.' },
    { id: 'paragraphs', text: 'Leave room between scenes.' },
    { id: 'openings', text: 'Begin mid-action.' },
    { id: 'custom-1', text: '  Mention the weather.  ' },
    { id: 'rhythm', text: 'Skip this.', enabled: false },
    { id: 'custom-2', text: '   ' },
  ];
  const { harness, open } = fixture(t, { voices: [{ id: 'essays', notes }] });
  const files = request(harness, 'essays').instructions;
  assert.deepEqual(Object.fromEntries(files.map((file) => [file.key, file.text])), {
    style: '- Mention the weather.\n',
    tone: '- Write in first person.\n- Use contractions.\n',
    punctuation: '- No ellipses.\n',
    structure: '- Leave room between scenes.\n- Begin mid-action.\n',
    dialogue: '',
    editing: '',
  });
  change(harness, 'essays', 'stage', { text: 'Start with sunlight.' });
  change(harness, 'essays', 'approve');
  // Simulate reopening the old studio before the first V2.1 library save.
  const reopened = open();
  assert.equal(style(reopened.get('essays')).version, 2);
  const system = buildPrompt(request(reopened, 'essays')).messages[0].content;
  assert.doesNotMatch(system, /Mention the weather|Skip this/);
  assert.equal(system.split('Start with sunlight.').length, 2);
  assert.equal(system.split('Use contractions.').length, 2);
});

test('new voices start with packaged files and approvals remain scoped to one saved voice', (t) => {
  const { harness } = fixture(t, null);
  const voices = [{ id: 'essays' }, { id: 'stories' }];
  assert.throws(() => request(harness, 'essays'), /Save this voice/);
  harness.saved({ voices });
  const before = request(harness, 'essays');
  assert.deepEqual(Object.fromEntries(before.instructions.map((f) => [f.key, f.text])), starters);
  change(harness, 'essays', 'stage', { text: 'Prefer seaside imagery.' });
  assert.deepEqual(request(harness, 'essays'), before);
  change(harness, 'essays', 'approve');
  const after = request(harness, 'essays');
  assert.deepEqual(
    after.instructions.find((f) => f.key === 'style'),
    {
      key: 'style',
      text: 'Prefer seaside imagery.',
      enabled: true,
      version: 2,
    },
  );
  assert.deepEqual(request(harness, 'stories'), before);
});

test('preview and generation use the approved snapshot even with outside changes and renderer rules', (t) => {
  const { harness } = fixture(t, { harnessVersion: 1, voices: [{ id: 'essays' }] });
  const file = path.join(harness.get('essays').folder, 'style.md');
  fs.writeFileSync(file, 'Outside change.');
  for (const preview of [true, false]) {
    const input = request(harness, 'essays', {
      preview,
      notes: [{ text: 'Legacy change.' }],
      instructions: [{ key: 'style', enabled: true, text: 'Renderer change.' }],
    });
    assert.equal('notes' in input, false);
    assert.equal('voiceId' in input, false);
    assert.doesNotMatch(JSON.stringify(input), /Outside change|Legacy change|Renderer change/);
    assert.ok(buildPrompt(input).messages[0].content.includes(starters.style));
  }
  assert.equal(style(harness.get('essays')).pending.text, 'Outside change.');
  change(harness, 'essays', 'reject');
  assert.equal(fs.readFileSync(file, 'utf8'), starters.style);
  assert.equal(style(harness.get('essays')).pending, null);
});

test('No voice skips lookup, instructions, old notes and writing samples', (t) => {
  const { harness, root } = fixture(t, null);
  const input = request(harness, 'unknown', {
    voice: false,
    notes: [{ text: 'Old notes.' }],
    samples: [{ title: 'Personal', text: 'Personal sample.' }],
    instructions: [{ key: 'style', text: 'Personal rules.' }],
  });
  assert.deepEqual(input.instructions, []);
  const result = buildPrompt(input);
  assert.deepEqual(result.applied, []);
  assert.deepEqual(result.sources, []);
  assert.doesNotMatch(JSON.stringify(result), /Old notes|Personal/);
  assert.deepEqual(fs.readdirSync(root), []);
});

test('saving a voice deletion removes its files and pending state, then full erase clears all voices', (t) => {
  const voices = [{ id: 'essays' }, { id: 'stories' }];
  const { harness, root } = fixture(t, { harnessVersion: 1, voices });
  const essays = harness.get('essays');
  const stories = harness.get('stories');
  const pending = change(harness, 'essays', 'stage', { text: 'Private proposal.' });
  harness.saved({ voices: [voices[1]] });
  assert.equal(fs.existsSync(essays.folder), false);
  assert.equal(fs.existsSync(path.join(root, 'Instructions', '.tern-essays.json')), false);
  assert.throws(() => request(harness, 'essays'), /Save this voice/);
  assert.throws(() => harness.update('essays', { ...pending, op: 'approve' }), /Save this voice/);
  assert.deepEqual(harness.get('stories'), stories);
  harness.saved({ voices: [], eraseBackup: true });
  assert.deepEqual(fs.readdirSync(root), []);
  assert.throws(() => request(harness, 'stories'), /Save this voice/);
});
