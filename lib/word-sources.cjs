'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { Worker, isMainThread, workerData, parentPort } = require('node:worker_threads');
const { digest } = require('../ui/word-state.js');
const { ImportError, decode } = require('./import-common.cjs');

const MB = 1024 * 1024;
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const unavailable =
  'The original Word package is missing or damaged. Restore it from a backup or attach the original again. Your draft is still in Tern.';

// Reject known active content before retaining any package. The renderer
// never sees a pathname or opens an external relationship.
const removeActive =
  'Remove macros, active controls or embedded programs from a copy of this Word document before importing.';
function preflight(bytes) {
  const names = new Set();
  let total = 0;
  const manifests = require('fflate').unzipSync(bytes, {
    filter(part) {
      const name = part.name.toLowerCase();
      total += part.originalSize;
      if (
        names.size >= 4096 ||
        total > 96 * MB ||
        part.originalSize > 32 * MB ||
        names.has(name) ||
        name.startsWith('/') ||
        name.includes('\\') ||
        name.split('/').includes('..') ||
        Object.hasOwn(Object.prototype, part.name) ||
        name.includes('\0')
      )
        throw new ImportError(
          'This Word package is too large or ambiguous. Save a smaller .docx copy and attach it again.',
        );
      if (
        /(^|\/)(?:vbaproject|vbadata|activex|embeddings)(?:[./]|$)|\.(exe|com|bat|cmd|js|vbs|ps1|dll|msi)$/i.test(
          name,
        )
      )
        throw new ImportError(removeActive);
      names.add(name);
      if (name !== '[content_types].xml') return false;
      if (part.originalSize > 2 * MB)
        throw new ImportError('This Word document has an unusually large manifest.');
      return true;
    },
  });
  for (const manifest of Object.values(manifests)) {
    const parser = new (require('saxes').SaxesParser)();
    parser.on('doctype', () => {
      throw new ImportError('Unexpected Word document declaration.');
    });
    parser.on('opentag', (tag) => {
      if (/macroEnabled|vbaProject|activeX|oleObject/i.test(tag.attributes.ContentType || ''))
        throw new ImportError(removeActive);
    });
    parser.write(decode(manifest)).close();
  }
}

function processWord(bytes, job) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(__filename, {
      workerData: { bytes, job },
      resourceLimits: { maxOldGenerationSizeMb: 384, maxYoungGenerationSizeMb: 32 },
      stdout: true,
      stderr: true,
    });
    const timer = setTimeout(
      () => finish({ error: 'Word processing took too long. Your original and draft are unchanged.' }),
      45000,
    );
    let ended = false;
    function finish({ error, value }) {
      if (ended) return;
      ended = true;
      clearTimeout(timer);
      worker.terminate().catch(() => {});
      if (error) reject(new Error(error));
      else resolve(job.mode === 'save' ? Buffer.from(value) : value);
    }
    const fail = () =>
      finish({ error: 'Could not process this Word package safely. Your draft is still in Tern.' });
    worker.stdout.resume();
    worker.stderr.resume();
    worker.once('message', finish);
    worker.once('error', fail);
    worker.once('exit', fail);
  });
}
if (!isMainThread && require.main === module && workerData?.job) {
  try {
    const { bytes, job } = workerData;
    preflight(bytes);
    if (job.mode === 'save') {
      const value = require('./word-roundtrip.cjs').saveWord(bytes, job.draft);
      parentPort.postMessage({ value });
    } else {
      const value = require('./import-word.cjs').readImages(bytes, job.parts);
      parentPort.postMessage({ value });
    }
  } catch (e) {
    parentPort.postMessage({
      error:
        e instanceof ImportError ||
        /^Word |^This |^Cannot |^Keep |^Tern |^Unable |^The |^Please |^Save /.test(e.message)
          ? e.message.slice(0, 320)
          : 'Could not preserve this Word document safely. No file was replaced.',
    });
  }
}

// Private immutable snapshots are shared by content, never by a user
// supplied file path. No document bytes are stored in the renderer state.
class WordSources {
  constructor(folder) {
    this.dir = path.join(folder, 'Word originals');
    this.ids = null;
  }
  folder() {
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    if (!fs.lstatSync(this.dir).isDirectory()) throw Error(unavailable);
  }
  filename(key) {
    if (!digest(key)) throw Error(unavailable);
    return path.join(this.dir, key + '.docx');
  }
  put(bytes) {
    this.folder();
    const key = hash(bytes),
      name = this.filename(key);
    if (fs.existsSync(name)) {
      try {
        this.read(key);
        return key;
      } catch {
        // A reattached original may repair its damaged snapshot. Do not
        // follow or replace a link or other unexpected kind of file.
        const stat = fs.lstatSync(name);
        if (!stat.isFile() || stat.nlink !== 1) throw Error(unavailable);
      }
    }
    const tmp = path.join(this.dir, randomUUID() + '.tmp');
    try {
      fs.writeFileSync(tmp, bytes, { flag: 'wx', mode: 0o600, flush: true });
      fs.renameSync(tmp, name);
    } finally {
      fs.rmSync(tmp, { force: true });
    }
    this.ids = null;
    return key;
  }
  read(key) {
    let fd;
    try {
      this.folder();
      fd = fs.openSync(
        this.filename(key),
        fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK,
      );
      const st = fs.fstatSync(fd);
      if (!st.isFile() || st.size > 20 * MB || st.nlink !== 1) throw Error(unavailable);
      const bytes = fs.readFileSync(fd);
      if (hash(bytes) !== key) throw Error(unavailable);
      return bytes;
    } catch {
      throw Error(unavailable);
    } finally {
      if (fd !== undefined) fs.closeSync(fd);
    }
  }
  render({ text, formatting, word }) {
    return processWord(this.read(word.source), { mode: 'save', draft: { text, formatting, word } });
  }
  images(word) {
    const parts = [
      ...new Set(word.objects.filter((obj) => obj.kind === 'image' && obj.part).map((obj) => obj.part)),
    ];
    if (!parts.length) return {};
    return processWord(this.read(word.source), { mode: 'images', parts });
  }
  prune(state) {
    if (!fs.existsSync(this.dir)) return;
    const ids = new Set();
    for (const project of state.projects || [])
      for (const file of project.files) if (file.word) ids.add(file.word.source);
    for (const d of state.drafts) {
      if (d.word) ids.add(d.word.source);
      if (d.review?.originalWord) ids.add(d.review.originalWord.source);
    }
    const signature = [...ids].sort().join();
    if (signature === this.ids && !state.eraseBackup) return;
    this.folder();
    for (const name of fs.readdirSync(this.dir)) {
      const key = name.slice(0, -5);
      if (name.endsWith('.docx') && digest(key) && !ids.has(key)) fs.unlinkSync(this.filename(key));
    }
    this.ids = signature;
  }
}
module.exports = { WordSources, preflight };
