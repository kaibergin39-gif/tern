'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DraftFiles } = require('../lib/draft-files.cjs');

const never = () => assert.fail('Unexpected file operation');
const render = async (format, text) => Buffer.from(format + ' ' + text);
const conflict = { needsFormat: true, conflict: true };
const read = (file) => fs.readFileSync(file, 'utf8');

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tern-files-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const folder = path.join(dir, 'Library');
  fs.mkdirSync(folder);
  return {
    dir,
    folder,
    index: path.join(folder, 'draft-files.json'),
    files: new DraftFiles(folder),
    target: path.join(dir, 'Morning.txt'),
    draft: { id: 'one', title: 'Morning', text: 'A slow dawn.', comments: [{ body: 'A private note.' }] },
  };
}

test('first Save requests a format, Save As remembers a path privately across restarts', async (t) => {
  const { dir, folder, index, files, target, draft } = fixture(t);
  assert.equal(files.info(draft), null);
  assert.deepEqual(await files.save(draft, null, never, never), { needsFormat: true });
  const result = await files.save(
    draft,
    'txt',
    async (options) => {
      assert.deepEqual(options, { format: 'txt', defaultPath: 'Morning.txt' });
      return target;
    },
    render,
  );
  assert.deepEqual(result, { name: 'Morning.txt', format: 'txt', changed: false });
  assert.equal(read(target), 'txt A slow dawn.');
  assert(!read(index).includes(draft.text));
  assert(!read(index).includes(draft.comments[0].body));
  assert(!JSON.stringify(result).includes(dir));
  for (const file of [index, target]) assert.equal(fs.statSync(file).mode & 0o077, 0);
  const reopened = new DraftFiles(folder);
  draft.title = 'A different title';
  assert.deepEqual(reopened.info(draft), result);
  draft.text = 'Another dawn.';
  assert.equal(reopened.info(draft).changed, true);
  assert.deepEqual(await reopened.save(draft, null, never, render), result);
  assert.equal(read(target), 'txt Another dawn.');
  assert.deepEqual(new DraftFiles(folder).info(draft), result);
});

test('each format and draft has its own output, Save As redirects subsequent saves only', async (t) => {
  const { dir, folder, files, draft } = fixture(t);
  const drafts = ['docx', 'md', 'txt', 'pdf'].map((format, i) => ({
    ...draft,
    id: 'draft-' + i,
    text: 'Piece ' + i,
    format,
  }));
  for (const d of drafts) {
    await files.save(d, d.format, () => path.join(dir, 'first.' + d.format), render);
  }
  const next = path.join(dir, 'second.PDF');
  await files.save(
    drafts[0],
    'pdf',
    ({ format, defaultPath }) => {
      assert.equal(format, 'pdf');
      assert.equal(path.basename(defaultPath), 'first.pdf');
      return next;
    },
    render,
  );
  const replay = new DraftFiles(folder);
  for (const d of drafts) {
    d.text += ' edited';
    await replay.save(d, null, never, render);
  }
  assert.equal(read(next), 'pdf Piece 0 edited');
  assert.equal(read(path.join(dir, 'first.docx')), 'docx Piece 0');
  for (const d of drafts.slice(1))
    assert.equal(read(path.join(dir, 'first.' + d.format)), d.format + ' ' + d.text);
});

test('cancel, invalid format, and failed rendering preserve the previous destination and contents', async (t) => {
  const { dir, files, draft, target } = fixture(t);
  const result = await files.save(draft, 'txt', () => target, render);
  assert.deepEqual(await files.save(draft, 'pdf', () => null, never), { canceled: true });
  await assert.rejects(files.save(draft, '../txt', never, never), /supported file format/);
  await assert.rejects(
    files.save(
      draft,
      'txt',
      () => target,
      () => {
        throw Error('Failed to render.');
      },
    ),
    /Failed to render/,
  );
  await assert.rejects(
    files.save(
      draft,
      'docx',
      () => path.join(dir, 'story.docx'),
      () => null,
    ),
    /prepare/,
  );
  assert.equal(read(target), 'txt A slow dawn.');
  assert.deepEqual(files.info(draft), result);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['Library', 'Morning.txt']);
});

test('file suggestions are safe, mismatched extensions never silently redirect or replace files', async (t) => {
  const { dir, files, target, draft } = fixture(t);
  draft.title = '../../unwanted:subdirectory/Title.txt';
  await files.save(
    draft,
    'md',
    ({ defaultPath }) => {
      assert.equal(path.basename(defaultPath), defaultPath);
      assert(!defaultPath.includes(':'));
      assert(defaultPath.endsWith('Title.md'));
      return path.join(dir, 'notes');
    },
    render,
  );
  assert.equal(read(path.join(dir, 'notes.md')), 'md A slow dawn.');
  fs.writeFileSync(target, 'untouched');
  await assert.rejects(
    files.save(draft, 'pdf', () => target, never),
    /\.pdf/,
  );
  await assert.rejects(
    files.save(draft, 'txt', () => target.slice(0, -4), never),
    /already exists/,
  );
  await assert.rejects(
    files.save(draft, 'txt', () => '../target.txt', never),
    /Save As/,
  );
  assert.equal(read(target), 'untouched');
  await files.save(draft, 'txt', () => target, render);
  assert.equal(read(target), 'txt A slow dawn.');
});

test('external edits, replacement, or removal require Save As, even when timestamps are restored', async (t) => {
  const { folder, files, draft, target } = fixture(t);
  await files.save(draft, 'txt', () => target, render);
  const prior = fs.statSync(target);
  fs.renameSync(target, target + '.old');
  fs.writeFileSync(target, 'X'.repeat(prior.size));
  fs.utimesSync(target, prior.atime, prior.mtime);
  const again = new DraftFiles(folder);
  assert.deepEqual(await again.save(draft, null, never, never), conflict);
  assert.equal(read(target), 'X'.repeat(prior.size));
  await again.save(draft, 'txt', () => target, render);
  fs.appendFileSync(target, ' outside Tern');
  assert.deepEqual(await again.save(draft, null, never, never), conflict);
  fs.unlinkSync(target);
  assert.deepEqual(await again.save(draft, null, never, never), conflict);
  assert(!fs.existsSync(target));
});

test('explicit Save As rejects private paths, symbolic links, hard links and folders', async (t) => {
  const { dir, folder, files, draft, target } = fixture(t);
  const privateFile = path.join(folder, 'notes.txt');
  fs.writeFileSync(privateFile, 'private');
  const alias = path.join(dir, 'alias');
  fs.symlinkSync(folder, alias, 'dir');
  for (const file of [privateFile, path.join(alias, 'notes.txt')])
    await assert.rejects(
      files.save(draft, 'txt', () => file, never),
      /private Tern library/,
    );
  fs.symlinkSync(privateFile, target);
  await assert.rejects(
    files.save(draft, 'txt', () => target, never),
    /regular file/,
  );
  fs.unlinkSync(target);
  fs.linkSync(privateFile, target);
  await assert.rejects(
    files.save(draft, 'txt', () => target, never),
    /regular file/,
  );
  fs.unlinkSync(target);
  fs.mkdirSync(target);
  await assert.rejects(
    files.save(draft, 'txt', () => target, never),
    /regular file/,
  );
  assert.equal(read(privateFile), 'private');
});

test('an externally modified, created or redirected file during rendering is left alone', async (t) => {
  const { dir, files, draft, target } = fixture(t);
  const existing = path.join(dir, 'leaf.txt');
  assert.deepEqual(
    await files.save(
      draft,
      'txt',
      () => target,
      () => {
        fs.writeFileSync(target, 'external');
        return Buffer.from('new text');
      },
    ),
    conflict,
  );
  assert.equal(read(target), 'external');
  await files.save(draft, 'txt', () => target, render);
  assert.deepEqual(
    await files.save(draft, null, never, () => {
      fs.writeFileSync(target, 'other text');
      return Buffer.from('new text');
    }),
    conflict,
  );
  assert.equal(read(target), 'other text');
  await files.save(draft, 'txt', () => target, render);
  fs.renameSync(target, existing);
  fs.symlinkSync(existing, target);
  assert.deepEqual(await files.save(draft, null, never, never), conflict);
  assert.equal(read(existing), 'txt A slow dawn.');
});

test('pruning never rewrites an unchanged index and never deletes the user’s files', async (t) => {
  const { dir, folder, files, draft, index, target } = fixture(t);
  const second = { ...draft, id: 'two' };
  const other = path.join(dir, 'two.md');
  await files.save(draft, 'txt', () => target, render);
  await files.save(second, 'md', () => other, render);
  const ino = fs.statSync(index).ino;
  files.prune({ drafts: [draft, second] });
  assert.equal(fs.statSync(index).ino, ino);
  files.prune({ drafts: [second] });
  const after = new DraftFiles(folder);
  assert.equal(after.info(draft), null);
  assert.equal(after.info(second).format, 'md');
  after.prune({ drafts: [], eraseBackup: true });
  assert(!fs.existsSync(index));
  assert.equal(read(target), 'txt A slow dawn.');
  assert.equal(read(other), 'md A slow dawn.');
});

test('deleting a draft while saving cancels the write and reentrant saves are rejected', async (t) => {
  const { files, draft, target, index } = fixture(t);
  const result = await files.save(
    draft,
    'txt',
    () => target,
    async () => {
      await assert.rejects(files.save(draft, 'txt', never, never), /finish saving/);
      files.prune({ drafts: [] });
      return Buffer.from('never written');
    },
  );
  assert.deepEqual(result, { canceled: true });
  assert(!fs.existsSync(index));
  assert(!fs.existsSync(target));
});

test('a malformed or linked sidecar does not reopen paths or prevent writing', async (t) => {
  const { folder, index, files, draft, target, dir } = fixture(t);
  await files.save(draft, 'txt', () => target, render);
  const moved = path.join(dir, 'old');
  fs.renameSync(index, moved);
  fs.symlinkSync(moved, index);
  assert.equal(new DraftFiles(folder).info(draft), null);
  fs.unlinkSync(index);
  fs.writeFileSync(index, '{ invalid');
  const again = new DraftFiles(folder);
  assert.deepEqual(await again.save(draft, null, never, never), { needsFormat: true });
  await again.save(draft, 'txt', () => target, render);
  assert.equal(new DraftFiles(folder).info(draft).format, 'txt');
});

test('Save As can transfer a destination to another draft without two silent writers', async (t) => {
  const { folder, files, draft, target } = fixture(t);
  const next = { ...draft, id: 'two', text: 'Good morning.' };
  await files.save(draft, 'txt', () => target, render);
  await files.save(next, 'txt', () => target, render);
  const reopened = new DraftFiles(folder);
  assert.deepEqual(await reopened.save(draft, null, never, never), { needsFormat: true });
  assert.equal(reopened.info(next).name, 'Morning.txt');
  assert.equal(read(target), 'txt Good morning.');
});

test('moving an output directory during long rendering leaves the original intact', async (t) => {
  const { dir, files, draft } = fixture(t);
  const folder = path.join(dir, 'folder');
  fs.mkdirSync(folder);
  const target = path.join(folder, 'notes.md');
  await files.save(draft, 'md', () => target, render);
  const moved = path.join(dir, 'moved');
  assert.deepEqual(
    await files.save(draft, null, never, () => {
      fs.renameSync(folder, moved);
      return Buffer.from('new text');
    }),
    conflict,
  );
  assert.equal(read(path.join(moved, 'notes.md')), 'md A slow dawn.');
});

test('Draft files remember style-only edits for rich documents, keep TXT plain and preserve prior fingerprints', async (t) => {
  const { dir, folder, files, draft } = fixture(t);
  const styles = { blocks: [{ start: 0, kind: 'h2' }], marks: [{ start: 2, end: 6, kind: 'italic' }] };
  const readInfo = () => new DraftFiles(folder).info(draft);
  for (const format of ['docx', 'md', 'pdf', 'txt']) {
    const target = path.join(dir, 'copy.' + format);
    delete draft.formatting;
    await files.save(draft, format, () => target, render);
    assert.equal(readInfo().changed, false);
    draft.formatting = { blocks: [], marks: [] };
    assert.equal(readInfo().changed, false);
    draft.formatting = structuredClone(styles);
    assert.equal(readInfo().changed, format !== 'txt');
    let calls = 0;
    await files.save(draft, null, never, async (type, text, formatting) => {
      assert.equal(type, format);
      assert.equal(text, draft.text);
      assert.deepEqual(formatting, styles);
      calls++;
      return Buffer.from('new copy');
    });
    assert.equal(calls, 1);
    assert.equal(readInfo().changed, false);
    draft.formatting.marks[0].kind = 'bold';
    assert.equal(readInfo().changed, format !== 'txt');
    delete draft.formatting;
    assert.equal(readInfo().changed, format !== 'txt');
  }
});

test('Word appearance changes affect saved-file fingerprints even when the words and spans match', async (t) => {
  const { dir, folder, files, draft } = fixture(t);
  const layout = { align: 'right' };
  const type = { font: 'Georgia', size: 28 };
  draft.formatting = {
    blocks: [{ kind: 'p', start: 0, layout }],
    marks: [{ kind: 'type', start: 0, end: 1, type }],
  };
  await files.save(draft, 'docx', () => path.join(dir, 'chapter.docx'), render);
  const changed = () => new DraftFiles(folder).info(draft).changed;
  assert.equal(changed(), false);
  type.size = 34;
  assert.equal(changed(), true);
  type.size = 28;
  layout.align = 'center';
  assert.equal(changed(), true);
});
