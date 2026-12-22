'use strict';
// Run with Electron from the repository root. Only the native file chooser is stubbed.
const { app, dialog } = require('electron');
const { setTimeout: wait } = require('node:timers/promises');
const { once } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const data = fs.mkdtempSync(path.resolve(process.env.TERN_TEST_PATH || '.', 'test-run-'));
for (const key of ['userData', 'sessionData', 'crashDumps']) app.setPath(key, data);
const state = () => JSON.parse(fs.readFileSync(path.join(data, 'studio.json'), 'utf8'));
const draft = () => state().drafts.find((x) => x.id === state().active);
const note = 'The station clock is seven minutes slow.';
const attachment = path.join(data, 'Station notes.md');
const original = note + '\n\n' + 'Platform four. '.repeat(180);
fs.writeFileSync(attachment, original);
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [attachment] });
dialog.showErrorBox = (title, body) => {
  console.error(title, body);
  app.exit(1);
};
require('../main.cjs');
app.on('browser-window-created', (_, win) => {
  const web = win.webContents;
  web.once('did-finish-load', async () => {
    try {
      await test(win);
      app.quit();
    } catch (e) {
      console.error(e, await web.executeJavaScript('document.body.innerText.slice(0,1600)'));
      app.exit(1);
    }
  });
});
async function test(win) {
  win.setContentSize(1280, 820);
  const web = win.webContents;
  const js = (expr) => web.executeJavaScript(expr);
  async function until(expr) {
    for (let tries = 0; tries < 120; tries++) {
      if (await js('Boolean(' + expr + ')')) return;
      if (
        await js(
          'document.querySelector("#modalHeading")?.textContent==="Something needs attention" || !document.querySelector("#saveError").hidden',
        )
      )
        break;
      await wait(60);
    }
    throw Error('Could not reach ' + expr);
  }
  async function click(...keys) {
    for (const key of keys) {
      const find =
        '[...(document.querySelector("dialog[open]") || document).querySelectorAll(\'[data-a="' +
        key +
        '"]\')].find(el=>el.offsetWidth && !el.disabled)';
      await until(find);
      await js(find + '.click()');
      await wait(60);
    }
  }
  async function field(id, text, event = 'input') {
    await until('document.getElementById("' + id + '")');
    await js(
      '(()=>{const el=document.getElementById("' +
        id +
        '");el.value=' +
        JSON.stringify(text) +
        ';el.dispatchEvent(new Event("' +
        event +
        '",{bubbles:true}))})()',
    );
  }
  async function shot(name) {
    await wait(520);
    const img = await web.capturePage();
    if (!img.isEmpty()) fs.writeFileSync(path.join(data, name + '.png'), img.toPNG());
    assert(await js('document.body.scrollWidth <= innerWidth'));
  }
  async function restart() {
    const loaded = once(web, 'did-finish-load');
    web.reloadIgnoringCache();
    await loaded;
    await until('document.querySelector("dialog[open].pj-chooser")');
  }
  console.log('Temporary library', data);
  await until('document.querySelector("dialog[open].pj-chooser")');
  await shot('welcome');
  await click('pj-new');
  await field('pj-name', 'The last train');
  await click('pj-create', 'pj-attach');
  await until('document.querySelector(".pj-row")');
  const first = state().project;
  const file = state().projects[0].files[0].id;
  assert.equal(state().projects[0].files[0].type, 'MD');
  await click('pj-attach');
  await until('document.querySelector("#modalHeading")?.textContent==="Some files were skipped"');
  assert.equal(state().projects[0].files.length, 1);
  await click('close', 'new');
  await field('title', 'Chapter one');
  await field('draft', 'A traveller unrolled a map.');
  if (await js(`!!document.querySelector('[data-a="configureModels"]')`)) {
    await click('configureModels', 'pickModel:small', 'leaveModels');
    assert.equal(draft().modelId, 'qwen4');
    assert(state().voices.every((v) => !v.setup));
  }
  await field('writingModel', 'small', 'change');
  await click('reference', 'pj-reference');
  await js('document.getElementById("pj-text").setSelectionRange(0,' + note.length + ')');
  await until('!document.querySelector(\'[data-a="pj-insert"]\').disabled');
  await shot('picker');
  await click('pj-insert', 'saveReference');
  assert.equal(draft().reference, note);
  const d1 = draft().id;
  await click('pj-project');
  await shot('project');
  await click('pj-new');
  await field('pj-name', 'Summer sketches');
  await click('pj-create', 'new');
  const second = state().project;
  assert.notEqual(first, second);
  await field('title', 'Sunday');
  await field('request', 'Describe a hillside in late summer.');
  await click('sources');
  await until('document.querySelector("dialog[open] .mdSummary")');
  assert(!(await js('document.querySelector("dialog").innerText.includes("station clock")')));
  assert.equal(draft().reference, '');
  assert.equal(await js('document.querySelectorAll(".recent [data-a^=\\\"doc:\\\"]").length'), 1);
  await click('close', 'voices', 'addVoice');
  await field('name', 'Fiction');
  await click('createVoice', 'instructions');
  await field('mdInput', '# Style\n\n- Use concrete verbs.');
  await click('mdReview', 'mdApprove', 'mdBack');
  const saved = state().voice;
  await shot('instructions');
  await click('training');
  await shot('training-start');
  await click('ft-create');
  await field('ft-collection', 'Practice passages');
  await click('ft-created', 'paste');
  await field('pt', 'Practice one');
  await field(
    'pd',
    'A courier arrived at the house. The small green door had already been taken off its hinges.',
  );
  await click('addPaste', 'training');
  await until('document.getElementById("trainingSource")');
  await shot('training');
  assert(state().voices.find((v) => v.trainingOnly)?.samples.length === 1);
  assert(
    state()
      .voices.filter((v) => !v.trainingOnly)
      .every((v) => v.samples.length === 0),
  );
  await click('editor');
  assert.equal(await js('document.querySelector("#voice").options.length'), 2);
  await field('voice', saved, 'change');
  assert.equal(draft().voice, saved);
  assert.equal(draft().modelId, 'qwen4');
  await click('sources');
  await until('document.querySelector("dialog[open] .mdSummary")');
  const text = await js('document.querySelector("dialog").innerText');
  assert(text.includes('Use concrete verbs.'));
  assert(!text.includes('courier') && !text.includes('station clock'));
  await click('close');
  await shot('write');
  await restart();
  await shot('chooser');
  await click('pj-open:' + first);
  assert.equal(draft().id, d1);
  assert.equal(draft().voice, '');
  assert.equal(draft().modelId, 'small');
  assert.equal(draft().reference, note);
  assert.equal(await js('document.getElementById("draft").value'), 'A traveller unrolled a map.');
  await click('pj-project', 'pj-edit-file:' + file, 'pj-move-file:' + file, 'pj-transfer-file:' + file);
  assert.equal(state().projects.find((x) => x.id === first).files.length, 0);
  assert.equal(state().projects.find((x) => x.id === second).files.length, 1);
  await click('pj-edit-draft:' + d1, 'pj-move-draft:' + d1, 'pj-transfer-draft:' + d1);
  assert.equal(state().active, null);
  await click('pj-chooser', 'pj-open:' + second);
  assert.equal(draft().voice, saved);
  await click('pj-project', 'pj-edit-file:' + file, 'pj-remove-file:' + file, 'pj-drop-file:' + file);
  assert.equal(fs.readFileSync(attachment, 'utf8'), original);
  assert.equal(state().drafts.find((x) => x.id === d1).reference, note);
  await click('pj-manage', 'pj-rename:' + second);
  await field('pj-name', 'Letters from summer');
  await click('pj-save-name:' + second);
  win.setContentSize(960, 650);
  await shot('compact');
  await click('pj-manage', 'pj-delete:' + second, 'pj-delete-now:' + second);
  assert.equal(state().drafts.length, 0);
  assert.equal(state().project, first);
  await click('pj-manage', 'pj-delete:' + first, 'pj-delete-now:' + first);
  assert.equal(state().projects.length, 0);
  assert.equal(state().voices.find((v) => v.trainingOnly).samples.length, 1);
  await restart();
  assert(await js('!!document.querySelector(".pj-welcome")'));
  console.log(
    'PASS chooser, drafts, attached files, excerpts, duplicate handling, project switching, prompts, saved instructions, separate training sources, restart, move, rename and deletion',
  );
}
