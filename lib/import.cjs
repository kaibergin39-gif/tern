'use strict';

const { open } = require('node:fs/promises');
const { constants } = require('node:fs');
const path = require('node:path');
const { Worker, workerData, parentPort, isMainThread } = require('node:worker_threads');

const extensions = Object.freeze(['txt', 'md', 'markdown', 'docx', 'pdf']);
const MiB = 1024 * 1024;
const { ImportError, LIMIT, MAX_CHARS, AGAIN, decode } = require('./import-common.cjs');
const UNSUPPORTED = 'Choose a Word (.docx), text PDF, Markdown or plain text file.';

async function loadFile(filename) {
  // Read only a bounded snapshot of a regular file. Never write into a source document.
  const file = await open(filename, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    if (!stat.isFile()) throw new ImportError('Choose an individual document.');
    if (stat.size > 20 * MiB) throw new ImportError('This file exceeds 20 MB. ' + AGAIN);
    if (!stat.size) throw new ImportError('This file is empty. Choose another document.');
    const data = new Uint8Array(stat.size);
    for (let offset = 0; offset < data.length; ) {
      const { bytesRead } = await file.read(data, offset, data.length - offset, offset);
      if (bytesRead === 0) throw new ImportError('The file changed during import. Try again.');
      offset += bytesRead;
    }
    return data;
  } finally {
    await file.close();
  }
}

function normalize(text) {
  if (text.length > MAX_CHARS) throw new ImportError(LIMIT);
  const clean = text
    .replace(/\r\n?/g, '\n')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u00ad]/g, '')
    .replace(/\u00a0/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (!clean) throw new ImportError('No readable writing found. Choose a document with text.');
  return clean;
}

function readDocx(data) {
  const { unzipSync } = require('fflate');
  const { SaxesParser } = require('saxes');
  const key = 'word/document.xml';
  let found = false;
  // No files are extracted to disk. Never process relationships, media, scripts or embedded files.
  const files = unzipSync(data, {
    filter(part) {
      if (part.name !== key) return false;
      if (found) throw new Error('Duplicate document');
      found = true;
      if (part.originalSize > 16 * MiB || part.size > 16 * MiB) throw new ImportError(AGAIN);
      return true;
    },
  });
  const xml = decode(files[key]);
  const word = new Set([
    'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
    'http://purl.oclc.org/ooxml/wordprocessingml/main',
  ]);
  const skip = new Set(['del', 'moveFrom', 'drawing', 'pict', 'object', 'txbxContent']);
  const parser = new SaxesParser({ xmlns: true });
  let body = false,
    ignored = 0,
    inText = false,
    hidden = false,
    depth = 0;
  let text = '';
  function append(piece) {
    if (text.length + piece.length > MAX_CHARS) throw new ImportError(LIMIT);
    text += piece;
  }
  parser.on('doctype', () => {
    throw new Error('Unexpected XML declaration');
  });
  parser.on('opentag', (tag) => {
    if (++depth > 256) throw new Error('Excess nesting');
    if (ignored) {
      ignored++;
      return;
    }
    if (!word.has(tag.uri)) return;
    if (skip.has(tag.local)) {
      ignored = 1;
      return;
    }
    if (tag.local === 'body') body = true;
    if (!body) return;
    switch (tag.local) {
      case 'vanish': {
        const val = Object.values(tag.attributes).find((a) => a.local === 'val')?.value;
        hidden = !['0', 'false', 'off'].includes(val);
        break;
      }
      case 't':
        inText = !hidden;
        break;
      case 'br':
      case 'cr':
        if (!hidden) append('\n');
        break;
      case 'tab':
        if (!hidden) append('\t');
        break;
      case 'noBreakHyphen':
        if (!hidden) append('‑');
        break;
    }
  });
  parser.on('text', (str) => {
    if (inText && !ignored) append(str);
  });
  parser.on('closetag', (tag) => {
    depth--;
    if (ignored) {
      ignored--;
      return;
    }
    if (!word.has(tag.uri)) return;
    if (tag.local === 'body') body = false;
    if (tag.local === 't') inText = false;
    if (tag.local === 'r') hidden = false;
    if (body && tag.local === 'p' && text && !text.endsWith('\n\n')) append('\n\n');
  });
  parser.write(xml).close();
  return normalize(text);
}

async function readPdf(data) {
  // PDF.js initialises its rendering matrix even for text-only use. No canvas is needed.
  // This shim and the fetch guard exist only inside this document's worker.
  globalThis.DOMMatrix ??= class {};
  globalThis.fetch = async () => {
    throw new Error('Network access disabled during import');
  };
  const pdf = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const base = path.dirname(require.resolve('pdfjs-dist/package.json'));
  const task = pdf.getDocument({
    data,
    verbosity: 0,
    isEvalSupported: false,
    enableXfa: false,
    disableFontFace: true,
    useSystemFonts: false,
    useWorkerFetch: false,
    useWasm: false,
    cMapUrl: path.join(base, 'cmaps') + path.sep,
    cMapPacked: true,
    standardFontDataUrl: path.join(base, 'standard_fonts') + path.sep,
    isOffscreenCanvasSupported: false,
    isImageDecoderSupported: false,
    maxImageSize: 0,
  });
  try {
    const doc = await task.promise;
    if (doc.numPages > 250) throw new ImportError('Choose a PDF with 250 pages or fewer.');
    let text = '';
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      let prev,
        lineBreak = false,
        pageText = '';
      for await (const chunk of page.streamTextContent()) {
        for (const item of chunk.items) {
          if (item.str) {
            if (prev) {
              // Preserve paragraph gaps while joining words across ordinary wrapped lines.
              const gap = Math.abs(prev.transform[5] - item.transform[5]);
              const height = Math.max(prev.height, item.height, 1);
              if (gap > height * 1.65) pageText += '\n\n';
              else if ((lineBreak || gap > height * 0.65) && !/[\s-]$/.test(prev.str)) pageText += ' ';
            }
            pageText += item.str;
            if (text.length + pageText.length > MAX_CHARS) throw new ImportError(LIMIT);
            prev = item;
            lineBreak = false;
          }
          if (item.hasEOL) lineBreak = true;
        }
      }
      if (pageText.trim()) text += pageText.trim() + '\n\n';
      page.cleanup();
    }
    if (!text.trim())
      throw new ImportError(
        'No selectable text found. For scanned PDFs, run text recognition first or paste the text.',
      );
    return normalize(text.trim());
  } catch (e) {
    if (e.name === 'PasswordException')
      throw new ImportError('This PDF needs a password. Save an unlocked copy first.');
    throw e;
  } finally {
    await task.destroy();
  }
}

// Limit heap and elapsed time independently of the editor. Warnings from parsers may
// contain private file information, so only expose our own error text to the caller.
function parseDocument(ext, data, project = false, preserve = false) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(__filename, {
      workerData: { ext, data, project, preserve },
      transferList: [data.buffer],
      resourceLimits: { maxOldGenerationSizeMb: 256, maxYoungGenerationSizeMb: 32 },
      stdout: true,
      stderr: true,
    });
    let finished = false;
    const timer = setTimeout(() => finish({ error: 'Reading this file took too long. ' + AGAIN }), 30000);
    function finish({ error, ...result }) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      worker.terminate().catch(() => {});
      if (error) reject(new ImportError(error));
      else resolve(result);
    }
    worker.stdout.resume();
    worker.stderr.resume();
    worker.once('message', finish);
    worker.once('error', () => finish({ error: AGAIN }));
    worker.once('exit', () => finish({ error: AGAIN }));
  });
}

if (!isMainThread && require.main === module && workerData?.data) {
  const { data, ext, project, preserve } = workerData;
  (async () => {
    try {
      // A project needs editable structure. Samples keep the original
      // extraction path, including the literal source of Markdown files.
      let result;
      if (ext === 'pdf') result = { text: await readPdf(data) };
      else if (!project) result = { text: readDocx(data) };
      else if (ext === 'docx') {
        if (preserve) require('./word-sources.cjs').preflight(data);
        result = require('./import-word.cjs').readWord(data, { preserve });
      } else {
        let source;
        try {
          source = decode(data);
          if (source.includes('\x00')) throw new Error();
        } catch {
          throw new ImportError('Save this document as UTF-8 text or paste its contents.');
        }
        result = require('./import-markdown.cjs').readMarkdown(source);
      }
      if (!result.text.trim() && !result.word?.objects?.length && !result.word?.rows?.some((r) => r.cell))
        throw new ImportError('No readable writing found. Choose a document with text.');
      if (result.text.length > MAX_CHARS) throw new ImportError(LIMIT);
      require('../ui/format-state.js').validate(result.text, result.formatting);
      parentPort.postMessage(result);
    } catch (e) {
      const label = ext === 'pdf' ? 'PDF' : ext === 'docx' ? 'Word document' : 'Markdown file';
      parentPort.postMessage({
        error:
          e instanceof ImportError
            ? e.message
            : 'Tern could not read this ' + label + '. Try exporting a fresh copy or pasting the text.',
      });
    }
  })();
}

// Older projects stored Markdown source. Upgrade a working copy only.
function parseStoredMarkdown(source) {
  if (typeof source !== 'string' || source.length > MAX_CHARS) throw new ImportError(LIMIT);
  return parseDocument('md', new TextEncoder().encode(source), true);
}

async function readDocument(filename, { project = false, sources } = {}) {
  const suffix = path.extname(filename);
  const ext = suffix.slice(1).toLowerCase();
  if (!extensions.includes(ext)) throw new ImportError(UNSUPPORTED);
  const title =
    path
      .basename(filename, suffix)
      .replace(/[\x00-\x1f]/g, ' ')
      .trim() || 'Untitled';
  let data;
  try {
    data = await loadFile(filename);
  } catch (e) {
    if (e instanceof ImportError) throw e;
    throw new ImportError('Tern could not open this file. Check access and choose a local copy.');
  }
  if (ext === 'docx' && project && sources) {
    // Parse the same snapshot that will be retained. No second read of
    // the pathname, which could have been replaced during import.
    const result = await parseDocument(ext, data.slice(), true, true);
    if (!result.word) throw new ImportError('Tern could not preserve this Word document.');
    result.word.source = sources.put(data);
    require('../ui/word-state.js').validate(result.text, result.word);
    return { title, ...result };
  }
  if (ext === 'pdf' || ext === 'docx') return { title, ...(await parseDocument(ext, data, project)) };
  if (project && (ext === 'md' || ext === 'markdown')) {
    // Allow room for markup. The parsed manuscript has the usual 400k limit.
    if (data.length > 16 * MAX_CHARS + 3) throw new ImportError(LIMIT);
    return { title, ...(await parseDocument(ext, data, true)) };
  }
  // UTF-16 BOM adds two bytes. Reject huge plain-text files before decoding.
  if (data.length > 4 * MAX_CHARS + 3) throw new ImportError(LIMIT);
  try {
    const text = decode(data);
    if (text.includes('\x00')) throw new Error('Binary input');
    return { title, text: normalize(text) };
  } catch (e) {
    if (e instanceof ImportError) throw e;
    throw new ImportError('Save this document as UTF-8 text or paste its contents.');
  }
}

module.exports = { readDocument, extensions, parseStoredMarkdown };
