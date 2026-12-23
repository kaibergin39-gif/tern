'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { zipSync, strToU8 } = require('fflate');
const { readWord } = require('../lib/import-word.cjs');
const { renderDocument } = require('../lib/document-formats.cjs');
const { validate } = require('../ui/format-state.js');

const word = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const strict = 'http://purl.oclc.org/ooxml/wordprocessingml/main';
const run = (text, props = '') => '<w:r><w:rPr>' + props + '</w:rPr><w:t>' + text + '</w:t></w:r>';
const p = (children, props = '') => '<w:p><w:pPr>' + props + '</w:pPr>' + children + '</w:p>';
const ref = (id) => '<w:pStyle w:val="' + id + '"/>';
const numbered = (id, level = 0) =>
  '<w:numPr><w:ilvl w:val="' + level + '"/><w:numId w:val="' + id + '"/></w:numPr>';
function fixture(body, { styles, numbering, uri = word, extra = {} } = {}) {
  const part = (name, content) =>
    strToU8('<w:' + name + ' xmlns:w="' + uri + '">' + content + '</w:' + name + '>');
  const files = { 'word/document.xml': part('document', '<w:body>' + body + '</w:body>') };
  if (styles) files['word/styles.xml'] = part('styles', styles);
  if (numbering) files['word/numbering.xml'] = part('numbering', numbering);
  return zipSync({ ...files, ...extra });
}
const texts = ({ text, formatting }) => formatting.marks.map((m) => [text.slice(m.start, m.end), m.kind]);

test('Word import keeps a styled Tern manuscript including spaces, tabs, blank paragraphs and overlapping runs', async () => {
  const lines = [
    '  River & sea',
    'one',
    'two',
    'four',
    'five',
    'six',
    'three',
    'oak',
    'elm',
    '“Hello”',
    '',
    'one\ttwo 🦊',
    '   ',
  ];
  const kinds = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'quote', 'bullet', 'bullet', 'number', null, null, null];
  const text = lines.join('\n');
  const blocks = lines.flatMap((_, i) =>
    kinds[i] ? [{ start: lines.slice(0, i).join('\n').length + (i ? 1 : 0), kind: kinds[i] }] : [],
  );
  const start = text.lastIndexOf('one');
  const marks = [
    { start: 2, end: 7, kind: 'italic' },
    { start, end: start + 7, kind: 'bold' },
    { start: start + 4, end: text.indexOf('🦊') + 2, kind: 'italic' },
    { start: start + 4, end: start + 7, kind: 'underline' },
    { start: start + 4, end: start + 7, kind: 'strike' },
  ];
  const formatting = { blocks, marks };
  const read = readWord(await renderDocument('docx', text, formatting));
  assert.deepEqual(read, { text, formatting });
  assert.deepEqual(readWord(await renderDocument('docx', text)), { text });
});

test('Word uses outline levels, localised names, inherited paragraph and character properties and direct overrides', () => {
  const styles =
    '<w:style w:type="paragraph" w:styleId="base"><w:pPr><w:outlineLvl w:val="3"/></w:pPr><w:rPr><w:b/></w:rPr></w:style>' +
    '<w:style w:type="paragraph" w:styleId="chapter"><w:basedOn w:val="base"/></w:style>' +
    '<w:style w:type="paragraph" w:styleId="foreign"><w:name w:val="Überschrift 5"/></w:style>' +
    '<w:style w:type="paragraph" w:styleId="Quote"><w:rPr><w:i/></w:rPr></w:style>' +
    '<w:style w:type="character" w:styleId="s"><w:rPr><w:b/></w:rPr></w:style>' +
    '<w:style w:type="character" w:styleId="child"><w:basedOn w:val="s"/><w:rPr><w:u w:val="single"/></w:rPr></w:style>';
  const body =
    p(run('One'), ref('chapter')) +
    p(run('Two'), ref('foreign')) +
    p(run('Three'), ref('Heading6')) +
    p(
      run('a') +
        run('b', '<w:i w:val="0"/><w:rStyle w:val="child"/>') +
        run('c', '<w:rStyle w:val="child"/><w:b w:val="false"/><w:u w:val="none"/><w:strike/>'),
      ref('Quote'),
    );
  const read = readWord(fixture(body, { styles, uri: strict }));
  validate(read.text, read.formatting);
  assert.equal(read.text, 'One\nTwo\nThree\nabc');
  assert.equal(read.simplified, undefined);
  assert.deepEqual(
    read.formatting.blocks.map((b) => b.kind),
    ['h4', 'h5', 'h6', 'quote'],
  );
  assert.deepEqual(texts(read), [
    ['a', 'italic'],
    ['b', 'bold'],
    ['b', 'underline'],
    ['c', 'italic'],
    ['c', 'strike'],
  ]);
});

test('Word resolves abstract lists, style numbering, level overrides and explicit cancellation', () => {
  const styles =
    '<w:style w:type="paragraph" w:styleId="Automatic"><w:pPr>' + numbered(19) + '</w:pPr></w:style>';
  const numbering =
    '<w:abstractNum w:abstractNumId="7"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/></w:lvl>' +
    '<w:lvl w:ilvl="1"><w:numFmt w:val="lowerRoman"/></w:lvl></w:abstractNum>' +
    '<w:num w:numId="19"><w:abstractNumId w:val="7"/></w:num>' +
    '<w:num w:numId="77"><w:abstractNumId w:val="7"/><w:lvlOverride w:ilvl="0"><w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/></w:lvl></w:lvlOverride></w:num>';
  const body =
    p(run('A'), ref('Automatic')) +
    p(run('B'), numbered(19)) +
    p(run('C'), ref('Automatic') + numbered(0)) +
    p(run('D'), numbered(77));
  const read = readWord(fixture(body, { styles, numbering }));
  assert.deepEqual(read, {
    text: 'A\nB\nC\nD',
    formatting: {
      blocks: [
        { kind: 'bullet', start: 0 },
        { kind: 'bullet', start: 2 },
        { kind: 'number', start: 6 },
      ],
      marks: [],
    },
  });
  const nested = readWord(fixture(p(run('one'), numbered(19, 1)), { numbering }));
  assert.equal(nested.formatting.blocks[0].kind, 'number');
  assert.equal(nested.simplified, true);
});

test('Word keeps only visible body text and flags flattened content without reading links, embedded objects, hidden or old revisions', () => {
  const styles = '<w:style w:type="character" w:styleId="private"><w:rPr><w:vanish/></w:rPr></w:style>';
  const body =
    p(
      '<w:del>' +
        run('deleted') +
        '</w:del><w:moveFrom>' +
        run('moved') +
        '</w:moveFrom>' +
        run('hidden', '<w:rStyle w:val="private"/>') +
        run('hidden', '<w:vanish/>') +
        '<w:r><w:instrText>URL</w:instrText><w:drawing>' +
        run('not prose') +
        '</w:drawing></w:r>' +
        '<w:hyperlink>' +
        run('Link', '<w:rPrChange><w:rPr><w:strike/></w:rPr></w:rPrChange>') +
        '</w:hyperlink>' +
        '<w:r><w:rPr><w:i/></w:rPr><w:tab/><w:t>&amp; 🇨🇦</w:t><w:br/><w:t>after</w:t></w:r>',
    ) +
    '<w:tbl><w:tr><w:tc>' +
    p(run('cell')) +
    '</w:tc></w:tr></w:tbl>';
  const read = readWord(
    fixture(body, {
      styles,
      extra: {
        'word/_rels/document.xml.rels': strToU8('<!DOCTYPE untrusted>'),
        'word/comments.xml': strToU8('<!DOCTYPE untrusted>'),
        'word/header1.xml': strToU8('<!DOCTYPE untrusted>'),
      },
    }),
  );
  assert.equal(read.text, 'Link\t& 🇨🇦\nafter\ncell');
  assert.equal(read.simplified, true);
  assert.deepEqual(texts(read), [
    ['\t& 🇨🇦', 'italic'],
    ['after', 'italic'],
  ]);
  validate(read.text, read.formatting);
});

test('Word bounds text, nesting and style resolution, and disallows DTDs in every parsed part', () => {
  for (const part of ['document', 'styles', 'numbering']) {
    assert.throws(
      () =>
        readWord(
          fixture(p(run('visible')), {
            extra: { ['word/' + part + '.xml']: strToU8('<!DOCTYPE bad><bad/>') },
          }),
        ),
      /Unexpected XML/,
    );
  }
  assert.throws(() => readWord(fixture(p(run('x'.repeat(400001))))), /400,000/);
  assert.throws(() => readWord(fixture(p(run('x'.repeat(400000))) + '<w:p/>')), /400,000/);
  assert.throws(() => readWord(fixture('<w:p/>' + p(run('anything', '<w:vanish/>')))), /No readable/);
  assert.throws(
    () => readWord(fixture('<w:ins>'.repeat(257) + p(run('x')) + '</w:ins>'.repeat(257))),
    /nesting/,
  );
  const styles = '<w:style w:type="paragraph" w:styleId="cycle"><w:basedOn w:val="cycle"/></w:style>';
  assert.throws(() => readWord(fixture(p(run('x'), ref('cycle')), { styles })), /smaller/);
});

test('Word recognises alternate quote names and custom typography and flags double strikes and unsupported depths', () => {
  const styles =
    '<w:style w:type="paragraph" w:styleId="block"><w:name w:val="Block Text"/></w:style>' +
    '<w:style w:type="character" w:customStyle="1" w:styleId="fancy"><w:rPr><w:color w:val="FF0000"/></w:rPr></w:style>';
  const quoted = readWord(fixture(p(run('quote'), ref('block')), { styles }));
  assert.deepEqual(quoted, {
    text: 'quote',
    formatting: { blocks: [{ start: 0, kind: 'quote' }], marks: [] },
  });
  const red = readWord(fixture(p(run('red', '<w:rStyle w:val="fancy"/>')), { styles }));
  assert.deepEqual(red, {
    text: 'red',
    formatting: { blocks: [], marks: [{ start: 0, end: 3, kind: 'type', type: { color: 'FF0000' } }] },
  });
  const ornate = readWord(fixture(p(run('double', '<w:u w:val="double"/><w:dstrike/>'), ref('Heading8'))));
  assert.equal(ornate.simplified, true);
  assert.deepEqual(ornate.formatting.blocks, [{ start: 0, kind: 'h6' }]);
  assert.deepEqual(texts(ornate), [
    ['double', 'underline'],
    ['double', 'strike'],
  ]);
});

test('Word default style and relative toggles respect direct emphasis', () => {
  const styles =
    '<w:style w:type="paragraph" w:styleId="Normal" w:default="1"><w:rPr><w:i/></w:rPr></w:style>' +
    '<w:style w:type="paragraph" w:styleId="Special"><w:basedOn w:val="Normal"/><w:rPr><w:i/></w:rPr></w:style>';
  const read = readWord(
    fixture(p(run('first')) + p(run('second') + run('third', '<w:i/>'), ref('Special')), { styles }),
  );
  assert.deepEqual(texts(read), [
    ['first', 'italic'],
    ['third', 'italic'],
  ]);
});

test('Word keeps direct and inherited typography and paragraph layout through re-export', async () => {
  const styles =
    '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:rPr><w:sz w:val="22"/></w:rPr></w:style>' +
    '<w:style w:type="paragraph" w:customStyle="1" w:styleId="Verse"><w:basedOn w:val="Normal"/>' +
    '<w:pPr><w:jc w:val="center"/><w:spacing w:lineRule="auto" w:line="360" w:after="120"/></w:pPr>' +
    '<w:rPr><w:rFonts w:ascii="Baskerville" w:hAnsi="Baskerville"/><w:sz w:val="30"/></w:rPr></w:style>' +
    '<w:style w:type="character" w:customStyle="1" w:styleId="Ink"><w:rPr><w:color w:val="11534f"/></w:rPr></w:style>';
  const body =
    p(
      run('Sun', '<w:rStyle w:val="Ink"/><w:b/>') + run('rise', '<w:color w:val="11534F"/>') + run('.'),
      ref('Verse') + '<w:ind w:firstLine="480"/><w:spacing w:before="0" w:after="140"/><w:jc w:val="both"/>',
    ) +
    p(
      run('Right', '<w:rFonts w:ascii="Noto Serif JP"/><w:sz w:val="26"/><w:color w:val="334455"/>'),
      ref('Heading3') + '<w:jc w:val="right"/>',
    ) +
    p(run('Normal'));
  const read = readWord(fixture(body, { styles }));
  assert.deepEqual(readWord(await renderDocument('docx', read.text, read.formatting)), read);
  validate(read.text, read.formatting);
  assert.deepEqual(read, {
    text: 'Sunrise.\nRight\nNormal',
    formatting: {
      blocks: [
        { start: 0, kind: 'p', layout: { firstLine: 480, align: 'both', before: 0, after: 140, line: 360 } },
        { start: 9, kind: 'h3', layout: { align: 'right' } },
      ],
      marks: [
        { start: 0, end: 3, kind: 'bold' },
        { start: 0, end: 7, kind: 'type', type: { font: 'Baskerville', size: 30, color: '11534F' } },
        { start: 7, end: 8, kind: 'type', type: { font: 'Baskerville', size: 30 } },
        { start: 9, end: 14, kind: 'type', type: { font: 'Noto Serif JP', size: 26, color: '334455' } },
      ],
    },
  });
});

test('Word flags unsupported layout or styling and keeps invalid values out of the editor', () => {
  const effects = [
    '<w:rFonts w:ascii="bad, url(unknown)"/>',
    '<w:sz w:val="193"/>',
    '<w:sz w:val="-16"/>',
    '<w:color w:val="bad-style"/>',
  ];
  for (const effect of effects)
    assert.deepEqual(readWord(fixture(p(run('text', effect)))), { text: 'text', simplified: true });
  const layouts = [
    '<w:jc w:val="distribute"/>',
    '<w:ind w:firstLine="2881"/>',
    '<w:ind w:hanging="320"/>',
    '<w:spacing w:lineRule="exact" w:line="300"/>',
    '<w:spacing w:line="721" w:before="-1"/>',
  ];
  for (const layout of layouts)
    assert.deepEqual(readWord(fixture(p(run('text'), layout))), { text: 'text', simplified: true });
});
