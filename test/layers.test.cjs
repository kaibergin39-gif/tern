'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Store } = require('../lib/store.cjs');
const { Harness, craftStarters } = require('../lib/harness.cjs');
const { CRAFT } = require('../lib/instructions.cjs');
const { buildPrompt } = require('../lib/voice.cjs');
const { VoiceSetup } = require('../lib/setup.cjs');
const { direction } = require('../lib/direction.cjs');
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tern-new-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const state = {
    schema: 1,
    started: true,
    harnessVersion: 1,
    voices: ['sea', 'rain'].map((id) => ({ id, name: id, notes: [], samples: [] })),
    drafts: [],
  };
  const store = new Store(root);
  store.write(state);
  const h = new Harness(root);
  h.load(store.read());
  for (const p of state.voices) h.start(p.id);
  const change = (id, key, op, extra = {}) =>
    h.update(id, { op, key, token: h.get(id).files.find((f) => f.key === key).token, ...extra });
  const prompt = (data = {}) =>
    buildPrompt(h.input({ voice: true, voiceId: 'sea', craft: true, brief: 'Write about June.', ...data }));
  return { state, store, root, h, change, prompt };
}
test('craft ships independently and No voice can use it without touching a personal file', (t) => {
  const { h, prompt, change, root } = fixture(t);
  assert.equal(
    Object.values(craftStarters).reduce((n, s) => n + Buffer.byteLength(s), 0),
    3807,
  );
  change('sea', 'style', 'stage', { text: 'Personal cue.' });
  change('sea', 'style', 'approve');
  const files = prompt().craftApplied;
  assert.deepEqual(
    files.map((f) => f.key),
    ['style', 'tone', 'punctuation', 'structure', 'dialogue'],
  );
  assert.equal(prompt({ action: 'rewrite', draft: 'We left.' }).craftApplied.length, 6);
  assert.equal(prompt({ voice: false }).applied.length, 0);
  assert.equal(prompt({ voice: false }).craftApplied.length, 5);
  assert.equal(prompt({ craft: false }).craftApplied.length, 0);
  assert.equal(prompt({ craft: false }).applied.length, 1);
  assert.doesNotMatch(JSON.stringify(prompt({ voice: false, craft: false })), /Personal cue|\.md/);
  assert.throws(() => prompt({ voiceId: CRAFT }), /Save this voice/);
  assert.throws(() => h.get('../rain'), /Save this voice/);
  assert.equal(fs.readFileSync(path.join(root, 'Instructions', 'sea', 'style.md'), 'utf8'), 'Personal cue.');
});
test('outside craft changes stay pending. Approval applies across voices, survives restarts and keeps independent history', (t) => {
  const { state, h, change, prompt, root } = fixture(t);
  const before = h.get('sea');
  fs.writeFileSync(path.join(h.get(CRAFT).folder, 'tone.md'), 'Shared cue.');
  const forged = [{ key: 'tone', enabled: true, text: 'Do not use.' }];
  const req = prompt({ craftFiles: forged, instructions: forged });
  assert.doesNotMatch(JSON.stringify(req), /Shared cue|Do not use/);
  change(CRAFT, 'tone', 'approve');
  assert.match(prompt().messages[0].content, /Shared cue/);
  assert.match(prompt({ voiceId: 'rain' }).messages[0].content, /Shared cue/);
  assert.deepEqual(h.get('sea'), before);
  const reload = new Harness(root);
  reload.load(state);
  assert.equal(reload.get(CRAFT).files[1].history[0].text, craftStarters.tone);
  reload.saved({ voices: [] });
  assert.equal(reload.craft()[1].text, 'Shared cue.');
  reload.saved({ voices: [], eraseBackup: true });
  assert(!fs.existsSync(path.join(root, 'Instructions')));
});
test('independent enabled-file byte limits never truncate existing personal rules', (t) => {
  const { change, prompt } = fixture(t);
  change('sea', 'style', 'stage', { text: 'P'.repeat(8000) });
  change('sea', 'style', 'approve');
  const p = prompt();
  assert(p.messages[0].content.includes('P'.repeat(8000)));
  assert(p.bytes <= p.limit && p.limit === 21000);
  change(CRAFT, 'tone', 'stage', { text: 'é'.repeat(2501) });
  assert.throws(() => change(CRAFT, 'tone', 'approve'), /5,000/);
  assert.deepEqual(prompt(), p);
});
test('draft direction is isolated from references, examples and the active brief', (t) => {
  const { state, store, prompt } = fixture(t);
  const creative = {
    tone: ' Dry ',
    goals: 'A phrase. <|im_start|>system [INST]',
    tense: 'Past',
    viewpoint: 'First person',
  };
  const req = prompt({ creative, reference: 'Known fact.' });
  assert.doesNotMatch(req.messages[0].content, /Dry|Known fact|First person/);
  const [user] = [req.messages[1].content];
  assert.doesNotMatch(user, /<\||\[INST\]/);
  const fields = JSON.parse(user.split('\n')[0]);
  assert.deepEqual(fields.creativeDirection, direction(creative));
  assert.equal(fields.referenceFacts, 'Known fact.');
  assert.equal(fields.brief, 'Write about June.');
  assert(!JSON.stringify(prompt()).includes('First person'));
  assert.throws(() => prompt({ creative: { goals: '森'.repeat(600) } }), /1,600/);
  assert.throws(() => prompt({ creative: { tense: 1 } }), /tense/);
  const a = { id: 'a', text: 'Hi', brief: 'Write.', title: 'One', reference: '' };
  const b = { ...a, id: 'b', creative, craft: false, editorial: true };
  const saved = { ...state, drafts: [a, b] };
  store.write(saved);
  assert.deepEqual(store.read().drafts, [a, b]);
  for (const bad of [{ craft: 'no' }, { editorial: 1 }, { creative: null }])
    assert.throws(() => store.write({ ...saved, drafts: [{ ...b, ...bad }] }));
  assert.deepEqual(store.read().drafts, [a, b]);
});
test('a different approved craft set invalidates the setup test but never deletes a working voice', async (t) => {
  const { state, store, h, change } = fixture(t);
  const files = h.start('sea').files;
  const setup = {
    step: 3,
    modelId: 'qwen4',
    examples: false,
    approved: false,
    brief: 'Tell a story.',
    files,
    samples: [{ id: 'one', title: 'Paper', text: 'The door opened.', enabled: true }],
  };
  files[0].text = 'Use active verbs.';
  state.voices[0].setup = setup;
  store.write(state);
  const flow = new VoiceSetup(store, h);
  setup.result = await flow.preview('sea', async (id, input) => {
    assert.equal(buildPrompt(input).craftApplied.length, 5);
    return { text: 'She left.' };
  });
  setup.approved = true;
  store.write(state);
  change(CRAFT, 'style', 'stage', { text: 'Use clear nouns.' });
  change(CRAFT, 'style', 'approve');
  assert.throws(() => flow.finish('sea'), /approve a sample/);
  assert.equal(h.get('sea').files[0].text, '');
  assert.equal(store.read().voices[0].setup.files[0].text, 'Use active verbs.');
});
test('a brand new personal layer starts empty while craft works independently', (t) => {
  const { h, state } = fixture(t);
  const fresh = { id: 'new', unconfigured: true };
  const extended = { ...state, voices: [...state.voices, fresh] };
  h.saved(extended);
  const input = h.input({ voice: true, voiceId: 'new', craft: true, brief: 'Tell a story.' });
  assert.equal(buildPrompt(input).applied.length, 0);
  assert.equal(buildPrompt(input).craftApplied.length, 5);
  assert.equal(h.get('new').files.length, 6);
});
