'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const https = require('node:https');
const childProcess = require('node:child_process');
const { EventEmitter } = require('node:events');
const { PassThrough, addAbortSignal } = require('node:stream');
const { createHash } = require('node:crypto');
const { zipSync } = require('fflate');
const { Updates } = require('../lib/updates.cjs');

const repo = 'kaibergin39-gif/tern';
const endpoint = 'https://api.github.com/repos/' + repo + '/releases?per_page=100';
const tag = 'v3.10.0-preview.1',
  name = 'Tern-3.10-Mac.zip';
const base = 'https://github.com/' + repo + '/releases/download/' + tag + '/';
const archive = Buffer.from(zipSync({ 'Tern.app/Contents/Info.plist': Buffer.from('test') }));
const size = archive.length;
const sha = (data) => createHash('sha256').update(data).digest('hex');
const digest = 'sha256:' + sha(archive);
function release(t = tag, props = {}) {
  const match = /^v([0-9.]+)/.exec(t);
  const number = match?.[1].replace(/\.0$/, '');
  return {
    tag_name: t,
    draft: false,
    assets: [{ name: 'Tern-' + number + '-Mac.zip', state: 'uploaded', size, digest, ...props }],
  };
}

function setup(t, version = '3.9.0') {
  const downloads = fs.mkdtempSync(path.join(os.tmpdir(), 'tern-updates-'));
  t.after(() => fs.rmSync(downloads, { recursive: true, force: true }));
  // Every request, including redirects, is stubbed. Only the dedicated
  // quarantine test exercises the macOS branch, with a stub for xattr.
  t.mock.method(os, 'platform', () => 'linux');
  const events = [],
    urls = [],
    queue = [];
  const updates = new Updates({ version, downloads, onProgress: (event) => events.push(event) });
  t.mock.method(https, 'get', (url, opts, cb) => {
    urls.push(url.href);
    const req = new EventEmitter();
    let idle;
    req.setTimeout = (ms, fn) => {
      idle = fn;
    };
    req.destroy = (err) => req.emit('error', err);
    const reply = queue.shift();
    queueMicrotask(() => {
      if (!reply || reply instanceof Error) return req.destroy(reply || Error('Unexpected request'));
      if (reply.timeout) return idle();
      const res = addAbortSignal(opts.signal, new PassThrough());
      res.statusCode = reply.status || 200;
      res.headers = reply.headers || {};
      cb(res);
      if (reply.stream) reply.stream(res);
      else res.end(reply.body);
    });
    return req;
  });
  const put = (...list) => queue.push({ body: JSON.stringify(list) });
  return { updates, downloads, urls, events, queue, put };
}

test('Update checks are explicit, include previews and compare numeric versions and stable releases', async (t) => {
  const { updates, urls, put } = setup(t);
  assert.deepEqual(urls, []);
  await assert.rejects(updates.download(), /Check for updates/);
  assert.deepEqual(urls, []);
  put(release('v3.9.0-preview.1'), release('v3.8.99'), release('v4.bad'), {
    ...release('v5.0.0'),
    draft: true,
  });
  assert.deepEqual(await updates.check(), { available: false });
  put(release('v3.9.0-preview.2'), release('v3.9.0-preview.10'));
  assert.equal((await updates.check()).tag, 'v3.9.0-preview.10');
  put(release('v3.9.0-preview.99'), release('v3.9.0'));
  assert.equal((await updates.check()).tag, 'v3.9.0');
  put(release('v3.9.5'), release(), release('v3.9.40'));
  assert.deepEqual(await updates.check(), { available: true, version: '3.10.0', tag, name, size });
  assert.deepEqual(urls, Array(4).fill(endpoint));
});

test('Downloading follows a GitHub asset redirect, verifies privately and reuses a verified copy', async (t) => {
  const { updates, downloads, events, urls, queue, put } = setup(t);
  put(release());
  await updates.check();
  const location =
    'https://release-assets.githubusercontent.com/github-production-release-asset/test?signature=temporary';
  queue.push(
    { status: 302, headers: { location } },
    { body: archive, headers: { 'content-length': String(size) } },
  );
  const file = await updates.download();
  assert.equal(file, path.join(downloads, name));
  assert.deepEqual(fs.readFileSync(file), archive);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(events[0], { done: 0, total: size });
  assert.deepEqual(events.at(-1), { done: size, total: size });
  assert.equal(await updates.download(), file);
  assert.deepEqual(urls, [endpoint, base + name, location]);
  assert.deepEqual(fs.readdirSync(downloads), [name]);
});

test('Missing digest requires the exact checksum filename and entry, checked before the archive', async (t) => {
  const { updates, queue, urls, put } = setup(t);
  const manifest = 'Tern-3.10-Checksums.txt';
  for (const valid of [false, true]) {
    const data = Buffer.from(sha(archive) + '  ' + (valid ? name : 'other.zip') + '\n');
    const item = release(tag, { digest: null });
    item.assets.push({ name: manifest, size: data.length, digest: 'sha256:' + sha(data) });
    put(item);
    await updates.check();
    queue.push({ body: data });
    if (!valid) await assert.rejects(updates.download(), /integrity/);
    else {
      queue.push({ body: archive });
      assert.deepEqual(fs.readFileSync(await updates.download()), archive);
    }
  }
  assert.deepEqual(urls, [endpoint, base + manifest, endpoint, base + manifest, base + name]);
});

test('Refuse missing metadata, oversized or substituted assets and reset previous availability on a failed check', async (t) => {
  const { updates, queue, put } = setup(t);
  put(release());
  await updates.check();
  for (const meta of [
    { name: '../Tern-3.10-Mac.zip' },
    { size: 0 },
    { size: 800000000 },
    { state: 'new' },
    { digest: null },
    { digest: 'invalid' },
    { browser_download_url: 'https://example.com/' + name },
  ]) {
    put(release(tag, meta));
    await assert.rejects(updates.check(), /invalid/);
    await assert.rejects(updates.download(), /Check for updates/);
  }
  queue.push({ body: Buffer.alloc(2100000) });
  await assert.rejects(updates.check(), /integrity/);
  queue.push({ body: '<not json>' });
  await assert.rejects(updates.check(), /invalid/);
});

test('Prevent insecure, credentialed, foreign, excessive and API redirects and redact failures', async (t) => {
  const { updates, queue, put, urls } = setup(t);
  const redirect = (location) => ({ status: 302, headers: { location } });
  queue.push(redirect('https://release-assets.githubusercontent.com/forbidden'));
  await assert.rejects(updates.check(), /invalid/);
  put(release());
  await updates.check();
  for (const location of [
    'http://release-assets.githubusercontent.com',
    'https://github.com.example.com/a',
    'https://user@objects.githubusercontent.com/abc',
    'https://objects.githubusercontent.com:4000/abc',
    'https://github.com/not-the-owner/tern',
  ]) {
    queue.push(redirect(location));
    const prior = urls.length;
    await assert.rejects(updates.download(), /invalid/);
    assert.equal(urls.length, prior + 1);
  }
  queue.push(...Array(5).fill(redirect('https://objects.githubusercontent.com/file')));
  await assert.rejects(updates.download(), /invalid/);
  queue.push(Error('https://private-url.invalid/?credentials=private'));
  await assert.rejects(
    updates.download(),
    (err) => !err.message.includes('private') && /connection/.test(err.message),
  );
  queue.push({ timeout: true });
  await assert.rejects(updates.check(), /timed out/);
});

test('Truncated, oversized, malformed and checksum-mismatched archives leave no file', async (t) => {
  const { updates, queue, put, downloads } = setup(t);
  put(release());
  await updates.check();
  for (const body of [archive.subarray(0, -1), Buffer.concat([archive, archive]), Buffer.alloc(size)]) {
    queue.push({ body });
    await assert.rejects(updates.download(), /integrity/);
    assert.deepEqual(fs.readdirSync(downloads), []);
  }
  put(release(tag, { digest: 'sha256:' + sha(Buffer.alloc(size)) }));
  await updates.check();
  queue.push({ body: Buffer.alloc(size) });
  await assert.rejects(updates.download(), /integrity/);
  assert.deepEqual(fs.readdirSync(downloads), []);
});

test('Downloads never replace files or follow links, even on a race with final publication', async (t) => {
  const { updates, queue, put, downloads } = setup(t);
  const original = path.join(downloads, name);
  const numbered = (n) => original.replace('.zip', ' (' + n + ').zip');
  fs.writeFileSync(original, Buffer.alloc(size));
  fs.symlinkSync(original, numbered(1));
  put(release());
  await updates.check();
  queue.push({
    stream(res) {
      fs.writeFileSync(numbered(2), 'keep this file');
      res.end(archive);
    },
  });
  assert.equal(await updates.download(), numbered(3));
  assert.equal(await updates.download(), numbered(3));
  assert.deepEqual(fs.readFileSync(original), Buffer.alloc(size));
  assert(fs.lstatSync(numbered(1)).isSymbolicLink());
  assert.equal(fs.readFileSync(numbered(2), 'utf8'), 'keep this file');
});

test('Cancellation interrupts the active stream, cleans temporary bytes and permits a retry', async (t) => {
  const { updates, queue, put, downloads } = setup(t);
  put(release());
  await updates.check();
  const started = Promise.withResolvers();
  queue.push({
    stream(res) {
      res.write(archive.subarray(0, 30));
      started.resolve();
    },
  });
  const job = updates.download();
  await started.promise;
  await assert.rejects(updates.check(), /already/);
  await assert.rejects(updates.download(), /already/);
  updates.cancel();
  await assert.rejects(job, /canceled/);
  assert.deepEqual(fs.readdirSync(downloads), []);
  queue.push({ body: archive });
  assert.equal(await updates.download(), path.join(downloads, name));
});

test('macOS quarantine must succeed on the private staged file before any publication', async (t) => {
  const { updates, queue, put, downloads } = setup(t);
  t.mock.method(os, 'platform', () => 'darwin');
  let allow = false;
  const calls = [];
  t.mock.method(childProcess, 'execFile', (cmd, args, opts, done) => {
    calls.push([cmd, args]);
    assert.deepEqual(fs.readdirSync(downloads), [path.basename(args.at(-1))]);
    assert.deepEqual(fs.readFileSync(args.at(-1)), archive);
    done(allow ? null : Error('xattr failed'));
  });
  put(release());
  await updates.check();
  queue.push({ body: archive }, { body: archive });
  await assert.rejects(updates.download(), /security check/);
  assert.deepEqual(fs.readdirSync(downloads), []);
  allow = true;
  const output = await updates.download();
  assert.deepEqual(fs.readFileSync(output), archive);
  assert.equal(calls.length, 2);
  for (const [command, args] of calls) {
    assert.equal(command, '/usr/bin/xattr');
    assert.deepEqual(args.slice(0, 2), ['-w', 'com.apple.quarantine']);
    assert.match(args[2], /^0081;[a-f0-9]+;Tern;[a-f0-9-]+$/);
    assert.equal(path.dirname(args[3]), downloads);
    assert.match(args[3], /\.part$/);
  }
});

test('An official release supersedes its latest preview even with the same core version', async (t) => {
  const { updates, put } = setup(t, '3.10.0-preview.99');
  put(release('v3.10.0-preview.12'), release('v3.10.0-preview.99'));
  assert.deepEqual(await updates.check(), { available: false });
  put(release('v3.10.0-preview.99'), release('v3.10.0', { name: 'Tern-3.10.0-Mac.zip' }));
  assert.equal((await updates.check()).tag, 'v3.10.0');
});

test('macOS can reuse a matching browser download only while its quarantine is intact', async (t) => {
  const { updates, queue, put, downloads, urls } = setup(t);
  const existing = path.join(downloads, name);
  fs.writeFileSync(existing, archive);
  t.mock.method(os, 'platform', () => 'darwin');
  let attribute = '0083;670935f5;Safari;abcd-0123';
  const actions = [];
  t.mock.method(childProcess, 'execFile', (cmd, args, opts, done) => {
    actions.push(args[0]);
    if (args[0] === '-p') {
      assert.deepEqual(args, ['-p', 'com.apple.quarantine', existing]);
      done(null, attribute);
    } else {
      assert.notEqual(args.at(-1), existing);
      done(null);
    }
  });
  put(release());
  await updates.check();
  assert.equal(await updates.download(), existing);
  assert.deepEqual(urls, [endpoint]);
  attribute = '00c1;670935f5;Safari;abcd-0123';
  queue.push({ body: archive });
  assert.notEqual(await updates.download(), existing);
  assert.deepEqual(actions, ['-p', '-p', '-w']);
  assert.deepEqual(fs.readFileSync(existing), archive);
});
