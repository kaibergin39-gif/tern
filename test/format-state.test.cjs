'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const fmt = require('../ui/format-state.js');
const { Store } = require('../lib/store.cjs');

const block = (start, kind) => ({ start, kind });
const mark = (start, end, kind = 'bold') => ({ start, end, kind });
const style = (blocks = [], marks = []) => ({ blocks, marks });
const run = (text, bold = false, italic = false) => ({ text, bold, italic });

test('Plain paragraphs keep punctuation, mixed legacy line endings, tabs and empty lines', () => {
  const text = '\t~~a~~\r\n\n# **literal**\r';
  assert.deepEqual(fmt.lines(text), [
    { start: 0, kind: 'p', number: 0, runs: [run('\t~~a~~')] },
    { start: 8, kind: 'p', number: 0, runs: [] },
    { start: 9, kind: 'p', number: 0, runs: [run('# **literal**')] },
    { start: 23, kind: 'p', number: 0, runs: [] },
  ]);
  assert.deepEqual(fmt.lines('', style([block(0, 'h1')])), [{ start: 0, kind: 'h1', number: 0, runs: [] }]);
  assert.equal(fmt.remap(undefined, 'before', 'after'), undefined);
});

test('Inline marks split into text runs at UTF-16 boundaries and paragraph breaks', () => {
  const state = style([block(0, 'h3'), block(8, 'quote')], [mark(1, 5), mark(3, 10, 'italic')]);
  const text = 'a🛶bcde\nfgh';
  assert.deepEqual(fmt.lines(text, state), [
    {
      start: 0,
      kind: 'h3',
      number: 0,
      runs: [run('a'), run('🛶', true), run('bc', true, true), run('de', false, true)],
    },
    { start: 8, kind: 'quote', number: 0, runs: [run('fg', false, true), run('h')] },
  ]);
  assert.deepEqual(fmt.lines('x', style([], [mark(0, 1, 'italic'), mark(0, 1)]))[0].runs, [
    run('x', true, true),
  ]);
});

test('Only consecutive numbered items continue numbering', () => {
  const kinds = ['p', 'h1', 'h2', 'number', 'number', 'bullet', 'number', 'quote', 'number'];
  const state = style(kinds.slice(1).map((kind, i) => block(i * 2 + 2, kind)));
  const lines = fmt.lines(kinds.map(() => 'x').join('\n'), state);
  assert.deepEqual(
    lines.map((l) => l.kind),
    kinds,
  );
  assert.deepEqual(
    lines.map((l) => l.number),
    [0, 0, 0, 1, 2, 0, 1, 0, 1],
  );
});

test('Corrections preserve emphasis, including repeated and uniformly styled selections', () => {
  const before = 'teh teh\nHere';
  const state = style([block(0, 'h2'), block(8, 'number')], [mark(4, 7), mark(4, 7, 'italic')]);
  const copy = structuredClone(state);
  assert.deepEqual(fmt.remap(state, before, 'teh the\nHere', [4, 7]), state);
  assert.deepEqual(
    fmt.remap(state, before, 'teh the long\nHere', [4, 7]),
    style([block(0, 'h2'), block(13, 'number')], [mark(4, 12), mark(4, 12, 'italic')]),
  );
  assert.deepEqual(
    fmt.remap(state, before, 'the first teh\nHere', [0, 3]),
    style([block(0, 'h2'), block(14, 'number')], [mark(10, 13), mark(10, 13, 'italic')]),
  );
  assert.deepEqual(state, copy, 'Review and undo snapshots must remain intact');
  assert.equal(fmt.remap(style([], [mark(0, 3)]), 'teh', '', [0, 3]), undefined);
  assert.deepEqual(fmt.remap(style([], [mark(0, 3)]), 'teh', 'tehh', [2, 2]), style([], [mark(0, 4)]));
  assert.deepEqual(fmt.remap(style([], [mark(0, 3)]), 'teh', 'tehh', [3, 3]), style([], [mark(0, 3)]));
});

test('Changing the editorial pass preserves emphasis on matches and unrelated paragraphs', () => {
  const before = 'One\nA red wave rocked the boat.\nTwo';
  const next = 'One\nA fierce blue wave nearly capsized the boat.\nTwo';
  const state = style(
    [block(0, 'h1'), block(4, 'quote'), block(before.indexOf('Two'), 'bullet')],
    [mark(0, 3), mark(before.indexOf('wave'), before.indexOf('wave') + 4, 'italic')],
  );
  const expected = style(
    [block(0, 'h1'), block(4, 'quote'), block(next.indexOf('Two'), 'bullet')],
    [mark(0, 3), mark(next.indexOf('wave'), next.indexOf('wave') + 4, 'italic')],
  );
  assert.deepEqual(fmt.remap(state, before, next, [4, before.lastIndexOf('\n')]), expected);
  assert.deepEqual(fmt.remap(state, before, next), expected);
  assert.deepEqual(fmt.remap(expected, next, before), state);
  assert.deepEqual(fmt.remap(state, before, before + '\n\nLater.'), state);
});

test('Moving line boundaries keeps headings aligned and removes styles of deleted lines', () => {
  const before = 'A\nB\nC';
  const state = style([block(0, 'h1'), block(2, 'h2'), block(4, 'h3')]);
  assert.deepEqual(fmt.remap(state, before, 'A\nC', [2, 4]), style([block(0, 'h1'), block(2, 'h3')]));
  assert.deepEqual(
    fmt.remap(state, before, 'A\n\nC', [2, 3]),
    style([block(0, 'h1'), block(2, 'h2'), block(3, 'h3')]),
  );
  assert.deepEqual(
    fmt.remap(state, before, 'New\nA\nB\nC', [0, 0]),
    style([block(4, 'h1'), block(6, 'h2'), block(8, 'h3')]),
  );
  assert.deepEqual(fmt.remap(state, before, 'A\nBC', [3, 4]), style([block(0, 'h1'), block(2, 'h2')]));
  assert.deepEqual(
    fmt.remap(state, before, 'One\nTwo\nThree', [0, 5]),
    style([block(0, 'h1'), block(4, 'h2'), block(8, 'h3')]),
  );
});

test('The library persists draft and review formatting and rejects invalid replacements atomically', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tern-format-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = new Store(dir);
  const draft = {
    id: 'scene',
    title: 'Opening',
    text: '🌳\nA tree',
    brief: '',
    reference: '',
    voice: '',
    formatting: style([block(3, 'bullet')], [mark(0, 2)]),
    review: {
      original: 'Tree',
      action: 'rewrite',
      start: 0,
      end: 4,
      originalFormatting: style([block(0, 'h2')], [mark(0, 4, 'italic')]),
    },
  };
  const data = {
    schema: 1,
    editorVersion: 2,
    started: true,
    active: draft.id,
    voices: [{ id: 'one', name: 'One', samples: [], notes: [] }],
    drafts: [draft],
  };
  store.write(data);
  assert.deepEqual(store.read().drafts[0], draft);
  for (const formatting of [
    null,
    {},
    style([block(0, 'not-a-style')]),
    style([block(2, 'quote')]),
    style([block(3, 'h2'), block(3, 'h3')]),
    style([], [mark(0, 1)]),
    style([], [mark(1, 2)]),
    style([], [mark(3, 400001)]),
    style([], [mark(3, 3)]),
    style([], [mark(3, 5, 'script')]),
    style([], [mark(3, 7), mark(5, 8)]),
    style([], [mark(3, 7), mark(0, 2, 'italic')]),
  ]) {
    const changed = structuredClone(data);
    changed.drafts[0].formatting = formatting;
    assert.throws(() => store.write(changed));
  }
  const changed = structuredClone(data);
  changed.drafts[0].review.originalFormatting = style([], [mark(0, 5)]);
  assert.throws(() => store.write(changed));
  assert.deepEqual(store.read().drafts[0], draft);
});

test('Word type and layout survive overlapping emphasis, corrections and inserted paragraphs', () => {
  const type = { font: 'Georgia', size: 28, color: '223344' };
  const layout = { align: 'center', line: 360, before: 120, firstLine: 360 };
  const source = style(
    [{ kind: 'p', start: 6, layout }],
    [mark(6, 9, 'underline'), mark(6, 9, 'strike'), { ...mark(6, 15, 'type'), type }],
  );
  const after = fmt.remap(source, 'Night\nTeh quiet', 'Night\nThose quiet', [6, 9]);
  const next = fmt.remap(after, 'Night\nThose quiet', 'Day\nNight\nThose quiet', [0, 0]);
  const lines = fmt.lines('Day\nNight\nThose quiet', next);
  assert.deepEqual(lines[2].layout, layout);
  assert.deepEqual(lines[2].runs, [
    { ...run('Those'), underline: true, strike: true, type },
    { ...run(' quiet'), type },
  ]);
  const multi = style(
    [],
    ['ABCDEF', 'CCDDEE', '111111'].map((color, i) => ({
      ...mark(i * 2, i * 2 + 2, 'type'),
      type: { color },
    })),
  );
  const changed = fmt.remap(multi, 'abcdef', 'abcd123ef', [4, 4]);
  assert.deepEqual(
    fmt.lines('abcd123ef', changed)[0].runs.map((r) => r.type?.color),
    ['ABCDEF', 'CCDDEE', undefined, '111111'],
  );
});

test('Word layout and type have a bounded vocabulary for storage, the editor and export', () => {
  for (const type of [
    { font: 'x"; url(test)' },
    { size: 0 },
    { size: 10000 },
    { color: 'red' },
    { color: 'ABDCXX' },
    { style: 'anything' },
    {},
  ])
    assert.throws(() => fmt.validate('abc', style([], [{ ...mark(0, 1, 'type'), type }])));
  for (const layout of [
    { align: 'url()' },
    { line: 119 },
    { before: -5 },
    { firstLine: 1.2 },
    { margin: '1pt' },
    {},
  ])
    assert.throws(() => fmt.validate('abc', style([{ ...block(0, 'p'), layout }])));
});
