'use strict';

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { Proofreader } = require('../lib/proofread.cjs');

const proof = new Proofreader();
after(() => proof.cancel());

function verify(text, issues) {
  let prior = 0;
  for (const item of issues) {
    assert.ok(item.start >= prior && item.end >= item.start && item.end <= text.length);
    assert.equal(text.slice(item.start, item.end), item.original);
    assert.ok(['Spelling', 'Grammar', 'Punctuation'].includes(item.category));
    assert.ok(item.replacements.length >= 1 && item.replacements.length <= 3);
    for (const replacement of item.replacements) {
      assert.notEqual(replacement, item.original);
      assert.ok(replacement.length <= 100 && !/[\x00-\x1f]/u.test(replacement));
    }
    prior = item.end;
  }
}

test('Offline proofreader returns actionable UTF-16 ranges for English errors after an emoji', async () => {
  const text = '🎈 He are happy. This is is teh best. We ordered tea ,and coffee.';
  const { issues, truncated } = await proof.check(text);
  verify(text, issues);
  assert.equal(truncated, false);
  assert.deepEqual(
    issues.map((i) => [i.category, i.original, i.replacements[0]]),
    [
      ['Grammar', 'are', 'is'],
      ['Grammar', 'is is', 'is'],
      ['Spelling', 'teh', 'the'],
      ['Punctuation', ' ,', ', '],
    ],
  );
  assert.equal(issues[0].start, text.indexOf('are'));
});

test('Proofreader handles punctuation deletions and insertions and avoids style rewrites', async () => {
  const text =
    'She dont read books. Hello,world. We ate a apple. I came , and left. A gentle wind blew.It lifted my hat.';
  const { issues } = await proof.check(text);
  verify(text, issues);
  let fixed = text;
  for (const issue of issues.reverse())
    fixed = fixed.slice(0, issue.start) + issue.replacements[0] + fixed.slice(issue.end);
  assert.equal(
    fixed,
    "She doesn't read books. Hello, world. We ate an apple. I came, and left. A gentle wind blew. It lifted my hat.",
  );
  const clean = await proof.check(
    'I like cats, dogs and horses. I love fish -- especially cod. The child ran home.',
  );
  assert.deepEqual(clean, { issues: [], truncated: false });
});

test('Proofreader applies the chosen English dialect without mixing previous checks', async () => {
  const text = 'The color is red.';
  const british = await proof.check(text);
  assert.ok(british.issues.some((i) => i.original === 'color' && i.replacements.includes('colour')));
  assert.deepEqual((await proof.check(text, 'American')).issues, []);
  for (const dialect of ['Australian', 'Canadian', 'British']) {
    assert.deepEqual((await proof.check('The sky is blue.', dialect)).issues, []);
  }
});

test('Proofreader bounds output and preserves positions after large unbroken data and multiple chunks', async () => {
  const text = 'x'.repeat(375000) + '\n' + 'The sea is blue. '.repeat(1300) + 'I saw teh bird.';
  const result = await proof.check(text);
  verify(text, result.issues);
  assert.ok(result.issues.some((i) => i.start === text.lastIndexOf('teh') && i.replacements[0] === 'the'));
  const repeated = 'He are happy. '.repeat(160);
  const batch = await proof.check(repeated);
  verify(repeated, batch.issues);
  assert.equal(batch.issues.length, 100);
  assert.equal(batch.truncated, true);
});

test('Proofreader validates length, type and dialect before starting work', async () => {
  await assert.rejects(proof.check('x'.repeat(400001)), /400,000/);
  await assert.rejects(proof.check({}), /400,000/);
  await assert.rejects(proof.check('I have a dog.', 'constructor'), /English/);
  assert.deepEqual(await proof.check('   '), { issues: [], truncated: false });
});

test('Proofreader cancels a running job and never delivers stale results', async () => {
  const first = proof.check('He are happy. '.repeat(5000));
  const second = proof.check('I saw the dog.');
  proof.cancel();
  await assert.rejects(first, /cancelled/);
  await assert.rejects(second, /already running/);
  assert.equal(proof.worker, null);
  const next = await proof.check('The sky is blue.');
  assert.deepEqual(next, { issues: [], truncated: false });
});
