'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { TextDecoder } = require('node:util');

const keys = ['style', 'tone', 'punctuation', 'structure', 'dialogue', 'editing'];
// Reserved outside the voice-ID alphabet, including existing user libraries.
const CRAFT = '__craft__';
const craftLimit = 5000;
const voicePattern = /^[a-z0-9-]{1,64}$/;
const maxFile = 12000;
const maxEnabled = 8000;
const maxState = 16 * 1024 * 1024;
const stale = 'Instructions changed. Reload this file and review the latest version.';
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const fail = (message) => {
  throw new Error(message);
};
const stat = (p) => fs.lstatSync(p, { throwIfNoEntry: false });
const revision = ({ text, enabled, version, at }) => ({ text, enabled, version, at });
const size = (f) => (f.enabled ? Buffer.byteLength(f.text) : 0);
const same = (a, b) => a.text === b.text && a.enabled === b.enabled;

function directory(p, create) {
  const item = stat(p);
  if (!item && !create) return false;
  if (!item) fs.mkdirSync(p, { mode: 0o700 });
  else if (!item.isDirectory()) fail('Use a regular folder for instructions, without symbolic links.');
  return true;
}

function checkText(text) {
  if (typeof text !== 'string' || !text.isWellFormed() || text.includes('\0'))
    fail('Use plain UTF-8 text in instruction files.');
  if (Buffer.byteLength(text) > maxFile) fail('Each instruction file can contain up to 12,000 UTF-8 bytes.');
  return text;
}

// The app never takes a filename from the renderer. Avoid following links or
// opening a device, pipe or unbounded file placed in the editable folder.
function read(file, limit) {
  const item = stat(file);
  if (!item) return null;
  if (!item.isFile() || item.nlink !== 1) fail('Use regular files for instructions, without links.');
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const current = fs.fstatSync(fd);
    if (!current.isFile() || current.nlink !== 1 || item.ino !== current.ino || item.dev !== current.dev)
      fail(stale);
    if (current.size > limit)
      fail(
        limit === maxFile
          ? path.basename(file) + ' exceeds 12,000 UTF-8 bytes.'
          : 'Instruction history is too large.',
      );
    const data = Buffer.alloc(current.size);
    if (fs.readSync(fd, data) !== current.size || fs.fstatSync(fd).size !== current.size) fail(stale);
    try {
      return utf8.decode(data);
    } catch {
      fail('Save ' + path.basename(file) + ' as UTF-8 text.');
    }
  } finally {
    fs.closeSync(fd);
  }
}

// A complete, synced file replaces its predecessor. Recheck the version
// immediately before the rename in case an outside editor saved meanwhile.
function publish(file, text, previous, limit, beforeRename) {
  const temp = path.join(path.dirname(file), '.tern-' + randomUUID() + '.tmp');
  const fd = fs.openSync(temp, 'wx', 0o600);
  let renamed = false;
  try {
    try {
      fs.writeFileSync(fd, text);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    if (read(file, limit) !== previous) fail(stale);
    beforeRename?.();
    fs.renameSync(temp, file);
    renamed = true;
  } finally {
    if (!renamed) fs.rmSync(temp, { force: true });
  }
}

function createState(voice, seed) {
  if (!seed || typeof seed !== 'object') fail('No instructions yet for this voice.');
  const at = new Date().toISOString();
  const files = keys.map((key) => ({
    key,
    text: checkText(seed[key] ?? ''),
    enabled: true,
    version: 1,
    at,
    pending: null,
    queue: [],
    external: null,
    token: randomUUID(),
    history: [],
  }));
  return { schema: 1, voice, files };
}

function parseState(raw, voice) {
  const invalid = () => fail('The instruction history is damaged. Restore a backup before editing it.');
  let state;
  try {
    state = JSON.parse(raw);
  } catch {
    invalid();
  }
  const valid = (f) =>
    typeof f?.text === 'string' && typeof f.enabled === 'boolean' && checkText(f.text) === f.text;
  const entry = (f) =>
    valid(f) && Number.isSafeInteger(f.version) && f.version > 0 && typeof f.at === 'string';
  const proposal = (f) => valid(f) && typeof f.source === 'string' && typeof f.reason === 'string';
  if (
    state?.schema !== 1 ||
    state.voice !== voice ||
    !Array.isArray(state.files) ||
    state.files.length !== keys.length
  )
    invalid();
  for (const [i, f] of state.files.entries()) {
    if (
      f?.key !== keys[i] ||
      !entry(f) ||
      typeof f.token !== 'string' ||
      !f.token ||
      !Array.isArray(f.history) ||
      f.history.length > 10 ||
      !f.history.every(entry) ||
      (f.pending !== null && !proposal(f.pending)) ||
      !Array.isArray(f.queue) ||
      !f.queue.every(proposal) ||
      (f.external !== null && (checkText(f.external) !== f.external || !f.pending))
    )
      invalid();
  }
  return state;
}

function stage(file, input) {
  const current = file.pending || file;
  const text = checkText(input.text === undefined ? current.text : input.text);
  const enabled = input.enabled === undefined ? current.enabled : input.enabled;
  const source = input.source ?? 'Instruction editor';
  const reason = input.reason ?? '';
  if (
    typeof enabled !== 'boolean' ||
    typeof source !== 'string' ||
    typeof reason !== 'string' ||
    source.length > 100 ||
    reason.length > 1000
  )
    fail('Check the proposed instruction and its description.');
  const next = { text, enabled, source, reason };
  file.pending = same(next, file) && file.external === null ? file.queue.shift() || null : next;
}

function revise(f, proposed, at) {
  f.history.unshift(revision(f));
  f.history.length = Math.min(10, f.history.length);
  f.text = proposed.text;
  f.enabled = proposed.enabled;
  f.version++;
  f.at = at;
}

// Setup previews and final approval validate the same six files. All version
// numbers, pending state and earlier revisions come from the trusted snapshot.
function candidate(files, input) {
  const invalid = 'Review all six Markdown files before continuing.';
  if (!Array.isArray(input) || input.length !== keys.length) fail(invalid);
  const byKey = new Map();
  for (const item of input) {
    if (!keys.includes(item?.key) || byKey.has(item.key) || typeof item.enabled !== 'boolean') fail(invalid);
    byKey.set(item.key, item);
  }
  const pending = files.find((f) => f.pending || f.queue.length || f.external !== null);
  if (pending)
    fail('Review the pending change to ' + pending.key + '.md in Instructions before continuing setup.');
  const proposed = files.map((f) => {
    const item = byKey.get(f.key);
    if (item.token !== f.token)
      fail(f.key + '.md changed during setup. Reload the instructions and review the voice again.');
    return {
      key: f.key,
      text: checkText(item.text),
      enabled: item.enabled,
      version: f.version + Number(!same(f, item)),
    };
  });
  if (proposed.reduce((n, item) => n + size(item), 0) > maxEnabled)
    fail('Enabled instructions exceed 8,000 UTF-8 bytes. Shorten a file or disable one before continuing.');
  return proposed;
}

// The six Markdown files are authoritative when they match their approved
// snapshots. A changed file on disk is a proposal, never an implicit approval.
// Queue any in-app work behind it rather than overwriting either edit.
function observe(file, text) {
  if (text === (file.external ?? file.text)) return false;
  const previous = file.pending;
  file.token = randomUUID();
  file.external = text === file.text ? null : text;
  if (previous && !previous.fromDisk) {
    // A matching disk write after an interrupted approval must preserve the
    // requested enabled flag as well as the text that was under review.
    if (previous.text === text) return true;
    file.queue.unshift(previous);
  }
  if (file.external === null) file.pending = file.queue.shift() || null;
  else
    file.pending = {
      text,
      enabled: file.enabled,
      source: 'External edit',
      fromDisk: true,
      reason: 'This Markdown file changed outside Tern. The last approved version is still in use.',
    };
  return true;
}

function view(folder, state) {
  const files = state.files.map(
    ({ key, text, enabled, version, history, pending, token, queue, at, external }) => {
      if (pending) {
        pending = {
          text: pending.text,
          enabled: pending.enabled,
          source: pending.source,
          reason: pending.reason,
        };
        if (external !== null) pending.external = true;
        if (queue.length) {
          pending.hasQueuedChange = true;
          pending.reason = (pending.reason + ' An earlier proposal is waiting behind this change.').trim();
        }
      }
      return { key, text, enabled, version, at, history, pending, token };
    },
  );
  return { folder, files };
}

function clearTemps(folder) {
  for (const name of fs.readdirSync(folder)) {
    if (/^\.tern-[0-9a-f-]{36}\.tmp$/.test(name)) fs.unlinkSync(path.join(folder, name));
  }
}
function removeIfEmpty(folder) {
  if (!fs.readdirSync(folder).length) fs.rmdirSync(folder);
}

class InstructionStore {
  constructor(userDataFolder) {
    directory(userDataFolder, true);
    this.root = path.join(userDataFolder, 'Instructions');
  }
  paths(voice) {
    if (typeof voice !== 'string' || (voice !== CRAFT && !voicePattern.test(voice)))
      fail('Unknown instruction voice.');
    return { folder: path.join(this.root, voice), ledger: path.join(this.root, '.tern-' + voice + '.json') };
  }

  get(voice, seed) {
    const { folder, ledger } = this.paths(voice);
    directory(this.root, true);
    const raw = read(ledger, maxState);
    const state = raw === null ? createState(voice, seed) : parseState(raw, voice);
    directory(folder, true);
    let dirty = raw === null;
    const missing = [];
    for (const f of state.files) {
      const file = path.join(folder, f.key + '.md');
      const text = read(file, maxFile);
      if (text === null) missing.push([file, f.external ?? f.text]);
      else if (observe(f, checkText(text))) dirty = true;
      else if (f.external === null) f.text = text;
    }
    // Persist the seed once before materialising missing files. An interrupted
    // first run can be resumed even if a different seed is supplied next time.
    if (dirty) this.commit(ledger, state, raw);
    for (const [file, text] of missing) publish(file, text, null, maxFile);
    return view(folder, state);
  }

  commit(ledger, state, raw, beforeRename) {
    const next = JSON.stringify(state);
    if (Buffer.byteLength(next) > maxState)
      fail('Review existing instruction proposals before adding another.');
    publish(ledger, next, raw, maxState, beforeRename);
  }

  reviewSet(voice, input, approve = false) {
    const { folder, ledger } = this.paths(voice);
    this.get(voice); // Observe any outside edits, even to files the author left unchanged.
    const raw = read(ledger, maxState);
    const state = parseState(raw, voice);
    const proposed = candidate(state.files, input);
    if (!approve) return proposed;

    // The approval boundary is one atomic ledger replacement. Publish the
    // Markdown first. A crash or failed rollback leaves any disk differences
    // as reviewable outside edits while the previous complete set stays live.
    const at = new Date().toISOString();
    const replaced = [];
    try {
      for (const [i, f] of state.files.entries()) {
        const next = proposed[i];
        if (same(f, next)) continue;
        if (f.text !== next.text) {
          const file = path.join(folder, f.key + '.md');
          publish(file, next.text, f.text, maxFile);
          replaced.push({ file, before: f.text, after: next.text });
        }
        revise(f, next, at);
        f.token = randomUUID();
      }
      this.commit(ledger, state, raw, () => {
        for (const f of state.files) {
          if (read(path.join(folder, f.key + '.md'), maxFile) !== f.text) fail(stale);
        }
      });
    } catch (error) {
      for (const { file, before, after } of replaced.reverse()) {
        try {
          publish(file, before, after, maxFile);
        } catch {
          // A newer external edit must survive. Continue restoring other files.
        }
      }
      throw error;
    }
    return view(folder, state);
  }

  change(voice, input) {
    const { folder, ledger } = this.paths(voice);
    if (!keys.includes(input?.key) || !['stage', 'approve', 'reject'].includes(input.op))
      fail('Choose an instruction file and action.');
    this.get(voice); // Observe outside edits before checking the proposal token.
    const raw = read(ledger, maxState);
    const state = parseState(raw, voice);
    const f = state.files.find((item) => item.key === input.key);
    if (f.token !== input.token) fail(stale);
    if (input.op === 'stage') stage(f, input);
    else {
      const proposed = f.pending;
      if (!proposed) fail('There is no pending instruction to review.');
      const disk = f.external ?? f.text;
      if (input.op === 'approve') {
        const total = state.files.reduce((n, item) => n + size(item), 0);
        const next = total - size(f) + size(proposed);
        if (voice === CRAFT && next > craftLimit && next >= total)
          fail(
            'Enabled craft files exceed 5,000 UTF-8 bytes. Shorten a file or disable one before approval.',
          );
        if (next > maxEnabled && next >= total)
          fail(
            'Enabled instructions exceed 8,000 UTF-8 bytes. Shorten a file or disable one before approval.',
          );
        if (!same(f, proposed)) revise(f, proposed, new Date().toISOString());
      }
      // Publish Markdown before the approval record. A crash in this gap can
      // only produce another pending review. Unapproved edits cannot become live.
      const file = path.join(folder, f.key + '.md');
      if (f.text !== disk) publish(file, f.text, disk, maxFile);
      else if (read(file, maxFile) !== disk) fail(stale);
      f.external = null;
      f.pending = f.queue.shift() || null;
    }
    f.token = randomUUID();
    this.commit(ledger, state, raw);
    return this.get(voice);
  }

  erase(voice) {
    const { folder, ledger } = this.paths(voice);
    if (!directory(this.root, false)) return;
    if (directory(folder, false)) {
      for (const key of keys) fs.rmSync(path.join(folder, key + '.md'), { force: true });
      clearTemps(folder);
      removeIfEmpty(folder);
    }
    fs.rmSync(ledger, { force: true });
  }
  eraseAll() {
    if (!directory(this.root, false)) return;
    this.erase(CRAFT);
    for (const name of fs.readdirSync(this.root)) {
      const match = /^\.tern-([a-z0-9-]{1,64})\.json$/.exec(name);
      if (match) this.erase(match[1]);
    }
    clearTemps(this.root);
    removeIfEmpty(this.root);
  }
}
module.exports = { InstructionStore, CRAFT, craftLimit };
