'use strict';
// Run with Electron from the repository root. Only the native file chooser is stubbed.
const { app, dialog, Menu } = require('electron');
const { setTimeout: wait } = require('node:timers/promises');
const { once } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const data = fs.mkdtempSync(path.resolve(process.env.TERN_TEST_PATH || '.', 'test-run-'));
for (const key of ['userData', 'sessionData', 'crashDumps']) app.setPath(key, data);
const state = () => JSON.parse(fs.readFileSync(path.join(data, 'studio.json'), 'utf8'));
const draft = () => state().drafts.find((x) => x.id === state().active);
const { readDocument } = require('../lib/import.cjs');
const copies = fs.mkdtempSync(data + '-copies-');
const dest = (ext) => path.join(copies, 'Lanterns.' + ext);
const calls = [];
let cancel = false;
dialog.showSaveDialog = async (window, options) => {
  const ext = options.filters[0].extensions[0];
  assert(options.defaultPath.endsWith('.' + ext));
  calls.push(ext);
  return cancel ? { canceled: true } : { canceled: false, filePath: dest(ext) };
};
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
    for (let tries = 0; tries < 340; tries++) {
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
  async function select(start, end) {
    await js(
      `(() => {const t = document.querySelector('#draft'); t.focus(); t.setSelectionRange(${start},${end}); t.dispatchEvent(new Event('select'));})()`,
    );
    await wait(100);
  }
  async function menu(label) {
    const item = Menu.getApplicationMenu()
      .items.flatMap((i) => i.submenu?.items || [])
      .find((i) => i.label === label);
    assert(item?.accelerator);
    item.click();
    await wait(120);
  }
  const body = () => js('document.querySelector("#draft").value');
  const idle = () => until('!document.querySelector("dialog[open]")');
  const checkDone = () => until('document.querySelector(".checkDone")');
  const issues = () => until('document.querySelector(".checkCount")');
  const prefix =
    'At dusk, I hung a lantern in the kitchen window. By morning, there was another one across the water.\n\n';
  const phrase = 'He are happy. This is is teh best. We ordered tea ,and coffee.';
  const after = 'He is happy. This is the best. We ordered tea, and coffee.';
  const tail = '\n\nThe boat came back without a sound.';
  const original = prefix + phrase + tail;
  const fixed = prefix + after + tail;
  await click('pj-new');
  await field('pj-name', 'On the water');
  await click('pj-create', 'new');
  await field('title', 'Lanterns');
  await field('draft', original);
  const anchor = original.indexOf('boat');
  await select(anchor, anchor + 4);
  await click('comment');
  await field('commentBody', 'Private note to self');
  await click('saveComment', 'askTab');
  await select(prefix.length, prefix.length + phrase.length);
  await click('proofread');
  await issues();
  assert((await js('document.querySelector(".checkScope").innerText')).includes('Selection'));
  assert(!(await js('document.querySelector(".checkContext").innerText')).includes('lantern'));
  assert.equal(await body(), original);
  await shot('proofread');
  for (const category of ['Grammar', 'Grammar', 'Spelling', 'Punctuation']) {
    assert.equal(await js('document.querySelector(".checkCount b")?.textContent'), category);
    await click('applyFix');
  }
  await checkDone();
  await click('close');
  assert.equal(await body(), fixed);
  await click('undo');
  assert.equal(await body(), fixed.replace('tea, and', 'tea ,and'));
  await click('redo');
  assert.equal(draft().text, fixed);
  assert.equal(draft().comments[0].start, fixed.indexOf('boat'));
  assert.equal(draft().comments[0].body, 'Private note to self');
  await select(0, 0);
  await menu('Proofread…');
  await checkDone();
  await field('checkLanguage', 'American', 'change');
  await checkDone();
  await click('close');
  assert.equal(state().proofDialect, 'American');
  console.log(
    'PASS offline selection and full check, three categories, accepting, undo, redo, anchored comment and dialect',
  );
  await shot('editor');
  await click('saveDraft');
  await until('document.querySelector(".formatList")');
  await shot('save-as');
  cancel = true;
  await click('saveFormat:pdf');
  await idle();
  assert.equal(fs.readdirSync(copies).length, 0);
  cancel = false;
  await menu('Save');
  await until('document.querySelector(".formatList")');
  for (const ext of ['docx', 'md', 'pdf', 'txt']) {
    if (ext !== 'docx') await menu('Save As…');
    await click('saveFormat:' + ext);
    await idle();
    const exported = await readDocument(dest(ext));
    const normalize = (s) => s.replace(/\s+/gu, ' ').trim();
    assert.equal(normalize(exported.text), normalize(fixed));
    assert(!exported.text.includes('Private note'));
  }
  assert.deepEqual(calls, ['pdf', 'docx', 'md', 'pdf', 'txt']);
  console.log('PASS native menu actions, cancellation and all four real document saves without comments');
  const next = fixed + '\n\nThe sea turned green.';
  await field('draft', next);
  await until('document.querySelector(".fileChanged")');
  await click('saveDraft');
  await idle();
  assert.equal(fs.readFileSync(dest('txt'), 'utf8'), next);
  assert.equal(fs.readFileSync(dest('md'), 'utf8'), fixed);
  assert.equal(calls.length, 5);
  await restart();
  await click('pj-open:' + state().project);
  await until('document.querySelector(".savePair button").title.includes("Lanterns.txt")');
  await field('draft', original);
  await menu('Save');
  await idle();
  assert.equal(fs.readFileSync(dest('txt'), 'utf8'), original);
  assert.equal(calls.length, 5);
  fs.writeFileSync(dest('txt'), 'External edit');
  await click('saveDraft');
  await until('document.querySelector(".fileConflict")');
  await click('close');
  assert.equal(fs.readFileSync(dest('txt'), 'utf8'), 'External edit');
  win.setContentSize(960, 620);
  await select(0, 0);
  await click('proofread');
  await issues();
  await click('skipFix');
  await shot('proofread-small');
  await click('close');
  assert.equal(await body(), original);
  await shot('editor-small');
  await click('menu', 'new', 'saveDraft');
  await until('document.querySelector(".formatList")');
  await click('close');
  assert.equal(calls.length, 5);
  assert.equal(fs.readFileSync(dest('txt'), 'utf8'), 'External edit');
  console.log(
    'PASS in-place save, restart, conflict protection, skip, compact display and per-draft destinations',
  );
}
