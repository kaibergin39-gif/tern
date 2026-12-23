'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Store, validate } = require('../lib/store.cjs');
const { migrate } = require('../ui/project-state.js');

const fresh = () => ({
  schema: 1,
  editorVersion: 2,
  started: false,
  voice: 'fiction',
  voices: [
    { id: 'fiction', name: 'Fiction', samples: [], notes: [], modelId: 'small' },
    { id: 'other', name: 'Other', samples: [], notes: [] },
  ],
  active: null,
  drafts: [],
});

const draft = (id, voice) => ({ id, title: 'Scene', text: 'At noon.', brief: '', reference: '', voice });
const old = () => ({
  ...fresh(),
  started: true,
  active: 'second',
  drafts: [draft('first', 'fiction'), draft('second', 'other'), draft('third', '')],
});

function library() {
  const db = old();
  migrate(db);
  const second = {
    id: 'project-b',
    name: 'Another project',
    updated: 1,
    active: 'first',
    files: [{ id: 'f', title: 'Schedule', type: 'TXT', text: 'Friday' }],
  };
  db.projects.push(second);
  db.drafts[0].projectId = second.id;
  return db;
}

function temporary(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tern-projects-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return new Store(dir);
}

test('fresh and partially configured libraries start without a phantom project', () => {
  const db = fresh();
  db.voices[0].samples.push({ id: 'sample', title: 'Opening', text: 'An evening.' });
  assert.equal(migrate(db), true);
  assert.deepEqual(db.projects, []);
  assert.equal(db.project, null);
  assert.equal(db.active, null);
  assert.equal(migrate(db), false);
  assert.equal(validate(db), db);
  assert.equal(db.voices[0].samples.length, 1);
});

test('migration preserves active draft, review, comments, voice rules and the previously active adapter once', () => {
  const db = old();
  const comment = { id: 'quote', start: 3, end: 7, quote: 'noon', body: 'Time?', resolved: false };
  db.drafts[1].comments = [comment];
  db.drafts[1].review = {
    original: 'At noon.',
    originalComments: [comment],
    action: 'rewrite',
    start: 3,
    end: 7,
  };
  const previous = structuredClone(db);
  assert.equal(migrate(db, { fiction: { id: 'one', name: 'Trial', modelId: 'qwen4' } }), true);
  assert.equal(validate(db), db);
  const [project] = db.projects;
  assert.equal(project.name, 'My writing');
  assert.equal(db.projects.length, 1);
  assert.equal(db.project, project.id);
  assert.equal(db.active, 'second');
  assert.equal(project.active, db.active);
  assert.deepEqual(db.voices, previous.voices);
  for (const [i, d] of db.drafts.entries()) {
    const { projectId, modelId, adapterId, adapterVoiceId, ...rest } = d;
    assert.equal(projectId, project.id);
    assert.equal(modelId, i === 0 ? 'small' : 'qwen4');
    assert.equal(adapterId, i === 0 ? 'one' : '');
    assert.equal(adapterVoiceId, i === 0 ? 'fiction' : '');
    assert.deepEqual(rest, previous.drafts[i]);
  }
  const upgraded = structuredClone(db);
  assert.equal(migrate(db, { fiction: { id: 'two' } }), false);
  assert.deepEqual(db, upgraded);
});

test('legacy drafts without a valid voice use the base model and remain individually accessible', () => {
  const db = old();
  db.voice = 'removed';
  db.modelId = 'small';
  db.active = 'missing';
  db.drafts = [draft('repeat', 'removed'), draft('repeat', undefined), draft('last', 'other')];
  migrate(db, { removed: { id: 'stale' } });
  assert.equal(db.voice, 'fiction');
  assert.equal(db.active, 'repeat');
  assert.equal(db.drafts.length, 3);
  assert.notEqual(db.drafts[1].id, db.drafts[0].id);
  assert.deepEqual(
    db.drafts.map((d) => d.voice),
    ['', '', 'other'],
  );
  assert.ok(db.drafts.every((d) => d.modelId === 'small' && d.adapterId === '' && d.adapterVoiceId === ''));
  validate(db);
  const started = { ...fresh(), started: true };
  migrate(started);
  assert.equal(started.projects.length, 1);
  assert.equal(started.projects[0].active, null);
  validate(started);
});

test('project files, drafts and separate instruction and training choices survive relaunch', (t) => {
  const store = temporary(t);
  const db = library();
  db.voices.push({
    id: 'study',
    trainingOnly: true,
    name: 'Study',
    samples: [],
    notes: [],
    modelId: 'small',
  });
  db.trainingSource = 'study';
  Object.assign(db.drafts[0], { adapterId: 'trial', adapterVoiceId: 'study' });
  Object.assign(db.drafts[2], { adapterId: 'earlier', adapterVoiceId: 'fiction' });
  store.write(db);
  assert.deepEqual(new Store(path.dirname(store.filename)).read(), db);
  assert.equal(fs.existsSync(store.projectBackup), false);
  assert.equal(fs.statSync(store.filename).mode & 0o077, 0);
  for (const alter of [
    (s) => (s.voice = 'study'),
    (s) => (s.drafts[0].voice = 'study'),
    (s) => (s.trainingSource = 'missing'),
    (s) => (s.trainingSource = false),
    (s) => (s.voices = s.voices.filter((v) => v.trainingOnly)),
  ]) {
    const invalid = structuredClone(db);
    alter(invalid);
    assert.throws(() => store.write(invalid));
  }
  assert.deepEqual(store.read(), db);
});

test('invalid project links and file metadata cannot overwrite a valid library', (t) => {
  const store = temporary(t);
  const db = library();
  store.write(db);
  for (const alter of [
    (s) => delete s.projects,
    (s) => (s.projects = null),
    (s) => (s.project = 'missing'),
    (s) => (s.active = 'first'),
    (s) => (s.projects[1].active = 'second'),
    (s) => (s.projects[1].active = 'missing'),
    (s) => (s.projects[1].updated = NaN),
    (s) => (s.projects[1].updated = -2),
    (s) => (s.projects[1].name = ' '),
    (s) => (s.projects[1].name = 'a'.repeat(81)),
    (s) => (s.projects[1].id = s.project),
    (s) => (s.projects[1].id = '../name'),
    (s) => (s.projects[1].files = {}),
    (s) => s.projects[0].files.push(s.projects[1].files[0]),
    (s) => (s.projects[1].files[0].id = '/outside'),
    (s) => (s.projects[1].files[0].title = 'b'.repeat(513)),
    (s) => (s.projects[1].files[0].type = 'x'.repeat(65)),
    (s) => (s.projects[1].files[0].text = 'x'.repeat(400001)),
    (s) => (s.drafts[0].projectId = 'missing'),
    (s) => (s.drafts[2].id = 'first'),
    (s) => (s.drafts[0].voice = 'missing'),
    (s) => (s.drafts[0].modelId = 'qwen17'),
    (s) => (s.drafts[0].adapterId = 'version'),
    (s) => (s.drafts[0].adapterVoiceId = 'other'),
    (s) => Object.assign(s.drafts[0], { adapterId: 'version', adapterVoiceId: 'missing' }),
    (s) => Object.assign(s.drafts[0], { adapterId: '../version', adapterVoiceId: 'other' }),
  ]) {
    const invalid = structuredClone(db);
    alter(invalid);
    assert.throws(() => store.write(invalid), String(alter));
  }
  assert.deepEqual(store.read(), db);
});

test('the 8 million character library budget counts files in inactive projects, drafts and samples together', () => {
  const db = library();
  const text = 'x'.repeat(400000);
  db.voices[0].samples = [{ id: 'sample', title: 'Piece', text: 'a' }];
  const used = db.drafts.reduce((n, d) => n + d.text.length, 1);
  db.projects[1].files = Array.from({ length: 20 }, (_, i) => ({
    id: 'file-' + i,
    title: 'Page',
    type: 'TXT',
    text: i ? text : text.slice(used),
  }));
  validate(db);
  db.drafts[0].text += 'a';
  assert.throws(() => validate(db), /Storage limit reached/);
});

test('a stale pre-project save cannot clear a project library in this session or after relaunch', (t) => {
  const store = temporary(t);
  const state = library();
  store.write(state);
  assert.throws(() => store.write(fresh()), /without its projects/);
  const reopened = new Store(path.dirname(store.filename));
  assert.throws(() => reopened.write(fresh()), /without its projects/);
  assert.deepEqual(reopened.read(), state);
});

test('first project save privately preserves pre-project bytes, even after an earlier legacy write', (t) => {
  const store = temporary(t);
  store.write(old());
  const original = fs.readFileSync(store.filename);
  assert.equal(fs.existsSync(store.projectBackup), false);
  const db = store.read();
  migrate(db);
  store.write(db);
  assert.deepEqual(fs.readFileSync(store.projectBackup), original);
  assert.equal(fs.statSync(store.projectBackup).mode & 0o077, 0);
  const reopened = new Store(path.dirname(store.filename));
  db.projects[0].name = 'Changed';
  reopened.write(db);
  assert.deepEqual(fs.readFileSync(store.projectBackup), original);
  const empty = fresh();
  migrate(empty);
  assert.throws(() =>
    reopened.write({
      ...empty,
      projects: [{ ...db.projects[0], active: null }],
      project: db.project,
      eraseBackup: true,
    }),
  );
  reopened.write({ ...empty, eraseBackup: true });
  assert.equal(fs.existsSync(store.projectBackup), false);
  assert.deepEqual(reopened.read(), empty);
});

test('failed project backup leaves both the previous file and an existing backup intact', (t) => {
  const store = temporary(t);
  const raw = JSON.stringify(old(), null, 2);
  fs.writeFileSync(store.filename, raw);
  fs.mkdirSync(store.projectBackup);
  const state = store.read();
  migrate(state);
  assert.throws(() => store.write(state));
  assert.equal(fs.readFileSync(store.filename, 'utf8'), raw);
  assert.equal(fs.existsSync(store.projectBackup + '.tmp'), false);
  fs.rmdirSync(store.projectBackup);
  fs.writeFileSync(store.projectBackup, 'prior backup');
  store.write(state);
  assert.equal(fs.readFileSync(store.projectBackup, 'utf8'), 'prior backup');
});

test('Styled attachments can resume only their own project’s draft and unlink without losing the source', (t) => {
  const { unlink, sameAttachment } = require('../ui/project-state.js');
  const db = library(),
    project = db.projects[1],
    file = project.files[0];
  Object.assign(file, {
    type: 'DOCX',
    styledImport: true,
    draftId: 'first',
    formatting: {
      blocks: [{ kind: 'h1', start: 0 }],
      marks: [{ kind: 'italic', start: 1, end: 3 }],
    },
  });
  const store = temporary(t);
  store.write(db);
  assert.deepEqual(store.read().projects[1].files[0], file);
  for (const change of [
    { draftId: 'second' },
    { draftId: 'missing' },
    { styledImport: 'yes' },
    { simplified: 'true' },
    { formatting: { blocks: [], marks: [{ kind: 'bold', start: 0, end: 10 }] } },
  ]) {
    const bad = structuredClone(db);
    Object.assign(bad.projects[1].files[0], change);
    assert.throws(() => validate(bad));
  }
  assert(sameAttachment(file, { ...file, title: 'New name' }));
  assert(!sameAttachment(file, { ...file, type: 'MD' }));
  assert(!sameAttachment(file, { ...file, formatting: undefined }));
  const expected = structuredClone(file);
  delete expected.draftId;
  unlink(project, 'first');
  assert.deepEqual(file, expected);
  assert.equal(validate(db), db);
});
