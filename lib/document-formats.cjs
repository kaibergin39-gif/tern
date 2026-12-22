'use strict';

const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { strToU8, zipSync } = require('fflate');

const xml = (body) => strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' + body);

function wordParagraph(line) {
  if (!line) return '<w:p/>';
  const content = line
    .split(/(\t+)/)
    .map((part) => {
      if (!part) return '';
      if (part[0] === '\t') return '<w:tab/>'.repeat(part.length);
      const escaped = part.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
      return '<w:t xml:space="preserve">' + escaped + '</w:t>';
    })
    .join('');
  return '<w:p><w:r>' + content + '</w:r></w:p>';
}

function wordDocument(text) {
  // OOXML requires XML 1.0 characters. Keep astral characters, replacing only
  // disallowed control codes, noncharacters and unmatched UTF-16 surrogates.
  const paragraphs = text
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff\ufffe\uffff]/gu, '\ufffd')
    .split(/\r\n?|\n/)
    .map(wordParagraph)
    .join('');
  // A minimal WordprocessingML package. No metadata, links or auxiliary parts.
  const data = zipSync({
    '[Content_Types].xml': xml(
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
        '</Types>',
    ),
    '_rels/.rels': xml(
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
        '</Relationships>',
    ),
    'word/document.xml': xml(
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
        paragraphs +
        '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/>' +
        '<w:pgMar w:top="1417" w:right="1417" w:bottom="1417" w:left="1417" w:header="708" w:footer="708" w:gutter="0"/>' +
        '</w:sectPr></w:body></w:document>',
    ),
  });
  return Buffer.from(data);
}

async function pdfDocument(text) {
  // Very long runs of blank lines can otherwise create thousands of pages.
  if ((text.match(/\r\n?|[\n\u2028\u2029]/g) || []).length > 20000)
    throw Error('Too many lines for one PDF. Split the draft or choose another format.');
  const { session, WebContentsView } = require('electron');
  const template = pathToFileURL(path.join(__dirname, 'print.html')).href;
  const font = pathToFileURL(path.join(__dirname, '..', 'ui', 'news.woff2')).href;
  const local = session.fromPartition('tern-print', { cache: false });
  local.setPermissionCheckHandler(() => false);
  local.setPermissionRequestHandler((_, __, cb) => cb(false));
  local.webRequest.onBeforeRequest(({ url }, cb) => cb({ cancel: url !== template && url !== font }));

  // This view never joins a window. No preload, editor state, file destination
  // or document data in the URL. The draft becomes a single plain text node.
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
    await contents.executeJavaScriptInIsolatedWorld(1001, [
      {
        code: `document.body.textContent = ${JSON.stringify(text)};
        document.fonts.load('12pt Newsreader').then(() => document.fonts.ready).then(() => true)`,
      },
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

async function renderDocument(format, text) {
  if (typeof text !== 'string' || text.length > 400000) throw Error('Choose a valid draft to save.');
  switch (format) {
    case 'txt':
    case 'md':
      return Buffer.from(text, 'utf8');
    case 'docx':
      return wordDocument(text);
    case 'pdf':
      return pdfDocument(text);
    default:
      throw Error('Choose Word, Markdown, plain text or PDF.');
  }
}

module.exports = { renderDocument };
