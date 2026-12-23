'use strict';
// Run with Electron from the repository root. Only the native save dialog is stubbed.
const { app, dialog } = require('electron');
const { once } = require('node:events');
const { setTimeout: wait } = require('node:timers/promises');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { unzipSync, strFromU8 } = require('fflate');
const { readDocument } = require('../lib/import.cjs');

const profile = fs.mkdtempSync(path.resolve(process.env.TERN_TEST_PATH || '.', 'test-run-'));
const copies = fs.mkdtempSync(profile + '-copies-');
for (const key of ['userData', 'sessionData', 'crashDumps']) app.setPath(key, profile);
const state = () => JSON.parse(fs.readFileSync(path.join(profile, 'studio.json'), 'utf8'));
const draft = () => {
  const library = state();
  return library.drafts.find((d) => d.id === library.active);
};
const destination = (ext) => path.join(copies, 'The orchard.' + ext);
const calls = [];
dialog.showSaveDialog = async (window, options) => {
  const ext = options.filters[0].extensions[0];
  calls.push(ext);
  return { canceled: false, filePath: destination(ext) };
};
dialog.showErrorBox = (title, body) => {
  console.error(title, body);
  app.exit(1);
};
require('../main.cjs');
app.once('browser-window-created', (_, win) => {
  const web = win.webContents;
  web.on('preload-error', (_, __, error) => console.error(error));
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
  console.log('Temporary library', profile);
  win.setContentSize(1350, 900);
  win.focus();
  const web = win.webContents;
  const js = (fn, ...args) => web.executeJavaScript('(' + fn + ')(...' + JSON.stringify(args) + ')');
  const body = () => js(() => document.getElementById('draft').value);
  const saved = () =>
    until('library autosave', () => document.getElementById('saveStatus')?.innerText === 'Saved in Tern');
  async function until(label, check, ...args) {
    for (let i = 0; i < 350; i++) {
      if (await js(check, ...args)) return;
      if (
        await js(
          () =>
            document.querySelector('#modalHeading')?.textContent === 'Something needs attention' ||
            !document.querySelector('#saveError').hidden,
        )
      )
        break;
      await wait(60);
    }
    throw Error('Timed out waiting for ' + label);
  }
  async function click(...actions) {
    for (const action of actions) {
      await until(
        action,
        (key) => {
          const scope = document.querySelector('dialog[open]') || document;
          const el = Array.from(scope.querySelectorAll('[data-a]')).find(
            (b) => b.dataset.a === key && b.offsetWidth && !b.disabled,
          );
          if (!el) return false;
          el.click();
          return true;
        },
        action,
      );
      await wait(85);
    }
  }
  async function field(id, value, event = 'input') {
    await js(
      (id, value, event) => {
        const field = document.getElementById(id);
        field.value = value;
        field.dispatchEvent(new Event(event, { bubbles: true }));
      },
      id,
      value,
      event,
    );
  }
  async function select(start, end = start) {
    const range = await js(
      (a, b) => {
        const el = document.getElementById('draft');
        el.focus();
        el.setSelectionRange(a, b);
        return [el.selectionStart, el.selectionEnd];
      },
      start,
      end,
    );
    assert.deepEqual(range, [start, end]);
    await wait(70);
  }
  async function selectPhrase(phrase) {
    const start = (await body()).indexOf(phrase);
    assert(start >= 0, 'Draft is missing ' + phrase);
    await select(start, start + phrase.length);
  }
  async function key(keyCode, shortcut = false) {
    const modifiers = shortcut ? [process.platform === 'darwin' ? 'meta' : 'control'] : [];
    web.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
    web.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
    await wait(85);
  }
  async function block(kind, phrase) {
    await selectPhrase(phrase);
    if (/^h[123]$/.test(kind)) {
      await field('blockStyle', kind, 'change');
      await wait(75);
    } else await click('fmt:' + kind);
  }
  async function shot(name, width, height) {
    win.setContentSize(width, height);
    await js(() => {
      document.getElementById('draft').blur();
      document.querySelector('.sheetScroll').scrollTop = 0;
    });
    await wait(450);
    assert(
      await js(
        () =>
          document.body.scrollWidth <= innerWidth &&
          document.getElementById('blockStyle').getBoundingClientRect().left >= 0 &&
          document.querySelector('.savePair').getBoundingClientRect().right <= innerWidth,
      ),
    );
    const image = await web.capturePage();
    if (!image.isEmpty()) fs.writeFileSync(path.join(profile, name + '.png'), image.toPNG());
  }
  async function saveAs(ext) {
    await click('saveAs', 'saveFormat:' + ext);
    await until('save ' + ext, () => !document.querySelector('dialog[open]'));
    assert(fs.statSync(destination(ext)).size > 0);
  }
  const lines = [
    'First light',
    'I found a paper bag on teh step. My name was on it, written in my father’s hand.',
    'Take only what you can carry.',
    'In the bag',
    'A folded map of the valley',
    'Two apples, still cold',
    'A key on a length of string',
    'Before dark',
    'Follow the wall to the river.',
    'Wait for the boat.',
  ];
  const initial = lines.join('\n');
  const corrected = initial.replace('teh', 'the');
  const heading = 'First light';
  const strong = 'paper bag';
  const italic = 'my father’s hand';
  const marked = (kind, phrase) => {
    const current = draft();
    return current.formatting?.marks.some(
      (m) => m.kind === kind && current.text.slice(m.start, m.end) === phrase,
    );
  };
  const chooser = () => until('project chooser', () => !!document.querySelector('dialog[open].pj-chooser'));
  await chooser();
  await click('pj-new');
  await field('pj-name', 'Field notes');
  await click('pj-create', 'new');
  await field('title', 'The orchard');
  assert(await js(() => document.getElementById('draft').isContentEditable));
  await select(0);
  for (const [i, line] of lines.entries()) {
    if (i) await key('Enter');
    await web.insertText(line);
  }
  await saved();
  assert.equal(await body(), initial);

  const actionBeforeFormatting = draft().action;
  await block('h1', heading);
  await block('quote', lines[2]);
  await block('h2', lines[3]);
  await block('bullet', lines.slice(4, 7).join('\n'));
  await block('h3', lines[7]);
  await block('number', lines.slice(8).join('\n'));
  await selectPhrase(strong);
  await key('B', true);
  await selectPhrase(italic);
  await click('fmt:italic');
  await saved();
  assert.equal(draft().text, initial);
  assert.equal(draft().action, actionBeforeFormatting);
  const kinds = ['h1', 'p', 'quote', 'h2', 'bullet', 'bullet', 'bullet', 'h3', 'number', 'number'];
  const expected = lines.flatMap((line, i) =>
    kinds[i] === 'p' ? [] : [{ start: initial.indexOf(line), kind: kinds[i] }],
  );
  assert.deepEqual(draft().formatting.blocks, expected);
  assert(marked('bold', strong));
  assert(marked('italic', italic));
  console.log(
    'PASS native typing, keyboard mark, paragraph styles, multi-line lists and unchanged plain text',
  );

  await selectPhrase(italic);
  await key('I', true);
  await saved();
  assert(!marked('italic', italic));
  await click('undo');
  assert(marked('italic', italic));
  await click('redo');
  assert(!marked('italic', italic));
  await click('undo');
  await selectPhrase(strong);
  await click('fmt:clear');
  await saved();
  assert(!marked('bold', strong));
  await click('undo');
  assert(marked('bold', strong));
  assert.equal(await body(), initial);

  await selectPhrase('teh');
  await click('fmt:bold');
  await selectPhrase(lines[1]);
  await click('proofread');
  await until(
    'styled misspelling',
    () => document.querySelector('.checkContext mark')?.textContent === 'teh',
  );
  await click('applyFix', 'close');
  await saved();
  assert.equal(await body(), corrected);
  assert(marked('bold', 'the'));
  await select(initial.indexOf('teh'), initial.indexOf('teh') + 3);
  await click('fmt:bold');
  await saved();
  assert(!marked('bold', 'the'));
  const formatting = draft().formatting;
  console.log('PASS keyboard toggle, clear formatting, undo/redo and proofreading within a bold word');

  await select(corrected.length);
  await saveAs('md');
  const markdown = () => fs.readFileSync(destination('md'), 'utf8');
  const firstMd = markdown();
  for (const part of [
    '# First light',
    '**paper bag**',
    '*my father’s hand*',
    '> Take only',
    '## In the bag',
    '- A folded map',
    '- Two apples',
    '### Before dark',
    '1. Follow',
    '2. Wait',
  ])
    assert(firstMd.includes(part), part + ' missing from ' + firstMd);
  await selectPhrase(strong);
  await click('fmt:bold');
  await until('format-only dirty indicator', () => !!document.querySelector('.savePair .fileChanged'));
  assert.equal(await body(), corrected);
  assert.equal(markdown(), firstMd);
  await click('saveDraft');
  await until(
    'format-only file save',
    () => !document.querySelector('dialog[open]') && !document.querySelector('.savePair .fileChanged'),
  );
  assert(!markdown().includes('**paper bag**'));
  assert.deepEqual(calls, ['md']);
  await click('undo');
  await saved();
  assert.deepEqual(draft().formatting, formatting);
  assert.equal(draft().action, actionBeforeFormatting);
  const loaded = once(web, 'did-finish-load');
  web.reloadIgnoringCache();
  await loaded;
  await chooser();
  await click('pj-open:' + state().project);
  await until('reloaded unsaved formatting', () => !!document.querySelector('.savePair .fileChanged'));
  assert.equal(await body(), corrected);
  assert.deepEqual(draft().formatting, formatting);
  assert(
    await js(
      () =>
        document.querySelector('#draft strong, #draft b') &&
        document.querySelector('#draft em, #draft i') !== null,
    ),
  );
  await click('saveDraft');
  await until('save after reload', () => !document.querySelector('dialog[open]'));
  assert.equal(markdown(), firstMd);
  console.log('PASS format-only file changes, Markdown, in-place Save and formatting across reload');

  for (const ext of ['docx', 'pdf', 'txt']) await saveAs(ext);
  const docx = unzipSync(fs.readFileSync(destination('docx')));
  const xml = strFromU8(docx['word/document.xml']);
  for (const kind of ['Heading1', 'Heading2', 'Heading3', 'Quote', 'ListParagraph'])
    assert(xml.includes('<w:pStyle w:val="' + kind + '"'), kind);
  assert.equal(xml.match(/<w:numPr>/g)?.length, 5);
  const runs = xml.match(/<w:r>.*?<\/w:r>/g);
  assert(runs.some((r) => r.includes('<w:b/>') && r.includes(strong)));
  assert(runs.some((r) => r.includes('<w:i/>') && r.includes(italic)));
  assert(docx['word/numbering.xml']);
  const pdf = (await readDocument(destination('pdf'))).text.replace(/\s+/gu, ' ');
  for (const part of ['First light', strong, italic, 'In the bag', 'Before dark'])
    assert(pdf.includes(part), part + ' missing from ' + pdf);
  assert.match(pdf, /•\s*A folded map.*•\s*Two apples.*•\s*A key/);
  assert.match(pdf, /1\.\s*Follow the wall.*2\.\s*Wait for the boat/);
  assert.equal(fs.readFileSync(destination('txt'), 'utf8'), corrected);
  assert.deepEqual(calls, ['md', 'docx', 'pdf', 'txt']);
  console.log('PASS formatted DOCX and PDF plus unchanged TXT');
  await until(
    'save notification dismissal',
    () => !document.getElementById('notice').classList.contains('appear'),
  );
  await select(0);
  await shot('formatting', 1350, 900);
  await shot('formatting-small', 960, 620);
  console.log('PASS full and compact editor layouts');

  // A list continues on Return. A second Return on an empty item exits it.
  await select(corrected.length);
  await key('Enter');
  await saved();
  assert.equal(await body(), corrected + '\n');
  assert.deepEqual(draft().formatting.blocks.at(-1), { start: corrected.length + 1, kind: 'number' });
  await key('Enter');
  await saved();
  assert.equal(await body(), corrected + '\n');
  assert.deepEqual(draft().formatting.blocks, expected);
  await key('B', true);
  await web.insertText('Postscript');
  await saved();
  assert(marked('bold', 'Postscript'));
  assert.equal(await body(), corrected + '\nPostscript');
  console.log('PASS list continuation, empty-item exit and typing with a mark at the cursor');
}
