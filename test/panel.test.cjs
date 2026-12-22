'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { canSwitch, trackPass, switchPass } = require('../ui/edits.js');
const { validate } = require('../lib/store.cjs');

const original = 'Sal walked to the gate. She was tired.';
const reviewed = 'Sal hurried to the gate. Her feet ached.';
const prefix = reviewed + '\n\n';
const suffix = '\n\nThe key was gone.';
const text = prefix + reviewed + suffix;
const pass = Object.freeze({
  choice: 'reviewed',
  status: 'changed',
  start: prefix.length,
  note: 'Tighter verbs.',
  original,
  reviewed,
});

function note(quote, start) {
  return Object.freeze({
    id: 'n-' + start,
    start,
    end: start + quote.length,
    quote,
    body: 'Keep this.',
    resolved: false,
  });
}

test('editorial choice is reversible and targets only the intended occurrence', () => {
  const anchors = [
    note('Sal', 0),
    note(reviewed, prefix.length),
    note('gate', text.indexOf('gate', prefix.length)),
    note('key', text.indexOf('key')),
  ];
  const first = switchPass(pass, 'first', text, anchors);
  assert.equal(first.text, prefix + original + suffix);
  assert.equal(first.caret, prefix.length + original.length);
  assert.deepEqual(
    first.comments.map((n) => n.quote),
    ['Sal', original, 'gate', 'key'],
  );
  assert.ok(first.comments.every((n) => n.quote === first.text.slice(n.start, n.end)));
  const result = switchPass(first.editorial, 'reviewed', first.text, first.comments);
  assert.equal(result.text, text);
  assert.deepEqual(result.comments, anchors);
  assert.deepEqual(result.editorial, pass);
});

test('unrelated typing and Unicode input preserve the anchor, editing a suggestion protects the writer’s words', () => {
  const pre = '🌘 ';
  let state = trackPass(pass, text, pre + text, [0, 0]);
  assert.equal(state.start, pass.start + pre.length);
  const extended = pre + text + ' Now what?';
  state = trackPass(state, pre + text, extended, [pre.length + text.length, pre.length + text.length]);
  assert.equal(
    switchPass(state, 'first', extended, []).text,
    pre + prefix + original + suffix + ' Now what?',
  );
  const inside = state.start + 4;
  const manual = extended.slice(0, inside) + 'almost ' + extended.slice(inside);
  const edited = trackPass(state, extended, manual, [inside, inside]);
  assert.equal(edited.start, -1);
  assert.equal(canSwitch(edited, manual), false);
  assert.equal(switchPass(edited, 'first', manual, []), null);
  assert.equal(canSwitch(state, extended), true);
});

test('old reviews, stale offsets, skipped checks and repeated clicks cannot replace text', () => {
  for (const candidate of [
    undefined,
    { ...pass, status: 'skipped' },
    { ...pass, status: 'unchanged' },
    { ...pass, original: '' },
    { ...pass, start: pass.start + 2 },
    { ...pass, start: -1 },
  ])
    assert.equal(switchPass(candidate, 'first', text, []), null);
  assert.equal(switchPass(pass, 'reviewed', text, []), null);
  assert.equal(switchPass(pass, 'unknown', text, []), null);
});

test('the first pass, creative direction, draft options and original review baseline persist together', () => {
  const result = switchPass(pass, 'first', text, []);
  const draft = {
    id: 'story',
    voice: '',
    brief: 'At the gate',
    reference: '',
    title: 'Untitled',
    action: 'continue',
    text: result.text,
    craft: false,
    editorial: true,
    creative: { tense: 'Past' },
    review: {
      start: prefix.length,
      end: prefix.length,
      original: prefix + suffix,
      action: 'continue',
      editorial: result.editorial,
    },
  };
  const db = { schema: 1, voices: [{ id: 'a', name: 'Voice', samples: [], notes: [] }], drafts: [draft] };
  const restored = validate(JSON.parse(JSON.stringify(db))).drafts[0];
  assert.deepEqual(restored, draft);
  assert.equal(switchPass(restored.review.editorial, 'reviewed', restored.text, []).text, text);
});
