'use strict';
const fs = require('node:fs');
const path = require('node:path');
const https = require('node:https');
const { createHash } = require('node:crypto');
const { pipeline } = require('node:stream/promises');
const { Transform } = require('node:stream');

// The renderer selects an ID. The host owns the file paths, revision and expected digest.
function entry(id, name, model, revision, bytes, digest) {
  const file = model + '-Q4_K_M.gguf';
  const url = 'https://huggingface.co/unsloth/' + model + '-GGUF/resolve/' + revision + '/' + file;
  return Object.freeze({ id, name, file, bytes, digest, url });
}
const catalog = Object.freeze([
  entry(
    'qwen4',
    'Qwen3 · 4B Instruct',
    'Qwen3-4B-Instruct-2507',
    'a06e946bb6b655725eafa393f4a9745d460374c9',
    2497281120,
    '3605803b982cb64aead44f6c1b2ae36e3acdb41d8e46c8a94c6533bc4c67e597',
  ),
  entry(
    'small',
    'Qwen3 · 1.7B',
    'Qwen3-1.7B',
    'd7f544eead698dbd1f15126ef60b45a1e1933222',
    1107409472,
    'b139949c5bd74937ad8ed8c8cf3d9ffb1e99c866c823204dc42c0d91fa181897',
  ),
]);
const stat = (p) => fs.statSync(p, { throwIfNoEntry: false });
const size = (p) => {
  const info = stat(p);
  return info?.isFile() ? info.size : 0;
};
// A same-size replacement must be verified again before the engine reads it.
function identity(p) {
  const info = stat(p);
  return info?.isFile() ? [p, info.dev, info.ino, info.size, info.mtimeMs, info.ctimeMs].join(':') : null;
}

function download(url, offset, signal, left = 6) {
  const u = new URL(url);
  if (left < 1 || u.protocol !== 'https:' || !/(^|\.)(huggingface\.co|hf\.co)$/.test(u.hostname))
    throw new Error('Unrecognised model location. Use a file instead.');
  return new Promise((resolve, reject) => {
    const req = https.get(u, { signal, headers: offset ? { Range: 'bytes=' + offset + '-' } : {} }, (res) => {
      const code = res.statusCode;
      if (code >= 300 && code < 400 && res.headers.location) {
        res.destroy();
        try {
          resolve(download(new URL(res.headers.location, u), offset, signal, left - 1));
        } catch (error) {
          reject(error);
        }
        return;
      }
      if (code === 200 || (code === 206 && res.headers['content-range']?.startsWith('bytes ' + offset + '-')))
        return resolve(res);
      res.destroy();
      reject(new Error('Download unavailable. Try again later or choose a model file.'));
    });
    req.setTimeout(60000, () =>
      req.destroy(new Error('Download interrupted. Check your connection and resume.')),
    );
    req.on('error', reject);
  });
}

class ModelFiles {
  constructor(folder, bundle, id = 'qwen4') {
    this.model = catalog.find((item) => item.id === id);
    if (!this.model) throw new Error('Choose a supported writing model.');
    const { file } = this.model;
    this.installed = path.join(folder, file);
    this.partial = this.installed + '.part';
    this.copy = this.installed + '.copy';
    this.bundled = path.join(bundle, file);
  }
  get location() {
    return [this.installed, this.bundled].find((f) => size(f) === this.model.bytes);
  }
  status() {
    const current = this.location;
    return {
      available: !!current,
      ready: !!current && !!this.verified && this.verified === identity(current),
      bundled: !!current && current === this.bundled,
      partial: size(this.partial),
      id: this.model.id,
      name: this.model.name,
      bytes: this.model.bytes,
      file: this.model.file,
    };
  }
  cancel() {
    this.operation?.abort();
  }
  async setup(method, source, notify = () => {}) {
    if (!['verify', 'file', 'download'].includes(method)) throw new Error('Choose a setup method.');
    if (this.operation) throw new Error('Setup is already running.');
    const { file, bytes, digest, url } = this.model;
    this.operation = new AbortController();
    const signal = this.operation.signal;
    const staging = method === 'file' ? this.copy : this.partial;
    let last = 0;
    function progress(stage, n) {
      if (n === 0 || n === bytes || Date.now() - last > 100) {
        notify({ stage, done: n, bytes });
        last = Date.now();
      }
    }
    try {
      let current = this.location;
      if (method !== 'verify') {
        const copying = method === 'file';
        if (copying && (source === staging || size(source) !== bytes))
          throw new Error('Choose the exact file ' + file + ' (' + (bytes / 1e9).toFixed(2) + ' GB).');
        let offset = copying ? 0 : size(this.partial);
        if (offset > bytes) offset = 0;
        const stats = fs.statfsSync(path.dirname(this.installed));
        const required = bytes - offset + 100000000;
        if (stats.bavail * stats.bsize < required)
          throw new Error(
            'Free at least ' + Math.ceil(required / 1e8) / 10 + ' GB on this Mac and try again.',
          );
        const stage = copying ? 'Copying model…' : 'Downloading model…';
        progress(stage, offset);
        if (offset < bytes) {
          const stream = copying ? fs.createReadStream(source) : await download(url, offset, signal);
          if (stream.statusCode === 200) offset = 0;
          const meter = new Transform({
            transform(chunk, _, cb) {
              offset += chunk.length;
              if (offset > bytes) return cb(new Error('Unexpected file size. Download the model again.'));
              progress(stage, offset);
              cb(null, chunk);
            },
          });
          await pipeline(
            stream,
            meter,
            fs.createWriteStream(staging, { mode: 0o600, flags: offset ? 'a' : 'w' }),
            { signal },
          );
        }
        current = staging;
      }
      if (!current || size(current) !== bytes)
        throw new Error('Setup is incomplete. Resume the download or choose the correct file.');
      const before = identity(current);
      const stage = 'Checking model integrity…';
      progress(stage, 0);
      const hash = createHash('sha256');
      let n = 0;
      for await (const chunk of fs.createReadStream(current, { signal, highWaterMark: 1024 * 1024 })) {
        hash.update(chunk);
        n += chunk.length;
        progress(stage, n);
      }
      signal.throwIfAborted();
      if (!before || before !== identity(current)) throw new Error('Model file changed. Check it again.');
      if (hash.digest('hex') !== digest) {
        if (current === staging) fs.unlinkSync(current);
        throw new Error('The model failed its safety check. Use a fresh download of ' + file + '.');
      }
      if (current === staging) {
        fs.renameSync(current, this.installed);
        current = this.installed;
        if (method === 'file') fs.rmSync(this.partial, { force: true });
      }
      this.verified = current === this.installed && method !== 'verify' ? identity(current) : before;
      return this.status();
    } catch (error) {
      if (method === 'file' && source !== this.copy) fs.rmSync(this.copy, { force: true });
      if (signal.aborted) throw new Error('Setup paused.');
      if (error.code === 'ENOSPC') throw new Error('This Mac ran out of space. Free up space and resume.');
      if (error.code)
        throw new Error(
          method === 'download'
            ? 'Download interrupted. Reconnect and resume, or use a local file.'
            : 'Could not read the model. Check file access and available disk space.',
        );
      throw error;
    } finally {
      this.operation = null;
    }
  }
}
module.exports = { ModelFiles, catalog, file: catalog[0].file, bytes: catalog[0].bytes };
