'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { tmpdir } = require('node:os');
const { zipSync, strToU8 } = require('fflate');
const { readDocument, extensions } = require('../lib/import.cjs');

async function fixture(t, name, data) {
  const dir = await fs.mkdtemp(path.join(tmpdir(), 'tern-import-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, name);
  await fs.writeFile(file, data);
  return file;
}

function docx(body, prolog = '') {
  return zipSync({
    'word/document.xml': strToU8(
      prolog +
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
        body +
        '</w:body></w:document>',
    ),
    'word/comments.xml': strToU8('Unrelated comment'),
    'word/_rels/document.xml.rels': strToU8(
      '<Relationships><Relationship TargetMode="External" Target="https://invalid.invalid/" /></Relationships>',
    ),
  });
}

// A single-page PDF with inline content, a computed cross-reference table and no binary dependencies.
function pdf(content) {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    '<< /Length ' + Buffer.byteLength(content) + ' >>\nstream\n' + content + '\nendstream',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let output = '%PDF-1.4\n',
    xref = 'xref\n0 6\n0000000000 65535 f \n';
  for (const [i, obj] of objects.entries()) {
    xref += String(Buffer.byteLength(output)).padStart(10, '0') + ' 00000 n \n';
    output += i + 1 + ' 0 obj\n' + obj + '\nendobj\n';
  }
  return (
    output +
    xref +
    'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' +
    Buffer.byteLength(output) +
    '\n%%EOF\n'
  );
}

test('plain text, Markdown and BOM-tagged UTF-16 keep the original spelling, punctuation and source files', async (t) => {
  for (const ext of ['txt', 'md', 'markdown', 'docx', 'pdf']) assert.ok(extensions.includes(ext));
  const content = '“It’s time.”\r\n\r\nAprès. 東京';
  const file = await fixture(t, 'A story.v2.MD', content);
  assert.deepEqual(await readDocument(file), { title: 'A story.v2', text: '“It’s time.”\n\nAprès. 東京' });
  assert.equal(await fs.readFile(file, 'utf8'), content);
  const utf16 = await fixture(t, 'New.txt', Buffer.from('\uFEFF' + content, 'utf16le'));
  assert.equal((await readDocument(utf16)).text, '“It’s time.”\n\nAprès. 東京');
});

test('bad input is reported without paths or document contents', async (t) => {
  for (const [name, data, message] of [
    ['Private.txt', ' \t\r\n', /No readable/],
    ['Private.rtf', 'Private', /docx/],
    ['Private.txt', Buffer.from([255, 0, 1, 2]), /UTF-8/],
    ['Private.md', 'a'.repeat(400001), /400,000/],
    ['Private.docx', Buffer.from('not a zip'), /Word document/],
    ['Private.pdf', Buffer.from('not a pdf'), /PDF/],
  ]) {
    const file = await fixture(t, name, data);
    await assert.rejects(readDocument(file), (e) => {
      assert.match(e.message, message);
      assert.doesNotMatch(e.message, /Private|not a zip|not a pdf/);
      return true;
    });
  }
  const big = await fixture(t, 'Big.pdf', '');
  await fs.truncate(big, 20 * 1024 * 1024 + 1);
  await assert.rejects(readDocument(big), /20 MB/);
  await assert.rejects(readDocument(path.join(path.dirname(big), 'missing.txt')), /local copy/);
});

test('Word import joins runs and skips deleted text, fields, comments, hidden runs and relationships', async (t) => {
  const file = await fixture(
    t,
    'Story.docx',
    docx(
      '<w:p><w:r><w:t>Tom &amp; J</w:t></w:r><w:r><w:t>o</w:t><w:br/><w:t>were here.</w:t></w:r></w:p>' +
        '<w:p><w:del><w:r><w:t>Deleted</w:t></w:r></w:del><w:r><w:instrText>Hyperlink</w:instrText></w:r>' +
        '<w:r><w:rPr><w:vanish/></w:rPr><w:t>Hidden</w:t></w:r><w:r><w:t>End.</w:t></w:r></w:p>',
    ),
  );
  assert.deepEqual(await readDocument(file), { title: 'Story', text: 'Tom & Jo\nwere here.\n\nEnd.' });
});

test('Word import refuses a DTD and limits compressed text', async (t) => {
  const file = await fixture(
    t,
    'Story.docx',
    docx('<w:p/>', '<!DOCTYPE w:document [<!ENTITY x SYSTEM "file:///never">]>'),
  );
  await assert.rejects(readDocument(file), /Word document/);
  const tooMuch = await fixture(
    t,
    'Too much.docx',
    docx('<w:p><w:r><w:t>' + 'a'.repeat(400001) + '</w:t></w:r></w:p>'),
  );
  await assert.rejects(readDocument(tooMuch), /400,000/);
});

test('text PDF import joins ordinary line wraps and recognises paragraph breaks', async (t) => {
  const file = await fixture(
    t,
    'Local.pdf',
    pdf('BT /F1 12 Tf 72 650 Td (Hello,) Tj 0 -14 Td (world!) Tj 0 -28 Td (Next.) Tj ET'),
  );
  assert.deepEqual(await readDocument(file), { title: 'Local', text: 'Hello, world!\n\nNext.' });
});

test('image-only PDF provides a useful recovery path', async (t) => {
  const file = await fixture(t, 'Scan.pdf', pdf('0.4 g 120 400 150 100 re f'));
  await assert.rejects(readDocument(file), /scanned PDFs/);
});

test('Project import reads Markdown as styled text without changing sample import or legacy sources', async (t) => {
  const { parseStoredMarkdown } = require('../lib/import.cjs');
  const source = '# Opening\r\n\r\nThe **tide**.';
  const file = await fixture(t, 'Letters.MARKDOWN', Buffer.from('\uFEFF' + source, 'utf16le'));
  const rich = await readDocument(file, { project: true });
  const expected = {
    text: 'Opening\nThe tide.',
    formatting: {
      blocks: [{ start: 0, kind: 'h1' }],
      marks: [{ kind: 'bold', start: 12, end: 16 }],
    },
  };
  assert.deepEqual(rich, { title: 'Letters', ...expected });
  assert.deepEqual(await parseStoredMarkdown(source), expected);
  assert.deepEqual(await readDocument(file), { title: 'Letters', text: source.replaceAll('\r', '') });
  assert.deepEqual(await readDocument(await fixture(t, 'Notes.txt', source), { project: true }), {
    title: 'Notes',
    text: source.replaceAll('\r', ''),
  });
  const invalid = await fixture(t, 'Bad.md', Buffer.from([255, 0, 9]));
  await assert.rejects(readDocument(invalid, { project: true }), /UTF-8/);
});

test('Project worker sanitises Word errors and never mixes project styles into sample text', async (t) => {
  const file = await fixture(
    t,
    'Friday.docx',
    docx('<w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Night</w:t></w:r></w:p><w:p><w:r><w:t>Sky</w:t></w:r></w:p>'),
  );
  const doc = await readDocument(file, { project: true });
  assert.deepEqual(doc, {
    title: 'Friday',
    text: 'Night\nSky',
    formatting: { blocks: [], marks: [{ kind: 'bold', start: 0, end: 5 }] },
  });
  assert.deepEqual(await readDocument(file), { title: 'Friday', text: 'Night\n\nSky' });
  const invalid = await fixture(t, 'Hidden.docx', docx('<w:p/>', '<!DOCTYPE x>'));
  await assert.rejects(
    readDocument(invalid, { project: true }),
    (e) => /Word document/.test(e.message) && !/Hidden|DOCTYPE/.test(e.message),
  );
});
