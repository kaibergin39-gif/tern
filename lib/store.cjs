'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { direction } = require('./direction.cjs');
const { validate: validateFormatting } = require('../ui/format-state.js');

const { validate: validateWord } = require('../ui/word-state.js');
function validate(data) {
  assert(data.schema === 1 && Array.isArray(data.voices) && Array.isArray(data.drafts));
  assert([undefined, 1, 2].includes(data.editorVersion), 'Unknown editor version.');
  assert(data.voices.length > 0);
  assert(data.eraseBackup === undefined || typeof data.eraseBackup === 'boolean');
  const voices = new Set(data.voices.map((voice) => voice.id));
  const instructionSets = new Set(
    data.voices.filter((voice) => !voice.trainingOnly).map((voice) => voice.id),
  );
  assert(voices.size === data.voices.length, 'Duplicate voice ID.');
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
    if (v.trainingOnly !== undefined) assert(typeof v.trainingOnly === 'boolean');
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
  // Keep the older schema readable until its first project-aware save. Never
  // infer a project from a broken reference in an already migrated library.
  const hasProjects = data.projects !== undefined;
  const projects = new Map();
  const owners = new Map();
  if (hasProjects) {
    assert(Array.isArray(data.projects), 'Invalid project list.');
    assert(instructionSets.size, 'Keep at least one instruction set.');
    if (data.voice != null && data.voice !== '')
      assert(instructionSets.has(data.voice), 'Missing current instruction set.');
    if (data.trainingSource != null && data.trainingSource !== '')
      assert(voices.has(data.trainingSource), 'Missing training collection.');
    const files = new Set();
    for (const project of data.projects) {
      id(project.id);
      assert(!projects.has(project.id), 'Duplicate project ID.');
      projects.set(project.id, project);
      str(project.name, 80);
      assert(project.name.trim(), 'Name this project before saving.');
      assert(
        Number.isSafeInteger(project.updated) && project.updated >= 0 && project.updated <= 8640000000000000,
        'Invalid project date.',
      );
      assert(Array.isArray(project.files), 'Invalid project files.');
      for (const file of project.files) {
        id(file.id);
        assert(!files.has(file.id), 'Duplicate project file ID.');
        files.add(file.id);
        str(file.title, 512);
        assert(file.title.trim(), 'Name this file before saving.');
        str(file.type, 64);
        str(file.text, 400000);
        validateFormatting(file.text, file.formatting);
        validateWord(file.text, file.word);
        if (file.styledImport !== undefined) assert(file.styledImport === true);
        if (file.simplified !== undefined) assert(typeof file.simplified === 'boolean');
        if (file.draftId !== undefined) id(file.draftId);
        total += file.text.length;
      }
    }
    if (projects.size) {
      const current = projects.get(data.project);
      assert(current, 'Missing current project.');
      assert(current.active === data.active, 'The active draft does not match the current project.');
    } else {
      assert(data.project === null && data.active === null, 'An empty project list cannot have a selection.');
    }
  } else {
    assert(data.project === undefined, 'Missing project list.');
  }
  for (const d of data.drafts) {
    id(d.id);
    if (hasProjects) {
      assert(!owners.has(d.id), 'Duplicate draft ID.');
      assert(projects.has(d.projectId), 'Missing draft project.');
      owners.set(d.id, d.projectId);
      modelId(d.modelId);
      assert(d.voice === '' || instructionSets.has(d.voice), 'Missing instruction set.');
      if (d.adapterId !== '' || d.adapterVoiceId !== '') {
        id(d.adapterId);
        assert(voices.has(d.adapterVoiceId), 'Missing trained version source.');
      }
    } else {
      assert(d.projectId === undefined, 'Missing draft project.');
    }
    str(d.title, 160);
    str(d.text, 400000);
    validateFormatting(d.text, d.formatting);
    validateWord(d.text, d.word);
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
      validateFormatting(r.original, r.originalFormatting);
      validateWord(r.original, r.originalWord);
      assert(r.originalWord?.source === d.word?.source, 'Review and draft must share the same Word source.');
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
  for (const project of projects.values()) {
    for (const file of project.files)
      if (file.draftId !== undefined)
        assert(
          owners.get(file.draftId) === project.id,
          'A project file can only open a draft in its own project.',
        );
    assert(
      project.active === null || owners.get(project.active) === project.id,
      'A project can only reopen one of its own drafts.',
    );
  }
  if (total > 8000000)
    throw new Error('Storage limit reached. Export drafts and remove unused files or samples before saving.');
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
    this.projectBackup = path.join(folder, 'studio-v2.json');
    this.projectWritten = null;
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
          !data.projects?.length &&
          data.started === false &&
          data.voices.every((v) => !v.samples.length && !v.notes.length && !v.setup),
        'Expected an empty library.',
      );
    const text = JSON.stringify({ ...state, editorVersion: 2 });
    if (Buffer.byteLength(text) > 80 * 1024 * 1024)
      throw new Error('Library too large. Export your work and remove unused items or comments.');
    // Check the previous snapshot on first save and when crossing the
    // project migration boundary. Ordinary autosaves need no extra read.
    const projected = state.projects !== undefined;
    if (!erase && projected !== this.projectWritten) {
      const previous = snapshot(this.filename);
      if (!projected && previous?.data.projects !== undefined)
        throw new Error('Cannot save a library without its projects.');
      if (previous && previous.data.editorVersion !== 2) publish(this.backup, previous.raw, true);
      if (projected && previous && previous.data.projects === undefined)
        publish(this.projectBackup, previous.raw, true);
    }
    publish(this.filename, text);
    this.projectWritten = projected;
    if (erase) {
      for (const backup of [this.backup, this.projectBackup]) {
        fs.rmSync(backup + '.tmp', { force: true });
        fs.rmSync(backup, { force: true });
      }
      delete data.eraseBackup;
    }
    data.editorVersion = 2;
  }
}
module.exports = { Store, validate };
