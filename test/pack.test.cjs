'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { getPack, revision } = require('../lib/pack.cjs');
const lock = require('../lib/pack.json');
const sha = (text) => createHash('sha256').update(text).digest('hex');

test('offline training installer and application trust the same pins', () => {
  const script = fs.readFileSync(path.resolve(__dirname, '../scripts/Prepare Training.command'), 'utf8');
  assert.deepEqual(JSON.parse(script.split('PACK = ')[1].split('\nWHEELS = ')[0]), lock);
  const wheels = JSON.parse(script.split('WHEELS = ')[1].split('\n\nSTAGE =')[0]);
  assert.ok(wheels.length >= 3);
  assert.match(lock.runtime, /^[a-f0-9]{64}$/);
  for (const { url, size, digest } of wheels) {
    assert.match(url, /^https:\/\/files\.pythonhosted\.org\/packages\/[\w/.-]+\.whl$/);
    assert.ok(size > 0);
    assert.match(digest, /^[a-f0-9]{64}$/);
  }
  for (const [id, model] of Object.entries(lock.models)) {
    assert.match(revision(id), /^[a-f0-9]{40}$/);
    assert.ok(model.files['model.safetensors'].size > 9e8);
    assert.match(
      model.url,
      /^https:\/\/huggingface\.co\/mlx-community\/Qwen3-[^/]+\/resolve\/[a-f0-9]{40}\/$/,
    );
    for (const [name, entry] of Object.entries(model.files)) {
      assert.match(name, /^[a-z_.]+$/);
      assert.match(entry.digest, /^[a-f0-9]{64}$/);
    }
  }
});

test('missing packs and unsupported model identifiers are rejected', async () => {
  for (const id of ['../qwen4', 'constructor', '__proto__', ['qwen17'], null])
    await assert.rejects(getPack(os.tmpdir(), id), /supported training model/);
  await assert.rejects(getPack('/no/pack', 'qwen17'), /Prepare Training.command/);
});

// Install a fixture verifier beside a test-only trust root. No production trust
// settings can be supplied through the API. No executable is actually launched.
function fixture(t) {
  const data = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tern-packs-')));
  t.after(() => fs.rmSync(data, { force: true, recursive: true }));
  const root = path.join(data, 'Training Packs', lock.version);
  const runtime = path.join(root, 'runtime');
  const model = path.join(root, 'qwen17');
  const python = path.join(runtime, 'bin/python3.12');
  const dependency = path.join(runtime, 'lib/core.py');
  const weights = path.join(model, 'model.safetensors');
  for (const p of [model, path.dirname(python), path.dirname(dependency)])
    fs.mkdirSync(p, { recursive: true, mode: 0o700 });
  fs.writeFileSync(python, 'pilot', { mode: 0o700 });
  fs.writeFileSync(dependency, 'module', { mode: 0o600 });
  fs.writeFileSync(weights, 'sample', { mode: 0o600 });
  const testLock = {
    version: lock.version,
    runtime: sha(sha('pilot') + '  bin/python3.12\n' + sha('module') + '  lib/core.py\n'),
    models: {
      qwen17: {
        url: lock.models.qwen17.url,
        files: { 'model.safetensors': { size: 6, digest: sha('sample') } },
      },
    },
  };
  const mod = path.join(data, 'pack.cjs');
  fs.copyFileSync(path.resolve(__dirname, '../lib/pack.cjs'), mod);
  fs.writeFileSync(path.join(data, 'pack.json'), JSON.stringify(testLock));
  return { data, python, dependency, model, weights, verify: require(mod).getPack };
}

test('verified pack returns a pinned revision and rejects same-size tampering', async (t) => {
  const { data, python, dependency, model, weights, verify } = fixture(t);
  const expected = { python, model, revision: revision('qwen17') };
  assert.deepEqual(await verify(data, 'qwen17', false), expected);
  assert.deepEqual(await verify(data, 'qwen17'), expected);
  for (const f of [dependency, python, weights]) {
    const original = fs.readFileSync(f);
    fs.writeFileSync(f, Buffer.alloc(original.length));
    await assert.rejects(verify(data, 'qwen17'), /Prepare Training/);
    fs.writeFileSync(f, original);
  }
});

test('unlisted code, symlinks, extra model files and unsafe permissions are rejected', async (t) => {
  const { data, python, dependency, model, weights, verify } = fixture(t);
  for (const extra of [dependency + '.pth', path.join(model, 'code.py')]) {
    fs.writeFileSync(extra, '');
    await assert.rejects(verify(data, 'qwen17'), /Prepare Training/);
    fs.unlinkSync(extra);
  }
  for (const f of [python, dependency, weights, model, path.dirname(model)]) {
    const stored = path.join(data, 'stored');
    fs.renameSync(f, stored);
    fs.symlinkSync(stored, f);
    await assert.rejects(verify(data, 'qwen17'), /Prepare Training/);
    fs.unlinkSync(f);
    fs.renameSync(stored, f);
  }
  fs.chmodSync(python, 0o777);
  await assert.rejects(verify(data, 'qwen17'), /Prepare Training/);
});
