'use strict';
// Exercise the real Electron renderer, worker threads, store, import and save.
// Only native file dialogs are replaced. All inputs are synthetic.
const { app, dialog } = require('electron');
const { once } = require('node:events');
const { setTimeout: wait } = require('node:timers/promises');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { unzipSync, strFromU8 } = require('fflate');
const { makeWord, body, note, level } = require('./word-fixture.cjs');
const { readWord } = require('../lib/import-word.cjs');

const profile = fs.mkdtempSync(path.resolve(process.env.TERN_TEST_PATH || '.', 'test-run-'));
const files = fs.mkdtempSync(profile + '-files-');
const source = path.join(files, 'The first ferry.docx');
const untouched = path.join(files, 'Untouched.docx');
const edited = path.join(files, 'Edited.docx');
const resized = path.join(files, 'Resized.docx');
const original = makeWord();
const originalParts = unzipSync(original);
const revisedNote = 'The pilot measures the tide at East & West Piers.';
const savedState = () => JSON.parse(fs.readFileSync(path.join(profile, 'studio.json'), 'utf8'));
const draft = () => {
  const db = savedState();
  return db.drafts.find((d) => d.id === db.active);
};

function verifyPackage(file, expected, footnote) {
  const bytes = fs.readFileSync(file);
  const parts = unzipSync(bytes);
  const main = 'word/document.xml',
    notes = 'word/footnotes.xml';
  assert.deepEqual(Object.keys(parts).sort(), Object.keys(originalParts).sort());
  for (const name of Object.keys(parts)) {
    if (name !== notes && (name !== main || expected === body))
      assert.deepEqual(parts[name], originalParts[name], name);
  }
  // Inspect the archive directly before relying on Tern's own importer.
  const xml = strFromU8(parts[main]),
    sourceXML = strFromU8(originalParts[main]);
  for (const re of [
    /<w:drawing>.*?<\/w:drawing>/gs,
    /<w:sectPr>.*?<\/w:sectPr>/gs,
    /<w:tblPr>.*?<\/w:tblPr>/gs,
    /<w:tcPr>.*?<\/w:tcPr>/gs,
    /<w:numPr>.*?<\/w:numPr>/gs,
    /<w:hyperlink .*?<\/w:hyperlink>/gs,
    /<w:rStyle .*?\/>/g,
    /<w:footnoteReference .*?\/>/g,
  ]) {
    const before = sourceXML.match(re);
    assert(before);
    assert.deepEqual(xml.match(re), before, re.toString());
  }
  const noteXML = strFromU8(parts[notes]);
  assert.match(noteXML, /<w:footnoteRef\/>/);
  assert.match(noteXML, /<w:continuationSeparator\/>/);
  assert.match(noteXML, /East &amp; West Piers/);
  const reopened = readWord(bytes, { preserve: true });
  assert.equal(reopened.text, expected);
  assert.equal(reopened.word.notes['7'], footnote);
  assert.deepEqual(
    reopened.word.rows.filter((r) => r.list).map((r) => r.list.level),
    level,
  );
  assert.equal(reopened.word.rows.filter((r) => r.cell).length, 9);
  assert.equal(reopened.word.objects.find((o) => o.kind === 'footnote').at, expected.indexOf('tide') + 4);
}

fs.writeFileSync(source, original);
for (const key of ['userData', 'sessionData', 'crashDumps']) app.setPath(key, profile);
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [source] });
let saves = 0;
dialog.showSaveDialog = async (_, options) => {
  assert.deepEqual(options.filters[0].extensions, ['docx']);
  return { canceled: false, filePath: [untouched, edited, resized][saves++] };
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
    } catch (e) {
      console.error(e, await web.executeJavaScript('document.body.innerText.slice(0,1200)'));
      app.exit(1);
    }
  });
});

async function test(win) {
  console.log('Temporary library', profile);
  win.setContentSize(1400, 1020);
  win.focus();
  const web = win.webContents;
  const js = (fn, ...args) => web.executeJavaScript('(' + fn + ')(...' + JSON.stringify(args) + ')');
  async function until(label, expr, ...args) {
    for (let i = 0; i < 300; i++) {
      if (await js(expr, ...args)) return;
      if (
        await js(
          () =>
            document.querySelector('#modalHeading')?.innerText === 'Something needs attention' ||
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
          const el = [...scope.querySelectorAll('[data-a]')].find(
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
  async function shot(name) {
    await until('notice dismissal', () => !document.querySelector('#notice').classList.contains('appear'));
    await js(() => document.activeElement?.blur());
    await wait(320);
    assert(await js(() => document.body.scrollWidth <= innerWidth));
    const image = await web.capturePage();
    if (!image.isEmpty()) fs.writeFileSync(path.join(profile, name + '.png'), image.toPNG());
  }
  const chooser = () => until('project chooser', () => !!document.querySelector('dialog[open].pj-chooser'));
  const saved = () =>
    until('local save', () => document.querySelector('#saveStatus')?.innerText === 'Saved in Tern');
  const idle = () => until('file save', () => !document.querySelector('dialog[open]'));
  async function verifyView(root) {
    await until(
      'embedded picture',
      (sel) => {
        const img = document.querySelector(sel)?.querySelector('.word-image img,img.word-image');
        return img?.complete && img.naturalWidth === 1120 && img.getBoundingClientRect().width > 0;
      },
      root,
    );
    const result = await js((sel) => {
      const page = document.querySelector(sel);
      return {
        cells: page.querySelectorAll('.word-cell').length,
        level: [...page.querySelectorAll('.word-list')].map((e) => Number(e.dataset.level)),
        refs: page.querySelectorAll('.word-note-ref').length,
        title: page.querySelector('h1')?.innerText,
        vessel: page.querySelector('em')?.textContent,
      };
    }, root);
    assert.deepEqual(result, { cells: 9, level, refs: 1, title: 'Across the narrows', vessel: 'ferry' });
  }
  await chooser();
  await click('pj-new');
  await js(() => {
    document.getElementById('pj-name').value = 'Field journal';
  });
  await click('pj-create', 'pj-attach');
  await until('attachment', () => !!document.querySelector('[data-a^="pj-file:"]'));
  const file = savedState().projects[0].files[0];
  assert.equal(file.text, body);
  assert.equal(file.word.notes['7'], note);
  assert(!JSON.stringify(file).includes('base64,'));
  assert(!JSON.stringify(savedState()).includes(files));
  const open = 'pj-file:' + file.id,
    write = 'pj-write:' + file.id;
  await click(open);
  await verifyView('.pj-body');
  await shot('word-preview');
  await click(write);
  await verifyView('#draft');
  await shot('word-write');
  const id = draft().id;
  assert.equal(draft().text, body);
  await click('sources');
  await until('model context', () => document.querySelectorAll('.promptPart pre').length === 2);
  const prompt = await js(() => document.querySelectorAll('.promptPart pre')[1].textContent);
  assert.equal(JSON.parse(prompt.split('\n')[0]).draftEnding, body);
  for (const hidden of [
    note,
    'Private galley proof',
    'Voyages of the Sea Bell',
    'inlet.png',
    'base64,',
    '<w:',
  ])
    assert(!prompt.includes(hidden));
  await click('close', 'saveAs', 'saveFormat:docx');
  await idle();
  assert.deepEqual(fs.readFileSync(untouched), original);
  console.log('PASS preview, Write, plain model context, byte-identical untouched Word save');

  await js(() => document.querySelector('#draft .word-note-ref').click());
  await until('footnote editor', () => !!document.querySelector('#word-note-body'));
  assert.equal(await js(() => document.querySelector('#word-note-body').value), note);
  await shot('word-footnote');
  await js((value) => {
    const field = document.querySelector('#word-note-body');
    field.value = value;
    field.dispatchEvent(new Event('input', { bubbles: true }));
  }, revisedNote);
  await click('word-note-save');
  await saved();
  assert.equal(draft().word.notes['7'], revisedNote);
  assert.equal(draft().text, body);
  await until('footnote-only file change', () => !!document.querySelector('.savePair .fileChanged'));
  await click('undo');
  assert.equal(draft().word.notes['7'], note);
  await click('redo');
  assert.equal(draft().word.notes['7'], revisedNote);
  await click('saveAs', 'saveFormat:docx');
  await idle();
  verifyPackage(edited, body, revisedNote);
  console.log('PASS footnote-only dirty flag, undo, redo, note edit and preserved main XML');

  let working = body;
  async function replace(find, replacement) {
    const from = working.indexOf(find);
    assert(from !== -1);
    await js(
      (a, b) => {
        const el = document.querySelector('#draft');
        el.focus();
        el.setSelectionRange(a, b);
      },
      from,
      from + find.length,
    );
    await wait(80);
    await web.insertText(replacement);
    working = working.replace(find, replacement);
    await saved();
    assert.equal(draft().text, working);
  }
  await replace('at dawn', 'before sunrise');
  await replace('07:35', '07:42');
  for (const [shiftKey, value] of [
    [true, '07:10'],
    [false, '07:42'],
  ]) {
    const selection = await js((shiftKey) => {
      const el = document.querySelector('#draft');
      el.dispatchEvent(
        new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Tab', shiftKey }),
      );
      return el.value.slice(el.selectionStart, el.selectionEnd);
    }, shiftKey);
    assert.equal(selection, value);
  }
  await replace('Check the wind', 'Check the wind and swell');
  await verifyView('#draft');
  assert.equal(draft().word.objects.find((o) => o.kind === 'footnote').at, working.indexOf('tide') + 4);
  assert.equal(savedState().projects[0].files[0].word.notes['7'], note);
  assert.equal(savedState().projects[0].files[0].text, body);
  assert.deepEqual(fs.readFileSync(source), original);
  // A local snapshot must outlive a moved source and an editor reload.
  const moved = path.join(files, 'Source moved.docx');
  fs.renameSync(source, moved);
  const loaded = once(web, 'did-finish-load');
  web.reloadIgnoringCache();
  await loaded;
  await chooser();
  await click('pj-open:' + savedState().project);
  await verifyView('#draft');
  assert.equal(draft().id, id);
  assert.equal(draft().text, working);
  assert.equal(draft().word.notes['7'], revisedNote);
  await click('pj-project', open, write);
  await verifyView('#draft');
  assert.equal(draft().id, id);
  await shot('word-edited');
  await click('saveDraft');
  await idle();
  verifyPackage(edited, working, revisedNote);
  assert.equal(saves, 2);
  assert.deepEqual(fs.readFileSync(moved), original);
  console.log(
    'PASS shifted anchors, body, cell, nested item, moved original, reload, Save, intact styles, media and archive parts',
  );

  // Change the destination under Tern and ensure a repeat Save cannot
  // overwrite it. Keep the approved output separately for inspection.
  fs.copyFileSync(edited, path.join(files, 'The first ferry - revised.docx'));
  fs.writeFileSync(edited, original);
  await click('saveDraft');
  await until('outside change', () => !!document.querySelector('.fileConflict'));
  await click('close');
  assert.deepEqual(fs.readFileSync(edited), original);
  console.log('PASS outside edit protected');

  // The draft must retain the private original independently of the attachment.
  await click(
    'pj-project',
    'pj-edit-file:' + file.id,
    'pj-remove-file:' + file.id,
    'pj-drop-file:' + file.id,
  );
  assert.equal(savedState().projects[0].files.length, 0);
  const stored = path.join(profile, 'Word originals', file.word.source + '.docx');
  assert.deepEqual(fs.readFileSync(stored), original);
  const restarted = once(web, 'did-finish-load');
  web.reloadIgnoringCache();
  await restarted;
  await chooser();
  await click('pj-open:' + savedState().project);
  await verifyView('#draft');
  assert.equal(draft().text, working);
  await click('word-image:0');
  await until('resize preview', () => document.querySelector('.word-photo img')?.naturalWidth === 1120);
  await shot('word-resize');
  await js(() => {
    document.querySelector('#word-width').value = '420';
  });
  await click('word-image-save:0');
  await saved();
  assert.equal(draft().word.objects[0].width, 420);
  assert.equal(draft().word.objects[0].height, 93);
  await click('saveAs', 'saveFormat:docx');
  await idle();
  const bytes = fs.readFileSync(resized);
  const parts = unzipSync(bytes);
  assert.deepEqual(parts['word/media/inlet.png'], originalParts['word/media/inlet.png']);
  const xml = strFromU8(parts['word/document.xml']);
  assert.match(xml, /<wp:extent cx="4000500" cy="885825"/);
  assert.match(xml, /<a:ext cx="4000500" cy="885825"/);
  const reopened = readWord(bytes, { preserve: true });
  assert.equal(reopened.text, working);
  assert.equal(reopened.word.notes['7'], revisedNote);
  assert.equal(reopened.word.objects[0].width, 420);
  assert.equal(reopened.word.objects[0].height, 93);
  await click('pj-project', 'pj-edit-draft:' + id, 'pj-remove-draft:' + id, 'pj-drop-draft:' + id);
  assert(!fs.existsSync(stored));
  assert.deepEqual(fs.readFileSync(moved), original);
  console.log(
    'PASS private source retained after detaching, image resized at full resolution, snapshot pruned on final draft deletion',
  );
}
