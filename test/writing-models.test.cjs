'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Training } = require('../lib/training.cjs');
const { seal, sourceState } = require('../lib/adapters.cjs');
const { Harness } = require('../lib/harness.cjs');
const { buildPrompt } = require('../lib/voice.cjs');

const sample = (text, i) => ({ id: 's' + i, title: 'Source ' + i, text, enabled: true });
function fixture(t) {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'tern-model-test-'));
  t.after(() => fs.rmSync(data, { force: true, recursive: true }));
  const profile = {
    id: 'prose',
    modelId: 'qwen4',
    notes: [],
    samples: [sample('An example of the selected style, with its own metre and its particular phrasing.', 0)],
  };
  const corpus = {
    id: 'lessons',
    trainingOnly: true,
    modelId: 'small',
    notes: [],
    samples: [
      'Training canary. A long line of trees divided the village and the old road.',
      'People rarely stopped to speak to one another at the edge of the station.',
      'Inside the pot lay a coin, a wooden button and a feather the colour of tea.',
      'The woman at the counter had been here since the first day of December.',
    ].map(sample),
  };
  const draft = {
    id: 'page',
    projectId: 'book',
    voice: profile.id,
    text: 'A green bottle stands here.',
    brief: 'Write the next scene.',
    reference: 'A red window.',
    direction: 'Change the tense.',
    craft: false,
    editorial: false,
    modelId: 'small',
  };
  const state = {
    active: draft.id,
    project: draft.projectId,
    drafts: [draft],
    voice: profile.id,
    voices: [profile, corpus],
    modelId: 'small',
    harnessVersion: 1,
  };
  const input = {
    draftId: draft.id,
    draft: draft.text,
    voice: true,
    voiceId: profile.id,
    action: 'draft',
    samples: corpus.samples,
    reference: 'Wrong reference.',
    modelId: 'qwen4',
  };
  const harness = new Harness(data);
  harness.load(state);
  const calls = [];
  function weights(folder) {
    fs.writeFileSync(path.join(folder, 'adapter_config.json'), '{}');
    fs.writeFileSync(path.join(folder, 'adapters.safetensors'), 'fixture');
  }
  const training = new Training({
    store: { read: () => state },
    data,
    harness,
    notify() {},
    release() {},
    probe: async () => '',
    getPack: async (_, modelId) => ({ modelId, revision: 'r' }),
    worker: async (_, pack, mode, job) => {
      calls.push({ pack, mode, job });
      if (mode === 'train') {
        weights(job.adapter);
        return { done: true };
      }
      if (job.batch) return { texts: job.batch.map(() => 'Comparison scene.') };
      return { text: 'Fresh prose.' };
    },
  });
  const register = async (owner, name, active = true) => {
    const dir = training.storage.stage();
    weights(dir);
    training.storage.save(
      owner,
      {
        works: sourceState(owner, [owner.samples[0].id]),
        digest: await seal(dir),
        modelId: 'qwen17',
        revision: 'r',
        count: 3,
        wins: 2,
      },
      name,
      active,
    );
    return training.storage.index(owner).versions[0].id;
  };
  return { state, draft, profile, corpus, training, input, register, calls };
}

test('Each draft picks its own base even with a legacy active model on the instruction profile', async (t) => {
  const { training, profile, draft, input, register } = fixture(t);
  const previous = await register(profile, 'Existing');
  assert.equal(training.route({ voice: true, voiceId: profile.id }).item.id, previous);
  const { modelId, item, request } = training.route(input);
  assert.equal(modelId, 'small');
  assert.equal(item, undefined);
  assert.equal(request.reference, draft.reference);
  assert.equal(request.craft, false);
  assert.equal(request.editorial, false);
  assert.deepEqual(request.samples, profile.samples);
  draft.modelId = 'qwen4';
  profile.examples = false;
  assert.equal(training.route(input).modelId, 'qwen4');
  assert.deepEqual(training.route(input).request.samples, []);
});

test('Instruction comparisons keep the same base with and without a personal voice', async (t) => {
  const { training, profile, register } = fixture(t);
  await register(profile, 'Existing');
  for (const voice of [true, false]) {
    const input = { preview: true, voice, voiceId: voice ? profile.id : undefined };
    const plan = training.route(input);
    assert.equal(plan.modelId, 'qwen4');
    assert.equal(plan.item, undefined);
    assert.equal(training.route({ ...input, previewModelId: 'small' }).modelId, 'small');
    assert.throws(() => training.route({ ...input, previewModelId: 'unknown' }), /supported/);
  }
});

test('A saved version can run independently of the instruction set or without one', async (t) => {
  const { training, draft, profile, corpus, input, register, calls } = fixture(t);
  await register(profile, 'Existing');
  await register(corpus, 'Other');
  draft.adapterVoiceId = corpus.id;
  draft.adapterId = await register(corpus, 'Trial', false);
  draft.modelId = 'qwen4';
  const { owner, item, request } = training.route(input);
  assert.equal(item.id, draft.adapterId);
  assert.equal(owner.id, corpus.id);
  assert.deepEqual(request.samples, profile.samples);
  const result = await training.write(owner, item, request);
  assert.equal(result.text, 'Fresh prose.');
  assert.equal(calls[0].pack.modelId, 'qwen17');
  assert.equal(path.basename(calls[0].job.adapter), draft.adapterId);
  const messages = JSON.stringify(calls[0].job.messages);
  assert.match(messages, /selected style/);
  assert.doesNotMatch(messages, /Training canary|Wrong reference/);
  draft.voice = '';
  const plain = training.route({ ...input, voice: false, voiceId: undefined });
  assert.equal(plain.item.id, draft.adapterId);
  assert.deepEqual(plain.request.instructions, []);
  assert.deepEqual(plain.request.samples, []);
  draft.voice = corpus.id;
  assert.throws(() => training.route({ ...input, voiceId: corpus.id }), /instruction set/);
});

test('Stale editor events cannot select another project, draft, profile or passage', (t) => {
  const { training, state, draft, input } = fixture(t);
  for (const change of [{ draftId: 'elsewhere' }, { voiceId: 'lessons' }, { draft: 'Stale content.' }])
    assert.throws(() => training.route({ ...input, ...change }), /active draft/);
  const edit = { ...input, action: 'rewrite', selection: 'green', selectionStart: 2 };
  const { request } = training.route(edit);
  assert.equal(request.brief, draft.direction);
  assert.match(JSON.stringify(buildPrompt(request).messages), /green/);
  assert.throws(() => training.route({ ...edit, selectionStart: 0 }), /passage/);
  state.project = 'other';
  assert.throws(() => training.route(input), /active draft/);
  state.project = draft.projectId;
  state.active = 'other';
  assert.throws(() => training.route(input), /active draft/);
});

test('Unavailable versions never fall back to a different model or disabled source', async (t) => {
  const { training, draft, input, corpus, profile, register, calls } = fixture(t);
  await register(profile, 'Existing');
  draft.adapterVoiceId = corpus.id;
  assert.throws(() => training.route(input), /unavailable/);
  draft.adapterId = await register(corpus, 'Trial');
  corpus.samples[0].enabled = false;
  const { owner, item, request } = training.route(input);
  await assert.rejects(training.write(owner, item, request), /changed/);
  assert.equal(calls.length, 0);
  training.storage.remove(corpus, draft.adapterId);
  assert.throws(() => training.route(input), /unavailable/);
  draft.adapterVoiceId = '';
  assert.throws(() => training.route(input), /unavailable/);
});

test('The model picker exposes only version metadata and isolates damaged collections', async (t) => {
  const { training, profile, corpus, register, state } = fixture(t);
  const id = await register(corpus, 'Trial', false);
  const first = { voiceId: corpus.id, id, name: 'Trial', modelId: 'qwen17', stale: false };
  assert.deepEqual(training.versions(state), [first]);
  await register(profile, 'Another model');
  assert.equal((await training.action({ op: 'versions' })).length, 2);
  corpus.samples[0].text += ' Changed.';
  fs.writeFileSync(path.join(training.storage.dir(profile.id), 'index.json'), '{broken');
  assert.deepEqual(await training.action({ op: 'versions' }), [{ ...first, stale: true }]);
  assert.ok(training.warning);
});

test('Independent training uses craft only and compares against the base despite legacy activation', async (t) => {
  const { training, corpus, register, calls } = fixture(t);
  await register(corpus, 'Existing');
  const action = (op, options) => training.action({ op, voiceId: corpus.id, ...options });
  const works = await action('works');
  const { trial } = await action('train', {
    modelId: 'qwen17',
    prompts: ['An opening.', 'A question.', 'An ending.'],
    train: works.slice(0, 3).map((w) => ({ id: w.pairs[0].id, brief: 'Describe a room.' })),
    valid: [works[3].pairs[0].id],
  });
  for (const pair of calls[1].job.batch) {
    const content = JSON.stringify(pair.messages);
    assert.match(content, /Writing craft/);
    assert.doesNotMatch(content, /Training canary|Personal voice · approved|styleExamples/);
  }
  await action('reveal', { trial, votes: ['a', 'tie', 'b'] });
  training.usual = async (_, voice, request) => {
    assert.equal(voice.modelId, 'small');
    assert.equal(request.craft && request.editorial, true);
    assert.deepEqual(request.samples, []);
    assert.deepEqual(request.instructions, []);
    return { text: 'Base version.' };
  };
  const comparison = await action('everyday', { trial, prompt: 'A few words.' });
  assert.equal(comparison.current, 'Base version.');
});
