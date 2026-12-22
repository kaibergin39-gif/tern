'use strict';
// Submit known first-pass text to the actual editorial prompt and validator.
// This isolates the reviewer from variations in the preceding generation.
const path = require('node:path');
const { Writer } = require('../lib/engine.cjs');
const { buildPrompt } = require('../lib/voice.cjs');
const { editorialJob, applyReview } = require('../lib/editorial.cjs');
const { craftStarters } = require('../lib/harness.cjs');
const writer = new Writer(
  path.resolve(__dirname, '../engine', process.platform + '-' + process.arch, 'llama-server'),
);
const model = path.resolve(process.argv[2]);
const firstPass = 'Mae shut the door. She close the gate. The rain started to fall.';
const input = {
  craft: true,
  craftFiles: Object.entries(craftStarters).map(([key, text]) => ({ key, text, version: 1, enabled: true })),
  voice: false,
  creative: { tense: 'Past tense throughout', viewpoint: 'Third person through Mae' },
  brief: 'Write three sentences about Mae leaving home in the rain. Use past tense in every sentence.',
};
const prompt = buildPrompt(input);
const job = editorialJob(prompt.messages, input, firstPass);
(async () => {
  const signal = new AbortController().signal;
  await writer.start(model, signal, () => {});
  const reply = await writer.reviewPass(job, signal);
  const text = reply.text;
  const result = applyReview(firstPass, reply, input);
  console.log(JSON.stringify({ firstPass, raw: text, result }));
  if (result.text !== 'Mae shut the door. She closed the gate. The rain started to fall.') {
    console.error('The exact target correction was not returned.');
    process.exitCode = 1;
  }
})()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => writer.stop());
