'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Store } = require('../lib/store.cjs');
const { Harness } = require('../lib/harness.cjs');
const { VoiceSetup } = require('../lib/setup.cjs');
const { buildPrompt } = require('../lib/voice.cjs');

const id = 'essays';
const brief = 'Describe a gate just before daybreak.';
const testText = 'By the gate we stopped. The sun was still behind the trees.';
const run = async () => ({ text: testText });
const sample = {
  id: 'one',
  title: 'Bus stop',
  enabled: true,
  text: 'I missed the first bus. And the second. I told my sister I would walk.\n\nIt was not yet five.',
};

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tern-setup-'));
  t.after(() => fs.rmSync(root, { force: true, recursive: true }));
  const store = new Store(root);
  const harness = new Harness(root);
  const oldVoice = { id: 'letters', name: 'Letters', modelId: 'qwen4', notes: [], samples: [] };
  const draft = {
    id: 'old-letter',
    title: 'My letter',
    voice: 'letters',
    brief: '',
    reference: '',
    text: 'Hello Jo.',
    comments: [{ id: 'c', quote: 'Jo', start: 6, end: 8, body: 'Check name.', resolved: false }],
  };
  const state = {
    schema: 1,
    harnessVersion: 1,
    voice: id,
    active: draft.id,
    modelId: 'qwen4',
    drafts: [draft],
    started: false,
    voices: [
      {
        id,
        name: 'Essays',
        samples: [],
        notes: [],
        unconfigured: true,
        setup: { step: 1, brief, approved: false, modelId: 'qwen4', examples: true, samples: [sample] },
      },
      oldVoice,
    ],
  };
  store.write(state);
  harness.load(store.read());
  const flow = new VoiceSetup(store, harness);
  function edit(change) {
    const data = store.read();
    change(data.voices[0].setup);
    store.write(data);
  }
  function prepare() {
    const { files, words, coverage } = flow.prepare(id);
    assert.ok(words > 0);
    assert.equal(coverage.mode, 'quick');
    assert.ok(coverage.measured > 0);
    assert.equal(files.length, 6);
    for (const f of files) {
      assert.equal(f.before, '');
      assert.ok(f.evidence);
      assert.equal(
        !!f.text,
        f.items.some((x) => x.include),
      );
    }
    assert.equal(files.find((f) => f.key === 'dialogue').text, '');
    edit((s) => {
      s.files = files;
      s.step = 2;
    });
  }
  const ordinaryPrompt = () =>
    buildPrompt(harness.input({ voice: true, voiceId: id, action: 'draft', brief }));
  return { root, store, harness, flow, edit, prepare, draft, oldVoice, ordinaryPrompt };
}

test('new voices need selected writing, generated instructions, a real sample, and explicit approval', async (t) => {
  const { flow, prepare, edit, ordinaryPrompt } = fixture(t);
  const shouldNotRun = t.mock.fn(run);
  assert.throws(() => flow.finish('letters'), /setup/);
  await assert.rejects(flow.preview(id, shouldNotRun), /instruction/);
  prepare();
  edit((s) => {
    s.samples[0].enabled = false;
  });
  await assert.rejects(flow.preview(id, shouldNotRun), /Select writing/);
  edit((s) => {
    s.samples[0].enabled = true;
    s.regenerate = true;
  });
  await assert.rejects(flow.preview(id, shouldNotRun), /Review instructions/);
  edit((s) => {
    s.regenerate = false;
    s.brief = ' ';
  });
  await assert.rejects(flow.preview(id, shouldNotRun), /brief/);
  assert.equal(shouldNotRun.mock.callCount(), 0);
  edit((s) => {
    s.brief = brief;
    s.step = 3;
    s.approved = true;
  });
  assert.throws(() => flow.finish(id), /approve/);
  await assert.rejects(
    flow.preview(id, async () => ({ text: ' ' })),
    /No writing/,
  );
  const result = await flow.preview(id, run);
  edit((s) => {
    s.approved = false;
    s.result = result;
  });
  assert.throws(() => flow.finish(id), /approve/);
  assert.deepEqual(ordinaryPrompt().applied, []);
});

test('a fragment without a clear pattern leaves the files blank until the writer adds a rule', async (t) => {
  const { flow, edit, ordinaryPrompt } = fixture(t);
  edit((s) => {
    s.samples[0].text = 'Rain.';
  });
  const { files, coverage } = flow.prepare(id);
  assert.equal(coverage.measured, 0);
  assert.ok(files.every((f) => f.text === '' && !f.items.length));
  edit((s) => {
    s.files = files;
    s.step = 2;
  });
  await assert.rejects(flow.preview(id, run), /Enable at least one/);
  edit((s) => {
    s.files.find((f) => f.key === 'structure').text = 'Start with a single word.';
    s.step = 3;
  });
  await flow.preview(id, async (_, input) => {
    const prompt = buildPrompt(input);
    assert.match(prompt.messages[0].content, /Start with a single word/);
    assert.deepEqual(
      prompt.applied.map((f) => f.key),
      ['structure'],
    );
    return run();
  });
  assert.deepEqual(ordinaryPrompt().applied, []);
});

test('the preview sees edited draft instructions, while normal requests and Markdown remain unchanged', async (t) => {
  const { flow, edit, prepare, harness, ordinaryPrompt } = fixture(t);
  prepare();
  const before = harness.get(id);
  const line = 'Write in a different metre.';
  edit((s) => {
    s.step = 3;
    s.files.find((f) => f.key === 'style').text = line;
    s.files.find((f) => f.key === 'tone').enabled = false;
  });
  const result = await flow.preview(id, async (modelId, input) => {
    assert.equal(modelId, 'qwen4');
    assert.equal(input.preview, true);
    assert.equal(input.brief, brief);
    assert.deepEqual(input.samples, [sample]);
    const prompt = buildPrompt(input);
    assert.match(prompt.messages[0].content, /Write in a different metre/);
    assert.deepEqual(
      prompt.applied.map((f) => f.key),
      ['style'],
    );
    return { text: testText, warning: 'Check this passage.' };
  });
  assert.equal(result.warning, 'Check this passage.');
  assert.equal(result.text, testText);
  assert.deepEqual(harness.get(id), before);
  assert.equal(fs.readFileSync(path.join(before.folder, 'style.md'), 'utf8'), '');
  assert.deepEqual(ordinaryPrompt().applied, []);
});

test('approval cannot be reused after a change to the model, writing, files, prompt or output', async (t) => {
  const { flow, prepare, edit, ordinaryPrompt } = fixture(t);
  prepare();
  const result = await flow.preview(id, run);
  edit((s) => {
    s.step = 3;
    s.approved = true;
    s.result = result;
  });
  const reviewed = flow.read(id).setup;
  for (const change of [
    (s) => {
      s.modelId = 'small';
    },
    (s) => {
      s.examples = false;
    },
    (s) => {
      s.samples.push({ ...sample, id: 'two' });
    },
    (s) => {
      s.samples[0].text += ' A new ending.';
    },
    (s) => {
      s.files.find((f) => f.key === 'editing').text += ' Extra rule.';
    },
    (s) => {
      s.files[0].enabled = false;
    },
    (s) => {
      s.files[0].token = 'another-revision';
    },
    (s) => {
      s.brief = 'Change the subject.';
    },
    (s) => {
      s.result.text = 'Another output entirely.';
    },
  ]) {
    edit((s) => {
      Object.assign(s, structuredClone(reviewed));
      change(s);
    });
    assert.throws(() => flow.finish(id), /approve/);
    assert.deepEqual(ordinaryPrompt().applied, []);
  }
});

test('an outside file change after preview blocks final approval without discarding the setup draft', async (t) => {
  const { flow, prepare, edit, harness, ordinaryPrompt } = fixture(t);
  prepare();
  const result = await flow.preview(id, run);
  edit((s) => {
    s.approved = true;
    s.result = result;
  });
  const outside = path.join(harness.get(id).folder, 'tone.md');
  fs.writeFileSync(outside, 'An outside edit.');
  assert.throws(() => flow.finish(id), /pending change/);
  assert.throws(() => flow.prepare(id), /pending change/);
  assert.equal(flow.read(id).setup.result.text, testText);
  assert.equal(fs.readFileSync(outside, 'utf8'), 'An outside edit.');
  assert.deepEqual(ordinaryPrompt().applied, []);
});

test('changing models and reopening setup preserves reviewed text and unrelated drafts, then saves once', async (t) => {
  const { flow, prepare, root, edit, harness, draft, oldVoice } = fixture(t);
  prepare();
  const otherFiles = harness.get(oldVoice.id);
  edit((s) => {
    s.modelId = 'small';
    s.examples = false;
    s.files[0].text = 'Use strong verbs.';
    s.step = 3;
  });
  let preview;
  const result = await flow.preview(id, async (modelId, input) => {
    assert.equal(modelId, 'small');
    assert.deepEqual(input.samples, []);
    preview = buildPrompt(input);
    return run();
  });
  edit((s) => {
    s.approved = true;
    s.result = result;
  });
  for (const step of [2, 1, 0, 2, 3])
    edit((s) => {
      s.step = step;
    });
  const reopened = new Store(root);
  const reloaded = new Harness(root);
  reloaded.load(reopened.read());
  const resumed = new VoiceSetup(reopened, reloaded);
  assert.deepEqual(resumed.read(id).setup.result, result);
  const { state, published } = resumed.finish(id);
  assert.deepEqual(reopened.read(), state);
  assert.equal(state.started, true);
  assert.equal(state.modelId, 'small');
  assert.equal(state.voice, id);
  assert.deepEqual(state.drafts, [draft]);
  assert.deepEqual(state.voices[1], oldVoice);
  assert.deepEqual(reloaded.get(oldVoice.id), otherFiles);
  const voice = state.voices[0];
  assert.equal(voice.modelId, 'small');
  assert.equal(voice.examples, false);
  assert.equal(voice.setup, undefined);
  assert.equal(voice.unconfigured, undefined);
  assert.deepEqual(voice.samples, [sample]);
  assert.equal(published.files.length, 6);
  assert.deepEqual(reloaded.get(id), published);
  assert.deepEqual(
    buildPrompt(reloaded.input({ voice: true, voiceId: id, action: 'draft', preview: true, brief })).messages,
    preview.messages,
  );
  assert.throws(() => resumed.finish(id), /setup/);
});
