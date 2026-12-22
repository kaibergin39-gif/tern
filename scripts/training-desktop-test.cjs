'use strict';
// Run with Electron from this directory. Requires no model downloads.
// Only the process producing weights/output and the machine checks are fixtures.
// Renderer, preload, IPC, library, data selection and version storage are real.
const { app, dialog } = require('electron');
const { setTimeout: wait } = require('node:timers/promises');
const { once } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { Store } = require('../lib/store.cjs');
const training = require('../lib/training.cjs');
const data = fs.mkdtempSync(path.resolve(process.env.TERN_TEST_PATH || '.', 'test-run-'));
for (const key of ['userData', 'sessionData', 'crashDumps']) app.setPath(key, data);
const samples = [
  'At dusk we came to the harbour. The man who sold the tickets was asleep behind the glass.',
  'No one remembered where the red cup had come from. At the end of the summer I took it home.',
  'The first apple fell on the roof of the shed. The second rolled into the street.',
  'In the kitchen the radio played a song in a language neither of us could speak.',
].map((text, i) => ({ text, title: 'Work ' + i, enabled: true, id: 'sample-' + i }));
const store = new Store(data);
store.write({
  schema: 1,
  harnessVersion: 1,
  started: true,
  active: 'draft',
  voice: 'mine',
  modelId: 'small',
  voices: [{ name: 'Short fiction', samples, notes: [], id: 'mine', modelId: 'small' }],
  drafts: [
    {
      id: 'draft',
      title: 'New story',
      text: '',
      brief: 'Write an opening.',
      reference: '',
      action: 'draft',
      voice: 'mine',
    },
  ],
});
const jobs = [];
training.Training = class extends training.Training {
  constructor(options) {
    super({
      ...options,
      probe: async () => '',
      getPack: async (_, modelId) => ({ revision: 'test-only', modelId }),
      worker: async (job, pack, mode, arg, report) => {
        jobs.push({ mode, modelId: pack.modelId, ...arg });
        if (mode === 'train') {
          assert.equal(arg.train.length, 3);
          assert.equal(arg.valid.length, 1);
          for (const f of ['adapters.safetensors', 'adapter_config.json'])
            fs.writeFileSync(path.join(arg.adapter, f), 'fixture');
          report(20, 'Checking');
          await wait(100);
          return { done: true };
        }
        if (arg.batch)
          return { texts: arg.batch.map((_, i) => (arg.adapter ? 'First' : 'Second') + ' sample ' + i) };
        return { text: arg.temperature === 0.7 ? 'The lamp had gone out.' : '{"edits":[]}' };
      },
    });
  }
  async status(v) {
    return { ...(await super.status(v)), supported: true };
  }
};
async function test(win) {
  win.setContentSize(1280, 800);
  const web = win.webContents;
  const js = (q) => web.executeJavaScript(q);
  const until = async (expr) => {
    for (let i = 0; i < 120; i++) {
      if (await js('Boolean(' + expr + ')')) return;
      await wait(100);
    }
    throw Error('Timed out waiting for ' + expr);
  };
  const button = (a) =>
    '[...document.querySelectorAll(\'[data-a="' +
    a +
    '"]\')].filter(el=>el.offsetWidth && !el.disabled).at(-1)';
  const click = async (...steps) => {
    for (const a of steps) {
      await until(button(a));
      await js(button(a) + '.click()');
      await wait(100);
    }
  };
  const field = (id) => 'document.getElementById(' + JSON.stringify(id) + ')';
  const choose = async (id, value) => {
    const option = JSON.stringify(value);
    await until(`${field(id)} && [...${field(id)}.options].some(o=>o.value===${option} && !o.disabled)`);
    await js(`(() => {
      const el = ${field(id)};
      el.value = ${option};
      el.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await until(field(id) + '?.value === ' + option);
  };
  const navigate = async (name) => {
    if (!(await js('Boolean(' + button(name) + ')'))) await click('menu');
    await click(name);
  };
  const draft = () => store.read().drafts.find((d) => d.id === 'draft');
  const resume = async () => {
    await until("document.querySelector('dialog[open] .pj-resume')");
    const library = store.read();
    assert.equal(library.projects.length, 1);
    assert.equal(library.projects[0].active, 'draft');
    assert.equal(library.projects[0].id, draft().projectId);
    await click('pj-open:' + library.projects[0].id);
    await until(field('writingModel'));
  };
  assert(
    await js(
      "typeof require==='undefined' && typeof process==='undefined' && typeof tern.training==='function'",
    ),
  );
  assert.equal(await js("fetch('https://example.invalid/blocked').then(()=>true,()=>false)"), false);
  await resume();
  await navigate('training');
  await click('ft-writing', 'ft-examples', 'ft-approve', 'ft-start', 'ft-confirm');
  for (const key of ['a', 'b', 'tie']) await click('ft-vote:' + key, 'ft-next');
  await click('ft-name', 'ft-save');
  await until(button('ft-version:0'));
  assert.equal(jobs.length, 3);
  const index = () =>
    JSON.parse(fs.readFileSync(path.join(data, 'voice-adapters/v-mine/index.json'), 'utf8'));
  assert.equal(index().active, null);
  assert.equal(index().versions.length, 1);
  const id = index().versions[0].id;
  assert.equal(draft().adapterId, '');
  await navigate('editor');
  await choose('writingModel', 'mine:' + id);
  assert.equal(draft().voice, 'mine');
  await choose('voice', '');
  assert.equal(draft().adapterVoiceId, 'mine');
  assert.equal(draft().adapterId, id);
  assert.equal(draft().voice, '');
  const next = once(web, 'did-finish-load');
  web.reloadIgnoringCache();
  await next;
  await resume();
  assert.equal(await js(field('writingModel') + '.value'), 'mine:' + id);
  assert.equal(await js(field('voice') + '.value'), '');
  // An explicit version works without an installed GGUF. Its training corpus
  // must not enter the prompt when no personal instruction set is selected.
  await click('suggest');
  await until(button('accept'));
  assert.equal(draft().text, 'The lamp had gone out.');
  assert.equal(draft().review.editorial.status, 'unchanged');
  assert.equal(jobs.length, 5);
  assert.equal(jobs[3].modelId, 'qwen17');
  assert.equal(path.basename(jobs[3].adapter), id);
  assert.equal(jobs[4].adapter, jobs[3].adapter);
  assert.doesNotMatch(JSON.stringify(jobs[3].messages), /styleExamples|Personal voice · approved/);
  await click('discard');
  await choose('voice', 'mine');
  assert.equal(draft().adapterId, id);
  await click('suggest');
  await until(button('accept'));
  assert.equal(jobs[5].adapter, jobs[3].adapter);
  assert.match(JSON.stringify(jobs[5].messages), /styleExamples/);
  await click('accept');
  await choose('writingModel', 'qwen4');
  assert.equal(draft().modelId, 'qwen4');
  assert.equal(draft().adapterVoiceId, '');
  assert.equal(draft().adapterId, '');
  assert.equal(draft().voice, 'mine');
  assert.equal(draft().text, 'The lamp had gone out.');
  // Changing the next draft's two selectors must not retarget this one.
  await click('new');
  await choose('writingModel', 'mine:' + id);
  await choose('voice', '');
  const second = store.read().drafts.find((d) => d.id !== 'draft');
  assert.equal(second.adapterId, id);
  assert.equal(second.voice, '');
  await navigate('doc:draft');
  assert.equal(await js(field('writingModel') + '.value'), 'qwen4');
  assert.equal(await js(field('voice') + '.value'), 'mine');
  // A standalone training collection must not appear as a selectable
  // instruction set, alter the project attachments or update saved samples.
  await navigate('training');
  await click('ft-create');
  await js(field('ft-collection') + ".value = 'Test collection'");
  await click('ft-created', 'paste');
  await js(field('pd') + ".value = 'One evening the lamplighter put the small steps back in their usual place.'");
  await click('addPaste');
  const collection = store.read().voices.find((v) => v.trainingOnly);
  assert.equal(collection.samples.length, 1);
  assert.equal(store.read().trainingSource, collection.id);
  assert.equal(store.read().projects[0].files.length, 0);
  await navigate('editor');
  assert.deepEqual(await js("[...document.getElementById('voice').options].map(o=>o.value)"), ['', 'mine']);
  assert.equal(index().active, null);
  assert.deepEqual(store.read().voices[0].samples, samples);
  console.log(
    'PASS project migration, offline CSP, training, blind reveal, saved versions, independent draft choices, reload, tuned generation, review and rollback',
  );
}
dialog.showErrorBox = () => app.exit(1);
require('../main.cjs');
app.on('browser-window-created', (_, win) => {
  const web = win.webContents;
  web.once('did-finish-load', async () => {
    try {
      await test(win);
      app.quit();
    } catch (e) {
      console.error(e.message, await web.executeJavaScript('document.body.innerText.slice(0,1100)'));
      app.exit(1);
    }
  });
});
