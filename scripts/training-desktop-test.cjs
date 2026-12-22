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
let jobs = 0;
training.Training = class extends training.Training {
  constructor(options) {
    super({
      ...options,
      probe: async () => '',
      getPack: async () => ({ revision: 'test-only' }),
      worker: async (job, pack, mode, arg, report) => {
        jobs++;
        if (mode === 'train') {
          assert.equal(arg.train.length, 3);
          assert.equal(arg.valid.length, 1);
          for (const f of ['adapters.safetensors', 'adapter_config.json'])
            fs.writeFileSync(path.join(arg.adapter, f), 'fixture');
          report(20, 'Checking');
          await wait(100);
          return { done: true };
        }
        return { texts: arg.batch.map((_, i) => (arg.adapter ? 'First' : 'Second') + ' sample ' + i) };
      },
    });
  }
  async status(v) {
    return { ...(await super.status(v)), supported: true };
  }
};
async function test(win) {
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
  assert(
    await js(
      "typeof require==='undefined' && typeof process==='undefined' && typeof tern.training==='function'",
    ),
  );
  assert.equal(await js("fetch('https://example.invalid/blocked').then(()=>true,()=>false)"), false);
  await click('training:mine', 'ft-writing', 'ft-examples', 'ft-approve', 'ft-start', 'ft-confirm');
  for (const key of ['a', 'b', 'tie']) await click('ft-vote:' + key, 'ft-next');
  await click('ft-name', 'ft-activate');
  await until(button('ft-off:mine'));
  assert.equal(jobs, 3);
  const index = () =>
    JSON.parse(fs.readFileSync(path.join(data, 'voice-adapters/v-mine/index.json'), 'utf8'));
  assert(index().active);
  const next = once(web, 'did-finish-load');
  web.reloadIgnoringCache();
  await next;
  await click('ft-off:mine');
  assert.equal(index().active, null);
  assert.deepEqual(store.read().voices[0].samples, samples);
  console.log(
    'PASS isolated renderer, offline CSP, four training steps, blind reveal, activation, real persistence, rollback',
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
