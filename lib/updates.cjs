'use strict';

// This host-only service does nothing until explicitly asked to check or download.
// No URL, filename, version or destination is supplied by the renderer.
const https = require('node:https');
const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const os = require('node:os');
const childProcess = require('node:child_process');
const files = fs.promises;
const repo = 'kaibergin39-gif/tern';
const releases = 'https://api.github.com/repos/' + repo + '/releases?per_page=100';
const assetHosts = new Set([
  'release-assets.githubusercontent.com',
  'objects.githubusercontent.com',
  'github-releases.githubusercontent.com',
]);
const maxArchive = 512 * 1024 * 1024;
const maxManifest = 65536;
const invalid = 'This release has incomplete or invalid update information. Try again later.';
const mismatch = 'The update failed its integrity check. Try downloading it again.';
const timeout = 'The update request timed out. Check your connection and try again.';

class UpdateError extends Error {}
function check(ok, message = invalid) {
  if (!ok) throw new UpdateError(message);
}

function version(tag) {
  const match =
    typeof tag === 'string' &&
    /^v(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})(?:-preview\.([1-9]\d{0,8}))?$/.exec(tag);
  if (!match) return null;
  return [+match[1], +match[2], +match[3], match[4] ? +match[4] : Infinity];
}

function newer(a, b) {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}

function asset(release, name, limit) {
  const matches = release.assets.filter((item) => item?.name === name);
  check(matches.length === 1);
  const { size, digest, state, browser_download_url } = matches[0];
  const url = 'https://github.com/' + repo + '/releases/download/' + release.tag_name + '/' + name;
  check((!state || state === 'uploaded') && (!browser_download_url || browser_download_url === url));
  check(Number.isSafeInteger(size) && size > 0 && size <= limit);
  check(digest == null || (typeof digest === 'string' && /^sha256:[a-f0-9]{64}$/i.test(digest)));
  return { name, url, size, hash: digest?.slice(7).toLowerCase() };
}

function latest(list, current) {
  check(Array.isArray(list) && list.length <= 100);
  let selected,
    best = current;
  for (const release of list) {
    const next = version(release?.tag_name);
    if (!next || release.draft || !newer(next, best)) continue;
    selected = release;
    best = next;
  }
  if (!selected) return null;
  check(Array.isArray(selected.assets));
  const tag = selected.tag_name;
  const number = best.slice(0, 3).join('.');
  // The release workflow omits a trailing .0 from artifact filenames.
  const short = 'Tern-' + best.slice(0, 2).join('.');
  const base =
    !best[2] && selected.assets.some((a) => a?.name === short + '-Mac.zip') ? short : 'Tern-' + number;
  const zip = asset(selected, base + '-Mac.zip', maxArchive);
  const manifest = zip.hash ? null : asset(selected, base + '-Checksums.txt', maxManifest);
  return { version: number, tag, zip, manifest };
}

function request(url, signal) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const req = https.get(
      url,
      {
        signal,
        headers: {
          'User-Agent': 'Tern-Update-Check',
          Accept:
            url.hostname === 'api.github.com' ? 'application/vnd.github+json' : 'application/octet-stream',
        },
      },
      resolve,
    );
    req.once('error', reject);
    req.setTimeout(30000, () => req.destroy(new UpdateError(timeout)));
  });
}

async function response(source, signal, limit, exact = false) {
  let url = new URL(source);
  for (let redirects = 0; ; redirects++) {
    const res = await request(url, signal);
    try {
      if ([301, 302, 303, 307, 308].includes(res.statusCode)) {
        // Only the canonical release URL may lead to GitHub's asset storage.
        // Never follow redirects for repository metadata.
        check(source !== releases && redirects < 4 && res.headers.location);
        url = new URL(res.headers.location, url);
        check(
          url.protocol === 'https:' &&
            !url.port &&
            !url.username &&
            !url.password &&
            assetHosts.has(url.hostname),
        );
        res.destroy();
        continue;
      }
      check(res.statusCode === 200, 'GitHub could not provide this update. Try again later.');
      const length = res.headers['content-length'];
      if (length !== undefined)
        check(/^\d+$/.test(length) && (exact ? Number(length) === limit : Number(length) <= limit), mismatch);
      return res;
    } catch (error) {
      res.destroy();
      throw error;
    }
  }
}

async function small(source, signal, limit, exact = false) {
  const res = await response(source, signal, limit, exact);
  const chunks = [];
  let size = 0;
  for await (const chunk of res) {
    signal.throwIfAborted();
    size += chunk.length;
    check(size <= limit, mismatch);
    chunks.push(chunk);
  }
  if (exact) check(size === limit, mismatch);
  return Buffer.concat(chunks);
}

async function checksum({ zip, manifest }, signal) {
  if (zip.hash) return zip.hash;
  const data = await small(manifest.url, signal, manifest.size, true);
  if (manifest.hash) check(createHash('sha256').update(data).digest('hex') === manifest.hash, mismatch);
  const hashes = data
    .toString('utf8')
    .split(/\r?\n/)
    .map((line) => /^([a-f0-9]{64}) [ *](.+)$/i.exec(line))
    .filter((match) => match?.[2] === zip.name);
  check(hashes.length === 1, mismatch);
  return hashes[0][1].toLowerCase();
}

// Never extract the archive. Verify the actual file on disk, including on
// reuse. Reject links and files changed while hashing.
async function verified(file, size, expected, signal) {
  const before = await files.lstat(file);
  if (!before.isFile() || before.nlink !== 1 || before.size !== size || size < 22) return false;
  const handle = await files.open(
    file,
    fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK,
  );
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.ino !== before.ino || info.dev !== before.dev) return false;
    // Tern's release builder writes a single non-empty ZIP, without a
    // comment. Reject a mislabeled payload without unpacking any entries.
    const trailer = Buffer.alloc(22);
    const end = await handle.read(trailer, 0, trailer.length, size - trailer.length);
    if (
      end.bytesRead !== trailer.length ||
      trailer.readUInt32LE(0) !== 0x06054b50 ||
      !trailer.readUInt16LE(10) ||
      trailer.readUInt16LE(20) !== 0
    )
      return false;
    const hash = createHash('sha256');
    const buffer = Buffer.allocUnsafe(Math.min(size, 512 * 1024));
    let offset = 0;
    while (offset < size) {
      signal.throwIfAborted();
      const { bytesRead } = await handle.read(buffer, 0, Math.min(size - offset, buffer.length), offset);
      if (!bytesRead || (!offset && (bytesRead < 4 || buffer.readUInt32LE(0) !== 0x04034b50))) return false;
      hash.update(buffer.subarray(0, bytesRead));
      offset += bytesRead;
    }
    const after = await files.lstat(file);
    return (
      after.ino === before.ino &&
      after.dev === before.dev &&
      after.size === size &&
      after.ctimeMs === before.ctimeMs &&
      hash.digest('hex') === expected
    );
  } finally {
    await handle.close();
  }
}

function quarantine(file, signal, existing) {
  if (os.platform() !== 'darwin') return true;
  const value = '0081;' + Math.floor(Date.now() / 1000).toString(16) + ';Tern;' + randomUUID();
  const args = existing ? ['-p', 'com.apple.quarantine', file] : ['-w', 'com.apple.quarantine', value, file];
  return new Promise((resolve, reject) => {
    childProcess.execFile(
      '/usr/bin/xattr',
      args,
      { signal, timeout: 8000, maxBuffer: 4096 },
      (error, stdout) => {
        if (existing) {
          // A browser may have already downloaded the same release. Reuse
          // only if the download flag remains set and approval hasn't been
          // recorded. Never change the quarantine status of an existing file.
          const match = /^([a-f0-9]{4});[a-f0-9]+;/i.exec(stdout);
          const flags = match ? parseInt(match[1], 16) : 0;
          return resolve(!error && (flags & 0x41) === 1);
        }
        if (error)
          return reject(
            new UpdateError(
              'macOS could not mark the download for a security check. Your update was not saved.',
            ),
          );
        resolve(true);
      },
    );
  });
}

async function receive(zip, handle, signal, progress) {
  const res = await response(zip.url, signal, zip.size, true);
  let done = 0,
    last = 0;
  for await (const chunk of res) {
    signal.throwIfAborted();
    done += chunk.length;
    check(done <= zip.size, mismatch);
    await handle.writeFile(chunk);
    if (done === zip.size || Date.now() - last >= 120) {
      progress({ done, total: zip.size });
      last = Date.now();
    }
  }
  check(done === zip.size, mismatch);
  await handle.sync();
}

async function save(folder, release, signal, progress) {
  const { zip } = release;
  const expected = await checksum(release, signal);
  signal.throwIfAborted();
  await files.mkdir(folder, { recursive: true, mode: 0o700 });
  check((await files.lstat(folder)).isDirectory(), 'Check your Downloads folder and try again.');
  progress({ done: 0, total: zip.size });
  let temporary;
  try {
    // Hard-link a fully verified, quarantined file into place. Publication is
    // atomic and cannot replace a file another process created during download.
    for (let i = 0; i < 32; i++) {
      signal.throwIfAborted();
      const file = path.join(folder, i ? zip.name.replace('.zip', ' (' + i + ').zip') : zip.name);
      try {
        if ((await verified(file, zip.size, expected, signal)) && (await quarantine(file, signal, true))) {
          progress({ done: zip.size, total: zip.size });
          signal.throwIfAborted();
          return file;
        }
        continue;
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
      if (!temporary) {
        const staged = path.join(folder, '.tern-' + randomUUID() + '.part');
        const handle = await files.open(staged, 'wx', 0o600);
        temporary = staged;
        try {
          await receive(zip, handle, signal, progress);
        } finally {
          await handle.close();
        }
        check(await verified(staged, zip.size, expected, signal), mismatch);
        await quarantine(staged, signal, false);
      }
      signal.throwIfAborted();
      try {
        await files.link(temporary, file);
        return file;
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
      }
    }
    throw new UpdateError('Move older Tern downloads out of Downloads and try again.');
  } finally {
    if (temporary) await files.unlink(temporary);
  }
}

class Updates {
  constructor({ version: installed, downloads, onProgress = () => {} }) {
    this.current = version('v' + installed);
    check(this.current && path.isAbsolute(downloads));
    // The preview app bundle's version omits its default -preview.1 suffix.
    if (this.current[3] === Infinity) this.current[3] = 1;
    this.folder = downloads;
    this.progress = onProgress;
    this.release = null;
    this.operation = null;
  }

  cancel() {
    this.operation?.abort(new UpdateError('Update canceled.'));
  }

  async run(ms, fn) {
    check(!this.operation, 'An update request is already in progress.');
    const controller = (this.operation = new AbortController());
    const timer = setTimeout(() => controller.abort(new UpdateError(timeout)), ms);
    try {
      return await fn(controller.signal);
    } catch (error) {
      if (controller.signal.aborted) throw controller.signal.reason;
      if (error instanceof UpdateError) throw error;
      if (error.code === 'ENOSPC') throw new Error('Free up space in Downloads and try again.');
      if (['EACCES', 'EPERM', 'EROFS', 'ENOTDIR', 'ENOTSUP'].includes(error.code))
        throw new Error('Check permissions for your Downloads folder and try again.');
      throw new Error('Could not complete the update request. Check your internet connection and try again.');
    } finally {
      clearTimeout(timer);
      this.operation = null;
    }
  }

  check() {
    return this.run(45000, async (signal) => {
      this.release = null;
      const data = await small(releases, signal, 2 * 1024 * 1024);
      signal.throwIfAborted();
      let list;
      try {
        list = JSON.parse(data.toString('utf8'));
      } catch {
        throw new UpdateError(invalid);
      }
      this.release = latest(list, this.current);
      if (!this.release) return { available: false };
      const {
        version,
        tag,
        zip: { name, size },
      } = this.release;
      return { available: true, version, tag, name, size };
    });
  }

  download() {
    return this.run(15 * 60 * 1000, async (signal) => {
      check(this.release, 'Check for updates before downloading.');
      return save(this.folder, this.release, signal, this.progress);
    });
  }
}
module.exports = { Updates };
