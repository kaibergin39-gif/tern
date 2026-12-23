'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { unzipSync, zipSync, strToU8, strFromU8 } = require('fflate');
const { readWord, readImage, readImages } = require('../lib/import-word.cjs');
const { makeWord, body, note, level } = require('../scripts/word-fixture.cjs');
const input = makeWord();
const doc = 'word/document.xml',
  notes = 'word/footnotes.xml',
  rels = 'word/_rels/document.xml.rels',
  num = 'word/numbering.xml',
  image = 'word/media/inlet.png';
const files = unzipSync(input);
const xml = (key) => strFromU8(files[key]);
const changed = (changes) =>
  zipSync({
    ...files,
    ...Object.fromEntries(
      Object.entries(changes).map(([name, value]) => [
        name,
        typeof value === 'string' ? strToU8(value) : value,
      ]),
    ),
  });
const custom = (body, extra = {}) =>
  changed({
    [doc]: xml(doc).replace(/<w:body>[\s\S]*<\/w:body>/, '<w:body>' + body + '</w:body>'),
    ...extra,
  });
const para = (text) => '<w:p><w:r><w:t>' + text + '</w:t></w:r></w:p>';
const pic = xml(doc).match(/<w:drawing>[\s\S]*?<\/w:drawing>/)[0];
const rich = (bytes, trace) => readWord(bytes, { preserve: true, trace });

test('The Word projection keeps one editable row per line and no package bytes, note bodies or list markers in prose', () => {
  const { text, word } = rich(input);
  assert.equal(text, body);
  assert.equal(word.map.length, 17);
  assert.deepEqual(
    word.map,
    word.rows.map((row) => row.p),
  );
  assert.deepEqual(
    word.rows.filter((r) => r.list).map((r) => r.list.level),
    level,
  );
  assert.deepEqual(
    word.rows.filter((r) => r.list).map((r) => r.list.label),
    ['1.', '◦', '◦', '2.', '◦'],
  );
  assert.equal(word.rows.filter((r) => r.cell).length, 9);
  assert.deepEqual(word.rows[6].cell, { table: 0, row: 1, col: 0, span: 1, columns: 3 });
  assert.equal(word.notes['7'], note);
  assert.deepEqual(word.objects, [
    {
      kind: 'image',
      id: 'image-1',
      part: image,
      width: 560,
      height: 124,
      alt: 'Birds over the sound',
      at: body.indexOf('\n\n') + 1,
    },
    { kind: 'footnote', id: '7', label: '1', at: body.indexOf(' and waved') },
  ]);
  assert.doesNotMatch(JSON.stringify(word), /base64|<w:|Private galley proof/);
  const sample = readWord(input);
  assert.equal(sample.text, body);
  assert.equal(sample.word, undefined);
});

test('Trace offsets locate the exact visible content in XML with Unicode, hidden runs, fields, CDATA and line breaks', () => {
  const ref = '<w:footnoteReference w:id="7"/>';
  const content =
    '<w:p><w:r><w:t>𠮷 &amp; é</w:t><w:tab/><w:t><![CDATA[<Hello>]]></w:t><w:br/><w:t>Next</w:t></w:r>\r\n' +
    '<w:r><w:rPr><w:vanish/></w:rPr><w:t>hidden</w:t></w:r>' +
    '<w:r><w:instrText>unopened</w:instrText></w:r>' +
    '<w:del><w:r><w:t>deleted</w:t></w:r></w:del>' +
    '<w:r>' +
    ref +
    pic +
    '</w:r></w:p>';
  const bytes = custom(content);
  const trace = {};
  const { text, word } = rich(bytes, trace);
  assert.equal(text, '𠮷 & é\t<Hello>\nNext');
  assert.deepEqual(word.rows, [{ p: 0 }, { p: 0 }]);
  assert.deepEqual(
    word.objects.map((o) => o.at),
    [text.length, text.length],
  );
  const raw = strFromU8(unzipSync(bytes)[doc]);
  const fragment = ({ start, end }) => raw.slice(start, end);
  assert.equal(fragment(trace.paragraphs[0]), content);
  assert.equal(fragment(trace.refs[0]), ref);
  assert.equal(fragment(trace.images[0]), pic);
  const runs = trace.paragraphs[0].runs;
  assert.equal(runs.length, 4);
  assert.equal(runs[0].fragments.map((e) => e.text).join(''), text);
  assert.equal(runs.slice(1).flatMap((r) => r.fragments).length, 0);
  assert.equal(fragment(runs[0].fragments[1]), '<w:tab/>');
  const foot = trace.notes['7'].paragraphs[0].runs[1].fragments[0];
  assert(xml(notes).slice(foot.start, foot.end).includes(note));
});

test('Bitmap previews only expose validated, bounded, embedded files by local name', () => {
  const picture = '<w:p><w:r>' + pic + '</w:r></w:p>';
  const alone = rich(custom(picture));
  assert.equal(alone.text, '');
  assert.equal(alone.word.objects[0].at, 0);
  const url = readImage(input, image);
  assert.match(url, /^data:image\/png;base64,/);
  assert.deepEqual(Buffer.from(url.split(',')[1], 'base64'), Buffer.from(files[image]));
  assert.deepEqual(readImages(input, [image, image, 'word/document.xml', 'word/media/../media/inlet.png']), {
    [image]: url,
  });
  for (const name of [
    'file:///tmp/inlet.png',
    'word/media/../inlet.png',
    'word/media/evil.svg',
    'word/media/a.png?x',
    'word/media/ghost.png',
  ])
    assert.equal(readImage(input, name), null);
  for (const target of [
    '../media/inlet.png',
    'https://invalid.invalid/pixel.png',
    'file:///tmp/image.png',
    'media/%2e%2e/inlet.png',
    'media/inlet.png" TargetMode="External',
  ]) {
    const read = rich(
      custom(para('Safe') + picture, { [rels]: xml(rels).replace('media/inlet.png', target) }),
    );
    assert.equal(read.word.objects.length, 0);
    assert.equal(read.simplified, true);
  }
  const vector = rich(custom(picture, { [rels]: xml(rels).replace('media/inlet.png', 'media/picture.wmf') }));
  assert.equal(vector.word.objects[0].part, '');
  assert.equal(vector.simplified, true);
  const huge = Buffer.from(files[image]);
  huge.writeUInt32BE(0x7fffffff, 16);
  for (const bytes of [huge, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')]) {
    const altered = changed({ [image]: bytes });
    assert.equal(readImage(altered, image), null);
    const trace = {};
    const result = rich(altered, trace);
    assert.equal(result.word.objects[0].part, '');
    assert.equal(result.simplified, true);
    assert.equal(trace.images[0].id, result.word.objects[0].id);
  }
});

test('Cropped and hidden drawings keep their Word anchor without exposing pixels or descriptions', () => {
  const block = (drawing) => '<w:p><w:r>' + drawing + '</w:r></w:p>';
  const crop = (attrs) => pic.replace('<a:stretch>', '<a:srcRect ' + attrs + '/><a:stretch>');
  for (const drawing of [
    crop('l="12500"'),
    crop('t="-1.5%"'),
    pic.replace('<wp:docPr ', '<wp:docPr hidden="1" '),
    pic.replace('<pic:cNvPr ', '<pic:cNvPr hidden="true" '),
    pic.replace('<wp:inline>', '<wp:inline hidden="on">'),
    '<w:pict xmlns:v="urn:schemas-microsoft-com:vml"><v:shape><v:imagedata r:id="relimage" cropbottom="800f"/></v:shape></w:pict>',
  ]) {
    const bytes = custom(block(drawing));
    const trace = {};
    const result = rich(bytes, trace);
    const [object] = result.word.objects;
    assert.equal(result.simplified, true);
    assert.equal(object.fixed, true);
    assert.equal(object.part, '');
    assert.equal(object.alt, '');
    assert.equal(trace.images[0].id, object.id);
    assert.doesNotMatch(JSON.stringify(result), /Birds over the sound|inlet\.png/i);
    assert.deepEqual(readImages(bytes, [object.part]), {});
  }
  // Another use of the same bitmap may have its own, uncropped view.
  const mixed = rich(
    custom(
      block(crop('r="1000"')) +
        block(crop('l="0" b="0.0%"').replace('<wp:docPr ', '<wp:docPr hidden="false" ')),
    ),
  );
  assert.deepEqual(
    mixed.word.objects.map((o) => o.part),
    ['', image],
  );
  assert.equal(mixed.word.objects[1].fixed, undefined);
  const unsized = rich(custom(block(pic.replace(/<wp:extent[^>]*\/>/, ''))));
  assert.equal(unsized.word.objects[0].fixed, true);
  assert.equal(unsized.word.objects[0].part, image);
});

test('A Word table preserves empty cells, merged cells, nested grids and repeated paragraphs in a single cell', () => {
  const cell = (content, props = '') => '<w:tc><w:tcPr>' + props + '</w:tcPr>' + content + '</w:tc>';
  const row = (content) => '<w:tr>' + content + '</w:tr>';
  const table = (content) => '<w:tbl>' + content + '</w:tbl>';
  const span = '<w:gridSpan w:val="2"/>';
  const content = table(
    row(cell(para('merged'), span + '<w:vMerge w:val="restart"/>') + cell(para('cell') + para('same'))) +
      row(cell('<w:p/>', span + '<w:vMerge/>') + cell(table(row(cell(para('inset')))) + para('after'))),
  );
  const { word, text } = rich(custom(content));
  assert.equal(text, 'merged\ncell\nsame\n\ninset\nafter');
  const cells = word.rows.map((r) => r.cell);
  assert.deepEqual(cells[0], { table: 0, row: 0, col: 0, columns: 3, span: 2, rowSpan: 2 });
  assert.deepEqual(cells[1], cells[2]);
  assert.equal(cells[3].rowSpan, 0);
  assert.equal(cells[4].table, 1);
  assert.equal(cells[4].columns, 1);
  assert.equal(cells[5].table, 0);
  assert.equal(cells[5].col, 2);
  assert.equal(rich(custom(table(row(cell('<w:p/>'))))).text, '');
  assert.throws(
    () => rich(custom(table(row(cell(para('invalid'), '<w:gridSpan w:val="101"/>'))))),
    /smaller/,
  );
});

test('Footnotes retain repeated references and blank paragraphs but exclude unreferenced and hidden note text', () => {
  const reference = (id) => '<w:p><w:r><w:t>Text</w:t><w:footnoteReference w:id="' + id + '"/></w:r></w:p>';
  const extra =
    '<w:footnote w:id="9"><w:p/>' +
    para('line A') +
    '<w:p/><w:p><w:r><w:rPr><w:vanish/></w:rPr><w:t>Secret</w:t></w:r><w:r><w:t>line B</w:t></w:r></w:p></w:footnote>' +
    '<w:footnote w:id="15">' +
    para('unreferenced') +
    '</w:footnote>';
  const bytes = custom(reference(9) + reference(7) + reference(9), {
    [notes]: xml(notes).replace('</w:footnotes>', extra + '</w:footnotes>'),
  });
  const result = rich(bytes);
  assert.deepEqual(result.word.notes, { 7: note, 9: '\nline A\n\nline B' });
  assert.deepEqual(
    result.word.objects.map((o) => o.label),
    ['1', '2', '1'],
  );
  assert.doesNotMatch(JSON.stringify(result), /Secret|unreferenced/);
  for (const name of [notes, rels])
    assert.throws(() => rich(changed({ [name]: '<!DOCTYPE bad><bad/>' })), /Unexpected XML/);
});

test('List labels honour multilevel counters, restarts, inline overrides and a level chosen through a paragraph style', () => {
  const li = (depth, index) =>
    '<w:p><w:pPr><w:numPr><w:ilvl w:val="' +
    depth +
    '"/><w:numId w:val="34"/></w:numPr></w:pPr><w:r><w:t>' +
    index +
    '</w:t></w:r></w:p>';
  const numbering = xml(num)
    .replace('w:val="bullet"', 'w:val="lowerLetter"')
    .replace('w:val="•"', 'w:val="%1.%2)"')
    .replace('</w:num>', '<w:lvlOverride w:ilvl="0"><w:startOverride w:val="3"/></w:lvlOverride></w:num>');
  const entries = [0, 1, 1, 0, 1].map(li).join('');
  const list = rich(custom(entries, { [num]: numbering })).word.rows.map((r) => r.list.label);
  assert.deepEqual(list, ['3.', '3.a)', '3.b)', '4.', '4.a)']);
  const style =
    '<w:style w:type="paragraph" w:styleId="ListBullet3"><w:pPr><w:numPr><w:numId w:val="34"/></w:numPr></w:pPr></w:style>';
  const styles = 'word/styles.xml';
  const styled = rich(
    custom('<w:p><w:pPr><w:pStyle w:val="ListBullet3"/></w:pPr><w:r><w:t>x</w:t></w:r></w:p>', {
      [styles]: xml(styles).replace('</w:styles>', style + '</w:styles>'),
    }),
  );
  assert.equal(styled.word.rows[0].list.level, 2);
});
