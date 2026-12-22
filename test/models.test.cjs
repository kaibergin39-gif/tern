'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const https = require('node:https');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');
const { EventEmitter } = require('node:events');
const { ModelFiles, catalog, file, bytes } = require('../lib/model.cjs');

function setup(t) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'tern-models-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const bundle = path.join(folder, 'bundle');
  fs.mkdirSync(bundle);
  return {
    folder,
    bundle,
    regular: new ModelFiles(folder, bundle),
    small: new ModelFiles(folder, bundle, 'small'),
  };
}

// A sparse placeholder of the correct length may be shown as present, never as verified.
function placeholder(filename, length) {
  fs.writeFileSync(filename, '');
  fs.truncateSync(filename, length);
}

test('the legacy default and smaller local model each have a pinned artifact and separate storage', (t) => {
  const { regular, small, folder, bundle } = setup(t);
  assert.deepEqual(
    catalog.map((m) => m.id),
    ['qwen4', 'small'],
  );
  assert.equal(regular.status().id, 'qwen4');
  assert.equal(regular.status().file, file);
  assert.equal(regular.status().bytes, bytes);
  assert.deepEqual(regular.status(), new ModelFiles(folder, bundle, 'qwen4').status());
  assert.equal(small.status().file, 'Qwen3-1.7B-Q4_K_M.gguf');
  assert.equal(small.status().bytes, 1107409472);
  assert.notEqual(catalog[0].digest, catalog[1].digest);
  for (const entry of catalog) {
    assert.match(entry.digest, /^[0-9a-f]{64}$/);
    const url = new URL(entry.url);
    assert.equal(url.origin, 'https://huggingface.co');
    assert.match(url.pathname, /^\/unsloth\/Qwen3-[^/]+-GGUF\/resolve\/[0-9a-f]{40}\//);
    assert.equal(path.basename(url.pathname), entry.file);
    assert(Object.isFrozen(entry));
  }
  for (const key of ['installed', 'partial', 'copy', 'bundled']) assert.notEqual(regular[key], small[key]);
  assert.throws(() => new ModelFiles(folder, bundle, '../../unknown'), /supported/);
});

test('both bundled models are discovered independently and checking an invalid model stays offline', async (t) => {
  const { regular, small } = setup(t);
  const get = t.mock.method(https, 'get', () => {
    throw new Error('Unexpected network request');
  });
  placeholder(small.bundled, catalog[1].bytes);
  assert.equal(small.status().available, true);
  assert.equal(small.status().bundled, true);
  assert.equal(small.status().ready, false);
  assert.equal(regular.status().available, false);
  placeholder(regular.bundled, bytes);
  assert.equal(regular.location, regular.bundled);
  assert.equal(small.location, small.bundled);
  await assert.rejects(small.setup('file', regular.bundled), /Qwen3-1.7B-Q4_K_M\.gguf \(1\.11 GB\)/);
  await assert.rejects(small.setup('remote'), /setup method/);
  const read = t.mock.method(fs, 'createReadStream', () => Readable.from([Buffer.from('corrupt')]));
  await assert.rejects(small.setup('verify'), /safety check/);
  assert.equal(read.mock.calls[0].arguments[0], small.bundled);
  assert.equal(small.status().ready, false);
  assert.equal(get.mock.calls.length, 0);
});

test('a resumed download only requests the chosen model and leaves the other partial file untouched', async (t) => {
  const { regular, small } = setup(t);
  fs.writeFileSync(regular.partial, 'regular-partial');
  fs.writeFileSync(small.partial, 'first');
  t.mock.method(https, 'get', (url, opts, callback) => {
    assert.equal(url.href, catalog[1].url);
    assert.equal(opts.headers.Range, 'bytes=5-');
    const req = new EventEmitter();
    req.setTimeout = () => {};
    queueMicrotask(() => {
      const res = Readable.from([Buffer.from('second')]);
      res.statusCode = 206;
      res.headers = { 'content-range': 'bytes 5-10/' + catalog[1].bytes };
      callback(res);
    });
    return req;
  });
  const updates = [];
  await assert.rejects(
    small.setup('download', undefined, (e) => updates.push(e)),
    /incomplete/,
  );
  assert.equal(updates[0].bytes, catalog[1].bytes);
  assert.equal(fs.readFileSync(small.partial, 'utf8'), 'firstsecond');
  assert.equal(fs.readFileSync(regular.partial, 'utf8'), 'regular-partial');
  assert.equal(small.status().available, false);
  assert.equal(regular.status().available, false);
});

test('replacing a chosen model during a check invalidates the result', async (t) => {
  const { small } = setup(t);
  placeholder(small.installed, small.status().bytes);
  t.mock.method(fs, 'createReadStream', (file) => {
    fs.truncateSync(file, 0);
    return Readable.from([]);
  });
  await assert.rejects(small.setup('verify'), /changed/);
  assert.equal(small.status().ready, false);
  assert.equal(small.operation, null);
});
