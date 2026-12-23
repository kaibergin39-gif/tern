'use strict';
// Exercise the real Electron renderer, host IPC, release selection, streaming and
// on-disk verification. All HTTPS responses are local fixtures. Never open Finder.
const { app, dialog, Menu, shell } = require('electron');
const { setTimeout: wait } = require('node:timers/promises');
const { EventEmitter } = require('node:events');
const { PassThrough, addAbortSignal } = require('node:stream');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const https = require('node:https');
const path = require('node:path');
const assert = require('node:assert/strict');
const { zipSync } = require('fflate');

const profile = fs.mkdtempSync(path.resolve(process.env.TERN_TEST_PATH || '.', 'test-run-'));
const downloads = fs.mkdtempSync(profile + '-downloads-');
for (const key of ['userData', 'sessionData', 'crashDumps']) app.setPath(key, profile);
app.setPath('downloads', downloads);
const state = () => JSON.parse(fs.readFileSync(path.join(profile, 'studio.json'), 'utf8'));
const draftText = 'The sails filled, and the lamps along the quay drifted into the mist.';
const current = require('../package.json').version;
const [major, minor] = current.split('.');
const next = major + '.' + (Number(minor) + 1);
const tag = 'v' + next + '.0-preview.1';
const name = 'Tern-' + next + '-Mac.zip';
const repo = 'kaibergin39-gif/tern';
const releases = 'https://api.github.com/repos/' + repo + '/releases?per_page=100';
const asset = 'https://github.com/' + repo + '/releases/download/' + tag + '/' + name;
const archive = Buffer.from(
  zipSync({ 'Tern.app/Contents/Info.plist': Buffer.from('Synthetic test archive') }),
);
const digest = 'sha256:' + createHash('sha256').update(archive).digest('hex');
const available = { tag_name: tag, assets: [{ name, state: 'uploaded', size: archive.length, digest }] };
const installed = { tag_name: 'v' + current + '-preview.1' };
const requests = [],
  reveals = [];
let offer = false,
  outcome = 'pause',
  aborted = false;
shell.showItemInFolder = (file) => reveals.push(file);
https.get = (url, options, resolve) => {
  requests.push(url.href);
  const req = new EventEmitter();
  req.setTimeout = () => req;
  queueMicrotask(() => {
    assert([releases, asset].includes(url.href));
    assert(!JSON.stringify(options.headers).includes(draftText));
    const stream = addAbortSignal(options.signal, new PassThrough());
    stream.statusCode = 200;
    stream.headers = {};
    if (url.href === releases) {
      resolve(stream);
      stream.end(JSON.stringify(offer ? [available, installed] : [installed]));
      return;
    }
    stream.headers['content-length'] = String(archive.length);
    resolve(stream);
    if (outcome === 'pause') {
      options.signal.addEventListener(
        'abort',
        () => {
          aborted = true;
        },
        { once: true },
      );
      stream.write(archive.subarray(0, Math.floor(archive.length / 2)));
    } else {
      const data = Buffer.from(archive);
      if (outcome === 'corrupt') data[8] ^= 1;
      stream.end(data);
    }
  });
  return req;
};
dialog.showErrorBox = (title, body) => {
  console.error(title, body);
  app.exit(1);
};
require('../main.cjs');
app.once('browser-window-created', (_, win) => {
  const web = win.webContents;
  web.once('did-finish-load', async () => {
    try {
      await test(win);
      app.quit();
    } catch (error) {
      console.error(error, await web.executeJavaScript('document.body.innerText.slice(0,1200)'));
      app.exit(1);
    }
  });
});

async function test(win) {
  console.log('Temporary library', profile);
  const web = win.webContents;
  win.setContentSize(1280, 820);
  win.focus();
  const js = (fn, ...args) => web.executeJavaScript('(' + fn + ')(...' + JSON.stringify(args) + ')');
  async function until(label, fn) {
    for (let i = 0; i < 200; i++) {
      if (await fn()) return;
      await wait(50);
    }
    throw Error('Could not reach ' + label);
  }
  async function click(key, label) {
    await until(label || key, () =>
      js(
        (key, label) => {
          const scope = document.querySelector('dialog[open]') || document;
          const button = [...scope.querySelectorAll('button[data-a]')].find(
            (b) =>
              b.dataset.a === key && b.offsetWidth && !b.disabled && (!label || b.innerText.trim() === label),
          );
          if (!button) return false;
          button.click();
          return true;
        },
        key,
        label,
      ),
    );
    await wait(80);
  }
  async function shot(name) {
    await wait(270);
    assert(
      await js(
        () =>
          document.body.scrollWidth <= innerWidth &&
          [...document.querySelectorAll('dialog[open] button')].every((b) => {
            const r = b.getBoundingClientRect();
            return r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight;
          }),
      ),
    );
    const img = await web.capturePage();
    if (!img.isEmpty()) fs.writeFileSync(path.join(profile, name + '.png'), img.toPNG());
  }
  const heading = (title) =>
    until(title, () =>
      js((title) => document.querySelector('dialog[open] #modalHeading')?.innerText === title, title),
    );
  const offerTitle = 'Tern ' + next + '.0 is available';
  const check = async () => {
    Menu.getApplicationMenu().getMenuItemById('check-for-updates').click();
    await heading(offerTitle);
  };
  await click('pj-new');
  await js(() => {
    document.getElementById('pj-name').value = 'Coastal notes';
  });
  await click('pj-create');
  await click('new');
  await js(() => {
    const draft = document.getElementById('draft');
    draft.focus();
    draft.setSelectionRange(0, 0);
  });
  await web.insertText(draftText);
  await until('saved draft', () => state().drafts[0]?.text === draftText);
  await click('settings');
  assert.deepEqual(requests, []);
  await click('update:check', 'Check for updates');
  await heading('Tern is up to date');
  assert.deepEqual(requests, [releases]);
  await shot('updates-current');
  await click('close', 'Done');
  await click('editor');
  const before = state().drafts[0];
  await js(() => {
    window.originalDraft = document.getElementById('draft');
  });
  console.log('PASS offline startup, no automatic requests and explicit up-to-date check in Settings');

  offer = true;
  Menu.getApplicationMenu().getMenuItemById('appearance-dark').click();
  win.setContentSize(960, 620);
  await check();
  await shot('updates-available');
  await click('close', 'Later');
  assert.deepEqual(requests, [releases, releases]);
  await check();
  await click('update:download');
  await until('partial download', () => js(() => document.querySelector('#update-progress')?.value > 0));
  await shot('updates-progress');
  await click('close', 'Cancel');
  await until('download canceled', () => aborted && fs.readdirSync(downloads).length === 0);
  assert(!(await js(() => !!document.querySelector('dialog[open]'))));
  assert.deepEqual(reveals, []);
  console.log('PASS native menu, newer preview, defer, progress, cancel and partial file cleanup');

  outcome = 'corrupt';
  await check();
  await click('update:download');
  await heading('Update unavailable');
  assert.match(await js(() => document.querySelector('dialog').innerText), /integrity/i);
  assert.deepEqual(fs.readdirSync(downloads), []);
  assert.deepEqual(reveals, []);
  outcome = 'valid';
  await click('update:check', 'Check again');
  await heading(offerTitle);
  await click('update:download');
  await heading('Your update is ready');
  await shot('updates-ready');
  assert.deepEqual(fs.readdirSync(downloads), [name]);
  assert.deepEqual(fs.readFileSync(path.join(downloads, name)), archive);
  assert.deepEqual(reveals, []);
  await click('update:show', 'Show in Finder');
  await until('reveal', () => reveals.length === 1);
  assert.deepEqual(reveals, [path.join(downloads, name)]);
  await click('close', 'Close');
  assert.deepEqual(requests, [releases, releases, releases, asset, releases, asset, releases, asset]);
  assert.deepEqual(state().drafts[0], before);
  assert(
    await js(
      (text) =>
        window.originalDraft === document.getElementById('draft') && window.originalDraft.value === text,
      draftText,
    ),
  );
  console.log(
    'PASS corrupt download rejected, retry, verified ZIP, explicit Finder reveal and intact draft at 960 x 620',
  );
}
