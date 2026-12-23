'use strict';
// Run with Electron from the repository root. Only native file dialogs are stubbed.
const { app, dialog } = require('electron');
const { once } = require('node:events');
const { setTimeout: wait } = require('node:timers/promises');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { zipSync, unzipSync, strFromU8, strToU8 } = require('fflate');
const { readDocument } = require('../lib/import.cjs');
const { renderDocument } = require('../lib/document-formats.cjs');

const profile = fs.mkdtempSync(path.resolve(process.env.TERN_TEST_PATH || '.', 'test-run-'));
const files = fs.mkdtempSync(profile + '-files-');
for (const key of ['userData', 'sessionData', 'crashDumps']) app.setPath(key, profile);
const state = () => JSON.parse(fs.readFileSync(path.join(profile, 'studio.json'), 'utf8'));
const draft = () => {
  const db = state();
  return db.drafts.find((d) => d.id === db.active);
};

const examples = [
  {
    name: 'The harbour keeper.docx',
    lines: [
      'Before the tide',
      'By six the mist had reached the windows. Nell rang the brass bell twice, once for each boat.',
      'Listen for the echo, her father used to say.',
      'In the logbook',
      'Two green lights off the headland',
      'A gull with a broken wing',
      'At daybreak',
      'Check the nets.',
      'Wake the harbour master.',
    ],
    bold: 'brass bell',
    italic: 'once for each boat',
    insert: 'hand',
  },
  {
    name: 'North of the jetty.md',
    lines: [
      'A late visitor',
      'The woman in the blue coat came in from the rain. Are you still open? she asked.',
      'I turned the sign over and put the kettle on.',
      'On the counter',
      'A damp copy of the Gazette',
      'An envelope marked urgent',
      'Tomorrow',
      'Post the letter.',
      'Call the ferry office.',
      'After closing',
      'The first message',
      'Thursday evening',
      'The letter was still there.',
    ],
    bold: 'blue coat',
    italic: 'Are you still open?',
    insert: 'over',
  },
];
const kinds = ['h1', 'p', 'quote', 'h2', 'bullet', 'bullet', 'h3', 'number', 'number', 'h4', 'h5', 'h6', 'p'];
function expected(example, edited = false) {
  const { bold, italic, insert } = example;
  const emphasis = edited ? bold.replace(' ', ' ' + insert) : bold;
  const lines = example.lines.map((line) => line.replace(bold, emphasis));
  const text = lines.join('\n');
  const blocks = lines.flatMap((line, i) =>
    kinds[i] === 'p' ? [] : [{ start: text.indexOf(line), kind: kinds[i] }],
  );
  function span(kind, phrase) {
    const start = text.indexOf(phrase);
    assert(start >= 0);
    return { start, end: start + phrase.length, kind };
  }
  const marks = [span('bold', emphasis), span('italic', italic)];
  if (edited) marks.push(span('underline', lines[2]));
  marks.push(span('underline', lines[4]));
  if (edited) marks.push(span('italic', lines[5]), span('strike', lines[7]));
  marks.push(span('strike', lines[8]));
  return { text, formatting: { blocks, marks } };
}
function check(actual, target) {
  assert.equal(actual.text, target.text);
  assert.deepEqual(actual.formatting, target.formatting);
}

let outputName;
const original = new Map();
const destination = (ext) => path.join(files, 'Edited ' + outputName + '.' + ext);
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [...original.keys()] });
dialog.showSaveDialog = async (_, options) => ({
  canceled: false,
  filePath: destination(options.filters[0].extensions[0]),
});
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
  async function until(label, check, ...args) {
    for (let i = 0; i < 350; i++) {
      if (await js(check, ...args)) return;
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
      await wait(80);
    }
  }
  async function shot(name) {
    await until('notice dismissal', () => !document.querySelector('#notice').classList.contains('appear'));
    await js(() => document.activeElement?.blur());
    await wait(420);
    assert(await js(() => document.body.scrollWidth <= innerWidth));
    const image = await web.capturePage();
    if (!image.isEmpty()) fs.writeFileSync(path.join(profile, name + '.png'), image.toPNG());
  }
  async function select(start, end = start) {
    await js(
      (a, b) => {
        const field = document.querySelector('#draft');
        field.focus();
        field.setSelectionRange(a, b);
      },
      start,
      end,
    );
    await wait(70);
  }
  const chooser = () => until('project chooser', () => !!document.querySelector('dialog[open].pj-chooser'));
  const saved = () =>
    until('draft autosave', () => document.querySelector('#saveStatus')?.innerText === 'Saved in Tern');
  const writing = async (target) => {
    await until('Write', () => document.querySelector('#draft')?.isContentEditable);
    assert.equal(await js(() => document.querySelector('#draft').value), target.text);
    assert.deepEqual(
      await js(() => [...document.querySelectorAll('#draft > [data-kind]')].map((el) => el.dataset.kind)),
      kinds.slice(0, target.text.split('\n').length),
    );
    assert.deepEqual(
      await js(() =>
        [...document.querySelectorAll('#draft strong,#draft em,#draft u,#draft s')].map(
          (el) => el.textContent,
        ),
      ),
      target.formatting.marks.map((m) => target.text.slice(m.start, m.end)),
    );
    check(draft(), target);
  };
  // Word from the local exporter and independently authored Markdown.
  const word = expected(examples[0]);
  original.set(path.join(files, examples[0].name), await renderDocument('docx', word.text, word.formatting));
  const { lines, bold, italic } = examples[1];
  const md = [
    '# ' + lines[0],
    lines[1].replace(bold, '**' + bold + '**').replace(italic, '_' + italic + '_'),
    '> ' + lines[2],
    '## ' + lines[3],
    '- <u>' + lines[4] + '</u>\n- ' + lines[5],
    '### ' + lines[6],
    '1. ' + lines[7] + '\n2. ~~' + lines[8] + '~~',
    '#### ' + lines[9],
    '##### ' + lines[10],
    '###### ' + lines[11],
    lines[12],
  ].join('\n\n');
  original.set(path.join(files, examples[1].name), Buffer.from(md.replaceAll('\n', '\r\n') + '\r\n'));
  for (const [file, bytes] of original) fs.writeFileSync(file, bytes);
  await chooser();
  await click('pj-new');
  await js(() => {
    document.getElementById('pj-name').value = 'Bell Island';
  });
  await click('pj-create', 'pj-attach');
  await until('both attachments', () => document.querySelectorAll('[data-a^="pj-file:"]').length === 2);
  assert.equal(state().drafts.length, 0);
  assert.equal(state().projects[0].files.length, 2);
  assert(state().voices.every((v) => !v.samples.length));
  assert(!JSON.stringify(state()).includes(files));

  for (const source of examples) {
    outputName = path.parse(source.name).name;
    const file = state().projects[0].files.find(
      (f) => f.type === path.extname(source.name).slice(1).toUpperCase(),
    );
    const before = expected(source),
      after = expected(source, true);
    const open = 'pj-file:' + file.id,
      write = 'pj-write:' + file.id;
    check(file, before);
    await click(open);
    assert(
      await js(
        (b, i, lines) => {
          const preview = document.querySelector('dialog[open] .pj-body');
          const shows = (sel, t) => [...preview.querySelectorAll(sel)].some((el) => el.textContent === t);
          return shows('strong,b', b) && shows('em,i', i) && shows('u', lines[4]) && shows('s', lines[8]);
        },
        source.bold,
        source.italic,
        source.lines,
      ),
    );
    if (file.type === 'DOCX') await shot('import-preview');
    else {
      win.setContentSize(960, 650);
      await shot('import-compact');
    }
    await click(write);
    await writing(before);
    const id = draft().id;
    const attached = () => state().projects[0].files.find((item) => item.id === file.id);
    assert.equal(attached().draftId, id);
    assert.equal(draft().reference, '');
    if (file.type === 'DOCX') await shot('import-write');
    else {
      await shot('import-write-compact');
      win.setContentSize(1350, 900);
    }
    await click('sources');
    await until('model context', () => document.querySelectorAll('.promptPart pre').length === 2);
    const message = await js(() => document.querySelectorAll('.promptPart pre')[1].textContent);
    const request = JSON.parse(message.split('\n')[0]);
    assert.equal(request.draftEnding, before.text);
    assert(!request.referenceFacts && !request.styleExamples);
    assert(!message.includes(examples.find((other) => other !== source).lines[0]));
    await click('close');
    await select(before.text.indexOf(source.bold) + source.bold.indexOf(' ') + 1);
    await web.insertText(source.insert);
    await saved();
    for (const [index, style] of [
      [2, 'underline'],
      [5, 'italic'],
      [7, 'strike'],
    ]) {
      const line = source.lines[index],
        start = after.text.indexOf(line);
      await select(start, start + line.length);
      await click('fmt:' + style);
    }
    await saved();
    await writing(after);
    const count = state().drafts.length;
    const loaded = once(web, 'did-finish-load');
    web.reloadIgnoringCache();
    await loaded;
    await chooser();
    await click('pj-open:' + state().project);
    await writing(after);
    await click('pj-project', open);
    if (file.type === 'DOCX') await shot('import-reopen');
    await click(write);
    await writing(after);
    assert.equal(draft().id, id);
    assert.equal(state().drafts.length, count);
    console.log('PASS', file.type, 'preview, formatted typing, styling, reload and opening the same draft');

    for (const ext of ['docx', 'md', 'pdf', 'txt']) {
      await click('saveAs', 'saveFormat:' + ext);
      await until('save ' + ext, () => !document.querySelector('dialog[open]'));
      const copy = await readDocument(destination(ext), { project: true });
      if (ext === 'pdf') {
        assert.match(copy.text, /•[\s\S]*•[\s\S]*1\.[\s\S]*2\./u);
        const words = copy.text
          .replace(/\s+/gu, ' ')
          .replace(/(?:•|[12]\.)\s*/gu, '')
          .trim();
        assert.equal(words, after.text.replaceAll('\n', ' '));
      } else if (ext === 'txt') assert.equal(copy.text, after.text);
      else check(copy, after);
    }
    await click('pj-project', open, 'pj-copy:' + file.id);
    await writing(before);
    assert.notEqual(draft().id, id);
    assert.equal(state().drafts.length, count + 1);
    await click('reference', 'pj-reference');
    assert.equal(
      await js((id) => {
        const pick = document.querySelector('.pj-picker select');
        pick.value = id;
        pick.dispatchEvent(new Event('change', { bubbles: true }));
        const notes = document.getElementById('pj-text');
        notes.setSelectionRange(0, notes.value.length);
        return notes.value;
      }, file.id),
      before.text,
    );
    await click('pj-insert', 'saveReference');
    assert.equal(draft().reference, before.text);
    await click('pj-project', open, write);
    await writing(after);
    assert.equal(draft().id, id);
    assert.equal(draft().reference, '');
    check(attached(), before);
    assert.equal(attached().draftId, id);
    // Both ways of deleting a draft must detach its link while leaving
    // the original available for another edit.
    if (file.type === 'DOCX') await click('options', 'delete', 'confirmDelete', 'pj-project');
    else await click('pj-project', 'pj-edit-draft:' + id, 'pj-remove-draft:' + id, 'pj-drop-draft:' + id);
    assert.equal(attached().draftId, undefined);
    assert(!state().drafts.some((d) => d.id === id));
    await click(open, write);
    await writing(before);
    assert.equal(attached().draftId, draft().id);
    assert.notEqual(draft().id, id);
    for (const [file, bytes] of original) assert.deepEqual(fs.readFileSync(file), bytes);
    await click('pj-project');
    console.log(
      'PASS',
      file.type,
      'all four saved formats, independent original, plain references, unlink on deletion and intact sources',
    );
  }

  // Supply Word units directly so matching mistakes in the reader and
  // exporter cannot conceal a broken conversion to the editor's CSS.
  const text = 'The lantern burned all night.';
  const edited = 'The brass lantern burned all night.';
  const parts = unzipSync(await renderDocument('docx', text));
  const body = 'word/document.xml';
  const para =
    '<w:pPr><w:spacing w:line="360" w:lineRule="auto" w:after="120"/>' +
    '<w:ind w:firstLine="360"/><w:jc w:val="center"/></w:pPr>';
  const run =
    '<w:rPr><w:rFonts w:ascii="Georgia" w:hAnsi="Georgia"/><w:color w:val="223344"/><w:sz w:val="28"/></w:rPr>';
  parts[body] = strToU8(strFromU8(parts[body]).replace('<w:p><w:r>', '<w:p>' + para + '<w:r>' + run));
  const typography = zipSync(parts);
  outputName = 'The lantern';
  const file = path.join(files, outputName + '.docx');
  fs.writeFileSync(file, typography);
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
  await click('pj-attach');
  await until('custom typography', () => document.querySelectorAll('[data-a^="pj-file:"]').length === 3);
  const input = state().projects[0].files.find((item) => item.title === outputName);
  const styled = (value) => ({
    text: value,
    formatting: {
      blocks: [{ kind: 'p', start: 0, layout: { align: 'center', firstLine: 360, line: 360, after: 120 } }],
      marks: [
        { kind: 'type', start: 0, end: value.length, type: { font: 'Georgia', size: 28, color: '223344' } },
      ],
    },
  });
  const appearance = async (selector) => {
    const style = await js((query) => {
      const p = document.querySelector(query + ' > p');
      const span = p.querySelector('span');
      const block = getComputedStyle(p),
        run = getComputedStyle(span);
      return {
        family: run.fontFamily,
        size: parseFloat(run.fontSize),
        color: run.color,
        align: block.textAlign,
        indent: block.textIndent,
        after: block.marginBottom,
        spacing: parseFloat(block.lineHeight) / parseFloat(block.fontSize),
      };
    }, selector);
    assert.match(style.family, /Georgia/);
    assert(Math.abs(style.size - (14 * 4) / 3) < 0.02);
    assert.equal(style.color, 'rgb(34, 51, 68)');
    assert.equal(style.align, 'center');
    assert.equal(style.indent, '24px');
    assert.equal(style.after, '8px');
    assert(Math.abs(style.spacing - 1.5) < 0.01);
  };
  check(input, styled(text));
  await click('pj-file:' + input.id);
  await appearance('.pj-body');
  await click('pj-write:' + input.id);
  await appearance('#draft');
  await select(text.indexOf('lantern'));
  await web.insertText('brass ');
  await saved();
  check(draft(), styled(edited));
  await appearance('#draft');
  await click('saveAs', 'saveFormat:docx');
  await until('formatted Word save', () => !document.querySelector('dialog[open]'));
  check(await readDocument(destination('docx'), { project: true }), styled(edited));
  await select(0, edited.length);
  await click('fmt:clear');
  await saved();
  assert.equal(draft().text, edited);
  assert(!draft().formatting);
  assert(
    await js(
      () =>
        !document.querySelector('#draft span') &&
        getComputedStyle(document.querySelector('#draft p')).textAlign !== 'center',
    ),
  );
  await click('undo');
  check(draft(), styled(edited));
  await appearance('#draft');
  assert.deepEqual(fs.readFileSync(file), Buffer.from(typography));
  console.log('PASS Word font, size, colour, alignment, indent, spacing, editing, export, clear and undo');

  // Simulate a 2.8 project. The Word source is absent, but Markdown can
  // be parsed without changing the saved attachment or another draft.
  await saved();
  const old = state();
  const legacy = '# Old chapter\n\n**Storm** light.\n\n<img src="https://invalid.invalid/pixel">';
  old.projects[0].files.push(
    { id: 'old-word', title: 'Earlier chapter', type: 'DOCX', text: 'Storm light.' },
    { id: 'old-md', title: 'Old chapter', type: 'MD', text: legacy },
  );
  fs.writeFileSync(path.join(profile, 'studio.json'), JSON.stringify(old));
  const reload = once(web, 'did-finish-load');
  web.reloadIgnoringCache();
  await reload;
  await chooser();
  await click('pj-project', 'pj-file:old-word');
  assert.match(await js(() => document.querySelector('.pj-warning').textContent), /Attach the original/);
  await click('close', 'pj-file:old-md');
  await until('legacy preview', () => !!document.querySelector('.pj-body strong'));
  assert(await js(() => !!document.querySelector('.pj-warning') && !document.querySelector('.pj-body img')));
  await click('pj-write:old-md');
  await saved();
  assert.equal(await js(() => document.querySelector('#draft strong')?.textContent), 'Storm');
  assert(!(await js(() => !!document.querySelector('#draft img'))));
  assert.equal(state().projects[0].files.find((f) => f.id === 'old-md').text, legacy);
  console.log('PASS legacy Word guidance, Markdown recovery, inert markup, original source retained');
}
