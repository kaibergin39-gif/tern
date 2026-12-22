'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { direction } = require('./direction.cjs');

function validate(data) {
  assert(data.schema === 1 && Array.isArray(data.voices) && Array.isArray(data.drafts));
  assert([undefined, 1, 2].includes(data.editorVersion), 'Unknown editor version.');
  assert(data.voices.length > 0);
  assert(data.eraseBackup === undefined || typeof data.eraseBackup === 'boolean');
  assert(new Set(data.voices.map((voice) => voice.id)).size === data.voices.length, 'Duplicate voice ID.');
  const str = (s, max) => assert(typeof s === 'string' && s.length <= max);
  const id = (s) => {
    str(s, 64);
    assert(/^[a-z0-9-]+$/.test(s));
  };
  const range = ({ start, end }, text) =>
    Number.isInteger(start) && Number.isInteger(end) && start >= 0 && start <= end && end <= text.length;
  const comments = (list, text) => {
    if (list === undefined) return; // Existing drafts can have no comments field.
    assert(Array.isArray(list));
    const seen = new Set();
    for (const comment of list) {
      id(comment.id);
      assert(!seen.has(comment.id), 'Duplicate comment ID.');
      seen.add(comment.id);
      str(comment.body, 2000);
      str(comment.quote, 400000);
      assert(typeof comment.resolved === 'boolean');
      const { start, end, quote } = comment;
      assert(quote.length > 0, 'Missing quoted passage.');
      // Detached comments retain the last quoted passage for context.
      if (start === -1 && end === -1) continue;
      assert(range(comment, text) && text.slice(start, end) === quote, 'Comment no longer matches draft.');
    }
  };
  const modelId = (x) => assert(x === 'qwen4' || x === 'small', 'Unknown writing model.');
  if (data.modelId) modelId(data.modelId);
  let total = 0,
    originals = 0;
  for (const v of data.voices) {
    id(v.id);
    if (v.modelId) modelId(v.modelId);
    if (v.setup) {
      const s = v.setup;
      modelId(s.modelId);
      assert(Number.isInteger(s.step) && s.step >= 0 && s.step < 4);
      assert(typeof s.examples === 'boolean' && typeof s.approved === 'boolean');
      str(s.brief, 1500);
      assert(Array.isArray(s.samples));
      let workSize = 0;
      for (const sample of s.samples) {
        id(sample.id);
        str(sample.title, 512);
        str(sample.text, 400000);
        assert(typeof sample.enabled === 'boolean');
        workSize += sample.text.length;
      }
      assert(workSize <= 8000000, 'Reduce the amount of sample writing before continuing.');
      if (s.files) {
        assert(Array.isArray(s.files) && s.files.length === 6);
        for (const f of s.files) {
          assert(['style', 'tone', 'structure', 'dialogue', 'editing', 'punctuation'].includes(f.key));
          assert(typeof f.enabled === 'boolean');
          str(f.text, 12000);
          str(f.token, 128);
        }
      }
      if (s.result) {
        str(s.result.text, 400000);
        str(s.result.receipt, 128);
      }
    }
    str(v.name, 80);
    assert(Array.isArray(v.samples) && Array.isArray(v.notes));
    for (const s of v.samples) {
      id(s.id);
      str(s.text, 400000);
      str(s.title, 512);
      total += s.text.length;
    }
    for (const n of v.notes) {
      id(n.id);
      str(n.title, 120);
      str(n.text, 1000);
      if (n.evidence) str(n.evidence, 1000);
    }
  }
  for (const d of data.drafts) {
    id(d.id);
    str(d.title, 160);
    str(d.text, 400000);
    str(d.brief, 1500);
    str(d.reference, 2200);
    if (d.creative !== undefined) direction(d.creative);
    if (d.craft !== undefined) assert(typeof d.craft === 'boolean');
    if (d.editorial !== undefined) assert(typeof d.editorial === 'boolean');
    total += d.text.length;
    comments(d.comments, d.text);
    if (d.review != null) {
      const r = d.review;
      str(r.original, 400000);
      originals += r.original.length;
      assert(['draft', 'continue', 'rewrite', 'shorten'].includes(r.action), 'Unknown revision action.');
      assert(range(r, r.original), 'Invalid revision range.');
      comments(r.originalComments, r.original);
      if (r.editorial != null) {
        const e = r.editorial;
        assert(['changed', 'unchanged', 'skipped'].includes(e.status));
        assert(['first', 'reviewed'].includes(e.choice));
        assert(Number.isInteger(e.start) && e.start >= -1 && e.start <= 400000);
        str(e.note, 10000);
        str(e.original, 400000);
        str(e.reviewed, 400000);
      }
      if (r.warning !== undefined) str(r.warning, 10000);
    }
  }
  if (total > 8000000)
    throw new Error('Storage limit reached. Export drafts and remove unused samples before saving.');
  if (originals > 8000000)
    throw new Error('Review storage limit reached. Finish reviewing some drafts before saving.');
  return data;
}

// A backup is published by linking a complete private copy. Unlike rename,
// link cannot overwrite a backup already present under the same name.
function publish(file, text, once = false) {
  const temp = file + '.tmp';
  fs.rmSync(temp, { force: true });
  const fd = fs.openSync(temp, 'wx', 0o600);
  try {
    try {
      fs.writeFileSync(fd, text);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    if (once) {
      try {
        fs.linkSync(temp, file);
      } catch (error) {
        if (error.code !== 'EEXIST' || !fs.lstatSync(file).isFile()) throw error;
      }
    } else {
      fs.renameSync(temp, file);
    }
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

function snapshot(file) {
  let raw;
  try {
    raw = fs.readFileSync(file);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  const data = validate(JSON.parse(raw.toString('utf8')));
  // The erase command must come from the current session, never from disk.
  delete data.eraseBackup;
  return { raw, data };
}

class Store {
  constructor(folder) {
    fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
    this.filename = path.join(folder, 'studio.json');
    this.backup = path.join(folder, 'studio-v1.json');
    this.written = false;
  }
  read() {
    return snapshot(this.filename)?.data ?? null;
  }
  write(data) {
    validate(data);
    const { eraseBackup, ...state } = data;
    const erase = eraseBackup === true;
    if (erase)
      assert(
        !data.drafts.length &&
          data.started === false &&
          data.voices.every((v) => !v.samples.length && !v.notes.length),
        'Expected an empty library.',
      );
    const text = JSON.stringify({ ...state, editorVersion: 2 });
    if (Buffer.byteLength(text) > 80 * 1024 * 1024)
      throw new Error('Library too large. Export your work and remove unused items or comments.');
    // The single-instance lock lets subsequent autosaves skip migration.
    if (!this.written && !erase) {
      const previous = snapshot(this.filename);
      if (previous && previous.data.editorVersion !== 2) publish(this.backup, previous.raw, true);
    }
    publish(this.filename, text);
    this.written = true;
    if (erase) {
      fs.rmSync(this.backup + '.tmp', { force: true });
      fs.rmSync(this.backup, { force: true });
      delete data.eraseBackup;
    }
    data.editorVersion = 2;
  }
}
module.exports = { Store, validate };
