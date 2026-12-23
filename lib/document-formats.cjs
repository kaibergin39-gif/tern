'use strict';

const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { strToU8, zipSync } = require('fflate');
const { lines, hasFormatting, display } = require('../ui/format-state.js');

// Keep typed markup literal once a writer starts applying visual formatting.
// Older, unformatted Markdown drafts bypass the conversion entirely.
function escapeMarkdown(value) {
  return value.replace(/&(?=#?\w+;)/g, '&amp;').replace(/[\\`*_~[\]<>|]/g, '\\$&');
}

function markdownRun({ text, bold, italic, underline, strike }, i, runs) {
  if (!bold && !italic && !underline && !strike) return escapeMarkdown(text);
  // Markdown does not allow leading or trailing whitespace inside emphasis.
  const word = text.trim();
  if (!word) return text;
  const previous = runs[i - 1],
    next = runs[i + 1];
  const leading = text.slice(0, text.length - text.trimStart().length);
  const trailing = text.slice(text.trimEnd().length);
  const content = escapeMarkdown(word);
  const marker = (bold ? '**' : '') + (italic ? '*' : '');
  // Adjoining emphasis runs can collapse into the same delimiter sequence.
  // Use fixed inline tags where asterisks cannot express the exact boundary.
  const touches = (run) => run && (run.bold || run.italic || run.underline || run.strike);
  const left = !leading && previous && /\S$/u.test(previous.text);
  const right = !trailing && next && /^\S/u.test(next.text);
  let result = marker + content + marker;
  if (
    underline ||
    strike ||
    (left && (touches(previous) || /^[\p{P}\p{S}]/u.test(word))) ||
    (right && (touches(next) || /[\p{P}\p{S}]$/u.test(word)))
  ) {
    result = italic ? '<em>' + content + '</em>' : content;
    if (bold) result = '<strong>' + result + '</strong>';
    if (underline) result = '<u>' + result + '</u>';
    if (strike) result = '<s>' + result + '</s>';
  }
  return leading + result + trailing;
}

function markdown(paragraphs) {
  const prefixes = {
    p: '',
    h1: '# ',
    h2: '## ',
    h3: '### ',
    h4: '#### ',
    h5: '##### ',
    h6: '###### ',
    quote: '> ',
    bullet: '- ',
  };
  const output = [];
  let previous, lastList;
  for (const { kind, number, runs } of paragraphs) {
    const list = kind === 'bullet' || kind === 'number';
    const inline = runs
      .map(markdownRun)
      .join('')
      .replace(/^( {0,3})(#|[-+](?=\s|$|-))/u, '$1\\$2')
      .replace(/^( {0,3}\d{1,9})([.)])(?=\s|$)/u, '$1\\$2')
      .replace(/(\s)(#+)(?=\s*$)/u, (_, space, hashes) => space + '\\' + hashes);
    const line = (kind === 'number' ? number + '. ' : prefixes[kind]) + inline;
    const grouped = kind === previous && (list || kind === 'quote');
    if (previous && line && !grouped) output.push('');
    // An empty line alone creates a loose list in CommonMark. A comment
    // separates independent lists and restarts ordered numbering at one.
    if (!previous && list && lastList === kind) output.push('<!-- -->', '');
    if (grouped && kind === 'quote') output[output.length - 1] += '  ';
    output.push(line);
    if (line) lastList = list ? kind : null;
    previous = line && kind;
  }
  return output.join('\n');
}

const xml = (body) => strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' + body);
const office = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const word = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const relationships = (body) =>
  xml(
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      body +
      '</Relationships>',
  );
const contentType = (file, type) =>
  '<Override PartName="/word/' +
  file +
  '.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.' +
  type +
  '+xml"/>';

function wordRun({ text, bold, italic, underline, strike, type }) {
  // OOXML requires XML 1.0 characters. Keep astral characters, replacing only
  // disallowed control codes, noncharacters and unmatched UTF-16 surrogates.
  const content = text
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff\ufffe\uffff]/gu, '\ufffd')
    .split(/(\t+)/)
    .map((part) => {
      if (!part) return '';
      if (part[0] === '\t') return '<w:tab/>'.repeat(part.length);
      const escaped = part.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
      return '<w:t xml:space="preserve">' + escaped + '</w:t>';
    })
    .join('');
  const marks =
    (type?.font ? '<w:rFonts w:ascii="' + type.font + '" w:hAnsi="' + type.font + '"/>' : '') +
    (bold ? '<w:b/><w:bCs/>' : '') +
    (italic ? '<w:i/><w:iCs/>' : '') +
    (strike ? '<w:strike/>' : '') +
    (type?.color ? '<w:color w:val="' + type.color + '"/>' : '') +
    (type?.size ? '<w:sz w:val="' + type.size + '"/>' : '') +
    (underline ? '<w:u w:val="single"/>' : '');
  return '<w:r>' + (marks ? '<w:rPr>' + marks + '</w:rPr>' : '') + content + '</w:r>';
}

function wordStyles() {
  const styles = [1, 2, 3, 4, 5, 6]
    .map(
      (level) =>
        '<w:style w:type="paragraph" w:styleId="Heading' +
        level +
        '">' +
        '<w:name w:val="heading ' +
        level +
        '"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>' +
        '<w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="240" w:after="120"/>' +
        '<w:outlineLvl w:val="' +
        (level - 1) +
        '"/></w:pPr>' +
        '<w:rPr><w:b/><w:sz w:val="' +
        [44, 36, 30, 27, 24, 22][level - 1] +
        '"/></w:rPr></w:style>',
    )
    .join('');
  return xml(
    '<w:styles xmlns:w="' +
      word +
      '">' +
      '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/>' +
      '<w:pPr><w:spacing w:after="80" w:line="300" w:lineRule="auto"/></w:pPr>' +
      '<w:rPr><w:rFonts w:ascii="Georgia" w:hAnsi="Georgia"/><w:sz w:val="24"/></w:rPr></w:style>' +
      styles +
      '<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/>' +
      '<w:pPr><w:pBdr><w:left w:val="single" w:sz="12" w:space="10" w:color="829E97"/></w:pBdr>' +
      '<w:ind w:left="420" w:right="240"/></w:pPr></w:style>' +
      '<w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/>' +
      '<w:basedOn w:val="Normal"/></w:style></w:styles>',
  );
}

function wordNumbering(count) {
  const definitions = ['bullet', 'decimal']
    .map(
      (fmt, id) =>
        '<w:abstractNum w:abstractNumId="' +
        id +
        '"><w:multiLevelType w:val="singleLevel"/>' +
        '<w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="' +
        fmt +
        '"/>' +
        '<w:lvlText w:val="' +
        (id ? '%1.' : '•') +
        '"/><w:lvlJc w:val="left"/>' +
        '<w:pPr><w:tabs><w:tab w:val="num" w:pos="540"/></w:tabs>' +
        '<w:ind w:left="540" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum>',
    )
    .join('');
  const lists = Array.from(
    { length: count },
    (_, i) =>
      '<w:num w:numId="' +
      (i + 1) +
      '"><w:abstractNumId w:val="' +
      (i ? 1 : 0) +
      '"/>' +
      (i ? '<w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride>' : '') +
      '</w:num>',
  ).join('');
  return xml('<w:numbering xmlns:w="' + word + '">' + definitions + lists + '</w:numbering>');
}

function paragraphLayout(layout) {
  if (!layout) return '';
  const spacing = ['before', 'after', 'line']
    .filter((key) => layout[key] != null)
    .map((key) => ' w:' + key + '="' + layout[key] + '"')
    .join('');
  return (
    (spacing ? '<w:spacing' + spacing + (layout.line ? ' w:lineRule="auto"' : '') + '/>' : '') +
    (layout.firstLine != null ? '<w:ind w:firstLine="' + layout.firstLine + '"/>' : '') +
    (layout.align ? '<w:jc w:val="' + layout.align + '"/>' : '')
  );
}

function wordDocument(paragraphs, formatted) {
  const styles = {
    h1: 'Heading1',
    h2: 'Heading2',
    h3: 'Heading3',
    h4: 'Heading4',
    h5: 'Heading5',
    h6: 'Heading6',
    quote: 'Quote',
    bullet: 'ListParagraph',
    number: 'ListParagraph',
  };
  let lists = 1;
  const body = paragraphs
    .map(({ kind, number, runs, layout }) => {
      if (kind === 'p' && !runs.length && !layout) return '<w:p/>';
      let properties = styles[kind] ? '<w:pStyle w:val="' + styles[kind] + '"/>' : '';
      if (kind === 'bullet' || kind === 'number') {
        if (number === 1) lists++;
        properties +=
          '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="' + (kind === 'bullet' ? 1 : lists) + '"/></w:numPr>';
      }
      properties += paragraphLayout(layout);
      return (
        '<w:p>' +
        (properties ? '<w:pPr>' + properties + '</w:pPr>' : '') +
        runs.map(wordRun).join('') +
        '</w:p>'
      );
    })
    .join('');
  // No metadata or links. Plain drafts retain the original three-part package.
  const parts = {
    '[Content_Types].xml': xml(
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        contentType('document', 'document.main') +
        (formatted ? contentType('styles', 'styles') + contentType('numbering', 'numbering') : '') +
        '</Types>',
    ),
    '_rels/.rels': relationships(
      '<Relationship Id="rId1" Type="' + office + '/officeDocument" Target="word/document.xml"/>',
    ),
    'word/document.xml': xml(
      '<w:document xmlns:w="' +
        word +
        '"><w:body>' +
        body +
        '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/>' +
        '<w:pgMar w:top="1417" w:right="1417" w:bottom="1417" w:left="1417" w:header="708" w:footer="708" w:gutter="0"/>' +
        '</w:sectPr></w:body></w:document>',
    ),
  };
  if (formatted) {
    parts['word/_rels/document.xml.rels'] = relationships(
      '<Relationship Id="rId1" Type="' +
        office +
        '/styles" Target="styles.xml"/>' +
        '<Relationship Id="rId2" Type="' +
        office +
        '/numbering" Target="numbering.xml"/>',
    );
    parts['word/styles.xml'] = wordStyles();
    parts['word/numbering.xml'] = wordNumbering(lists);
  }
  return Buffer.from(zipSync(parts));
}

// Executed only in the isolated print view. Every element name is fixed, and
// every draft character enters the page as text, never as HTML or a URL.
async function printLayout(paragraphs, display, word, images) {
  const fragment = document.createDocumentFragment();
  const tables = new Map(),
    references = new Map(),
    decoding = [];
  const objects = word?.objects ?? [];
  let list,
    anchor = 0;

  // Tables arrive in reading order. Paragraphs in one cell share a td.
  // Continued vertical merges reuse their owner instead of adding a td.
  function container(cell) {
    if (!cell) return fragment;
    if (!tables.has(cell.table)) {
      const table = document.createElement('table');
      fragment.append(table);
      tables.set(cell.table, { table, columns: [] });
    }
    const grid = tables.get(cell.table);
    if (grid.row !== cell.row) {
      grid.tr = grid.table.insertRow();
      grid.row = cell.row;
      grid.col = -1;
    }
    if (grid.col !== cell.col) {
      grid.col = cell.col;
      if (cell.rowSpan !== 0 || !grid.columns[grid.col]) {
        const td = grid.tr.insertCell();
        td.colSpan = cell.span;
        td.rowSpan = cell.rowSpan || 1;
        grid.columns[grid.col] = td;
      }
    }
    return grid.columns[grid.col];
  }

  function inline(parent, object) {
    if (object.kind === 'footnote') {
      const ref = document.createElement('sup');
      ref.textContent = object.label;
      parent.append(ref);
      references.set(object.id, object.label);
      return;
    }
    // The host supplies size-checked local bitmaps. Reject all other
    // schemes and media types here too, before assigning any image URLs.
    const src = images?.[object.part];
    const label = '[' + (object.alt || 'Image') + ']';
    if (typeof src !== 'string' || !/^data:image\/(?:png|jpeg|gif|webp);base64,/.test(src)) {
      parent.append(label);
      return;
    }
    const img = document.createElement('img');
    img.alt = object.alt;
    img.width = object.width;
    img.height = object.height;
    decoding.push(
      new Promise((resolve) => {
        const timer = setTimeout(() => {
          if (!img.naturalWidth) img.replaceWith(label);
          resolve();
        }, 5000);
        img.onload = () => {
          clearTimeout(timer);
          resolve();
        };
        img.onerror = () => {
          clearTimeout(timer);
          img.replaceWith(label);
          resolve();
        };
      }),
    );
    img.src = src;
    parent.append(img);
  }

  for (const [index, { kind, number, runs, layout, start }] of paragraphs.entries()) {
    const source = word?.rows[index];
    const target = container(source?.cell);
    // Word requires a blank paragraph even in a vertical continuation.
    // Avoid padding the spanning cell with these empty placeholders.
    if (source?.cell?.rowSpan === 0 && !runs.length && objects[anchor]?.at !== start) continue;
    const isList = kind === 'number' || kind === 'bullet';
    const item = isList && source?.list;
    const tags = {
      p: 'p',
      h1: 'h1',
      h2: 'h2',
      h3: 'h3',
      h4: 'h4',
      h5: 'h5',
      h6: 'h6',
      quote: 'blockquote',
      bullet: 'li',
      number: 'li',
    };
    const row = document.createElement(item ? 'p' : tags[kind]);
    display(row, layout);
    if (item) {
      list = null;
      row.style.paddingInlineStart = (item.level + 1) * 1.5 + 'em';
      row.style.textIndent = '-1.5em';
      const marker = document.createElement('span');
      marker.className = 'marker';
      marker.textContent = item.label + ' ';
      row.append(marker);
      target.append(row);
    } else if (isList) {
      const tag = kind === 'number' ? 'ol' : 'ul';
      if (list?.localName !== tag || list.parentNode !== target || number === 1) {
        list = document.createElement(tag);
        target.append(list);
      }
      list.append(row);
    } else {
      list = null;
      target.append(row);
    }
    let pos = start;
    for (const { text, bold, italic, underline, strike, type } of runs) {
      let parent = row;
      if (bold) parent = parent.appendChild(document.createElement('strong'));
      if (italic) parent = parent.appendChild(document.createElement('em'));
      if (underline) parent = parent.appendChild(document.createElement('u'));
      if (strike) parent = parent.appendChild(document.createElement('s'));
      if (type) {
        parent = parent.appendChild(document.createElement('span'));
        display(parent, null, type);
      }
      let offset = 0;
      while (objects[anchor]?.at < pos + text.length) {
        const object = objects[anchor++];
        parent.append(text.slice(offset, object.at - pos));
        inline(parent, object);
        offset = object.at - pos;
      }
      parent.append(text.slice(offset));
      pos += text.length;
    }
    while (objects[anchor]?.at === pos) inline(row, objects[anchor++]);
    if (!row.hasChildNodes()) row.append(document.createElement('br'));
  }
  if (references.size) {
    const section = document.createElement('section');
    for (const [id, label] of references) {
      const note = document.createElement('p');
      note.textContent = label + '. ' + (word.notes[id] ?? '');
      section.append(note);
    }
    fragment.append(section);
  }
  document.body.replaceChildren(fragment);
  await Promise.all(decoding);
  void document.body.offsetHeight;
  await document.fonts.ready;
  return true;
}

async function pdfDocument(text, formatting, word, images) {
  if ((text.match(/\r\n?|[\n\u2028\u2029]/g) || []).length > 20000)
    throw Error('Too many lines for one PDF. Split the draft or choose another format.');
  const paragraphs = lines(text, formatting);
  const { session, WebContentsView } = require('electron');
  const template = pathToFileURL(path.join(__dirname, 'print.html')).href;
  const allowed = new Set([
    template,
    ...['news.woff2', 'italic.woff2'].map(
      (file) => pathToFileURL(path.join(__dirname, '..', 'ui', file)).href,
    ),
  ]);
  const local = session.fromPartition('tern-print', { cache: false });
  local.setPermissionCheckHandler(() => false);
  local.setPermissionRequestHandler((_, __, cb) => cb(false));
  local.webRequest.onBeforeRequest(({ url }, cb) => cb({ cancel: !allowed.has(url) }));

  const view = new WebContentsView({
    webPreferences: {
      session: local,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
      webSecurity: true,
      devTools: false,
      backgroundThrottling: false,
    },
  });
  const contents = view.webContents;
  try {
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('will-navigate', (event) => event.preventDefault());
    contents.on('will-attach-webview', (event) => event.preventDefault());
    await contents.loadURL(template);
    const layout = word && {
      rows: require('../ui/word-state.js').displayRows(
        word,
        paragraphs.map((p) => p.kind),
      ),
      objects: word.objects,
      notes: word.notes,
    };
    const data = JSON.stringify([layout, images]);
    await contents.executeJavaScriptInIsolatedWorld(1001, [
      { code: `(${printLayout})(${JSON.stringify(paragraphs)},${display},...${data})` },
    ]);
    return await contents.printToPDF({
      displayHeaderFooter: false,
      preferCSSPageSize: true,
      pageSize: 'A4',
    });
  } finally {
    if (!contents.isDestroyed()) contents.close();
  }
}

async function renderDocument(format, text, formatting, word, images) {
  if (typeof text !== 'string' || text.length > 400000) throw Error('Choose a valid draft to save.');
  switch (format) {
    case 'txt':
      return Buffer.from(text, 'utf8');
    case 'md':
      return Buffer.from(hasFormatting(formatting) ? markdown(lines(text, formatting)) : text, 'utf8');
    case 'docx':
      return wordDocument(lines(text, formatting), hasFormatting(formatting));
    case 'pdf':
      return pdfDocument(text, formatting, word, images);
    default:
      throw Error('Choose Word, Markdown, plain text or PDF.');
  }
}

module.exports = { renderDocument };
