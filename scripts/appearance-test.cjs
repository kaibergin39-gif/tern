'use strict';
// Run with Electron from the repository root. Nothing uses the user's library,
// system appearance or native file dialogs. The entire Word fixture is synthetic.
const { app, dialog, Menu, nativeTheme } = require('electron');
const { once } = require('node:events');
const { setTimeout: wait } = require('node:timers/promises');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { makeWord, body } = require('./word-fixture.cjs');

const profile = fs.mkdtempSync(path.resolve(process.env.TERN_TEST_PATH || '.', 'test-run-'));
const files = fs.mkdtempSync(profile + '-files-');
const source = path.join(files, 'The first ferry.docx');
const copy = path.join(files, 'Copy.docx');
const original = makeWord();
fs.writeFileSync(source, original);
const state = () => JSON.parse(fs.readFileSync(path.join(profile, 'studio.json'), 'utf8'));
for (const key of ['userData', 'sessionData', 'crashDumps']) app.setPath(key, profile);
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [source] });
dialog.showSaveDialog = async () => ({ canceled: false, filePath: copy });
dialog.showErrorBox = (title, message) => {
  console.error(title, message);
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
      console.error(error, await web.executeJavaScript('document.body.innerText.slice(0,800)'));
      app.exit(1);
    }
  });
});

// Check actual rendered colors, including light-dark(), relative colors and
// transparent nested panels. The foreground is always sampled from text runs.
function contrast(selectors) {
  const context = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  function rgba(color) {
    context.clearRect(0, 0, 1, 1);
    context.fillStyle = color;
    context.fillRect(0, 0, 1, 1);
    return Array.from(context.getImageData(0, 0, 1, 1).data, (n) => n / 255);
  }
  function over(background, [r, g, b, a]) {
    return [r, g, b].map((n, i) => n * a + background[i] * (1 - a));
  }
  function brightness(rgb) {
    return rgb.reduce(
      (sum, c, i) =>
        sum + [0.2126, 0.7152, 0.0722][i] * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4),
      0,
    );
  }
  return selectors.map((selector) => {
    const el = document.querySelector(selector);
    if (!el?.offsetWidth) throw Error('Missing ' + selector);
    const layers = [];
    for (let node = el; node; node = node.parentElement)
      layers.unshift(rgba(getComputedStyle(node).backgroundColor));
    const bg = layers.reduce(over, [1, 1, 1]);
    const ink = getComputedStyle(el).color;
    const dark = brightness(bg);
    const light = brightness(over(bg, rgba(ink)));
    return {
      selector,
      ink,
      background: dark,
      ratio: (Math.max(light, dark) + 0.05) / (Math.min(light, dark) + 0.05),
    };
  });
}

async function test(win) {
  console.log('Temporary library', profile);
  win.setContentSize(1400, 1020);
  win.focus();
  const web = win.webContents;
  const js = (fn, ...args) => web.executeJavaScript('(' + fn + ')(...' + JSON.stringify(args) + ')');
  const menu = (source) => Menu.getApplicationMenu().getMenuItemById('appearance-' + source);
  async function until(label, fn, ...args) {
    for (let n = 0; n < 240; n++) {
      if (await js(fn, ...args)) return;
      if (
        await js(
          () =>
            !document.querySelector('#saveError').hidden ||
            document.querySelector('#modalHeading')?.innerText === 'Something needs attention',
        )
      )
        break;
      await wait(50);
    }
    throw Error('Could not reach ' + label);
  }
  async function click(...actions) {
    for (const action of actions) {
      await until(
        action,
        (key) => {
          const scope = document.querySelector('dialog[open]') || document;
          const el = [...scope.querySelectorAll('[data-a]')].find(
            (b) => b.dataset.a === key && b.offsetWidth && !b.disabled,
          );
          if (!el) return false;
          el.click();
          return true;
        },
        action,
      );
      await wait(80);
    }
  }
  async function shot(name) {
    await until('notice dismissal', () => !document.querySelector('#notice').classList.contains('appear'));
    await js(() => document.activeElement?.blur());
    await wait(280);
    assert(await js(() => document.body.scrollWidth <= innerWidth), 'Unexpected horizontal scroll');
    const img = await web.capturePage();
    if (!img.isEmpty()) fs.writeFileSync(path.join(profile, name + '.png'), img.toPNG());
  }
  async function checkTheme(source) {
    // The Settings change reaches the host through async IPC.
    for (let i = 0; i < 100 && nativeTheme.themeSource !== source; i++) await wait(30);
    assert.equal(nativeTheme.themeSource, source);
    const dark = source === 'system' ? nativeTheme.shouldUseDarkColors : source === 'dark';
    await until(
      'appearance ' + source,
      (source, dark) => {
        const chosen = document.querySelector('input[name=appearance]:checked');
        return (
          (!chosen || chosen.value === source) && matchMedia('(prefers-color-scheme: dark)').matches === dark
        );
      },
      source,
      dark,
    );
    assert(menu(source).checked);
    await wait(200);
    const [page] = await js(contrast, ['html']);
    assert.equal(page.background < 0.2, dark, JSON.stringify(page));
  }
  async function readable(...selectors) {
    for (const result of await js(contrast, selectors)) {
      assert(result.ratio >= 4.5, JSON.stringify(result));
    }
  }
  const chooser = () => until('project picker', () => !!document.querySelector('dialog[open].pj-chooser'));
  const picture = () =>
    until('image', () => document.querySelector('.word-image img')?.naturalWidth === 1120);
  await chooser();
  await checkTheme('system');
  await click('pj-new');
  await js(() => {
    document.querySelector('#pj-name').value = 'Field journal';
  });
  await click('pj-create', 'settings');
  const options = await js(() =>
    [...document.querySelectorAll('input[name=appearance]')].map((e) => e.value).sort(),
  );
  assert.deepEqual(options, ['dark', 'light', 'system']);
  assert.equal(await js(() => document.querySelector('input[name=appearance]:checked').value), 'system');
  await js(() => document.querySelector('input[name=appearance][value=dark]').click());
  await checkTheme('dark');
  await shot('dark-settings');
  await readable('#appearance-label', '#appearance-help', 'input[name=appearance]:checked + span');
  assert.match(fs.readFileSync(path.join(profile, 'appearance.json'), 'utf8'), /"dark"/);
  menu('light').click();
  await checkTheme('light');
  await shot('light-settings');
  await readable('#appearance-label', '#appearance-help', 'input[name=appearance]:checked + span');
  menu('dark').click();
  await checkTheme('dark');
  console.log('PASS system default, live Settings and View menu changes, persisted preference');

  await click('pj-project', 'pj-attach');
  await until('attachment', () => !!document.querySelector('[data-a^="pj-file:"]'));
  const file = state().projects[0].files[0];
  await shot('dark-project');
  await click('pj-file:' + file.id);
  await picture();
  await shot('dark-preview');
  await readable('.pj-body h1', '.pj-body [data-type]', '.pj-body .word-cell');
  await click('pj-write:' + file.id);
  await picture();
  await shot('dark-write');
  await readable('#title', '#draft', '#draft [data-type]', '#draft .word-cell', '#draft .word-note-ref');
  assert.equal(await js(() => document.querySelectorAll('#draft .word-cell').length), 9);
  const darkColor = await js(() => getComputedStyle(document.querySelector('#draft [data-type]')).color);
  await click('saveAs', 'saveFormat:docx');
  await until('Word save', () => !document.querySelector('dialog[open]'));
  assert.deepEqual(fs.readFileSync(copy), original);
  console.log(
    'PASS readable dark Word preview, text, table and footnote, embedded picture and byte-identical Word export',
  );

  const start = body.indexOf('at dawn');
  await js((start) => {
    const el = document.querySelector('#draft');
    el.focus();
    el.setSelectionRange(start, start + 7);
    window.testDraft = el;
  }, start);
  await wait(80);
  await web.insertText('before sunrise');
  const revised = body.replace('at dawn', 'before sunrise');
  await until('typing', (text) => document.querySelector('#draft').value === text, revised);
  const stable = () =>
    js(() => {
      const el = document.querySelector('#draft');
      return [el === window.testDraft, el.selectionStart, el.selectionEnd, el.value];
    });
  const expected = [true, start + 'before sunrise'.length, start + 'before sunrise'.length, revised];
  assert.deepEqual(await stable(), expected);
  menu('light').click();
  await checkTheme('light');
  assert.deepEqual(await stable(), expected);
  const lightColor = await js(() => getComputedStyle(document.querySelector('#draft [data-type]')).color);
  assert.equal(lightColor, 'rgb(24, 89, 77)');
  assert.notEqual(darkColor, lightColor);
  await readable('#draft', '#draft [data-type]', '#draft .word-cell');
  menu('dark').click();
  await checkTheme('dark');
  assert.deepEqual(await stable(), expected);
  await until('library save', () => document.querySelector('#saveStatus')?.innerText === 'Saved in Tern');
  assert.equal(state().drafts[0].text, revised);
  console.log('PASS theme switching preserves the live editor, caret, draft edits and imported color');

  const loaded = once(web, 'did-finish-load');
  web.reloadIgnoringCache();
  await loaded;
  await chooser();
  await checkTheme('dark');
  await shot('dark-chooser');
  await readable('#modalHeading', '.pj-resume h3', '.pj-resume .muted', '.pj-resume .primary');
  await click('pj-open:' + state().project);
  await picture();
  assert.equal(await js(() => document.querySelector('#draft').value), revised);
  await click('settings');
  assert.equal(await js(() => document.querySelector('input[name=appearance]:checked').value), 'dark');
  win.setContentSize(960, 620);
  await shot('dark-settings-compact');
  assert(
    await js(() =>
      [...document.querySelectorAll('input[name=appearance] + span')].every((el) => {
        const rect = el.getBoundingClientRect();
        return (
          rect.width &&
          rect.left >= 0 &&
          rect.right <= innerWidth &&
          rect.top >= 0 &&
          rect.bottom <= innerHeight
        );
      }),
    ),
  );
  await js(() => document.querySelector('input[name=appearance][value=system]').click());
  await checkTheme('system');
  assert.deepEqual(fs.readFileSync(source), original);
  console.log('PASS dark project chooser after reload, restored edits and return to system appearance');
}
