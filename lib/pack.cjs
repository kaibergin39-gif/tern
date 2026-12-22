'use strict';
// The renderer may choose a model ID only. This module has no network code.
// Full verification runs off the Electron event loop before every worker launch.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');
const lock = require('./pack.json');
const repair = 'Training files are missing or changed. Run Prepare Training.command again for this model.';

function spec(id) {
  if (typeof id !== 'string' || !Object.hasOwn(lock.models, id))
    throw new Error('Choose a supported training model.');
  return lock.models[id];
}

function revision(id) {
  return spec(id).url.split('/').at(-2);
}

function check(ok) {
  if (!ok) throw new Error(repair);
}

function directory(p, privateDir = true) {
  const stat = fs.lstatSync(p);
  check(stat.isDirectory());
  if (privateDir) check(!(stat.mode & 0o022) && stat.uid === process.getuid());
}

function regular(p) {
  const stat = fs.lstatSync(p);
  check(stat.isFile() && stat.nlink === 1 && !(stat.mode & 0o022) && stat.uid === process.getuid());
  return stat;
}

function paths(data, id) {
  const { files } = spec(id);
  check(path.isAbsolute(data));
  let p = path.resolve(data);
  for (; p !== path.dirname(p); p = path.dirname(p)) directory(p, false);
  const packs = path.join(data, 'Training Packs');
  const root = path.join(packs, lock.version);
  const runtime = path.join(root, 'runtime');
  const model = path.join(root, id);
  const bin = path.join(runtime, 'bin');
  const python = path.join(bin, 'python3.12');
  for (const dir of [packs, root, runtime, bin, model]) directory(dir);
  check(regular(python).mode & 0o100);
  check(fs.readdirSync(model).length === Object.keys(files).length);
  for (const [name, entry] of Object.entries(files))
    check(regular(path.join(model, name)).size === entry.size);
  return { python, model, revision: revision(id) };
}

// Stream even the largest safetensors weights through one bounded scratch buffer.
function hash(file, buffer) {
  const before = regular(file);
  const h = createHash('sha256');
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    let count = 0;
    for (;;) {
      const n = fs.readSync(fd, buffer, 0, buffer.length, null);
      if (!n) break;
      h.update(buffer.subarray(0, n));
      count += n;
      check(count <= before.size);
    }
    const after = regular(file);
    check(count === before.size && before.ino === after.ino && before.ctimeMs === after.ctimeMs);
  } finally {
    fs.closeSync(fd);
  }
  return h.digest('hex');
}

function verifyPack(data, id) {
  const { model, python } = paths(data, id);
  const runtime = path.dirname(path.dirname(python));
  const names = [];
  let total = 0;
  function collect(dir, depth) {
    directory(dir);
    check(depth < 40);
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      check(++total <= 14000 && /^[ -~]+$/.test(e.name));
      const child = path.join(dir, e.name);
      if (e.isDirectory()) collect(child, depth + 1);
      else {
        check(e.isFile() && regular(child).size <= 160 * 1024 * 1024);
        names.push(path.relative(runtime, child));
      }
    }
  }
  collect(runtime, 0);
  // Same sorted SHA-256 manifest as the standalone installer. This covers the
  // interpreter, stdlib, native code and dependencies, including unexpected files.
  const buffer = Buffer.allocUnsafe(1024 * 1024);
  const tree = createHash('sha256');
  for (const name of names.sort()) tree.update(hash(path.join(runtime, name), buffer) + '  ' + name + '\n');
  check(tree.digest('hex') === lock.runtime);
  for (const [name, entry] of Object.entries(spec(id).files))
    check(hash(path.join(model, name), buffer) === entry.digest);
}

if (!isMainThread && workerData?.job === 'tern-verify-pack') {
  try {
    verifyPack(workerData.data, workerData.id);
    parentPort.postMessage(true);
  } catch {
    parentPort.postMessage(false);
  }
}

// verify=false is for availability badges only. The caller must use true before exec.
async function getPack(data, id, verify = true) {
  spec(id);
  try {
    if (verify) {
      await new Promise((resolve, reject) => {
        const worker = new Worker(__filename, { workerData: { job: 'tern-verify-pack', data, id } });
        let passed = false;
        worker.once('message', (ok) => {
          passed = ok === true;
        });
        worker.once('error', reject);
        worker.once('exit', (code) => (code === 0 && passed ? resolve() : reject(new Error(repair))));
      });
    }
    return paths(data, id);
  } catch {
    throw new Error(repair);
  }
}

module.exports = { getPack, revision };
