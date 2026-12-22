'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:https');
const os = require('node:os');
const path = require('node:path');
const { PassThrough } = require('node:stream');
const { EventEmitter } = require('node:events');
const { ModelFiles, file, bytes } = require('../lib/model.cjs');
const { Store } = require('../lib/store.cjs');

function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tern-tests-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('library persists private plain text, validates changes and refuses to overwrite a good snapshot with an invalid one', (t) => {
  const folder = temp(t),
    store = new Store(folder);
  const state = {
    schema: 1,
    started: true,
    voice: 'personal',
    active: 'a',
    voices: [
      {
        id: 'personal',
        name: 'Personal',
        samples: [{ id: 'one', title: 'Mine', text: 'My story' }],
        notes: [],
      },
    ],
    drafts: [
      {
        id: 'a',
        title: 'My draft',
        voice: 'personal',
        reference: 'Just here',
        text: 'Hello 🌱',
        brief: 'Write.',
      },
    ],
  };
  assert.equal(store.read(), null);
  store.write(state);
  assert.deepEqual(new Store(folder).read(), state);
  const invalid = structuredClone(state);
  invalid.drafts[0].id = '" onclick=...';
  assert.throws(() => store.write(invalid));
  assert.deepEqual(store.read(), state);
  assert.equal(fs.statSync(store.filename).mode & 0o077, 0);
  assert.deepEqual(fs.readdirSync(folder), ['studio.json']);
});

test('missing model never triggers a network request on verify and wrong local file leaves resumable download intact', async (t) => {
  const dir = temp(t),
    model = new ModelFiles(dir, path.join(dir, 'bundle'));
  const other = path.join(dir, 'bad.gguf');
  fs.writeFileSync(other, 'other file');
  fs.writeFileSync(model.partial, 'in progress');
  const get = t.mock.method(http, 'get', () => {
    throw Error('Network attempt');
  });
  assert.equal(model.status().available, false);
  await assert.rejects(model.setup('verify'), /incomplete/);
  await assert.rejects(model.setup('file', other), /exact file/);
  assert.equal(fs.readFileSync(model.partial, 'utf8'), 'in progress');
  assert.equal(get.mock.calls.length, 0);
});

function reply(callback, code, headers, text = '') {
  const req = new EventEmitter();
  req.setTimeout = () => {};
  queueMicrotask(() => {
    const stream = Object.assign(new PassThrough(), { statusCode: code, headers });
    callback(stream);
    stream.end(text);
  });
  return req;
}
test('interrupted setup requests only remaining model bytes and refuses to load incomplete data', async (t) => {
  t.mock.method(fs, 'statfsSync', () => ({ bavail: 1e6, bsize: 4096 }));
  const dir = temp(t),
    model = new ModelFiles(dir, path.join(dir, 'bundle'));
  fs.writeFileSync(model.partial, 'first');
  t.mock.method(http, 'get', (url, opts, cb) => {
    assert.equal(url.protocol, 'https:');
    assert.equal(url.hostname, 'huggingface.co');
    assert.equal(opts.headers.Range, 'bytes=5-');
    assert.ok(url.pathname.endsWith(file));
    return reply(cb, 206, { 'content-range': 'bytes 5-10/' + bytes }, 'second');
  });
  await assert.rejects(model.setup('download'), /incomplete/);
  assert.equal(model.status().available, false);
  assert.equal(fs.readFileSync(model.partial, 'utf8'), 'firstsecond');
});
test('model fetch refuses unknown hosts or insecure redirects', async (t) => {
  t.mock.method(fs, 'statfsSync', () => ({ bavail: 1e6, bsize: 4096 }));
  for (const location of ['https://huggingface.co.other.test/file', 'http://huggingface.co/file']) {
    const dir = temp(t),
      model = new ModelFiles(dir, path.join(dir, 'bundle'));
    const method = t.mock.method(http, 'get', (_, opts, cb) => reply(cb, 302, { location }));
    await assert.rejects(model.setup('download'), /Unrecognised/);
    assert.equal(method.mock.calls.length, 1);
    method.mock.restore();
  }
});

test('insufficient disk blocks a model install before any network request', async (t) => {
  const dir = temp(t);
  const model = new ModelFiles(dir, path.join(dir, 'bundle'));
  t.mock.method(fs, 'statfsSync', () => ({ bavail: 32, bsize: 4096 }));
  const request = t.mock.method(http, 'get', () => {
    throw Error('Network attempt');
  });
  await assert.rejects(model.setup('download'), /Free at least/);
  assert.equal(request.mock.calls.length, 0);
});
