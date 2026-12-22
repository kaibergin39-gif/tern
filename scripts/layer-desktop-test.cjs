'use strict';
// Run with Electron and a pinned Qwen GGUF as the last argument.
// The app's native bridge, renderer, file management and local engine are used.
const { app, dialog } = require('electron');
const { once } = require('node:events');
const { setTimeout: wait } = require('node:timers/promises');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const model = path.resolve(process.argv.at(-1));
const { catalog } = require('../lib/model.cjs');
const match = catalog.find((m) => m.bytes === fs.statSync(model).size);
assert(match);
const folder = fs.mkdtempSync(path.resolve(process.env.TERN_TEST_PATH || '.', 'test-run-'));
console.log('Temporary library', folder);
for (const n of ['userData', 'sessionData', 'crashDumps']) app.setPath(n, folder);
fs.symlinkSync(model, path.join(folder, match.file));
const store = () => JSON.parse(fs.readFileSync(path.join(folder, 'studio.json'), 'utf8'));
const draft = () => store().drafts[0];
dialog.showErrorBox = (title, body) => {
  console.error(title, body);
  app.exit(1);
};
async function test(win) {
  const web = win.webContents;
  const js = (code) => web.executeJavaScript(code);
  const until = async (expr, ms = 20000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (await js('Boolean(' + expr + ')')) return;
      if (await js('document.querySelector("dialog[open] h2")?.innerText==="Something needs attention"'))
        break;
      await wait(120);
    }
    throw Error('Could not verify ' + expr);
  };
  const button = (a) => 'document.querySelector(\'[data-a="' + a + '"]\')';
  async function click(...list) {
    for (const a of list) {
      const sel = button(a);
      await until(sel + ' && !' + sel + '.disabled');
      await js(sel + '.click()');
      await wait(80);
    }
  }
  async function input(id, value) {
    await js(
      `(()=>{const e=document.getElementById(${JSON.stringify(id)});e.value=${JSON.stringify(value)};e.dispatchEvent(new Event('input',{bubbles:true}));})()`,
    );
  }
  async function reload() {
    const done = once(web, 'did-finish-load');
    web.reloadIgnoringCache();
    await done;
    await click('pj-open:' + store().project);
    await until("document.getElementById('draft')");
  }
  win.setContentSize(1280, 810);
  await click('close', 'begin', 'pickModel:' + match.id, 'verify', 'craftOnly');
  assert.equal(draft().voice, '');
  assert.equal(draft().projectId, store().project);
  assert.equal(draft().modelId, match.id);
  assert.equal(store().modelId, match.id);
  await input(
    'request',
    'Write two short sentences, no more than thirty words, about Mae leaving home in the rain.',
  );
  await click('creativeDirection');
  await input('cd-viewpoint', 'Third person through Mae');
  await input('cd-tense', 'Past tense');
  await input('cd-tone', 'Wry');
  await input('cd-goals', 'Stay on the doorstep.');
  await click('saveDirection', 'toggleCraft', 'toggleEditorial');
  await reload();
  assert.equal(draft().creative.tense, 'Past tense');
  assert.equal(draft().editorial, false);
  assert.equal(draft().craft, false);
  await click('toggleCraft', 'toggleEditorial', 'craftFiles');
  const current = await js("document.getElementById('mdInput').value");
  const extra = '- Use specific movements to mark the passing of time.';
  await input('mdInput', current + '\n' + extra);
  await wait(600);
  await click('mdBack', 'sources');
  await until("document.querySelector('dialog[open]')?.innerText.includes('craft/style.md')");
  let prompt = await js("document.querySelector('dialog[open]').textContent");
  assert(!prompt.includes(extra) && prompt.includes('Past tense'));
  await click('close', 'craftFiles', 'mdReview', 'mdApprove', 'mdLayer:voice', 'mdLayer:craft', 'mdBack');
  await reload();
  await click('sources');
  await until("document.querySelector('dialog[open]')?.textContent.includes(" + JSON.stringify(extra) + ')');
  await click('close');
  assert.equal(draft().voice, '');
  console.log(
    'PASS model choice, craft-only start, direction and toggles, pending isolation, approval and reload',
  );
  if (process.env.TERN_UI_ONLY) return;
  await click('suggest');
  await until(
    "document.querySelector('#stage')?.textContent.includes('Editorial review') || document.querySelector('.passResult')",
    240000,
  );
  await until("document.querySelector('.passResult')", 240000);
  const result = draft();
  console.log(
    'Local output',
    result.text,
    '\nEditorial status',
    result.review.editorial.status,
    result.review.editorial.note,
  );
  assert(result.text.length > 0);
  assert(['changed', 'unchanged'].includes(result.review.editorial.status));
  await reload();
  assert.deepEqual(draft().review, result.review);
  assert.equal(await js("document.querySelector('#draft').value"), result.text);
  await click('discard');
  assert.equal(draft().text, '');
  assert.equal(draft().creative.goals, 'Stay on the doorstep.');
  console.log('PASS real review, draft recovery and restoration.');
}
require('../main.cjs');
app.on('browser-window-created', (_, win) => {
  const web = win.webContents;
  web.on('preload-error', (_, __, err) => console.error(err.message));
  web.once('did-finish-load', async () => {
    try {
      await test(win);
      app.quit();
    } catch (error) {
      console.error(error);
      try {
        console.error(await web.executeJavaScript('document.body.innerText.slice(0,1600)'));
      } catch {}
      app.exit(1);
    }
  });
});
