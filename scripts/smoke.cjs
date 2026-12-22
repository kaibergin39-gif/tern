// Run with the pinned model path and an unpacked local llama.cpp release.
const path = require('node:path');
const assert = require('node:assert/strict');
const { Writer } = require('../lib/engine.cjs');
const { ModelFiles, file } = require('../lib/model.cjs');
const { analyze } = require('../lib/voice.cjs');
const binary = path.resolve('engine', process.platform + '-' + process.arch, 'llama-server');
const engine = new Writer(binary);
const models = new ModelFiles(path.resolve('engine'), path.dirname(path.resolve(process.argv[2] || file)));
const samples = [
  {
    id: 'one',
    title: 'Winter',
    text: 'I measured winter in bus tickets. One for each morning I left before the kettle boiled. It was fifteen stops to the hospital. I counted every one.',
  },
  {
    id: 'two',
    title: 'The lawn',
    text: 'I had a seat at the back. The tall grass folded neatly under the mower. It never occurred to me to listen for birds.',
  },
];
(async () => {
  await models.setup('verify');
  const input = {
    brief: 'Write three sentences about the first day of summer at a seaside café.',
    samples,
    notes: analyze(samples),
    action: 'draft',
    voice: true,
    preview: true,
  };
  let tokens = 0;
  const output = await engine.generate(models.location, input, (part) => {
    if (part.text) tokens++;
    else console.log(part.stage);
  });
  assert.ok(tokens > 0 && output.text.length > 15 && output.sources.length === 2);
  console.log(output.text);
  const next = await engine.generate(models.location, {
    ...input,
    voice: false,
    action: 'shorten',
    brief: '',
    draft: output.text,
  });
  assert.ok(next.text.length && !next.sources.length);
  console.log(next.text);
  console.log('Verified local generation, streaming, voice input, rewrite without examples.');
})()
  .finally(() => engine.stop())
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
