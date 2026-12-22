'use strict';
// Run with Electron from this directory's parent. Isolated test data only.
const { app, dialog } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { setTimeout: wait } = require('node:timers/promises');
const folder = fs.mkdtempSync(path.resolve(process.env.TERN_TEST_PATH || '.', 'test-run-'));
const modelPath = path.resolve(process.argv.at(-1));
const { file } = require('../lib/model.cjs');
app.setPath('userData', folder);
app.setPath('sessionData', folder);
app.setPath('crashDumps', folder);
if (!process.env.TERN_TEST_FILE) fs.symlinkSync(modelPath, path.join(folder, file));
fs.writeFileSync(
  path.join(folder, 'passage.md'),
  "I put the glass on the table. Eight hours on a train and all I could think about was how the water tasted. I wasn't tired. Not yet.\n\nWhen I got home the garden was gone. I kept looking at the spot where the old swing used to be.",
);
dialog.showOpenDialog = async (w, opts) => ({
  canceled: false,
  filePaths: opts.filters[0].extensions.includes('gguf') ? [modelPath] : [path.join(folder, 'passage.md')],
});
const output = path.join(fs.mkdtempSync(folder + '-copy-'), 'out.txt');
dialog.showSaveDialog = async () => ({ canceled: false, filePath: output });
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
  win.setContentSize(1260, 790);
  const web = win.webContents;
  const js = (code) => web.executeJavaScript(code);
  const status = () => js('document.body.innerText.slice(0,1200)');
  const stateOnDisk = () => JSON.parse(fs.readFileSync(path.join(folder, 'studio.json'), 'utf8'));
  const voice = () => stateOnDisk().voices[0];
  const markdown = (key) =>
    fs.readFileSync(path.join(folder, 'Instructions', voice().id, key + '.md'), 'utf8');
  const value = (key) => js('document.getElementById(' + JSON.stringify(key) + ').value');
  async function until(code, timeoutMs = 240000) {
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
  await click('begin');
  await shot('setup');
  await click(process.env.TERN_TEST_FILE ? 'file' : 'verify', 'afterSetup', 'import');
  await until('document.querySelector("[data-use]")');
  await click('paste');
  await input('pt', 'The visitor');
  await input(
    'pd',
    'I’d made tea, two cups. It seemed sensible.\n\nOnly when the neighbour knocked did I notice I’d set them both on my side of the table.',
  );
  await click('addPaste');
  await until('document.querySelectorAll("[data-use]").length===2');
  await click('readMode:quick');
  await shot('samples');
  await click('review');
  await until('document.querySelector("#findings")', 450000);
  await shot('review-instructions');
  const files = ['style', 'tone', 'punctuation', 'structure', 'dialogue', 'editing'];
  const generated = voice().setup;
  assert.equal(generated.samples.length, 2);
  assert.deepEqual(
    generated.files.map((f) => f.key),
    files,
  );
  const findings = generated.files.flatMap((f) => f.items);
  assert.ok(findings.some((item) => item.kind === 'measured' && item.sources.length));
  assert.ok(!findings.some((item) => item.kind === 'model'), 'Quick read used the model.');
  for (const f of generated.files) {
    for (const item of f.items) {
      assert.ok(item.label.trim() && item.rule.trim(), 'Incomplete finding in ' + f.key);
      if (item.include) assert.ok(f.text.includes(item.rule), 'Missing rule in ' + f.key);
      for (const { id, start, end } of item.sources) {
        const sample = generated.samples.find((s) => s.id === id);
        assert.ok(sample?.enabled, 'Citation must point to an enabled sample.');
        assert.ok(Number.isInteger(start) && Number.isInteger(end));
        assert.ok(start >= 0 && end > start && end <= sample.text.length);
        assert.ok(sample.text.slice(start, end).trim(), 'Empty citation in ' + f.key);
      }
    }
    assert.equal(markdown(f.key), '', 'Generated instructions became active before review.');
  }
  await click('ruleView:edit');
  assert.equal(await value('setupText'), generated.files[0].text);
  await click('ruleView:rules', 'showFinding:0');
  await shot('instruction-evidence');
  const firstItem = generated.files[0].items[0];
  assert.ok(firstItem.include);
  const toggleFinding = async (include) => {
    await js(`document.querySelector('#findings input[data-finding="0"]').click()`);
    const file = voice().setup.files[0];
    assert.equal(file.items[0].include, include);
    assert.equal(file.text.includes(firstItem.rule), include);
  };
  await toggleFinding(false);
  await toggleFinding(true);
  assert.equal(voice().setup.files[0].text, generated.files[0].text);
  await click('refine:0');
  assert.equal(await value('ruleDraft'), firstItem.rule);
  const refined = 'Let a small physical detail carry the emotional turn.';
  await input('ruleDraft', refined);
  await click('saveFinding');
  const edited = voice().setup.files[0];
  assert.equal(edited.items[0].rule, refined);
  assert.ok(edited.text.includes(refined) && !edited.text.includes(firstItem.rule));
  assert.equal(markdown('style'), '');
  await click('ruleView:edit');
  assert.equal(await value('setupText'), edited.text);
  const rule = 'Use an everyday object to set the scene.';
  const revision = (await value('setupText')).trimEnd() + '\n- ' + rule;
  await input('setupText', revision);
  await js("document.querySelector('#setupExamples').click()");
  assert.equal(await js("document.querySelector('#setupExamples').checked"), false);
  await click('step:3');
  const brief = 'Write a two-sentence personal essay opening about losing a key in a garden.';
  await input('brief', brief);
  await click('step:1', 'step:0', 'step:2', 'ruleView:edit');
  assert.equal(await value('setupText'), revision);
  assert.equal(voice().setup.examples, false);
  assert.equal(voice().setup.brief, brief);
  assert.equal(markdown('style'), '');
  await js("document.querySelector('#setupExamples').click()");
  await click('step:3');
  assert.equal(await value('brief'), brief);
  assert.equal(voice().setup.examples, true);
  await click('runPreview');
  await until('document.querySelector(\'[data-a="approveVoice"]:enabled\')');
  await shot('review-voice');
  assert.equal(await js('!!document.querySelector(\'[data-a="finishVoice"]:enabled\')'), false);
  await click('approveVoice', 'step:2', 'ruleView:edit');
  const approved = voice().setup;
  assert.ok(approved.approved && approved.result.text.length > 10);
  assert.equal(await value('setupText'), revision);
  for (const key of files) assert.equal(markdown(key), '', 'Only the final save can publish files.');
  await click('step:3');
  assert.equal(voice().setup.result.text, approved.result.text);
  assert.ok(voice().setup.approved);
  await js('document.querySelector("#keepSample").click()');
  await click('finishVoice');
  await until('document.querySelector("#draft")');
  assert.ok(!voice().setup);
  assert.equal(voice().samples.length, 2);
  for (const f of approved.files) assert.equal(markdown(f.key), f.text);
  assert.equal(markdown('style'), revision);
  console.log(
    'PASS quick read, citations, rule toggles and refinement, Markdown, round trips, approval and publication',
  );
  await input('title', 'The spare key');
  const first = await js('document.querySelector("#draft").value');
  assert.equal(first, approved.result.text);
  await click('reference');
  await input('ref', 'The garden is in Perth.');
  await click('saveReference', 'sources');
  await until('document.querySelector("dialog .promptPart")');
  assert.ok((await js('document.querySelector("dialog").textContent')).includes(rule));
  await click('close');
  await input('request', 'Continue with one short sentence about the city.');
  await click('suggest');
  await until('document.querySelector(\'[data-a="accept"]\')');
  await shot('editor');
  await click('accept');
  const second = await js('document.querySelector("#draft").value');
  assert(second.length > first.length);
  console.log('Continued', second);
  await click('undo');
  assert.equal(first, await js('document.querySelector("#draft").value'));
  await click('new');
  await input('request', 'Give me one short sentence about October.');
  await click('suggest');
  await until('document.querySelector(\'[data-a="accept"]\')');
  await click('discard');
  assert.equal('', await js('document.querySelector("#draft").value'));
  await click('options', 'delete', 'confirmDelete', 'saveAs', 'saveFormat:txt');
  assert.equal(first, fs.readFileSync(output, 'utf8'));
  await click('voices', 'library');
  await shot('library');
  await click('voices');
  await shot('voices');
  await click('settings');
  await shot('settings');
  await click('editor');
  web.reload();
  await wait(1100);
  await click('pj-open:' + stateOnDisk().project);
  await until('document.querySelector("#draft")');
  assert.equal(first, await js('document.querySelector("#draft").value'));
  assert.equal('The spare key', await js('document.querySelector("#title").value'));
  await click('op:rewrite');
  await js(
    'document.querySelector("#draft").focus();document.querySelector("#draft").setSelectionRange(0,9)',
  );
  await wait(200);
  await click('suggest', 'stop');
  await until('!document.querySelector(\'[data-a="stop"]\')');
  assert.equal(first, await js('document.querySelector("#draft").value'));
  await click('voices', 'library');
  await js('document.querySelector("[data-use]").click()');
  await wait(250);
  const state = stateOnDisk();
  assert.equal(state.voices[0].samples[0].enabled, false);
  assert.ok(state.voices[0].notes.every((note) => note.sampleId !== state.voices[0].samples[0].id));
  await click('editor', 'new');
  await input('draft', 'A private first draft.');
  await click('op:rewrite');
  await js(
    'document.querySelector("#draft").focus(); document.querySelector("#draft").setSelectionRange(2,9)',
  );
  await wait(180);
  assert.equal(await js('promptInput().selection'), 'private');
  await click('op:shorten');
  await wait(180);
  assert.equal(await js('promptInput().selection'), 'private');
  const oldVoice = voice().id;
  await click('settings', 'clear', 'confirmClear');
  await until('document.querySelector(".splash")');
  assert.equal(fs.existsSync(path.join(folder, 'Instructions', oldVoice, 'style.md')), false);
  await click('close', 'demo', 'afterSetup');
  await until('document.querySelectorAll("[data-use]").length===3');
  console.log('PASS import → analyze → preview → compose → undo → export → reopen → cancel');
  await wait(300);
  app.quit();
}
