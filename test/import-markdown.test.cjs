'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readMarkdown } = require('../lib/import-markdown.cjs');
const { renderDocument } = require('../lib/document-formats.cjs');
const { MAX_CHARS } = require('../lib/import-common.cjs');
const { lines, validate } = require('../ui/format-state.js');

function styles({ text, formatting }) {
  validate(text, formatting);
  return lines(text, formatting).map((line) => line.kind);
}
function emphasis({ text, formatting }) {
  return formatting.marks.map(({ kind, start, end }) => [kind, text.slice(start, end)]);
}

test('Markdown headings, quotes, numbered and bulleted paragraphs import with UTF-16 mark offsets', () => {
  const draft = readMarkdown(
    [
      'The last boat',
      '===',
      '',
      'A **blue** boat. 🪶 _Níl aon rud_ today.',
      '',
      'Before dawn',
      '---',
      '',
      '> The wind fell.  ',
      '> The bell rang.',
      '',
      '- A map',
      '- A torch',
      '',
      '### At noon ###',
      '',
      '1) Cast off',
      '2) Turn north',
      '',
      '#### First bank',
      '',
      '##### Second bank',
      '',
      '###### Third bank',
      '',
    ].join('\r\n'),
  );
  assert.equal(
    draft.text,
    'The last boat\nA blue boat. 🪶 Níl aon rud today.\nBefore dawn\nThe wind fell.\nThe bell rang.\nA map\nA torch\nAt noon\nCast off\nTurn north\nFirst bank\nSecond bank\nThird bank',
  );
  assert.deepEqual(styles(draft), [
    'h1',
    'p',
    'h2',
    'quote',
    'quote',
    'bullet',
    'bullet',
    'h3',
    'number',
    'number',
    'h4',
    'h5',
    'h6',
  ]);
  assert.deepEqual(emphasis(draft), [
    ['bold', 'blue'],
    ['italic', 'Níl aon rud'],
  ]);
  assert.equal(draft.simplified, undefined);
});

test('Nested, escaped and adjacent marks round-trip through Tern Markdown', async () => {
  const original = readMarkdown(
    '# 🪶 \\*literal\\* \\<img\\>\n\n1\\. Keep this\n\n<strong>A</strong><em>beam</em>\n\n**Hear** ***it*** *now*.\n\n**one _two_ three**',
  );
  assert.equal(original.text, '🪶 *literal* <img>\n1. Keep this\nAbeam\nHear it now.\none two three');
  assert.deepEqual(emphasis(original), [
    ['bold', 'A'],
    ['italic', 'beam'],
    ['bold', 'Hear it'],
    ['italic', 'it now'],
    ['bold', 'one two three'],
    ['italic', 'two'],
  ]);
  const md = await renderDocument('md', original.text, original.formatting);
  assert.deepEqual(readMarkdown(md.toString()), original);
});

test('Underline, strike and italic or bold can share a span', async () => {
  const draft = readMarkdown(
    '~~gone~~ and <u>this</u>, <del>that</del>, <s><strong><em><u>all</u></em></strong></s>.',
  );
  assert.equal(draft.text, 'gone and this, that, all.');
  assert.deepEqual(emphasis(draft), [
    ['strike', 'gone'],
    ['underline', 'this'],
    ['strike', 'that'],
    ['bold', 'all'],
    ['italic', 'all'],
    ['underline', 'all'],
    ['strike', 'all'],
  ]);
  assert.equal(draft.simplified, undefined);
  const md = await renderDocument('md', draft.text, draft.formatting);
  assert.deepEqual(readMarkdown(md.toString()), draft);
});

test('Line wraps, whitespace, empty paragraphs, list restarts and plain Markdown source survive import', async () => {
  const text = '\nOutward  \n  A path\nA river\n\nLost\nHomeward';
  const formatting = {
    blocks: [
      { start: 1, kind: 'h1' },
      { start: text.indexOf('  A path'), kind: 'number' },
      { start: text.indexOf('A river'), kind: 'number' },
      { start: text.indexOf('Lost'), kind: 'number' },
      { start: text.indexOf('Homeward'), kind: 'h2' },
    ],
    marks: [],
  };
  const source = (await renderDocument('md', text, formatting)).toString();
  const draft = readMarkdown(source);
  assert.deepEqual(draft, { text, formatting });
  assert.deepEqual(
    lines(draft.text, draft.formatting).map((l) => l.number),
    [0, 0, 1, 2, 0, 1, 0],
  );
  assert.equal(readMarkdown('# Line\n\n  Before  \nAfter\n\n\nLast').text, 'Line\n  Before\nAfter\n\nLast');
  assert.deepEqual(readMarkdown('One.\r\n\r\nTwo.\r\n'), { text: 'One.\n\nTwo.\n' });
});

test('Unknown HTML, links, images, code and tables stay inert and visible alongside editable styling', () => {
  const raw = [
    '<script>Never run this.</script>',
    'A <u class="x">tag</u> and <strong>unclosed.',
    '[Read](https://example.invalid/abc) ![bird](file:///birds.png)',
    '`**unparsed**`',
    '```js\n*literal*\n```',
    '| A | B |\n|---|---|\n| 1 | 2 |',
  ];
  for (const piece of raw) {
    const draft = readMarkdown('# Start\n\n' + piece + '\n\n**End**');
    assert.equal(draft.simplified, true);
    assert.equal(draft.text, 'Start\n' + piece + '\nEnd');
    assert.deepEqual(emphasis(draft), [['bold', 'End']]);
  }
});

test('Nested lists keep text and disclose flattening and numbering changes', () => {
  const draft = readMarkdown('3. One\n   - Two\n4. Three');
  assert.equal(draft.simplified, true);
  assert.equal(draft.text, 'One\nTwo\nThree');
  assert.deepEqual(styles(draft), ['number', 'bullet', 'number']);
});

test('Markdown import bounds the decoded body and parser depth and rejects binary or empty files', () => {
  const full = 'z'.repeat(MAX_CHARS);
  assert.equal(readMarkdown('**' + full + '**').text.length, MAX_CHARS);
  assert.throws(() => readMarkdown('# ' + full + 'x'), /400,000/);
  assert.throws(() => readMarkdown('>'.repeat(64) + 'too deep'), /smaller/);
  assert.throws(() => readMarkdown('x\x00y'), /UTF-8/);
  assert.throws(() => readMarkdown(' \n\t'), /No readable/);
});
