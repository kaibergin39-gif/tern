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
