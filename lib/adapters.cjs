'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const { fingerprint } = require('./training-data.cjs');

const maxIndex = 8 * 1024 * 1024;
const safeId = (id) => {
  if (typeof id !== 'string' || !/^[a-z0-9-]{1,64}$/.test(id)) throw Error('Invalid local identifier.');
  return id;
};
const folder = (root, name, create = false) => {
  const dir = path.join(root, safeId(name));
  if (create)
    try {
      fs.mkdirSync(dir, { mode: 0o700 });
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
  if (!fs.lstatSync(dir).isDirectory())
    throw Error('Unsafe adapter folder. Restore your local training files.');
  return dir;
};
function readJSON(file) {
  const st = fs.lstatSync(file);
  if (!st.isFile() || st.size > maxIndex) throw Error('Could not verify local version details.');
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}
function atomicJSON(dir, file, object) {
  const bytes = JSON.stringify(object);
  if (Buffer.byteLength(bytes) > maxIndex) throw Error('Remove an earlier version before saving another.');
  const tmp = path.join(dir, randomUUID() + '.tmp');
  try {
    fs.writeFileSync(tmp, bytes, { mode: 0o600, flag: 'wx', flush: true });
    fs.renameSync(tmp, path.join(dir, file));
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}
const files = ['adapter_config.json', 'adapters.safetensors'];
async function seal(dir) {
  if (fs.readdirSync(dir).sort().join('|') !== files.join('|'))
    throw Error('The saved model files are incomplete.');
  const digest = createHash('sha256');
  for (const name of files) {
    const file = path.join(dir, name);
    const st = fs.lstatSync(file);
    if (
      !st.isFile() ||
      st.nlink !== 1 ||
      !st.size ||
      st.size > (name === files[0] ? 262144 : 128 * 1024 * 1024)
    )
      throw Error('This training version is incomplete or damaged.');
    digest.update(name + ':' + st.size + ':');
    for await (const piece of fs.createReadStream(file)) digest.update(piece);
  }
  return digest.digest('hex');
}
function sourceState(voice, sources) {
  const docs = new Map(voice.samples.filter((s) => s.enabled !== false).map((s) => [s.id, s]));
  return sources.map((id) => {
    const sample = docs.get(id);
    if (!sample) throw Error('A source was removed. Prepare your writing again.');
    return { id, digest: fingerprint(sample), title: sample.title };
  });
}
function stale(voice, meta, cache = new Map()) {
  return meta.works.some(({ id, digest }) => {
    if (!cache.has(id)) {
      const sample = voice.samples.find((x) => x.id === id && x.enabled !== false);
      cache.set(id, sample && fingerprint(sample));
    }
    return cache.get(id) !== digest;
  });
}
class Adapters {
  constructor(data) {
    this.data = data;
    try {
      this.discard();
    } catch {
      this.unavailable = true;
    }
  }
  get root() {
    return folder(this.data, 'voice-adapters', true);
  }
  discard() {
    if (this.unavailable) return;
    fs.rmSync(path.join(this.root, 'trial'), { recursive: true, force: true });
  }
  stage() {
    if (this.unavailable) throw Error('Check training folder permissions and restart.');
    this.discard();
    return folder(this.root, 'trial', true);
  }
  dir(id) {
    return folder(this.root, 'v-' + safeId(id), true);
  }
  index(voice) {
    const dir = this.dir(voice.id);
    const file = path.join(dir, 'index.json');
    if (!fs.existsSync(file)) return { versions: [], active: null };
    const data = readJSON(file);
    if (
      !Array.isArray(data.versions) ||
      data.versions.length > 12 ||
      data.versions.some(
        (x) =>
          !['qwen17', 'qwen4'].includes(x.modelId) ||
          typeof x.name !== 'string' ||
          !Array.isArray(x.works) ||
          x.works.length > 100 ||
          !x.works.length ||
          !safeId(x.id),
      )
    )
      throw Error('Unable to verify your saved versions.');
    return data;
  }
  current(voice, index = this.index(voice)) {
    const item = index.versions.find((v) => v.id === index.active);
    if (!item) return null;
    if (stale(voice, item)) {
      this.use(voice, null);
      return null;
    }
    return item;
  }
  describe(voice) {
    const index = this.index(voice);
    const active = this.current(voice, index)?.id || null;
    const cache = new Map();
    const versions = index.versions.map((v) => ({
      id: v.id,
      name: v.name,
      modelId: v.modelId,
      count: v.count,
      wins: v.wins,
      created: v.created,
      stale: stale(voice, v, cache),
      sources: v.works.map((s) => s.title),
    }));
    return { versions, active };
  }
  persist(voice, index) {
    atomicJSON(this.dir(voice.id), 'index.json', index);
  }
  save(voice, trial, name, activate) {
    const index = this.index(voice);
    if (
      typeof name !== 'string' ||
      !name.trim() ||
      name.trim().length > 60 ||
      index.versions.some((v) => v.name.toLowerCase() === name.trim().toLowerCase())
    )
      throw Error('Enter a unique version name up to 60 characters.');
    if (index.versions.length >= 12) throw Error('Remove an earlier version before saving another.');
    if (stale(voice, trial)) throw Error('Writing changed. Prepare the examples again.');
    const { works, modelId, revision, count, wins, digest } = trial;
    const item = {
      id: randomUUID(),
      name: name.trim(),
      works,
      modelId,
      revision,
      count,
      wins,
      digest,
      created: Date.now(),
    };
    const target = path.join(this.dir(voice.id), item.id);
    const pending = folder(this.root, 'trial');
    fs.renameSync(pending, target);
    try {
      index.versions.unshift(item);
      if (activate) index.active = item.id;
      this.persist(voice, index);
    } catch (e) {
      fs.renameSync(target, pending);
      throw e;
    }
  }
  async checked(voice, item, trial = false) {
    if (stale(voice, item)) throw Error('One of the original works has changed. Train a new version.');
    const dir = trial ? folder(this.root, 'trial') : folder(this.dir(voice.id), item.id);
    if ((await seal(dir)) !== item.digest)
      throw Error('The saved weights changed. Turn this version off and train again.');
    return dir;
  }
  use(voice, id) {
    const index = this.index(voice);
    if (id !== null && !index.versions.some((v) => v.id === id && !stale(voice, v)))
      throw Error('Choose a current trained version.');
    index.active = id;
    this.persist(voice, index);
  }
  remove(voice, id) {
    const index = this.index(voice);
    if (!index.versions.some((v) => v.id === id)) throw Error('Select a saved version.');
    fs.rmSync(path.join(this.dir(voice.id), safeId(id)), { recursive: true, force: true });
    if (index.active === id) index.active = null;
    index.versions = index.versions.filter((v) => v.id !== id);
    this.persist(voice, index);
  }
  prune(state) {
    if (this.unavailable && !state.eraseBackup) return;
    const keep = new Set(state.voices.map((v) => 'v-' + safeId(v.id)));
    for (const entry of fs.readdirSync(this.root)) {
      if (entry.startsWith('v-') && (state.eraseBackup || !keep.has(entry)))
        fs.rmSync(path.join(this.root, entry), { recursive: true, force: true });
    }
    if (state.eraseBackup) this.discard();
  }
}
module.exports = { Adapters, seal, sourceState, stale };
