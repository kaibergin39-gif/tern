'use strict';
// Run with Electron from this directory's parent. Isolated test data only.
const { app, dialog } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { setTimeout: wait } = require('node:timers/promises');
const folder = fs.mkdtempSync(path.resolve(process.env.TERN_TEST_PATH || '.', 'test-run-'));
const modelPath = path.resolve(process.argv.at(-1));
const { file, catalog } = require('../lib/model.cjs');
app.setPath('userData', folder);
app.setPath('sessionData', folder);
app.setPath('crashDumps', folder);
fs.symlinkSync(modelPath, path.join(folder, file));
fs.symlinkSync(
  path.resolve(process.env.TERN_SMALL_MODEL || path.join(path.dirname(modelPath), catalog[1].file)),
  path.join(folder, catalog[1].file),
);
fs.writeFileSync(
  path.join(folder, 'passage.md'),
  "I put the glass on the table. Eight hours on a train and all I could think about was how the water tasted. I wasn't tired. Not yet.\n\nWhen I got home the garden was gone. I kept looking at the spot where the old swing used to be.",
);
dialog.showOpenDialog = async (w, opts) => ({
  canceled: false,
  filePaths: opts.filters[0].extensions.includes('gguf') ? [modelPath] : [path.join(folder, 'passage.md')],
});
dialog.showSaveDialog = async () => ({ canceled: false, filePath: path.join(folder, 'out.txt') });
dialog.showErrorBox = (title, body) => {
  console.error(title, body);
  app.exit(1);
};
console.log('Test files:', folder);
require('../main.cjs');
app.on('browser-window-created', (_, win) => {
  const web = win.webContents;
  web.on('console-message', (d) => {
    if (d.level !== 'info') console.log(d.level, d.message);
  });
  web.on('preload-error', (_, __, err) => console.error(err.message));
  web.on('render-process-gone', (_, d) => console.error('renderer stopped', d));
  web.once('did-finish-load', () =>
    test(win).catch(async (e) => {
      console.error(e);
      try {
        console.error(await web.executeJavaScript('document.body.innerText.slice(0,2000)'));
      } catch {}
      app.exit(1);
    }),
  );
});
async function test(win) {
  win.setContentSize(1320, 850);
  const web = win.webContents;
  const js = (code) => web.executeJavaScript(code);
  const status = () => js('document.body.innerText.slice(0,1200)');
  const stateOnDisk = () => JSON.parse(fs.readFileSync(path.join(folder, 'studio.json'), 'utf8'));
  const voice = () => stateOnDisk().voices.find((v) => v.id === stateOnDisk().voice);
  const markdown = (key) =>
    fs.readFileSync(path.join(folder, 'Instructions', voice().id, key + '.md'), 'utf8');
  const value = (key) => js('document.getElementById(' + JSON.stringify(key) + ').value');
  async function until(code, timeoutMs = 120000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (await js('Boolean(' + code + ')')) return;
      if (await js('document.querySelector("#modalHeading")?.innerText==="Something needs attention"'))
        throw Error(await status());
      await wait(100);
    }
    throw Error('Timed out ' + code);
  }
  async function click(...list) {
    for (const action of list) {
      console.log('Click', action);
      const sel = 'document.querySelector(\'[data-a="' + action + '"]\')';
      await until(sel + ' && !' + sel + '.disabled');
      await js(sel + '.click()');
      await wait(100);
    }
  }
  const input = (key, t) =>
    js(
      '(()=>{const e=document.getElementById("' +
        key +
        '");e.value=' +
        JSON.stringify(t) +
        ';e.dispatchEvent(new Event("input",{bubbles:true}))})()',
    );
  async function shot(name) {
    await wait(220);
    const img = await web.capturePage();
    if (!img.isEmpty()) fs.writeFileSync(path.join(folder, name + '.png'), img.toPNG());
    console.log(
      name,
      await js('[innerWidth,innerHeight,document.body.scrollWidth,document.body.scrollHeight]'),
    );
  }
  await wait(650);
  console.log('Initial', await status());
  await click('close');
  await shot('welcome');
  await click('demo');
  await shot('model');
  await click('pickModel:small', 'verify', 'afterSetup');
  await shot('writing');
  await click('review');
  await click('pauseReading');
  await until('document.querySelector("#stage")?.textContent==="Reading paused"', 180000);
  await shot('paused');
  await click('pauseReading');
  await until('document.querySelector("#findings")', 450000);
  await shot('instructions');
  const generated = voice().setup;
  const findings = generated.files.flatMap((f) => f.items);
  const modelRules = findings.filter((item) => item.kind === 'model');
  console.log('Deep read:', modelRules.length, 'model rules out of', findings.length);
  assert.ok(modelRules.length, 'Default deep read should produce model instructions.');
  for (const item of modelRules) {
    assert.ok(item.label.trim() && item.rule.trim() && item.sources.length);
    for (const { id, start, end } of item.sources) {
      const sample = generated.samples.find((s) => s.id === id);
      assert.ok(sample?.enabled, 'Model citation must point to an enabled sample.');
      assert.ok(Number.isInteger(start) && Number.isInteger(end));
      assert.ok(start >= 0 && end > start && end <= sample.text.length);
      assert.ok(sample.text.slice(start, end).trim(), 'Empty model citation.');
    }
  }
  await click('ruleView:edit');
  const before = await value('setupText');
  const revision = before.trimEnd() + '\n- Avoid metaphors.';
  await input('setupText', revision);
  await click('step:3');
  await input('brief', 'In two sentences, describe an empty train station on Sunday.');
  await click('runPreview', 'approveVoice');
  await shot('review');
  const sample = voice().setup.result.text;
  const reload = async () => {
    const ready = require('node:events').once(web, 'did-finish-load');
    web.reload();
    await ready;
    const project = stateOnDisk().project;
    if (project) await click('pj-open:' + project);
    else await click('close', 'resumeSetup');
  };
  await reload();
  assert.equal(voice().setup.approved, true);
  await click('step:2', 'ruleView:edit');
  assert.equal(await value('setupText'), revision);
  await click('step:3');
  assert.equal(voice().setup.result.text, sample);
  await click('step:0', 'pickModel:qwen4');
  assert.equal(voice().setup.approved, false);
  await click('verify', 'afterSetup', 'review');
  await until('document.querySelector("#findings")', 450000);
  await click('step:3');
  assert.equal(await js("!!document.querySelector('[data-a=finishVoice]:enabled')"), false);
  assert.equal(markdown('style'), '');
  await click('runPreview');
  await until("document.querySelector('[data-a=approveVoice]')");
  await shot('test');
  await click('approveVoice');
  await shot('approve');
  await click('finishVoice');
  await until("document.querySelector('#draft')");
  assert.equal(await value('draft'), '');
  assert.equal(voice().modelId, 'qwen4');
  assert.equal(markdown('style'), revision);
  await shot('writer');
  await reload();
  assert.equal(await js('model.id'), 'qwen4');
  await click('voices', 'resumeSetup', 'afterSetup');
  assert.equal(await js('work().samples.length'), 3);
  assert.equal(markdown('style'), revision);
  console.log(
    'PASS deep read, model citations, switching, setup resume, stale approval, blank start, publication and reopening.',
  );
  app.quit();
}
