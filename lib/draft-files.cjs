'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');

const formats = new Set(['docx', 'md', 'txt', 'pdf']);
const conflict = () => ({ needsFormat: true, conflict: true });
const { hasFormatting } = require('../ui/format-state.js');
function digest(text, format, formatting, word) {
  // Plain drafts keep their legacy fingerprint. A TXT save never contains
  // styles, so changing only the appearance leaves that copy up to date.
  const hash = createHash('sha256').update(text);
  if (format !== 'txt' && hasFormatting(formatting)) {
    hash
      .update(Buffer.from([0xff]))
      .update(
        JSON.stringify([
          formatting.blocks.map(({ start, kind, layout }) =>
            layout ? [start, kind, layout] : [start, kind],
          ),
          formatting.marks.map(({ start, end, kind, type }) =>
            type ? [start, end, kind, type] : [start, end, kind],
          ),
        ]),
      );
  }
  if ((format === 'docx' || format === 'pdf') && word)
    hash.update(Buffer.from([0xfe])).update(JSON.stringify(word));
  return hash.digest('hex');
}
const temporary = (directory) => path.join(directory, '.tern-' + randomUUID() + '.tmp');
const extension = (filename) => path.extname(filename).toLowerCase();
const privateWrite = { flag: 'wx', mode: 0o600, flush: true };

function suggestion(draft, previous, format) {
  if (previous) return previous.file.slice(0, -previous.format.length) + format;
  const title = (draft.title || '')
    .replace(/[\\/:\x00-\x1f]/g, '-')
    .trim()
    .replace(/^\.+|\.(docx|md|txt|pdf)$/gi, '')
    .trim();
  // Keep the suggested name inside the filesystem's byte limit, including emoji.
  return (Array.from(title).slice(0, 60).join('') || 'Untitled') + '.' + format;
}

// A changed identity catches replacement even if the new file has the same
// size and modification time. Never follow a symlink at the final component.
function stamp(file) {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false, bigint: true });
  if (!stat) return null;
  if (!stat.isFile() || stat.nlink !== 1n) return false;
  return [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join('/');
}

function destination(folder, selected, format) {
  if (typeof selected !== 'string' || !path.isAbsolute(selected) || selected !== path.resolve(selected))
    throw Error('Choose a file using Save As.');
  const directory = fs.realpathSync.native(path.dirname(selected));
  const relative = path.relative(folder, directory);
  if (!(relative === '..' || relative.startsWith('..' + path.sep)))
    throw Error('Choose a folder outside the private Tern library.');
  const file = path.join(directory, path.basename(selected));
  const ext = extension(file);
  if (ext && ext !== '.' + format) throw Error('Use a filename ending in .' + format + '.');
  return ext ? file : file + '.' + format;
}

function sameDirectory(dir) {
  try {
    return fs.realpathSync.native(dir) === dir;
  } catch (error) {
    if (['ENOENT', 'ENOTDIR', 'ELOOP'].includes(error.code)) return false;
    throw error;
  }
}

function readChoices(file) {
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > 32 * 1024 * 1024) return new Map();
    const rows = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!Array.isArray(rows)) return new Map();
    const valid = rows.filter(
      (row) =>
        row &&
        typeof row.id === 'string' &&
        /^[a-z0-9-]{1,64}$/.test(row.id) &&
        formats.has(row.format) &&
        typeof row.file === 'string' &&
        path.isAbsolute(row.file) &&
        extension(row.file) === '.' + row.format &&
        typeof row.stamp === 'string' &&
        /^[a-f0-9]{64}$/.test(row.digest),
    );
    return new Map(valid.map((row) => [row.id, row]));
  } catch {
    // Missing or damaged optional metadata requires an explicit Save As.
    return new Map();
  }
}

class DraftFiles {
  constructor(folder) {
    this.folder = fs.realpathSync.native(folder);
    this.index = path.join(this.folder, 'draft-files.json');
    this.choices = readChoices(this.index);
    this.pending = null;
  }

  persist() {
    if (!this.choices.size) return fs.rmSync(this.index, { force: true });
    const temp = temporary(this.folder);
    try {
      fs.writeFileSync(temp, JSON.stringify([...this.choices.values()]), privateWrite);
      fs.renameSync(temp, this.index);
    } finally {
      fs.rmSync(temp, { force: true });
    }
  }

  prune(state) {
    if (state.eraseBackup) {
      if (this.pending) this.pending.canceled = true;
      this.choices.clear();
      this.knownIds = null;
      this.persist();
      return;
    }
    if (!this.pending && !this.choices.size) return;
    // Autosave usually changes only the body. Compare IDs without retaining
    // any text or touching the filesystem on those calls.
    if (
      this.knownIds?.length === state.drafts.length &&
      state.drafts.every((d, i) => this.knownIds[i] === d.id)
    )
      return;
    const ids = new Set(state.drafts.map((draft) => draft.id));
    if (this.pending && !ids.has(this.pending.id)) this.pending.canceled = true;
    const count = this.choices.size;
    for (const id of this.choices.keys()) if (!ids.has(id)) this.choices.delete(id);
    if (this.choices.size !== count) this.persist();
    this.knownIds = [...ids];
  }

  info(draft) {
    const row = this.choices.get(draft.id);
    if (!row) return null;
    return {
      name: path.basename(row.file),
      format: row.format,
      changed: digest(draft.text, row.format, draft.formatting, draft.word) !== row.digest,
    };
  }

  async save(draft, format, choose, render) {
    if (this.pending) throw Error('Wait for the current file to finish saving.');
    const { id, text, formatting } = draft;
    if (
      typeof id !== 'string' ||
      !/^[a-z0-9-]{1,64}$/.test(id) ||
      typeof text !== 'string' ||
      text.length > 400000
    )
      throw Error('Choose a valid draft to save.');
    const previous = this.choices.get(id);
    const saveAs = format !== null;
    if (!saveAs && !previous) return { needsFormat: true };
    if (!saveAs) format = previous.format;
    if (!formats.has(format)) throw Error('Choose a supported file format.');
    this.knownIds = null;
    this.pending = { id, canceled: false };
    try {
      const selected = saveAs
        ? await choose({ format, defaultPath: suggestion(draft, previous, format) })
        : previous.file;
      if (!selected || this.pending.canceled) return { canceled: true };
      let file;
      try {
        file = destination(this.folder, selected, format);
      } catch (error) {
        if (!saveAs) return conflict();
        throw error;
      }
      const before = stamp(file);
      if (!saveAs && (file !== previous.file || before !== previous.stamp)) return conflict();
      // If the panel selected an unextended name, it never asked the
      // writer to approve replacing a file with the extension appended.
      if (!extension(selected) && before !== null)
        throw Error('That file already exists. Include .' + format + ' in the name to confirm replacement.');
      if (before === false) throw Error('Choose a regular file. Links and folders cannot be replaced.');
      const bytes = await render(format, text, formatting);
      if (this.pending.canceled) return { canceled: true };
      if (!Buffer.isBuffer(bytes)) throw Error('Unable to prepare this document.');

      // The chooser or PDF renderer may have been open a long time. Stage a
      // private, complete document beside the target and check again at commit.
      const dir = path.dirname(file);
      if (!sameDirectory(dir)) return conflict();
      const temp = temporary(dir);
      try {
        await fs.promises.writeFile(temp, bytes, privateWrite);
        if (this.pending.canceled) return { canceled: true };
        if (!sameDirectory(dir) || stamp(file) !== before) return conflict();
        if (before === null) {
          try {
            fs.linkSync(temp, file);
          } catch (error) {
            if (error.code === 'EEXIST') return conflict();
            if (!['EPERM', 'ENOSYS', 'ENOTSUP'].includes(error.code)) throw error;
            // Some removable drives cannot hard-link. Never replace a race winner.
            fs.copyFileSync(temp, file, fs.constants.COPYFILE_EXCL);
          }
        } else fs.renameSync(temp, file);
      } finally {
        fs.rmSync(temp, { force: true });
      }
      const saved = stamp(file);
      if (!saved) return conflict();
      for (const [other, row] of this.choices) if (row.file === file) this.choices.delete(other);
      this.choices.set(id, {
        id,
        file,
        format,
        stamp: saved,
        digest: digest(text, format, formatting, draft.word),
      });
      try {
        this.persist();
      } catch {
        throw Error('Saved the file but could not remember its location. Use Save As after restarting.');
      }
      return { name: path.basename(file), format, changed: false };
    } catch (error) {
      if (error.code) throw Error('Check the folder permissions and available space, or try Save As.');
      throw error;
    } finally {
      this.pending = null;
    }
  }
}

module.exports = { DraftFiles };
