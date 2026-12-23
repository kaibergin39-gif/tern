'use strict';
// An intentionally independent OOXML package. Never use Tern's exporter to
// generate this test input, so matching reader/writer bugs stay visible.
const { zipSync, strToU8 } = require('fflate');
const { crc32, deflateSync } = require('node:zlib');

// A small, real PNG with no metadata or dependency on external images.
function panorama() {
  const width = 1120,
    height = 248;
  const uint = (n) => {
    const bytes = Buffer.alloc(4);
    bytes.writeUInt32BE(n);
    return bytes;
  };
  const chunk = (name, data) => {
    const bytes = Buffer.concat([Buffer.from(name), data]);
    return Buffer.concat([uint(data.length), bytes, uint(crc32(bytes))]);
  };
  const pixels = Buffer.alloc((width * 3 + 1) * height);
  const { sin, abs, cos } = Math;
  const shore = 162;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const t = x / width,
        sun = x - 675;
      let rgb = 0xf6e9ce;
      if (sun * sun + (y - 104) ** 2 < 56 ** 2) rgb = 0xefa471;
      const ripple = sin(y * 11) * 11 + sin(y * 3) * 21 + sin(x / 62 + y * 13) * 27;
      if (y < shore) {
        const valley = sin(t * 3.1);
        if (y > 32 + 85 * valley + 21 * sin(t * 24) + 16 * cos(t * 40) + 6 * sin(t * 75)) rgb = 0xaac7bc;
        if (y > 62 + 62 * valley + 19 * cos(t * 19) + 11 * sin(t * 45)) rgb = 0x729e94;
        if (y > 89 + 72 * valley + 16 * sin(t * 18) + 4 * sin(t * 69)) rgb = 0x407873;
        if (y > 95 + 134 * valley + 5 * sin(t * 39) + 4 * cos(t * 93)) rgb = 0x1e5251;
        for (const [a, b] of [
          [406, 51],
          [443, 67],
          [482, 42],
        ]) {
          const d = abs(x - a);
          if (d < 15 && abs(y - b + d * 0.6 - d * d * 0.024) < 1.9 - d * 0.07) rgb = 0x184848;
        }
      } else {
        rgb = 0x94bdb1;
        if (abs(sun + ripple) < 56 - (y - shore) * 0.4) rgb = y % 4 < 2 ? 0xf9dfb1 : 0xefba8a;
        else if (y % 5 === 0 && sin(x / 65 + y) > 0.26) rgb = 0xc6d8bc;
        if (y < shore + 21 - t * 96 + 5 * sin(t * 27) + ripple * 0.13) rgb = 0x407873;
        if (y > 186 + (1 - t) * 198 + ripple * 0.13) rgb = 0x1e5251;
        if (y > 194 + t * 151 + ripple * 0.13) rgb = 0x1e5251;
        if (y > 221 + t * 120 + ripple * 0.1) rgb = 0x123e40;
        if (y > 212 + (1 - t) * 258 + ripple * 0.14) rgb = 0x123e40;
      }
      pixels.writeUIntBE(rgb, y * (width * 3 + 1) + 1 + x * 3, 3);
    }
  }
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.concat([uint(width), uint(height), Buffer.from([8, 2, 0, 0, 0])])),
    chunk('IDAT', deflateSync(pixels)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const office = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const w = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const drawing = 'http://schemas.openxmlformats.org/drawingml/2006';
const xml = (s) => strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' + s);
const text = (s) => '<w:r><w:t xml:space="preserve">' + s + '</w:t></w:r>';
const rels = (targets) =>
  xml(
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      Object.entries(targets)
        .map(
          ([type, target]) =>
            '<Relationship Id="rel' + type + '" Type="' + office + '/' + type + '" Target="' + target + '"/>',
        )
        .join('') +
      '</Relationships>',
  );
const picture = `<w:p><w:r><w:drawing><wp:inline>
<wp:extent cx="5334000" cy="1181100"/><wp:docPr id="12" name="Inlet" descr="Birds over the sound"/>
<a:graphic><a:graphicData uri="${drawing}/picture"><pic:pic>
<pic:nvPicPr><pic:cNvPr id="12" name="inlet.png"/><pic:cNvPicPr/></pic:nvPicPr>
<pic:blipFill><a:blip r:embed="relimage"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>
<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="5334000" cy="1181100"/></a:xfrm>
<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>
</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;

const table = [
  ['Landing', 'Depart', 'Arrive'],
  ['South quay', '06:20', '06:45'],
  ['North beach', '07:10', '07:35'],
];
const widths = [3600, 2400, 2400];
function grid() {
  const rules = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
    .map((k) => '<w:' + k + ' w:val="single" w:sz="6" w:color="ABCDC3"/>')
    .join('');
  return (
    '<w:tbl><w:tblPr><w:tblW w:w="8400" w:type="dxa"/><w:tblBorders>' +
    rules +
    '</w:tblBorders></w:tblPr><w:tblGrid>' +
    widths.map((n) => '<w:gridCol w:w="' + n + '"/>').join('') +
    '</w:tblGrid>' +
    table
      .map(
        (row, i) =>
          '<w:tr>' +
          (i ? '' : '<w:trPr><w:tblHeader/></w:trPr>') +
          row
            .map(
              (value, j) =>
                '<w:tc><w:tcPr><w:tcW w:w="' +
                widths[j] +
                '" w:type="dxa"/>' +
                (i ? '' : '<w:shd w:val="clear" w:fill="DDEDE6"/>') +
                '</w:tcPr><w:p>' +
                (i ? text(value) : '<w:r><w:rPr><w:b/></w:rPr><w:t>' + value + '</w:t></w:r>') +
                '</w:p></w:tc>',
            )
            .join('') +
          '</w:tr>',
      )
      .join('') +
    '</w:tbl>'
  );
}

const tasks = [
  'Before we leave',
  'Check the wind',
  'Pack the charts',
  'At the channel marker',
  'Lower the sail',
];
const level = [0, 1, 1, 0, 1];
const note = 'Tides are measured at the eastern pier.';
const prose = 'The first ferry left at dawn. Nell checked the tide and waved us aboard.';
const heading = 'Across the narrows';
const body = [heading, '', prose, ...table.flat(), ...tasks].join('\n');

function makeWord() {
  const parts = {
    document: 'document.main',
    styles: 'styles',
    numbering: 'numbering',
    footnotes: 'footnotes',
    header1: 'header',
    footer1: 'footer',
  };
  const files = {
    '[Content_Types].xml': xml(
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>' +
        Object.entries(parts)
          .map(
            ([key, type]) =>
              '<Override PartName="/word/' +
              key +
              '.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.' +
              type +
              '+xml"/>',
          )
          .join('') +
        '</Types>',
    ),
    '_rels/.rels': rels({ officeDocument: 'word/document.xml' }),
    'word/_rels/document.xml.rels': rels({
      styles: 'styles.xml',
      numbering: 'numbering.xml',
      image: 'media/inlet.png',
      footnotes: 'footnotes.xml',
      header: 'header1.xml',
      footer: 'footer1.xml',
    }),
    'word/media/inlet.png': panorama(),
    'word/header1.xml': xml(`<w:hdr xmlns:w="${w}"><w:p>${text('Voyages of the Sea Bell')}</w:p></w:hdr>`),
    'word/footer1.xml': xml(`<w:ftr xmlns:w="${w}"><w:p>${text('Private galley proof')}</w:p></w:ftr>`),
    'word/styles.xml': xml(`<w:styles xmlns:w="${w}">
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:pPr><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:sz w:val="38"/></w:rPr></w:style>
<w:style w:type="character" w:customStyle="1" w:styleId="Vessel"><w:name w:val="Vessel"/><w:rPr><w:i/><w:color w:val="18594D"/></w:rPr></w:style>
</w:styles>`),
    'word/numbering.xml': xml(`<w:numbering xmlns:w="${w}">
<w:abstractNum w:abstractNumId="15"><w:multiLevelType w:val="hybridMultilevel"/>
<w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/><w:pPr><w:ind w:left="360" w:hanging="360"/></w:pPr></w:lvl>
<w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl>
</w:abstractNum><w:num w:numId="34"><w:abstractNumId w:val="15"/></w:num></w:numbering>`),
    'word/footnotes.xml': xml(`<w:footnotes xmlns:w="${w}">
<w:footnote w:type="separator" w:id="-1"><w:p><w:r><w:separator/></w:r></w:p></w:footnote>
<w:footnote w:type="continuationSeparator" w:id="0"><w:p><w:r><w:continuationSeparator/></w:r></w:p></w:footnote>
<w:footnote w:id="7"><w:p><w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:footnoteRef/></w:r>${text(note)}</w:p></w:footnote>
</w:footnotes>`),
    'word/document.xml':
      xml(`<w:document xmlns:w="${w}" xmlns:r="${office}" xmlns:wp="${drawing}/wordprocessingDrawing" xmlns:a="${drawing}/main" xmlns:pic="${drawing}/picture"><w:body>
<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:bookmarkStart w:id="5" w:name="Crossing"/>${text(heading)}<w:bookmarkEnd w:id="5"/></w:p>
${picture}
<w:p>${text('The first ')}<w:r><w:rPr><w:rStyle w:val="Vessel"/></w:rPr><w:t>ferry</w:t></w:r>${text(' left at dawn. Nell checked the ')}<w:hyperlink w:anchor="Crossing">${text('tide')}</w:hyperlink><w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:footnoteReference w:id="7"/></w:r>${text(' and waved us aboard.')}</w:p>
${grid()}
${tasks.map((v, i) => '<w:p><w:pPr><w:numPr><w:ilvl w:val="' + level[i] + '"/><w:numId w:val="34"/></w:numPr></w:pPr>' + text(v) + '</w:p>').join('\n')}
<w:sectPr><w:headerReference w:type="default" r:id="relheader"/><w:footerReference w:type="default" r:id="relfooter"/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr>
</w:body></w:document>`),
  };
  return Buffer.from(zipSync(files));
}

module.exports = { makeWord, body, note, level };
