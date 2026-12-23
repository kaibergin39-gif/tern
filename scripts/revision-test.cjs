'use strict';
// electron scripts/revision-test.cjs /path/to/Qwen3-4B-Instruct-2507-Q4_K_M.gguf
// Real renderer, migration, disk storage and model. Only the export chooser is stubbed.
const { app, dialog } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { setTimeout: wait } = require('node:timers/promises');
const { file, bytes } = require('../lib/model.cjs');

const model = path.resolve(process.argv.at(-1));
assert.equal(fs.statSync(model).size, bytes, 'Pass the pinned Qwen GGUF as the last argument.');
const folder = fs.mkdtempSync(path.resolve(process.env.TERN_TEST_PATH || '.', 'revision-run-'));
console.log('Test files:', folder);
for (const name of ['userData', 'sessionData', 'crashDumps']) app.setPath(name, folder);
fs.symlinkSync(model, path.join(folder, file));
const store = path.join(folder, 'studio.json');
const backup = path.join(folder, 'studio-v1.json');
const output = path.join(fs.mkdtempSync(folder + '-copy-'), 'export.txt');
dialog.showSaveDialog = async () => ({ canceled: false, filePath: output });
dialog.showErrorBox = (title, body) => {
  console.error(title, body);
  app.exit(1);
};

// Select the second occurrence. A text search would silently rewrite the first one.
const passage = 'The lamps at the jetty were very bright and shone a very long way across the water.';
const prefix = passage + '\n\nThat was last Tuesday. Tonight, nothing had changed.\n\n';
const suffix = '\n\nThe ferry was late again.';
const original = prefix + passage + suffix;
const instruction = 'Shorten this to one sentence of six words about the lamps.';
const fixture = JSON.stringify({
  schema: 1,
  started: true,
  voices: [{ id: 'personal', name: 'Personal', samples: [], notes: [] }],
  voice: 'personal',
  active: 'jetty',
  drafts: [
    {
      id: 'jetty',
      title: 'The crossing',
      text: original,
      voice: '',
      brief: '',
      action: 'continue',
      reference: '',
    },
  ],
});
fs.writeFileSync(store, fixture, { mode: 0o600 });
const read = () => JSON.parse(fs.readFileSync(store, 'utf8'));
const draft = () => read().drafts[0];
const text = (p) => fs.readFileSync(p, 'utf8');

async function until(description, check, timeout = 10000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await check()) return;
    await wait(100);
  }
  throw Error('Timed out waiting for ' + description);
}

async function test(win) {
  win.setContentSize(1280, 800);
  const web = win.webContents;
  const js = (body) => web.executeJavaScript(body);
  const editor = () => js('document.querySelector("#draft")?.value');
  const select = async (start, end) => {
    await js(`(() => {
      const el = document.getElementById('draft');
      el.focus();
      el.setSelectionRange(${start}, ${end});
      el.dispatchEvent(new Event('select', { bubbles: true }));
    })()`);
    await wait(180);
  };
  const click = async (action, timeout = 10000) => {
    const selector = JSON.stringify('[data-a' + (action.endsWith(':') ? '^' : '') + '="' + action + '"]');
    await until(
      action,
      () =>
        js(`(() => {
      const btn = [...document.querySelectorAll(${selector})].find(el => !el.disabled && el.getClientRects().length);
      if (!btn) return false;
      btn.click();
      return true;
    })()`),
      timeout,
    );
    await wait(120);
  };
  const shot = async (name) => {
    const image = await web.capturePage();
    if (!image.isEmpty()) fs.writeFileSync(path.join(folder, name + '.png'), image.toPNG());
  };
  await until('V1 draft', async () => (await editor()) === original);
  await click('pj-open:' + read().project);
  assert.equal(draft().projectId, read().project);
  await select(prefix.length, prefix.length + passage.length);
  await click('fmt:bold');
  const styles = draft().formatting;
  assert.deepEqual(styles.marks, [
    { start: prefix.length, end: prefix.length + passage.length, kind: 'bold' },
  ]);
  await click('comment');
  await js("document.getElementById('commentBody').focus()");
  await web.insertText(instruction);
  await click('saveComment');
  await until('saved comment', () => draft().comments?.length === 1);
  assert.equal(read().editorVersion, 2);
  assert.equal(text(backup), fixture);
  const anchor = draft().comments[0];
  assert.equal(anchor.start, prefix.length);
  assert.equal(anchor.quote, passage);
  assert.equal(anchor.body, instruction);
  await shot('comment');
  console.log('PASS migration, backup and anchored comment');

  await click('useComment:');
  assert.equal(await js("document.getElementById('request').value"), instruction);
  await click('suggest');
  await until(
    'local rewrite',
    async () => {
      const error = await js('document.querySelector("dialog[open]")?.innerText');
      if (error) throw Error(error);
      return !!draft().review;
    },
    240000,
  );
  const revision = draft();
  assert.equal(revision.review.original, original);
  assert.deepEqual(revision.review.originalComments, [anchor]);
  assert.deepEqual(revision.review.originalFormatting, styles);
  assert.deepEqual(revision.formatting.marks, [
    { start: prefix.length, end: revision.text.length - suffix.length, kind: 'bold' },
  ]);
  assert.equal(revision.review.start, prefix.length);
  assert.equal(revision.review.end, prefix.length + passage.length);
  assert(revision.text.startsWith(prefix) && revision.text.endsWith(suffix));
  assert(revision.text.slice(prefix.length, -suffix.length).trim());
  assert.equal(await editor(), revision.text);
  await shot('review');
  console.log('PASS generated replacement at the second occurrence, original preserved');

  // Exercise actual editor input during review and make the anchor move.
  const intro = 'At dusk.\n\n';
  const working = intro + revision.text;
  await select(0, 0);
  await web.insertText(intro);
  await until('manual edit autosave', () => draft().text === working);
  assert.equal(draft().comments[0].start, intro.length + prefix.length);
  assert.equal(draft().review.original, original);
  const loaded = once(web, 'did-finish-load');
  web.reload();
  await loaded;
  await click('pj-open:' + read().project);
  await until('working copy restored', async () => (await editor()) === working);
  assert.equal(draft().formatting.marks[0].start, intro.length + prefix.length);
  assert.equal(
    await js("document.querySelector('#draft strong')?.textContent"),
    revision.text.slice(prefix.length, -suffix.length),
  );
  await click('discard');
  await click('restoreNow');
  await until('original styles restored', () => !draft().review && draft().text === original);
  assert.deepEqual(draft().formatting, styles);
  assert.deepEqual(draft().comments, [anchor]);
  await click('undo');
  await until('working copy after undo', () => draft().review && draft().text === working);
  assert.equal(draft().formatting.marks[0].start, intro.length + prefix.length);
  console.log('PASS restore original formatting and undo restore');
  await click('accept');
  await until('review closed', () => !draft().review);
  assert.equal(draft().text, working);
  assert.equal(draft().comments[0].body, instruction);
  await click('saveAs');
  await click('saveFormat:txt');
  await until('plain-text export', () => fs.existsSync(output) && text(output) === working);
  assert.equal(text(backup), fixture);
  console.log('PASS in-place editing, shifted anchor, reload, acceptance and clean export');
}

app.once('browser-window-created', (_, win) => {
  const web = win.webContents;
  web.on('preload-error', (_, __, error) => console.error(error));
  web.on('console-message', (event) => {
    if (event.level === 'error') console.error(event.message);
  });
  web.once('did-finish-load', async () => {
    try {
      await test(win);
      app.quit();
    } catch (error) {
      console.error(error);
      try {
        console.error(await web.executeJavaScript('document.body.innerText.slice(0, 1500)'));
      } catch {}
      app.exit(1);
    }
  });
});
require('../main.cjs');
