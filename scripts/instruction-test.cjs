'use strict';
// electron scripts/instruction-test.cjs /path/to/Qwen3-4B-Instruct-2507-Q4_K_M.gguf
// Real renderer, Markdown store, IPC prompt builder and Qwen. All writing is fictional.
const { app, dialog } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { setTimeout: wait } = require('node:timers/promises');
const { file, bytes } = require('../lib/model.cjs');

const model = path.resolve(process.argv.at(-1));
assert.equal(fs.statSync(model).size, bytes, 'Pass the pinned Qwen GGUF as the last argument.');
const folder = fs.mkdtempSync(path.resolve(process.env.TERN_TEST_PATH || '.', 'instruction-run-'));
console.log('Test files:', folder);
for (const name of ['userData', 'sessionData', 'crashDumps']) app.setPath(name, folder);
fs.symlinkSync(model, path.join(folder, file));
dialog.showErrorBox = (title, body) => {
  console.error(title, body);
  app.exit(1);
};

const original = 'The lighthouse keeper put two mugs on the table. The kettle had just begun to sing.';
const oldRule = 'Write warmly.';
const newRule = 'Use a single sensory detail.';
const externalRule = 'Mention a lavender umbrella.';
const studio = path.join(folder, 'studio.json');
const style = path.join(folder, 'Instructions', 'personal', 'style.md');
const v2 = {
  schema: 1,
  editorVersion: 2,
  started: true,
  voices: [
    {
      id: 'personal',
      name: 'Personal',
      samples: [],
      notes: [{ id: 'rhythm', title: 'Rhythm', text: oldRule, enabled: true }],
    },
  ],
  voice: 'personal',
  active: 'kettle',
  drafts: [
    {
      id: 'kettle',
      title: 'The lighthouse',
      text: original,
      voice: 'personal',
      brief: '',
      action: 'continue',
      reference: '',
    },
  ],
};
fs.writeFileSync(studio, JSON.stringify(v2), { mode: 0o600 });
const draft = () => JSON.parse(fs.readFileSync(studio, 'utf8')).drafts[0];
const onDisk = () => fs.readFileSync(style, 'utf8');

async function until(description, check, timeout = 10000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await check()) return;
    await wait(100);
  }
  throw Error('Timed out waiting for ' + description);
}

async function test(win) {
  win.setContentSize(1320, 850);
  const web = win.webContents;
  const js = (body) => web.executeJavaScript(body);
  const editor = () => js('document.querySelector("#draft")?.value');
  const ready = () => until('writing editor', async () => (await editor()) === original);
  const find = (action, click = false) => {
    const sel = JSON.stringify('[data-a="' + action + '"]');
    return js(`(() => {
      const buttons = [...document.querySelectorAll(${sel})];
      const el = buttons.find(b => !b.disabled && b.getClientRects().length);
      if (!el) return false;
      if (${click}) el.click();
      return true;
    })()`);
  };
  const click = async (action) => {
    await until(action, () => find(action, true));
    await wait(120);
  };
  const fill = async (id, value) => {
    const field = 'document.getElementById(' + JSON.stringify(id) + ')';
    await until(id, () => js(`Boolean(${field} && !${field}.disabled && !${field}.readOnly)`));
    await js(`(() => {const el = ${field}; el.focus(); el.select();})()`);
    await web.insertText(value);
    await until('typed ' + id, async () => (await js(field + '.value')) === value);
  };
  const shot = async (name) => {
    const image = await web.capturePage();
    if (!image.isEmpty()) fs.writeFileSync(path.join(folder, name + '.png'), image.toPNG());
  };
  const inspect = () => js("save() && api.sources({ ...promptInput(), action: 'continue' })");
  function verifyPrompt(request, approvedText) {
    assert.deepEqual(
      request.messages.map((m) => m.role),
      ['system', 'user'],
    );
    const prompt = request.messages.map((m) => m.content).join('');
    assert.equal(request.bytes, Buffer.byteLength(prompt));
    assert.equal(request.applied.filter((f) => f.key === 'style').length, 1);
    assert(request.messages[0].content.includes(approvedText.trim()));
    assert.equal(prompt.split(oldRule).length - 1, 1, 'V2 note duplicated or missing');
    assert(!prompt.includes('voiceNotes'));
    assert(!prompt.includes(externalRule), 'unapproved external edit reached the model');
    return request.applied.find((f) => f.key === 'style').version;
  }

  await ready();
  await click('pj-open:' + draft().projectId);
  const initial = await inspect();
  const migrated = onDisk();
  assert(migrated.includes(oldRule));
  const version = verifyPrompt(initial, migrated);
  console.log('PASS V2 note migrated to style.md and included exactly once');

  await click('voices');
  await click('instructions');
  await click('mdFile:style');
  const revision = migrated.trimEnd() + '\n- ' + newRule;
  await fill('mdInput', revision);
  await click('mdReview');
  await until('approval controls', () => find('mdApprove'));
  await shot('review-rule');
  assert.equal(onDisk(), migrated);
  assert.deepEqual((await inspect()).messages, initial.messages, 'proposal affected the active prompt');
  await click('mdApprove');
  await until('approved file', () => onDisk().includes(newRule));
  const approved = onDisk();
  assert.equal(approved.trimEnd(), revision);
  const current = await inspect();
  assert(verifyPrompt(current, approved) > version);
  assert.equal(current.messages[0].content.split(newRule).length - 1, 1);
  console.log('PASS edit staged separately, then approved on disk and in prompt');

  await click('mdBack');
  await click('editor');
  await ready();
  fs.writeFileSync(style, approved.trimEnd() + '\n- ' + externalRule + '\n');
  await js("window.dispatchEvent(new Event('focus'))");
  await until('external change notification', () => find('mdReviewNext'));
  await shot('pending-rule');
  assert.deepEqual((await inspect()).messages, current.messages);
  const loaded = once(web, 'did-finish-load');
  web.reload();
  await loaded;
  await click('pj-open:' + draft().projectId);
  await ready();
  const reloaded = await inspect();
  verifyPrompt(reloaded, approved);
  assert.deepEqual(reloaded.messages, current.messages);
  await click('mdReviewNext');
  await click('mdReject');
  await until('approved file restored', () => onDisk() === approved);
  assert.deepEqual((await inspect()).messages, current.messages);
  assert.equal(draft().text, original);
  console.log('PASS external edits stay pending across reload, rejection restores approved Markdown');

  await fill('request', 'Continue in one short sentence about the kettle.');
  verifyPrompt(await inspect(), approved);
  await click('suggest');
  await until(
    'local continuation',
    async () => {
      const error = await js('document.querySelector("dialog[open]")?.innerText');
      if (error) throw Error(error);
      return Boolean(draft().review);
    },
    240000,
  );
  const result = draft();
  assert.equal(result.review.original, original);
  assert(result.text.startsWith(original) && result.text.slice(original.length).trim());
  assert.equal(await editor(), result.text);
  await shot('local-generation');
  await click('discard');
  await ready();
  assert(!draft().review);
  assert.equal(onDisk(), approved);
  console.log('PASS real offline Qwen generation and draft restore leave approved rules intact');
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
        console.error(await web.executeJavaScript('document.body.innerText.slice(0, 1800)'));
      } catch {}
      app.exit(1);
    }
  });
});
require('../main.cjs');
