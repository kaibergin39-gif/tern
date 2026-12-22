'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { remap, diff } = require('../ui/edits.js');

function note(text, start, end) {
  return Object.freeze({
    id: 'm' + start + '-' + end,
    start,
    end,
    quote: text.slice(start, end),
    body: 'More detail here',
    resolved: true,
  });
}

function at(c) {
  return [c.start, c.end, c.quote];
}

test('the isolated browser script exposes the same two utilities', () => {
  const window = {};
  vm.runInNewContext(fs.readFileSync(require.resolve('../ui/edits.js'), 'utf8'), { window });
  assert.equal(typeof window.TernEdits.remap, 'function');
  assert.equal(typeof window.TernEdits.diff, 'function');
});

test('typing inside expands a note, typing at either edge stays outside', () => {
  const text = 'a cat sits';
  const c = note(text, 2, 5);
  for (const [pos, expected] of [
    [0, [4, 7, 'cat']],
    [2, [4, 7, 'cat']],
    [4, [2, 7, 'ca🐈t']],
    [5, [2, 5, 'cat']],
    [8, [2, 5, 'cat']],
  ]) {
    const next = text.slice(0, pos) + '🐈' + text.slice(pos);
    const [result] = remap([c], text, next);
    assert.deepEqual(at(result), expected);
    assert.deepEqual({ ...result, start: c.start, end: c.end, quote: c.quote }, c);
  }
  assert.deepEqual(at(c), [2, 5, 'cat']);
});

test('exact rewrites, overlapping ranges and deletion preserve unambiguous anchors', () => {
  const text = '0123456789';
  const notes = [
    [0, 3],
    [0, 5],
    [2, 8],
    [3, 7],
    [3, 6],
    [4, 6],
    [4, 7],
    [5, 9],
    [7, 9],
  ].map(([start, end]) => note(text, start, end));
  const result = remap(notes, text, '012hi789', [3, 7]);
  assert.deepEqual(result.map(at), [
    [0, 3, '012'],
    [0, 3, '012'],
    [2, 6, '2hi7'],
    [3, 5, 'hi'],
    [-1, -1, '345'],
    [-1, -1, '45'],
    [-1, -1, '456'],
    [5, 7, '78'],
    [5, 7, '78'],
  ]);
  assert.deepEqual(remap(notes, text, '012789').map(at), [
    [0, 3, '012'],
    [0, 3, '012'],
    [2, 4, '27'],
    [-1, -1, '3456'],
    [-1, -1, '345'],
    [-1, -1, '45'],
    [-1, -1, '456'],
    [3, 5, '78'],
    [3, 5, '78'],
  ]);
  const [detached] = remap([result[3]], '012hi789', '');
  assert.deepEqual(remap([detached], '', 'hi').map(at), [[-1, -1, 'hi']]);
});

test('exact beforeinput range disambiguates edits in repeated text, stale hints fall back', () => {
  const a = note('ababab', 0, 2),
    b = note('ababab', 2, 4),
    c = note('ababab', 4, 6);
  assert.deepEqual(remap([a, b, c], 'ababab', 'abab', [2, 4]).map(at), [
    [0, 2, 'ab'],
    [-1, -1, 'ab'],
    [2, 4, 'ab'],
  ]);
  assert.deepEqual(remap([a, b, c], 'ababab', 'abababab', [2, 2]).map(at), [
    [0, 2, 'ab'],
    [4, 6, 'ab'],
    [6, 8, 'ab'],
  ]);
  assert.deepEqual(remap([a, b, c], 'ababab', 'aXXbabab', [4, 6]).map(at), [
    [0, 4, 'aXXb'],
    [4, 6, 'ab'],
    [6, 8, 'ab'],
  ]);
  assert.deepEqual(remap([a, b, c], 'ababab', 'ababab', [0, 6]), [a, b, c]);
});

test('a shared UTF-16 surrogate does not split a replaced emoji', () => {
  const a = note('🌱', 0, 2);
  assert.deepEqual(remap([a], '🌱', '🌿').map(at), [[0, 2, '🌿']]);
  assert.deepEqual(remap([a], '🌱', '🌿 then').map(at), [[0, 7, '🌿 then']]);
  assert.deepEqual(remap([a], '🌱', '').map(at), [[-1, -1, '🌱']]);
});

test('all small range combinations keep every quote consistent and preserve detached text', () => {
  const before = 'abaaba';
  const anchors = [];
  for (let i = 0; i < before.length; i++) {
    for (let j = i + 1; j <= before.length; j++) anchors.push(note(before, i, j));
  }
  for (let from = 0; from <= before.length; from++) {
    for (let to = from; to <= before.length; to++) {
      for (const edit of ['', 'a', 'aba', '🪶', '\n\nX']) {
        const after = before.slice(0, from) + edit + before.slice(to);
        const result = remap(anchors, before, after, [from, to]);
        result.forEach(({ start, end, quote }, i) => {
          if (start === -1) {
            assert.equal(end, -1);
            assert.equal(quote, anchors[i].quote);
          } else {
            assert.ok(0 <= start && start < end && end <= after.length);
            assert.equal(quote, after.slice(start, end));
          }
        });
      }
    }
  }
});

function checkDiff(a, b) {
  const out = diff(a, b);
  const rebuild = (exclude) =>
    out
      .filter((x) => x.type !== exclude)
      .map((x) => x.text)
      .join('');
  assert.equal(rebuild('insert'), a);
  assert.equal(rebuild('delete'), b);
  out.forEach(({ type, text }, i) => {
    assert.ok(['equal', 'delete', 'insert'].includes(type));
    assert.notEqual(out[i - 1]?.type, type);
    assert.ok(text);
  });
  return out;
}

test('review compares whole words and groups adjacent changes, preserving punctuation and whitespace', () => {
  assert.deepEqual(checkDiff('A fine day.\n\n', 'A still evening.\n\n'), [
    { type: 'equal', text: 'A ' },
    { type: 'delete', text: 'fine day' },
    { type: 'insert', text: 'still evening' },
    { type: 'equal', text: '.\n\n' },
  ]);
  assert.deepEqual(checkDiff('She went.', 'She went to school.'), [
    { type: 'equal', text: 'She went' },
    { type: 'insert', text: ' to school' },
    { type: 'equal', text: '.' },
  ]);
  assert.deepEqual(
    checkDiff('I’d write here', 'I’ll write there').map((x) => x.text),
    ['I’d', 'I’ll', ' write ', 'here', 'there'],
  );
  const cases = [
    '',
    '  ',
    'a',
    'a a',
    ' \t\r\n\n',
    'A\nhello\n',
    '你好，世界。',
    '🧑🏽‍🤝‍🧑🏻🌿',
    '𝓐... 🐈',
    '<img/> & “hello”!',
    'Cafe\u0301.',
  ];
  for (const a of cases) for (const b of cases) checkDiff(a, b);
});

test('large dissimilar inputs fall back to bounded, reversible block comparisons', () => {
  const before = 'Start ' + 'apple '.repeat(4000) + 'end';
  const after = 'Start ' + 'pear '.repeat(4000) + 'end';
  assert.equal(checkDiff(before, after).length, 4);
  assert.equal(checkDiff('Hi! '.repeat(100000), 'Bye.'.repeat(100000)).length, 2);
});
