'use strict';
// Real local generation smoke test. All text here is an invented fixture.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { Harness } = require('../lib/harness.cjs');
const { Writer } = require('../lib/engine.cjs');
const { buildPrompt } = require('../lib/voice.cjs');
const model = path.resolve(process.argv[2]);
const binary = path.resolve(__dirname, '../engine', process.platform + '-' + process.arch, 'llama-server');
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'tern-layer-test-'));
const writer = new Writer(binary);
const harness = new Harness(folder);
harness.load({ harnessVersion: 1, voices: [{ id: 'fiction' }] });
const file = harness.start('fiction').files[0];
const pending = harness.update('fiction', {
  op: 'stage',
  key: 'style',
  token: file.token,
  text: '# Style\n- Use plain, exact nouns and let a practical task carry the feeling. Avoid comparisons to ghosts.',
});
harness.update('fiction', { op: 'approve', key: 'style', token: pending.files[0].token });
const tests = [
  {
    action: 'draft',
    brief:
      'Write a scene of 65 to 95 words. The audience has gone except for one man. Sal needs to catch the last bus. Include a short exchange and let Sal choose.',
    creative: {
      viewpoint: 'Close third person through Sal, the cinema usher. She and her outside speech.',
      tense: 'Past tense',
      tone: 'Restrained, with dry humour',
      goals: 'Stay in the auditorium. Give each speaker a separate paragraph.',
    },
  },
  {
    action: 'continue',
    draft:
      'In the museum I was tall enough to see the terracotta horse but too short to read the card. Dad had gone to put another coin in the meter. I took off my shoes.',
    brief: 'Add the next 40 to 65 words. Begin with what my bare feet touched.',
    creative: {
      viewpoint: 'First person, a child',
      tense: 'Past tense',
      goals: 'I wanted to read the card. Stay in the museum.',
    },
  },
  {
    action: 'rewrite',
    draft:
      'The clock struck. June stood there there at the gate. She had been waiting nearly an hour. She checked the latch, but it was locked. Her sister had the key. Rain began to fall.',
    selectionStart: 18,
    selection:
      'June stood there there at the gate. She had been waiting nearly an hour. She checked the latch, but it was locked.',
    brief: 'Tighten this. Keep the sequence and the wait.',
    creative: { viewpoint: 'Third person', tense: 'Past' },
  },
  {
    action: 'shorten',
    voice: false,
    draft:
      'June was the first one to reach the allotments, earlier even than the man who came to check the water butts. She waited for an hour at the gate because her sister had the only key. It was still quite early when her sister came cycling up the lane. Without getting off the bike she leaned across and lifted the latch. The gate had been unlocked all night.',
    brief: 'Write 35 to 44 words in complete sentences. Keep the wait, the only key and the last sentence.',
    creative: { tense: 'Past tense' },
  },
];
(async () => {
  for (const test of tests) {
    if (process.argv.length > 3 && !process.argv.slice(3).includes(test.action)) continue;
    const input = harness.input({ voice: true, voiceId: 'fiction', craft: true, editorial: true, ...test });
    const p = buildPrompt(input);
    assert.equal(p.craftApplied.length, ['rewrite', 'shorten'].includes(input.action) ? 6 : 5);
    assert.equal(p.applied.length, input.voice ? 1 : 0);
    const stages = [];
    const output = await writer.generate(model, input, (evt) => {
      if (evt.stage) {
        stages.push(evt.stage);
        console.error(test.action, evt.stage);
      }
      assert(!evt.text?.includes('"edits":'));
    });
    console.log(JSON.stringify({ test, stages, output }));
    assert(stages.some((x) => x.startsWith('Editorial review')));
    assert(output.text && output.editorial.original);
    assert(['changed', 'unchanged', 'skipped'].includes(output.editorial.status));
  }
})()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => {
    writer.stop();
    fs.rmSync(folder, { recursive: true, force: true });
  });
