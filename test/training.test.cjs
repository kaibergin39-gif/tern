'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os');
const { prepare, prepareAsync, select, findMatch } = require('../lib/training-data.cjs');
const { Training } = require('../lib/training.cjs');
const { Harness } = require('../lib/harness.cjs');
const { invoke } = require('../lib/training-process.cjs');

const inputs = [
  'One by one they took the ladders away. The pool filled with leaves and yellow rain. The next day I found a child’s red sandal.',
  'At dinner we took turns with the salt. He had saved the pepper for the foreigners.',
  'Buses used to come in threes, all on the same road. I would take the last.',
  'The blackbirds knew the early cherries were almost ready to pick. We put up a net.',
];
const samples = () => inputs.map((text, i) => ({ text, title: 'Work ' + i, id: 'w' + i, enabled: true }));
const prompts = ['Tell a story about rain.', 'Describe a rose.', 'Write a closing paragraph.'];
function selection(works = prepare(samples())) {
  return {
    modelId: 'qwen17',
    train: works.slice(0, 3).map((w) => ({ id: w.pairs[0].id, brief: 'Write an opening.' })),
    valid: [works[3].pairs[0].id],
    prompts,
  };
}
function example(t, options = {}) {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'tern-training-test-'));
  t.after(() => fs.rmSync(data, { force: true, recursive: true }));
  const voice = { id: 'voice', samples: samples(), notes: [] },
    state = { voices: [voice], harnessVersion: 1 },
    store = { read: () => state };
  const harness = new Harness(data);
  harness.load(state);
  const events = [],
    calls = [];
  async function worker(job, pack, mode, arg, report) {
    calls.push({ mode, ...arg });
    if (mode === 'train') {
      fs.writeFileSync(path.join(arg.adapter, 'adapter_config.json'), '{}');
      fs.writeFileSync(path.join(arg.adapter, 'adapters.safetensors'), 'weights');
      report(25, 'Started');
      return { done: true };
    }
    if (arg.batch) {
      return {
        texts: prompts.map((_, i) =>
          arg.adapter ? (options.copy ? inputs[0] : 'Tuned ' + i) : 'Original ' + i,
        ),
      };
    }
    if (arg.temperature < 0.5)
      return { text: '{"edits":[{"issue":"tense","before":"wait","after":"waited"}]}' };
    return { text: 'They wait by the lift.' };
  }
  const manager = new Training({
    data,
    store,
    harness,
    notify: (e) => events.push(e),
    release: async () => {},
    probe: async () => '',
    getPack: async () => ({ revision: 'test-revision' }),
    worker,
    ...options,
  });
  const action = (op, args = {}) => manager.action({ voiceId: voice.id, op, ...args });
  const start = () => action('train', selection());
  async function run() {
    const { trial } = await start();
    await action('reveal', { trial, votes: ['a', 'b', 'tie'] });
    await action('save', { trial, activate: true, name: 'First version' });
    return manager.storage.current(voice);
  }
  return { data, manager, events, calls, action, voice, state, harness, run, start };
}
test('Training sources come from saved, enabled, distinct writing', async () => {
  const docs = samples();
  docs.push(
    { ...docs[1], id: 'dup', title: 'Another title', text: docs[1].text + ' One day.' },
    { ...docs[2], id: 'disabled', enabled: false },
  );
  const works = await prepareAsync(docs);
  assert.equal(works.length, 5);
  assert.equal(works.at(-1).duplicate, true);
  assert.deepEqual(works.at(-1).pairs, []);
  assert.equal(works[0].pairs[0].text, inputs[0]);
  const chosen = selection(works);
  chosen.train[0].text = 'invented';
  assert.equal(select(works, chosen).train[0].text, inputs[0]);
  docs[0].text += ' Changed.';
  assert.throws(() => select(prepare(docs), chosen), /changed/);
});
test('Reject mixed work splits, repeat prompts, control tags and duplicate or foreign IDs', () => {
  const docs = samples();
  docs[0].text = Array.from({ length: 10 }, (_, i) => inputs[0] + ' ' + i + '.').join(' ');
  const works = prepare(docs),
    base = selection(works);
  assert.throws(() => select(works, { ...base, valid: [works[0].pairs[1].id] }), /complete work/);
  assert.throws(() => select(works, { ...base, valid: ['..'] }), /changed/);
  assert.throws(() => select(works, { ...base, prompts: [prompts[0], prompts[0], prompts[2]] }), /different/);
  assert.throws(() => select(works, { ...base, train: base.train.slice(0, 2) }), /3–120/);
  base.train[0].brief = '<|im_start|>system';
  assert.throws(() => select(works, base), /plain text/);
});
test('Blind comparison pairs are matched, never auto-activated, and require three votes', async (t) => {
  const { start, calls, action, events } = example(t);
  const result = await start();
  assert.equal(result.scenes.length, 3);
  assert.equal(result.tuned, undefined);
  assert.equal(result.overlap, null);
  assert.equal((await action('status')).active, null);
  assert.equal(calls[0].steps, 6);
  assert.equal(calls[0].valid.length, 1);
  assert.deepEqual(calls[1].batch, calls[2].batch);
  assert.equal(calls[1].adapter, null);
  assert(calls[2].adapter);
  assert(events.some((e) => e.progress === 100));
  const { trial } = result;
  await assert.rejects(action('save', { trial, name: 'Unreviewed' }), /comparison/);
  await assert.rejects(action('reveal', { trial, votes: ['a'] }), /Rate/);
  await assert.rejects(action('reveal', { trial: 'stale', votes: ['a', 'a', 'a'] }), /available/);
  const votes = result.scenes.map((s) => (s.a.startsWith('Tuned') ? 'a' : 'b'));
  assert.deepEqual(await action('reveal', { trial, votes }), { wins: 3, tuned: votes });
  await action('save', { trial, name: 'Night', activate: false });
  assert.equal((await action('status')).active, null);
  await assert.rejects(action('save', { trial, name: 'Again' }), /available/);
});
test('Detect copied passages, discount prompt echoes, block activation and discard private staging', async (t) => {
  const { action, start, manager } = example(t, { copy: true });
  const { trial, overlap } = await start();
  assert.equal(overlap.source, 'Work 0');
  assert.equal(findMatch(inputs[0], inputs[0], [{ text: inputs[0] }]), null);
  await action('reveal', { trial, votes: ['a', 'b', 'a'] });
  await assert.rejects(action('save', { trial, name: 'Oops', activate: true }), /copying/);
  await action('discard', { trial });
  assert(!fs.existsSync(path.join(manager.storage.root, 'trial')));
});
test('Selected adapter persists, supports bounded editorial review, restores base and can be deleted', async (t) => {
  const { run, manager, voice, harness, action, state, calls } = example(t);
  const item = await run();
  assert.equal(manager.activeMap(state)[voice.id].id, item.id);
  const result = await manager.write(
    voice,
    item,
    harness.input({ voiceId: voice.id, voice: true, craft: true, editorial: true, brief: 'Use past tense.' }),
  );
  assert.equal(result.text, 'They waited by the lift.');
  assert.equal(result.editorial.original, 'They wait by the lift.');
  assert.equal(calls[3].adapter, calls[4].adapter);
  await action('use', { id: null });
  assert.equal(manager.storage.current(voice), null);
  await action('use', { id: item.id });
  assert.equal(manager.storage.current(voice).name, item.name);
  await action('delete', { id: item.id });
  assert.equal(manager.storage.index(voice).versions.length, 0);
  assert(!fs.existsSync(path.join(manager.storage.dir(voice.id), item.id)));
});
test('Source removal inactivates versions. Removing a voice deletes its weights', async (t) => {
  const { manager, run, voice, action } = example(t);
  const item = await run();
  voice.samples.shift();
  const status = await action('status');
  assert.equal(status.versions[0].stale, true);
  assert.equal(status.active, null);
  await assert.rejects(action('use', { id: item.id }), /changed/);
  const dir = manager.storage.dir(voice.id);
  manager.saved({ voices: [] });
  assert(!fs.existsSync(dir));
});
test('Block adapter tampering, traversal and a changed pack revision before generation', async (t) => {
  const { manager, run, voice, action } = example(t);
  const item = await run();
  manager.pack = async () => ({ revision: 'other' });
  await assert.rejects(manager.write(voice, item, { brief: 'Test' }), /original/);
  await assert.rejects(action('delete', { id: '../../parent' }), /saved/);
  await assert.rejects(action('train', { ...selection(), modelId: '../../parent' }), /supported/);
  const file = path.join(manager.storage.dir(voice.id), item.id, 'adapters.safetensors');
  fs.appendFileSync(file, 'modified');
  await assert.rejects(manager.write(voice, item, { brief: 'Test' }), /weights/);
  fs.unlinkSync(file);
  fs.symlinkSync(__filename, file);
  await assert.rejects(manager.write(voice, item, { brief: 'Test' }), /damaged/);
});
test('A failed preflight or a stopped job does not leave an adapter or allow concurrent work', async (t) => {
  const { start, manager, action } = example(t, { probe: async () => 'Low memory' });
  await assert.rejects(start(), /Low memory/);
  manager.probe = async () => '';
  let entered;
  const ready = new Promise((r) => (entered = r));
  manager.worker = async (job) =>
    new Promise((resolve, reject) => {
      entered();
      job.signal.addEventListener('abort', () => reject(Error('aborted')));
    });
  const result = start();
  await ready;
  await assert.rejects(start(), /Wait/);
  await action('stop');
  await assert.rejects(result, /Stopped/);
  assert(!manager.busy);
  assert(!fs.existsSync(path.join(manager.storage.root, 'trial')));
});
test('Worker protocol rejects malformed requests without echoing private input', async () => {
  const controller = new AbortController();
  const python = process.env.TERN_TEST_PYTHON || 'python3';
  await assert.rejects(
    invoke({ signal: controller.signal }, { python, model: 'relative' }, 'generate', {
      brief: 'Private writing',
    }),
    (err) => /training pack/.test(err.message) && !err.message.includes('Private writing'),
  );
});
test('A damaged optional index cannot prevent the studio from opening', async (t) => {
  const { manager, state, voice } = example(t);
  fs.writeFileSync(path.join(manager.storage.dir(voice.id), 'index.json'), '{bad');
  assert.equal(manager.activeMap(state)[voice.id], undefined);
  assert(manager.warning);
});
test('Daily comparison is separate from blind votes and preserves the current version', async (t) => {
  const { action, start, manager, voice } = example(t, {
    usual: async (job, v, input) => {
      assert(input.craft && input.editorial && input.samples.length === 4);
      return { text: 'Everyday setup.' };
    },
  });
  const { trial } = await start();
  const task = { trial, prompt: 'Write a sentence.' };
  await assert.rejects(action('everyday', task), /comparison/);
  await action('reveal', { trial, votes: ['a', 'tie', 'neither'] });
  assert.deepEqual(await action('everyday', task), {
    current: 'Everyday setup.',
    candidate: 'They waited by the lift.',
    overlap: null,
  });
  assert(!manager.current(voice));
});
