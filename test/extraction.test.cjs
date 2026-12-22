'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { assemble, markdown } = require('../lib/findings.cjs');
const { extract } = require('../lib/extraction.cjs');
const { buildPrompt } = require('../lib/voice.cjs');

const keys = ['style', 'tone', 'punctuation', 'structure', 'dialogue', 'editing'];
const base = {
  files: keys.map((key) => ({
    key,
    enabled: true,
    version: 1,
    before: 'Old draft rule.',
    token: 'private-token',
  })),
};
const samples = [
  {
    id: 'paper-a',
    enabled: true,
    title: 'Notebook',
    text: 'I heard the kettle. I turned around. Nobody there.\n\nI let it boil.',
  },
  {
    id: 'paper-b',
    enabled: true,
    title: 'Scrapbook',
    text: 'I ran to the station. The bell rang. There was still time.',
  },
  { id: 'paper-c', enabled: false, title: 'Private', text: 'A disabled page.' },
];
const setup = { samples, modelId: 'qwen4', depth: 'sampled' };
const first = { id: samples[0].id, start: 0, end: 19 };
const second = { id: samples[0].id, start: 20, end: 36 };
const other = { id: samples[1].id, start: 0, end: 21 };
const rule = 'Delay the first explanation until a sound breaks the silence.';
const finding = (changes = {}) => ({
  key: 'structure',
  label: 'Openings',
  kind: 'model',
  rule,
  evidence: 'Private annotation.',
  sources: [first],
  ...changes,
});
const compile = (rows, rules = []) => assemble(base, { words: 30, scannedWords: 30, rules }, rows, samples);
const items = (result) => result.files.flatMap((f) => f.items);
const suggestion = { cite: 1, also: 3, rule };

test('assembly drops unsupported rules and keeps only nonempty ranges from selected writing', () => {
  const invalid = [
    { ...first, id: 'missing' },
    { ...first, id: 'paper-c', end: 1 },
    { ...first, start: -1 },
    { ...first, start: 1.5 },
    { ...first, end: 0 },
    { ...first, end: 1000 },
    { ...first, start: 19, end: 20 },
  ];
  const result = compile([
    finding({ rule: 'Exclude unsupported rules.', sources: invalid }),
    finding({ rule: 'Exclude uncited rules.', sources: [] }),
    finding({ key: 'unknown' }),
    finding({ rule: '  ' }),
    finding({ sources: [...invalid, { ...first, quote: 'Fabricated text.' }, first] }),
  ]);
  assert.equal(result.coverage.documents, 2);
  assert.equal(result.coverage.model, 1);
  assert.deepEqual(items(result)[0].sources, [first]);
  assert.ok(result.files.filter((f) => f.key !== 'structure').every((f) => !f.reading && f.text === ''));
});

test('deduplication merges identical findings across pieces without borrowing evidence for similar rules', () => {
  const result = compile([
    finding({ sources: [first, second] }),
    finding({ sources: [other], rule: rule.toUpperCase() }),
    finding({ sources: [{ ...other, end: 10 }], rule: rule.replace('first', 'next') }),
  ]);
  assert.equal(items(result).length, 1);
  assert.deepEqual(items(result)[0].sources, [first, other, second]);
  const measured = compile([finding({ sources: [other] })], [finding({ kind: 'measured' })]);
  assert.equal(measured.coverage.model, 0);
  assert.equal(measured.coverage.measured, 1);
  assert.deepEqual(items(measured)[0].sources, [first]);
});

test('the most widely supported alternative is selected and only the writer’s chosen wording enters the prompt', () => {
  const alternative = 'Let the first paragraph start with a small movement.';
  const result = compile([finding({ rule: alternative }), finding({ sources: [first, other] })]);
  const file = result.files.find((f) => f.key === 'structure');
  const [preferred, option] = file.items;
  assert.equal(preferred.rule, rule);
  assert.ok(preferred.initial && preferred.include);
  assert.ok(!option.initial && !option.include);
  assert.equal(file.text, '# Structure\n\n- ' + rule + '\n');
  preferred.include = false;
  option.include = true;
  option.rule = 'Begin with a gesture.';
  file.text = markdown(file.key, file.items);
  const prompt = buildPrompt({ instructions: result.files, brief: 'Describe the first snowfall.' });
  assert.deepEqual(
    prompt.applied.map((f) => f.key),
    ['structure'],
  );
  const content = prompt.messages.map((m) => m.content).join('\n');
  assert.ok(content.includes(option.rule));
  for (const hidden of [
    rule,
    alternative,
    file.before,
    file.token,
    preferred.label,
    preferred.evidence,
    first.id,
    samples[0].text,
  ]) {
    assert.ok(!content.includes(hidden), hidden);
  }
  option.include = false;
  assert.equal(markdown(file.key, file.items), '');
});

test('generated Markdown leaves room for refinements and keeps over-budget rules intact for review', () => {
  const rows = Array.from({ length: 60 }, (_, i) =>
    finding({
      key: keys[i % keys.length],
      label: 'Pattern ' + i,
      rule: '形'.repeat(60) + i + '。',
    }),
  );
  const result = compile(rows);
  const rules = items(result);
  assert.equal(rules.length, rows.length);
  assert.ok(rules.some((x) => x.include) && rules.some((x) => !x.include));
  const size = result.files.reduce((n, f) => n + Buffer.byteLength(f.text), 0);
  assert.ok(size > 6800 && size <= 7100);
  for (const f of result.files) {
    for (const x of f.items) {
      assert.equal(x.rule, rows.find((r) => r.label === x.label).rule);
      assert.equal(f.text.includes('- ' + x.rule + '\n'), x.include);
    }
  }
});

test('quick scan measures selected writing without loading the local model', async (t) => {
  const run = t.mock.fn();
  const events = [];
  const result = await extract(base, { ...setup, closeRead: false }, run, (e) =>
    events.push(e.analysis.phase),
  );
  assert.deepEqual(events, ['measure']);
  assert.ok(result.coverage.measured > 0);
  assert.equal(result.coverage.mode, 'quick');
  assert.equal(result.coverage.model, 0);
  assert.equal(result.coverage.jobs, 0);
  assert.equal(result.coverage.scanned, result.words);
  assert.ok(items(result).every((x) => x.kind === 'measured' && x.sources.every((s) => s.id !== 'paper-c')));
  await assert.rejects(extract(base, { ...setup, samples: [samples[2]] }, run), /Select writing/);
  assert.equal(run.mock.callCount(), 0);
});

test('close reading reports each pass and token progress, and counts shared passages only once', async () => {
  const events = [];
  const responses = [
    { diction: { ...suggestion, rule: 'Choose concrete nouns for the objects nearest the speaker.' } },
    { opening: suggestion },
    { retain: { ...suggestion, rule: 'Keep incomplete sentences when a decision interrupts a thought.' } },
  ];
  const result = await extract(
    base,
    setup,
    async (modelId, job, progress) => {
      assert.equal(modelId, setup.modelId);
      assert.deepEqual(
        job.passages.map((p) => p.id),
        ['paper-a', 'paper-a', 'paper-b'],
      );
      progress(15);
      return JSON.stringify(responses.shift());
    },
    (e) => events.push(e.analysis),
  );
  assert.equal(events[0].phase, 'measure');
  assert.deepEqual(
    events.slice(1).map((e) => [e.phase, e.index, e.total, e.tokens]),
    [1, 2, 3].flatMap((i) => [
      ['read', i, 3, 0],
      ['read', i, 3, 15],
    ]),
  );
  assert.equal(events.at(-1).found, events[1].found + 2);
  const { coverage } = result;
  assert.equal(coverage.mode, 'deep');
  assert.equal(coverage.model, 3);
  assert.equal(coverage.completed, 3);
  assert.equal(coverage.failed, 0);
  assert.equal(coverage.read, 2);
  assert.equal(coverage.passages, 3);
  assert.equal(coverage.characters, samples[0].text.replace('\n\n', '').length + samples[1].text.length);
  const opening = items(result).find((x) => x.rule === rule);
  assert.deepEqual(
    opening.sources.map(({ id, start, end }) => samples.find((s) => s.id === id).text.slice(start, end)),
    [samples[0].text.split('\n')[0], samples[1].text],
  );
});

test('cancellation before and during reading discards partial results and starts no further jobs', async (t) => {
  const run = t.mock.fn();
  await assert.rejects(
    extract(base, setup, run, undefined, () => true),
    /stopped/,
  );
  assert.equal(run.mock.callCount(), 0);
  let stopped = false;
  const read = t.mock.fn(async () => {
    stopped = true;
    return { diction: suggestion };
  });
  await assert.rejects(
    extract(base, setup, read, undefined, () => stopped),
    /stopped/,
  );
  assert.equal(read.mock.callCount(), 1);
  await assert.rejects(
    extract(base, setup, async () => {
      throw Error('Generation paused.');
    }),
    /stopped/,
  );
});

test('model failures offer a quick scan or preserve prior findings with partial coverage', async (t) => {
  const failure = () => {
    throw Error('Model unavailable.');
  };
  await assert.rejects(extract(base, setup, failure), /Model unavailable.*Quick scan/);
  const read = t.mock.fn(failure);
  read.mock.mockImplementationOnce(() => ({ diction: suggestion }));
  const partial = await extract(base, setup, read);
  assert.equal(read.mock.callCount(), 2);
  assert.equal(partial.coverage.completed, 1);
  assert.equal(partial.coverage.failed, 2);
  assert.ok(items(partial).some((x) => x.rule === rule));
  const badRead = t.mock.fn(failure);
  badRead.mock.mockImplementationOnce(() => 'bad JSON');
  const invalid = await extract(base, setup, badRead);
  assert.equal(invalid.coverage.failed, 3);
  assert.equal(invalid.coverage.model, 0);
});
