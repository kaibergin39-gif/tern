'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { unzipSync, strFromU8 } = require('fflate');
const { SaxesParser } = require('saxes');
const { readDocument } = require('../lib/import.cjs');
const { renderDocument } = require('../lib/document-formats.cjs');

const sample = '  # Opening\t“Écoutez.” 🌿 \r\n\r\n\t**Literal** <&>  \n';

test('Markdown and text save precisely the editor body as UTF-8', async () => {
  for (const format of ['md', 'txt']) {
    assert.deepEqual(await renderDocument(format, sample), Buffer.from(sample));
    assert.deepEqual(await renderDocument(format, ''), Buffer.alloc(0));
  }
});

function parseDocx(bytes) {
  const parts = unzipSync(bytes);
  assert.deepEqual(Object.keys(parts).sort(), ['[Content_Types].xml', '_rels/.rels', 'word/document.xml']);
  for (const part of Object.values(parts)) new SaxesParser({ xmlns: true }).write(strFromU8(part)).close();
  assert.match(strFromU8(parts['_rels/.rels']), /relationships\/officeDocument" Target="word\/document.xml"/);
  assert.match(strFromU8(parts['[Content_Types].xml']), /wordprocessingml\.document\.main\+xml/);
  const xml = strFromU8(parts['word/document.xml']);
  const paragraphs = [];
  const parser = new SaxesParser({ xmlns: true });
  parser.on('opentag', ({ local }) => {
    if (local === 'p') paragraphs.push('');
    if (local === 'tab') paragraphs[paragraphs.length - 1] += '\t';
  });
  parser.on('text', (value) => (paragraphs[paragraphs.length - 1] += value));
  parser.write(xml).close();
  return { xml, paragraphs };
}

test('Word saves spaces, tabs, line endings and blank paragraphs in a minimal OOXML package', async () => {
  const text = sample + '日本語\t\tمرحبا\rFíor!\n';
  const { xml, paragraphs } = parseDocx(await renderDocument('docx', text));
  assert.deepEqual(paragraphs, text.split(/\r\n?|\n/));
  assert.match(xml, /<w:t xml:space="preserve">  # Opening/);
  assert.deepEqual(parseDocx(await renderDocument('docx', '')).paragraphs, ['']);
});

test('Word keeps markup and field codes inert and replaces only non-XML characters', async () => {
  const tags = '</w:t><w:fldSimple w:instr="HYPERLINK"/><w:t> ]]> &amp; 🚂';
  const { xml, paragraphs } = parseDocx(await renderDocument('docx', tags + '\x01\ud800\ufffe'));
  assert.doesNotMatch(xml, /<w:fldSimple|<w:hyperlink|<w:drawing/);
  assert.deepEqual(paragraphs, [tags + '\ufffd\ufffd\ufffd']);
});

test('Tern can read its own saved Word drafts', async (t) => {
  const dir = await fs.mkdtemp(path.join(tmpdir(), 'tern-word-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'An opening.docx');
  const text = 'The next train left at five.\n\n“Going home?”\t<Maybe> & then some.';
  await fs.writeFile(file, await renderDocument('docx', text));
  assert.deepEqual(await readDocument(file), { title: 'An opening', text });
});

test('PDF template permits only its exact style block and local fonts', async () => {
  const html = await fs.readFile(path.join(__dirname, '../lib/print.html'), 'utf8');
  const style = html.match(/<style>([\s\S]+?)<\/style>/)[1].replaceAll('\r\n', '\n');
  const sha = createHash('sha256').update(style).digest('base64');
  assert.ok(
    html.includes(`default-src 'none'; script-src 'none'; style-src 'sha256-${sha}'; font-src 'self'`),
  );
  assert.doesNotMatch(html, /<script|https?:|unsafe-inline|unsafe-eval/i);
});

test('Unexpected formats and oversized inputs fail before rendering', async () => {
  for (const format of ['html', 'DOC', 'rtf', '../txt', undefined, 'toString'])
    await assert.rejects(renderDocument(format, 'Draft'), /Choose Word/);
  await assert.rejects(renderDocument('docx', { text: 'Draft' }), /valid draft/);
  await assert.rejects(renderDocument('pdf', 'a'.repeat(400001)), /valid draft/);
  await assert.rejects(renderDocument('pdf', '\n'.repeat(20001)), /Too many lines/);
});

function formattedDraft() {
  const phrases = [
    ['h1', 'Downstream'],
    ['p', 'Hear it now.'],
    ['bullet', 'A lantern'],
    ['bullet', 'A coat'],
    ['h2', 'Arrival'],
    ['number', 'Wait for the bells'],
    ['number', 'Take the ferry'],
    ['quote', 'Keep moving'],
    ['h3', 'Sunrise'],
    ['number', 'Leave now'],
  ];
  let text = '';
  const blocks = [];
  for (const [kind, words] of phrases) {
    if (text) text += '\n';
    if (kind !== 'p') blocks.push({ kind, start: text.length });
    text += words;
  }
  const span = (kind, word) => ({ kind, start: text.indexOf(word), end: text.indexOf(word) + word.length });
  const marks = [span('bold', 'Hear it'), span('italic', 'it now')];
  return { text, formatting: { blocks, marks } };
}

test('Word saves native headings, emphasis, quote style, and distinct numbered lists', async (t) => {
  const { text, formatting } = formattedDraft();
  const bytes = await renderDocument('docx', text, formatting);
  const parts = unzipSync(bytes);
  for (const part of Object.values(parts)) new SaxesParser({ xmlns: true }).write(strFromU8(part)).close();
  const body = strFromU8(parts['word/document.xml']);
  const definitions = strFromU8(parts['word/styles.xml']);
  const numbering = strFromU8(parts['word/numbering.xml']);
  const rels = strFromU8(parts['word/_rels/document.xml.rels']);
  for (const style of ['Heading1', 'Heading2', 'Heading3', 'Quote', 'ListParagraph']) {
    assert(body.includes('<w:pStyle w:val="' + style + '"/>'));
    assert(definitions.includes('w:styleId="' + style + '"'));
  }
  assert.match(rels, /Target="styles.xml"/);
  assert.match(rels, /Target="numbering.xml"/);
  assert.match(body, /<w:b\/><w:bCs\/><w:i\/><w:iCs\/><\/w:rPr><w:t xml:space="preserve">it<\/w:t>/);
  assert.match(numbering, /<w:numFmt w:val="bullet"/);
  assert.match(numbering, /<w:numFmt w:val="decimal"/);
  assert.deepEqual(
    [...body.matchAll(/<w:numId w:val="(\d+)"/g)].map((m) => Number(m[1])),
    [1, 1, 2, 2, 3],
  );
  assert.equal((numbering.match(/<w:startOverride w:val="1"/g) || []).length, 2);
  const dir = await fs.mkdtemp(path.join(tmpdir(), 'tern-word-styles-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'Downstream.docx');
  await fs.writeFile(file, bytes);
  // The text importer separates Word paragraphs with an empty line.
  assert.equal((await readDocument(file)).text, text.replaceAll('\n', '\n\n'));
});

test('Markdown serializes all paragraph styles and overlapping marks. Plain text omits them.', async () => {
  const { text, formatting } = formattedDraft();
  const md = await renderDocument('md', text, formatting);
  assert.equal(
    md.toString(),
    [
      '# Downstream',
      '**Hear** ***it*** *now*.',
      '- A lantern\n- A coat',
      '## Arrival',
      '1. Wait for the bells\n2. Take the ferry',
      '> Keep moving',
      '### Sunrise',
      '1. Leave now',
    ].join('\n\n'),
  );
  assert.equal((await renderDocument('txt', text, formatting)).toString(), text);
  assert.equal((await renderDocument('md', sample, { blocks: [], marks: [] })).toString(), sample);
});

test('Markdown keeps literal markup inert, Unicode marks aligned and distinct adjacent styles intact', async () => {
  const text = '🌊 **literal** <img>\n1. Keep this\n# First\nAbeam';
  const start = text.lastIndexOf('Abeam');
  const formatting = {
    blocks: [{ kind: 'h1', start: 0 }],
    marks: [
      { kind: 'italic', start: 0, end: 2 },
      { kind: 'bold', start, end: start + 1 },
      { kind: 'italic', start: start + 1, end: text.length },
    ],
  };
  const md = (await renderDocument('md', text, formatting)).toString();
  assert.equal(
    md,
    '# *🌊* \\*\\*literal\\*\\* \\<img\\>\n\n1\\. Keep this\n\n\\# First\n\n<strong>A</strong><em>beam</em>',
  );
});

test('A malformed style cannot become a document element or a print tag', async () => {
  const bad = { blocks: [{ kind: 'script', start: 0 }], marks: [] };
  for (const format of ['docx', 'md', 'pdf'])
    await assert.rejects(renderDocument(format, 'Body', bad), /paragraph style/);
});
