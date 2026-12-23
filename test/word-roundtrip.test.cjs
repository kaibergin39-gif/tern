'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { unzipSync, zipSync, strToU8, strFromU8 } = require('fflate');
const { SaxesParser } = require('saxes');
const { readWord } = require('../lib/import-word.cjs');
const { saveWord } = require('../lib/word-roundtrip.cjs');
const { renderDocument } = require('../lib/document-formats.cjs');
const { makeWord } = require('../scripts/word-fixture.cjs');
const { remap } = require('../ui/word-state.js');
const { remap: remapFormatting } = require('../ui/format-state.js');

const read = (data) => readWord(data, { preserve: true });
const docKey = 'word/document.xml',
  notesKey = 'word/footnotes.xml';
const base = makeWord();
const parts = unzipSync(base);
const xml = strFromU8(parts[docKey]);
const main = (bytes) => strFromU8(unzipSync(bytes)[docKey]);
const replaceXML = (value) => zipSync({ ...parts, [docKey]: strToU8(value) });
function raw(body) {
  return replaceXML(xml.replace(/<w:body>[\s\S]*<\/w:body>/, '<w:body>' + body + '</w:body>'));
}
function edit(d, from, to, insert) {
  const next = d.text.slice(0, from) + insert + d.text.slice(to);
  const formatting = remapFormatting(d.formatting, d.text, next, [from, to]);
  if (formatting) d.formatting = formatting;
  else delete d.formatting;
  d.word = remap(d.word, d.text, next, [from, to]);
  d.text = next;
}
function replace(d, old, newText) {
  const start = d.text.indexOf(old);
  assert.notEqual(start, -1);
  edit(d, start, start + old.length, newText);
}
function unchanged(original, saved, except = [docKey]) {
  const a = unzipSync(original),
    b = unzipSync(saved);
  assert.deepEqual(Object.keys(a).sort(), Object.keys(b).sort());
  for (const name of Object.keys(a)) {
    if (!except.includes(name)) assert.deepEqual(a[name], b[name], name);
    if (name.endsWith('.xml') || name.endsWith('.rels'))
      new SaxesParser({ xmlns: true }).write(strFromU8(b[name])).close();
  }
}

test('Word save is byte-identical without edits and retains untouched package parts after editing', () => {
  const d = read(base);
  assert.deepEqual(saveWord(base, d), Buffer.from(base));
  replace(d, 'ferry', 'boat & tender 🛶');
  replace(d, '06:20', '9:23');
  replace(d, 'wind', 'tide');
  const bytes = saveWord(base, d);
  unchanged(base, bytes);
  const reopened = read(bytes);
  assert.deepEqual(reopened, d);
  const after = main(bytes);
  assert.equal(
    after,
    xml.replace('ferry', 'boat &amp; tender 🛶').replace('06:20', '9:23').replace('wind', 'tide'),
  );
});

test('Image resizing changes only drawing dimensions and footnote edits preserve their relationships and references', () => {
  const d = read(base);
  const image = d.word.objects.find((x) => x.kind === 'image');
  image.width /= 2;
  image.height /= 2;
  const resized = saveWord(base, d);
  unchanged(base, resized);
  assert.deepEqual(read(resized), d);
  d.word.notes['7'] = 'Rain & sun.\nA second line.';
  const annotated = saveWord(base, d);
  unchanged(resized, annotated, [notesKey]);
  assert.deepEqual(read(annotated), d);
  assert.match(strFromU8(unzipSync(annotated)[notesKey]), /Rain &amp; sun\./);
});

function footnoteSource(content) {
  const notes = strFromU8(parts[notesKey]).replace(
    /<w:footnote w:id="7">[\s\S]*?<\/w:footnote>/,
    '<w:footnote w:id="7">' + content + '</w:footnote>',
  );
  return zipSync({ ...parts, [notesKey]: strToU8(notes) });
}

test('A soft break in a footnote stays inside its own paragraph, away from subsequent italics', () => {
  const source = footnoteSource(
    '<w:p><w:r><w:footnoteRef/></w:r><w:r><w:t>Pilot notes</w:t><w:br/><w:t>Start at the pier.</w:t></w:r></w:p>' +
      '<w:p><w:r><w:rPr><w:i/></w:rPr><w:t>By the harbourmaster.</w:t></w:r></w:p>',
  );
  const d = read(source);
  assert.equal(d.word.notes['7'], 'Pilot notes\nStart at the pier.\nBy the harbourmaster.');
  d.word.notes['7'] = d.word.notes['7'].replace('pier', 'dock');
  const saved = saveWord(source, d);
  unchanged(source, saved, [notesKey]);
  assert.equal(
    strFromU8(unzipSync(saved)[notesKey]),
    strFromU8(unzipSync(source)[notesKey]).replace('pier', 'dock'),
  );
  d.word.notes['7'] = 'Pilot notes\nBy the harbourmaster.';
  assert.throws(() => saveWord(source, d), /Keep the line breaks/);
});

test('Trimming a note cannot delete a trailing paragraph with a Word-only object', () => {
  const source = footnoteSource(
    '<w:p><w:r><w:footnoteRef/><w:t>Pilot notes</w:t></w:r></w:p>' +
      '<w:p><w:r><w:t>Closing note</w:t><w:pict/></w:r></w:p>',
  );
  const d = read(source);
  d.word.notes['7'] = 'Pilot notes';
  assert.throws(() => saveWord(source, d), /Keep the line breaks/);
});

test('Word text replacement keeps precise repeated-word anchors on both sides of an inline reference', () => {
  const source = raw('<w:p><w:r><w:t>Rain</w:t><w:footnoteReference w:id="7"/><w:t>Rain</w:t></w:r></w:p>');
  const d = read(source);
  edit(d, 4, 8, 'North');
  const saved = saveWord(source, d);
  assert.deepEqual(read(saved), d);
  assert.match(main(saved), /<w:t>Rain<\/w:t><w:footnoteReference w:id="7"\/>/);
});

test('Direct emphasis changes split runs without losing language, proofing flags or highlight', () => {
  const source = raw(
    '<w:p><w:r><w:rPr><w:highlight w:val="yellow"/><w:lang w:val="en-GB"/></w:rPr><w:t>The green bridge</w:t></w:r></w:p>',
  );
  const d = read(source);
  d.formatting = { blocks: [], marks: [{ kind: 'bold', start: 4, end: 9 }] };
  const saved = saveWord(source, d);
  assert.deepEqual(read(saved), d);
  assert.equal(main(saved).match(/<w:highlight/g).length, 3);
  assert.equal(main(saved).match(/<w:lang/g).length, 3);
});

test('A page break, tab and nonbreaking hyphen retain their Word elements when adjacent words change', () => {
  const source = raw(
    '<w:p><w:r><w:t>Red</w:t><w:br w:type="page"/><w:t>Blue</w:t><w:tab/><w:t>Sea</w:t><w:noBreakHyphen/><w:t>salt</w:t></w:r></w:p>',
  );
  const d = read(source);
  replace(d, 'Red', 'On land');
  replace(d, 'Blue', 'On water');
  replace(d, 'Sea', 'River');
  replace(d, 'salt', 'bed');
  const saved = saveWord(source, d);
  assert.deepEqual(read(saved), d);
  assert.match(main(saved), /<w:br w:type="page"\/>/);
  assert.match(main(saved), /<w:tab\/>/);
  assert.match(main(saved), /<w:noBreakHyphen\/>/);
});

test('New list paragraphs inherit the existing nested level and numbering ID', () => {
  const d = read(base);
  const at = d.text.indexOf('Pack the charts');
  edit(d, at, at, 'Moor the boat\n');
  d.formatting.blocks.push({ start: at, kind: 'bullet' });
  d.formatting.blocks.sort((a, b) => a.start - b.start);
  const saved = saveWord(base, d);
  unchanged(base, saved);
  const result = read(saved);
  assert.equal(result.text, d.text);
  const index = d.text.slice(0, at).split('\n').length - 1;
  assert.equal(result.word.rows[index].list.level, 1);
  assert.equal(result.word.rows[index].list.id, '34');
  assert.equal(result.word.rows[index + 2].list.label, '2.');
});

test('Regular text-only paragraphs can be inserted or deleted and empty cells can receive text', () => {
  const source = raw(
    '<w:p><w:r><w:t>Old</w:t></w:r></w:p><w:p><w:r><w:t>New</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p/></w:tc></w:tr></w:tbl>',
  );
  const d = read(source);
  edit(d, 0, 4, '');
  edit(d, 0, 0, 'Before\nFirst\n');
  edit(d, d.text.length, d.text.length, 'Table text');
  const saved = saveWord(source, d);
  assert.equal(read(saved).text, 'Before\nFirst\nNew\nTable text');
  assert.equal(read(saved).word.rows.at(-1).cell.col, 0);
});

test('New numbered lists register parts in a minimal Word package without renumbering existing content', async () => {
  const data = await renderDocument('docx', 'First\nSecond');
  const d = read(data);
  d.formatting = {
    blocks: [
      { kind: 'number', start: 0 },
      { kind: 'number', start: 6 },
    ],
    marks: [],
  };
  const saved = saveWord(data, d);
  const files = unzipSync(saved);
  assert(files['word/numbering.xml']);
  assert.match(strFromU8(files['word/_rels/document.xml.rels']), /numbering.xml/);
  assert.match(strFromU8(files['[Content_Types].xml']), /numbering.xml/);
  assert.deepEqual(
    read(saved).word.rows.map((r) => r.list.label),
    ['1.', '2.'],
  );
});

test('Named nested list styles are continued without disabling Word numbering', () => {
  const source = raw('<w:p><w:pPr><w:pStyle w:val="ListBullet3"/></w:pPr><w:r><w:t>Start</w:t></w:r></w:p>');
  const d = read(source);
  edit(d, 5, 5, '\nFinish');
  d.formatting.blocks.push({ start: 6, kind: 'bullet' });
  const saved = saveWord(source, d);
  assert.deepEqual(
    read(saved).word.rows.map((row) => row.list.level),
    [2, 2],
  );
  assert.doesNotMatch(main(saved), /<w:numId w:val="0"/);
});

test('List Bullet 2 keeps its style and single-level numbering definition on Return', () => {
  const paragraph = (name, text) =>
    '<w:p><w:pPr><w:pStyle w:val="' + name + '"/></w:pPr><w:r><w:t>' + text + '</w:t></w:r></w:p>';
  const all = unzipSync(raw(paragraph('ListBullet', 'First') + paragraph('ListBullet2', 'Nested')));
  const style = (name, id) =>
    '<w:style w:type="paragraph" w:styleId="' +
    name +
    '"><w:pPr><w:numPr><w:numId w:val="' +
    id +
    '"/></w:numPr></w:pPr></w:style>';
  const numbering = (id) =>
    '<w:abstractNum w:abstractNumId="' +
    id +
    '"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/></w:lvl></w:abstractNum>';
  const instance = (id) => '<w:num w:numId="' + id + '"><w:abstractNumId w:val="' + id + '"/></w:num>';
  const styles = 'word/styles.xml',
    num = 'word/numbering.xml';
  all[styles] = strToU8(
    strFromU8(all[styles]).replace(
      '</w:styles>',
      style('ListBullet', 10) + style('ListBullet2', 11) + '</w:styles>',
    ),
  );
  all[num] = strToU8(
    '<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
      numbering(10) +
      numbering(11) +
      instance(10) +
      instance(11) +
      '</w:numbering>',
  );
  const source = zipSync(all);
  const d = read(source);
  edit(d, 12, 12, '\nNew');
  d.formatting.blocks.push({ start: 13, kind: 'bullet' });
  const saved = saveWord(source, d);
  unchanged(source, saved);
  const reopened = read(saved);
  assert.deepEqual(
    reopened.formatting.blocks.map((b) => b.kind),
    ['bullet', 'bullet', 'bullet'],
  );
  assert.deepEqual(
    reopened.word.rows.map((r) => r.list.level),
    [0, 1, 1],
  );
  assert.deepEqual(
    reopened.word.rows.map((r) => r.list.id),
    ['10', '11', '11'],
  );
  assert.doesNotMatch(main(saved), /<w:numPr>/);
});

test('New body text adjacent to a table stays outside the last cell', () => {
  const source = raw(
    '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Cell</w:t></w:r></w:p></w:tc></w:tr></w:tbl><w:p><w:r><w:t>Body</w:t></w:r></w:p>',
  );
  const d = read(source);
  edit(d, 5, 5, 'Before\n');
  const { word, text } = read(saveWord(source, d));
  assert.equal(text, d.text);
  assert.deepEqual(
    word.rows.map((r) => !!r.cell),
    [true, false, false],
  );
});

test('Word save refuses structural damage and never invalidates signed source packages', () => {
  const d = read(base);
  d.word.objects = [];
  assert.throws(() => saveWord(base, d), /preserve/);
  const signed = zipSync({ ...parts, '_xmlsignatures/sig1.xml': strToU8('<signature/>') });
  const next = read(signed);
  replace(next, 'ferry', 'boat');
  assert.throws(() => saveWord(signed, next), /signature/);
});

test('UTF-16 Word XML retains its encoding and hidden runs, fields and tracked deletions stay untouched', () => {
  const protectedRuns =
    '<w:r><w:rPr><w:vanish/></w:rPr><w:t>Hidden</w:t></w:r>' +
    '<w:del w:id="11" w:author="Author"><w:r><w:delText>Deleted</w:delText></w:r></w:del>' +
    '<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText>PAGE</w:instrText></w:r>' +
    '<w:r><w:fldChar w:fldCharType="end"/></w:r>';
  const source = raw('<w:p>' + protectedRuns + '<w:r><w:t>Morning</w:t></w:r></w:p>');
  const original = main(source).replace(/encoding="UTF-8"/i, 'encoding="UTF-16"');
  const data = zipSync({ ...parts, [docKey]: Buffer.from('\uFEFF' + original, 'utf16le') });
  const d = read(data);
  assert.equal(d.text, 'Morning');
  replace(d, 'Morning', 'Café ☕');
  const saved = saveWord(data, d);
  assert.equal(
    Buffer.from(unzipSync(saved)[docKey]).toString('utf16le'),
    '\uFEFF' + original.replace('Morning', 'Café ☕'),
  );
});
