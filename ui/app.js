'use strict';
const $ = (q) => document.querySelector(q),
  root = $('#root'),
  dlg = $('#dialog');
const ico = (k, n = 18) =>
  '<svg aria-hidden="true" width="' +
  n +
  '" height="' +
  n +
  '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">' +
  (icons[k] || '') +
  '</svg>';
const esc = (s) =>
  String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
const btn = (a, t = '', icon = '', cls = '', attr = '') =>
  '<button type="button" class="' +
  cls +
  '" data-a="' +
  a +
  '" ' +
  attr +
  '>' +
  (icon ? ico(icon) : '') +
  t +
  '</button>';
const ib = (a, t, ic) => btn(a, '', ic, 'ib', 'aria-label="' + esc(t) + '" title="' + esc(t) + '"');
icons.Moon = '<path d="M20.7 14.3A9 9 0 0 1 9.7 3.2a9 9 0 1 0 11 11.1Z"/>';
const brand =
  '<div class="brand"><svg aria-hidden="true" width="44" height="37" viewBox="0 0 62 49"><path fill="#124f49" d="M1 3Q22 4 34 21Q47 11 61 12Q48 16 40 28Q35 36 23 35L8 46L15 34L2 36L20 26Q14 13 1 3"/><path fill="#fbfaf5" d="M12 9L34 28L24 25Z"/><path fill="#da653c" d="M43 23l14 1-17 4z"/></svg>Tern</div>';
const example = [
  [
    'The first crossing',
    'Personal essay',
    'The rope hit the deck before I saw the boat. Everyone in the queue took a small, hopeful step forward.\n\nIt was a Tuesday. The man ahead of me had a birthday cake on his lap and one of the candles was already leaning.',
  ],
  [
    'A window left open',
    'Field notes',
    'I liked the kitchen best at six, when the sun found the chipped tile behind the sink. For about ten minutes it looked like a little square of butter.\n\nThen it was a kitchen again.',
  ],
  [
    'Two cups of tea',
    'Personal essay',
    'My father laid the spoons side by side, handles pointing south. He poured us both a cup. Neither of us reached for the milk.',
  ],
  [
    'The handover',
    'Team note',
    'The keys are with Jo. If you’re in first, give the front door an extra pull. The latch sticks in the rain.',
  ],
  [
    'Friday update',
    'Project update',
    'The proofs came back clean. One last look at the map, please, then we can send it to print on Friday.',
  ],
  ['Studio move', 'Email', 'We’re moving upstairs on Thursday. Bring your mug. I’ll take care of the boxes.'],
];
const prompts = [
  'A person returns to the island where they grew up. They take the last ferry home.',
  'The print proofs are ready. Ask the team to check the map by noon on Friday.',
];
const poster = '<img class="art" alt="Terns above a coastal lighthouse" src="art.svg">';
const api = window.tern;
const uid = () => crypto.randomUUID();
const tag = (t) => '<span class="tag">' + t + '</span>';
const muted = (t) => '<p class="muted">' + t + '</p>';
const words = (s) => (s.trim() ? s.trim().split(/\s+/).length : 0);
const format = (n) => n.toLocaleString('en');
const busyLabel = '<div class="working"><i></i><span id="stage" role="status">Getting ready…</span></div>';
const primary = (a, t, off = false) => btn(a, t + ico('ArrowRight'), '', 'primary', off ? 'disabled' : '');
const byId = (list, id) => list.find((x) => x.id === id);
const nextVoice = (name) => ({ id: uid(), name, samples: [], notes: [], unconfigured: true });
function fresh() {
  const voices = [nextVoice('Creative'), nextVoice('Work')];
  return {
    schema: 1,
    started: false,
    voices,
    voice: voices[0].id,
    drafts: [],
    active: null,
    projects: [],
    project: null,
  };
}
let db,
  device,
  model,
  page = 'welcome',
  busy = '',
  saveTimer,
  dirty = false,
  noticeTimer;
let preview = {},
  choice = 1,
  brief = '',
  selection = [0, 0],
  retryMessage = '';
const instructionSets = () => db.voices.filter((p) => !p.trainingOnly);
const isTraining = () => page === 'training' || page === 'trainingFiles';
const v = () =>
  (isTraining() && byId(db.voices, db.trainingSource)) ||
  byId(instructionSets(), db.voice) ||
  instructionSets()[0];
const doc = () => byId(db.drafts, db.active);
const sampleData = () => (page === 'flow' ? work() : v());
const active = () => sampleData().samples.filter((x) => x.enabled);
const examplesFor = (p) => (p?.examples === false ? [] : p?.samples || []);
const hasVoice = (p) => Boolean(p && !p.trainingOnly && (!p.unconfigured || p.manualInstructions));
const defaultModel = () => db.modelId || device.models.find((x) => x.available)?.id || 'qwen4';
const totalChars = () =>
  db.voices.reduce((n, x) => n + x.samples.reduce((m, s) => m + s.text.length, 0), 0) +
  db.drafts.reduce((n, x) => n + x.text.length, 0) +
  db.projects.reduce((n, p) => n + p.files.reduce((m, f) => m + f.text.length, 0), 0);
function save() {
  clearTimeout(saveTimer);
  if (!dirty) return true;
  let error;
  try {
    // A selection temporarily offers Rewrite. Formatting it should not
    // change the writing action that opens on the next launch.
    const activeDraft = page === 'editor' && ed.priorAction && doc();
    const state =
      activeDraft?.action === 'rewrite'
        ? { ...db, drafts: db.drafts.map((d) => (d === activeDraft ? { ...d, action: ed.priorAction } : d)) }
        : db;
    error = api.save(state);
    if (!error) delete db.eraseBackup;
  } catch {
    error = 'Tern could not reach local storage.';
  }
  dirty = !!error;
  $('#saveError').hidden = !error;
  $('#saveError').textContent = error ? 'Changes unsaved. ' + error : '';
  if ($('#saveStatus')) $('#saveStatus').textContent = error ? 'Unsaved' : 'Saved in Tern';
  return !error;
}
function changed(now = true) {
  if (page === 'editor' && projects.current()) projects.current().updated = Date.now();
  dirty = true;
  if (now) save();
  else {
    if ($('#saveStatus')) $('#saveStatus').textContent = 'Saving…';
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, 550);
  }
}
window.addEventListener('beforeunload', (event) => {
  if (!flushFile() || !save() || ed.composing?.body.trim() || draftTools.saving()) {
    event.preventDefault();
    event.returnValue = false;
  }
});
function say(t) {
  clearTimeout(noticeTimer);
  $('#notice').textContent = t;
  $('#notice').classList.add('appear');
  noticeTimer = setTimeout(() => $('#notice').classList.remove('appear'), 4200);
}
function modal(title, body) {
  dlg.className = '';
  dlg.innerHTML =
    '<div class="hrow"><h2 id="modalHeading">' +
    esc(title) +
    '</h2>' +
    ib('close', 'Close', 'X') +
    '</div>' +
    body;
  if (!dlg.open) dlg.showModal();
  dlg.scrollTop = 0;
}
function fail(error) {
  if (error.message === 'Writing stopped. Your draft is unchanged.') return say(error.message);
  modal(
    'Something needs attention',
    muted(esc(error.message || 'Try again.')) + btn('close', 'Back to Tern', '', 'primary full'),
  );
}
function close() {
  if (dlg.open) {
    appUpdates.cancel();
    draftTools.dismiss();
    dlg.close();
  }
  dlg.className = '';
  dlg.replaceChildren();
}
function go(target) {
  close();
  save();
  $('#notice').classList.remove('appear');
  leaveEditor();
  resetManualSignal();
  page = target;
  selection = [0, 0];
  render();
  if ($('.sheetScroll')) $('.sheetScroll').scrollTop = 0;
  window.scrollTo(0, 0);
}
function render() {
  if (device?.models)
    model = modelStatus(
      page === 'flow'
        ? work().modelId
        : page === 'models'
          ? modelChoice.id
          : page === 'editor'
            ? doc()?.modelId || defaultModel()
            : page === 'settings'
              ? defaultModel()
              : v().modelId || defaultModel(),
    );
  const oldScroll = $('.sheetScroll')?.scrollTop || 0;
  if (page === 'editor' && doc()?.voice) readFiles(doc().voice);
  manuscript.destroy();
  root.innerHTML = {
    instructions,
    training: voiceTraining.view,
    trainingFiles,
    project: projects.view,
    models: modelPage,
    welcome,
    flow,
    compare,
    editor,
    library,
    voices,
    settings,
  }[page]();
  if ($('#draft')) mountEditor(oldScroll);
  if (page === 'instructions') mountFile();
  if (page === 'flow') mountFlow();
  if (busy === 'training') {
    root
      .querySelectorAll('button:not([data-a="ft-pause"]):not([data-a="ft-stop"]), select, input, textarea')
      .forEach((el) => {
        el.disabled = true;
      });
  } else if (busy)
    root
      .querySelectorAll('button:not([data-a="stop"]):not([data-a="pauseReading"]),select,input,textarea')
      .forEach((el) => {
        el.disabled = true;
      });
}
const lock = () => '<span class="safety">' + ico('LockKeyhole', 15) + 'On this Mac only</span>';
function welcome() {
  return (
    '<div class="splash"><section><div class="hrow">' +
    brand +
    btn('privacy', 'How privacy works', 'LockKeyhole', 'flow') +
    '</div><div class="hero"><div class="overline"><span></span> PRIVATE WRITING STUDIO</div><h1>Your words.<br><em>Your voice.</em></h1>' +
    '<p>Start with the craft of writing. Add your own work to shape a personal voice, then guide each draft and review the edits.</p><div class="start">' +
    btn('pj-new', 'Create project' + ico('ArrowRight'), '', 'primary big') +
    btn(
      v().setup ? 'resumeSetup' : 'begin',
      v().setup ? 'Resume setup' : 'Set up my Mac',
      'HardDrive',
      'outline big',
    ) +
    btn('demo', 'Try sample writing', 'Feather', 'outline big') +
    '</div><div class="safety">' +
    ico('LockKeyhole', 16) +
    'Your writing stays on this Mac.</div></div><div class="subfoot">' +
    '<span class="demo"><i></i> Tern 3.1</span><span>' +
    (model.available ? 'Writing model included' : 'One model download or local file') +
    '</span></div></section><div class="poster">' +
    poster +
    '</div></div>'
  );
}
function frame(n, title, desc, body, footer) {
  return (
    '<header>' +
    brand +
    '<div class="flex">' +
    lock() +
    btn('editor', 'Workspace', 'ArrowLeft', 'flow') +
    '</div></header>' +
    '<div class="wizard w3"><h1>' +
    title +
    '</h1><p class="intro">' +
    desc +
    '</p>' +
    body +
    '<div class="foots">' +
    footer +
    '</div></div>'
  );
}
const backBtn = (key, t = 'Back') => btn(key, t, 'ArrowLeft', 'quiet');
function modelCard() {
  return (
    '<div class="card model"><div class="flex"><span class="stamp">' +
    ico('HardDrive', 27) +
    '</span><div><h3>' +
    esc(model.name) +
    '</h3>' +
    muted(
      sizeLabel(model) +
        ' · ' +
        (model.ready
          ? 'Checked & ready'
          : model.bundled
            ? 'Included with Tern'
            : model.available
              ? 'On this Mac'
              : 'Local writing model'),
    ) +
    '</div></div>' +
    (model.ready ? ico('CircleCheck', 24) : btn('aboutmodel', 'Details', 'Info', 'quiet small')) +
    '</div>'
  );
}
const row = (icon, title, description) =>
  '<div class="rowico">' + ico(icon, 22) + '<div><b>' + title + '</b>' + muted(description) + '</div></div>';
function modes() {
  const pick =
    instructionSets().length <= 3
      ? '<div class="segments">' +
        instructionSets()
          .map((p) =>
            btn(
              'mode:' + p.id,
              esc(p.name),
              '',
              p === v() ? 'sel' : '',
              'aria-pressed="' + (p === v()) + '"',
            ),
          )
          .join('') +
        '</div>'
      : '<select aria-label="Voice" id="mode">' +
        instructionSets()
          .map(
            (x) =>
              '<option value="' +
              x.id +
              '" ' +
              (x === v() ? 'selected' : '') +
              '>' +
              esc(x.name) +
              '</option>',
          )
          .join('') +
        '</select>';
  return (
    '<div class="flex switch">' +
    pick +
    (page === 'voices' ? '' : ib('addVoice', 'Create a set', 'Plus')) +
    '</div>'
  );
}
function samplePanel() {
  const list = sampleData()
    .samples.map(
      (s) =>
        '<div class="sampleRow"><input aria-label="Include ' +
        esc(s.title) +
        '" type="checkbox" data-use="' +
        s.id +
        '" ' +
        (s.enabled ? 'checked' : '') +
        '>' +
        btn(
          'inspect:' + s.id,
          '<span><b>' +
            esc(s.title) +
            '</b><small>' +
            esc(s.type) +
            ' · ' +
            format(words(s.text)) +
            ' words</small></span>',
          '',
          'doclink',
        ) +
        ib('inspect:' + s.id, 'Read ' + s.title, 'Eye') +
        ib('remove:' + s.id, 'Remove ' + s.title, 'Trash2') +
        '</div>',
    )
    .join('');
  return (
    '<div class="hrow bar">' +
    (page === 'flow' || page === 'trainingFiles' ? flowVoice() : modes()) +
    '<div class="flex">' +
    btn('paste', 'Paste text', 'ClipboardPaste', 'outline small') +
    btn('import', 'Add files', 'Plus', 'outline small') +
    '</div></div>' +
    '<div class="paper files">' +
    (busy
      ? '<div class="empty">' + busyLabel + '</div>'
      : list ||
        '<div class="empty"><div class="stamp">' +
          ico('Files', 27) +
          '</div><h3>Start with a piece you like</h3>' +
          muted('Add Word (.docx), text PDFs, Markdown or plain text. Choose files up to 20 MB each.') +
          btn('import', 'Choose documents', 'FolderOpen', 'primary') +
          '</div>') +
    '</div><div class="hrow hint"><span class="flex">' +
    ico('LockKeyhole', 15) +
    active().length +
    ' selected · ' +
    format(active().reduce((n, s) => n + words(s.text), 0)) +
    ' words</span><span>Original files stay untouched</span></div>'
  );
}
function ruleList() {
  const profile = v();
  const notes = profile.notes
    .map(
      (n) =>
        '<div class="rule observed"><div><b>' +
        esc(n.title) +
        '</b>' +
        muted(esc(n.text)) +
        (n.evidence ? '<blockquote>“' + esc(n.evidence) + '”</blockquote>' : '') +
        '</div>' +
        btn('addObservation:' + n.id, 'Propose', 'Plus', 'outline small') +
        '</div>',
    )
    .join('');
  return (
    '<div class="voicehead"><div class="thumb">' +
    poster +
    '</div><div>' +
    tag('Voice name') +
    '<h2>' +
    esc(profile.name) +
    '</h2></div>' +
    ib('rename', 'Rename voice', 'Pencil') +
    btn('instructions', 'Edit Markdown', 'BookOpenText', 'outline small') +
    '</div>' +
    '<div class="hrow obshead">' +
    tag('Observations') +
    btn('why', 'How this works', 'CircleHelp', 'link') +
    '</div>' +
    '<div class="paper">' +
    (notes ||
      '<div class="empty">' + muted('Add writing samples or create a rule in Instructions.') + '</div>') +
    '</div>' +
    '<div class="hrow">' +
    btn('editRule', 'Propose a rule', 'Plus', 'link') +
    '</div>' +
    (active().length
      ? '<label class="paper examples"><input type="checkbox" id="examples" ' +
        (profile.examples === false ? '' : 'checked') +
        '><span><b>Include example passages</b><small>Use up to three excerpts to guide phrasing. Turn this off to use only approved Markdown.</small></span></label>'
      : '')
  );
}
function compare() {
  const tested = Object.keys(preview).length > 0 || busy;
  let box =
    '<label class="briefLabel" for="brief">What would you like to write?</label><textarea rows="3" id="brief" maxlength="1500" placeholder="A short letter to a friend about the first day in a new city…">' +
    esc(brief) +
    '</textarea><p class="hint">Tern will write a short opening in each voice. You can edit either one.</p>';
  if (tested) {
    box =
      '<div class="brief">' +
      ico('PenLine') +
      '<span>' +
      esc(brief) +
      '</span></div><div class="twocol">' +
      [0, 1]
        .map((i) => {
          const result = preview[i],
            current = busy === 'compare' + i;
          return btn(
            'choose:' + i,
            '<div class="hrow"><b>' +
              esc(i ? v().name : 'Without a voice') +
              '</b>' +
              ico(choice === i ? 'CircleCheck' : 'CircleDashed', 20) +
              '</div>' +
              (current ? busyLabel : '') +
              '<div class="prose" ' +
              (current ? 'id="stream"' : '') +
              '>' +
              esc(result?.text || (current ? '' : 'Waiting for the other opening…')) +
              '</div>' +
              (result?.warning ? '<p class="warning">' + esc(result.warning) + '</p>' : ''),
            '',
            'option ' + (choice === i ? 'chosen' : ''),
            busy || !result ? 'disabled' : 'aria-pressed="' + (choice === i) + '"',
          );
        })
        .join('') +
      '</div>';
  }
  return frame(
    3,
    tested ? 'Which feels more like you?' : 'Try your voice',
    'Both openings use shared writing craft. Only one uses your personal voice. Editorial review is off for this comparison.',
    box,
    busy
      ? btn('stop', 'Stop writing', 'Square', 'outline')
      : tested
        ? backBtn('resetPreview', 'Change brief') + primary('open', 'Open in editor', !preview[choice])
        : backBtn('voices') + btn('runPreview', 'Compare openings', 'Sparkles', 'primary'),
  );
}
const workspaceLinks = [
  ['pj-project', 'Project files', 'FolderOpen'],
  ['editor', 'Write', 'SquarePen'],
  ['voices', 'Instructions', 'BookOpenText'],
  ['training', 'Fine-tuning', 'Layers3'],
];
function nav() {
  const project = projects.current();
  const here = isTraining()
    ? 'training'
    : ['instructions', 'library'].includes(page)
      ? 'voices'
      : page === 'project'
        ? 'pj-project'
        : page;
  const switcher = btn(
    'pj-chooser',
    '<span><small>Project</small><b>' +
      esc(project?.name || 'Choose a project') +
      '</b></span>' +
      ico('ChevronDown', 16),
    '',
    'projectSwitch',
    'title="Open or create a project"',
  );
  const links = workspaceLinks
    .map(
      ([key, title, icon], i) =>
        (i === 2 ? '<div class="navSplit">Personalise</div>' : '') +
        btn(key, title, icon, here === key ? 'active' : '', here === key ? 'aria-current="page"' : ''),
    )
    .join('');
  const recent =
    !project || !['editor', 'project'].includes(page)
      ? ''
      : '<div class="recent"><div class="hrow">' +
        tag('Drafts') +
        ib('new', 'New draft', 'Plus') +
        '</div>' +
        projects
          .drafts()
          .map((d) =>
            btn(
              'doc:' + d.id,
              '<span>' + esc(d.title || 'Untitled') + '</span>',
              'FileText',
              page === 'editor' && d === doc() ? 'active' : '',
            ),
          )
          .join('') +
        btn('new', 'New draft', 'Plus', 'newbutton') +
        '</div>';
  return (
    '<aside>' +
    brand +
    switcher +
    '<nav aria-label="Workspace">' +
    links +
    '</nav>' +
    recent +
    '<div class="low">' +
    btn('settings', 'Settings', 'Settings', page === 'settings' ? 'active' : '') +
    lock() +
    '</div></aside>'
  );
}
function space(title, content, toolbar = '') {
  return (
    '<div class="space">' +
    nav() +
    '<section class="desk"><div class="deskbar"><div class="flex">' +
    ib('menu', 'Menu', 'Menu').replace('class="ib"', 'class="ib mobilenav"') +
    '<b>' +
    title +
    '</b></div><div class="flex">' +
    toolbar +
    '</div></div>' +
    content +
    '</section></div>'
  );
}
const inner = (title, kicker, h, description, content) =>
  space(
    title,
    '<div class="inner"><div class="heading">' +
      tag(kicker) +
      '<h1>' +
      h +
      '</h1>' +
      muted(description) +
      '</div>' +
      content +
      '</div>',
  );
function library() {
  return inner(
    'Instructions / Samples',
    'Personal instructions',
    'Writing samples',
    'This collection guides one instruction set. Changes can affect versions trained on these samples. Project files stay separate.',
    samplePanel() +
      '<div class="foots">' +
      backBtn('voices', 'All instructions') +
      primary('resumeSetup', v().setup ? 'Resume instruction setup' : 'Generate instructions') +
      '</div>',
  );
}
function voices() {
  const p = v();
  return inner(
    'Instructions',
    'Personalisation',
    'Saved instructions',
    'Create reusable writing rules from samples or edit the six Markdown files by hand. Choose a set in Write for each draft.',
    '<div class="setHeader">' +
      modes() +
      btn('addVoice', 'New set', 'Plus', 'outline small') +
      '</div>' +
      '<div class="setActions">' +
      btn(
        'resumeSetup',
        p.setup ? 'Resume setup' : 'Generate instructions',
        'SlidersHorizontal',
        'primary small',
      ) +
      btn('library', active().length + ' writing samples', 'Files', 'outline small') +
      btn('craftFiles', 'Shared craft', 'BookOpenText', 'outline small') +
      '</div>' +
      ruleList() +
      '<div class="foots">' +
      btn('deleteVoice', 'Delete set', 'Trash2', 'quiet', instructionSets().length > 1 ? '' : 'disabled') +
      btn('preview', 'Test instructions', 'Eye', 'outline', hasVoice(p) ? '' : 'disabled') +
      '</div>',
  );
}
function appearanceControl() {
  const options = [
    ['system', 'System', 'Monitor'],
    ['light', 'Light', 'Sun'],
    ['dark', 'Dark', 'Moon'],
  ];
  return (
    '<div class="paper appearance"><div><b id="appearance-label">Appearance</b>' +
    '<p class="muted" id="appearance-help">System follows your Mac’s appearance.</p></div>' +
    '<div class="appearance-options" role="radiogroup" aria-labelledby="appearance-label" aria-describedby="appearance-help">' +
    options
      .map(
        ([value, label, icon]) =>
          '<label><input type="radio" name="appearance" value="' +
          value +
          '"' +
          (device.appearance === value ? ' checked' : '') +
          '><span>' +
          ico(icon, 17) +
          label +
          '</span></label>',
      )
      .join('') +
    '</div></div>'
  );
}
function reflectAppearance(value) {
  if (!device) return;
  device.appearance = value;
  for (const input of document.querySelectorAll('input[name="appearance"]'))
    input.checked = input.value === value;
}
function settings() {
  return inner(
    'Settings',
    'Device & privacy',
    'Writing on this Mac',
    'Tern 3.1 · ' + device.chip + ' · ' + device.memory + ' GB memory',
    appearanceControl() +
      '<div class="paper update-preference"><div><b>App updates</b>' +
      muted('Checks GitHub only when you ask. No writing is sent.') +
      '</div>' +
      btn('update:check', 'Check for updates', 'RefreshCw', 'outline small') +
      '</div>' +
      modelCard() +
      '<div class="paper setlist">' +
      row(
        'CloudOff',
        'Offline writing',
        'The model runs here. There are no cloud requests when you import documents, review your voice or draft.',
      ) +
      row(
        'LockKeyhole',
        'Private local library',
        'Tern saves writing, comments, Markdown files and instruction history as plain text under ' +
          esc(device.folder) +
          '. The first project upgrade preserves your previous library in studio-v2.json. Use FileVault to protect these files at rest.',
      ) +
      row(
        'BookOpen',
        'Writing instructions',
        'Shared craft and personal voice have separate Markdown files. Your creative direction stays with each draft. Editorial review uses the same local model.',
      ) +
      '</div>' +
      btn('craftFiles', 'Edit shared writing craft', 'BookOpenText', 'outline small') +
      signalPreference() +
      '<div class="foots">' +
      btn('configureModels', 'Manage writing models', 'Settings2', 'outline') +
      btn('editor', 'Back to writing', 'ArrowRight', 'primary') +
      '</div>' +
      '<div class="hrow">' +
      btn('privacy', 'Privacy & storage', 'Info', 'link') +
      btn('clear', 'Erase local writing', 'Trash2', 'quiet') +
      '</div>',
  );
}
function newDraft(
  text = '',
  voice = '',
  title = '',
  prompt = '',
  reference = '',
  inherit = null,
  attachment = null,
) {
  if (!projects.current()) {
    // The sample tour and pre-project onboarding can finish before the first project exists.
    if (db.projects.length) return projects.chooser();
    db.project = uid();
    db.projects.push({ id: db.project, name: 'My writing', updated: Date.now(), active: null, files: [] });
  }
  const id = uid();
  db.started = true;
  const profile = byId(db.voices, voice);
  const d = {
    id,
    projectId: db.project,
    modelId: inherit?.modelId || defaultModel(),
    adapterId: inherit?.adapterId || '',
    adapterVoiceId: inherit?.adapterVoiceId || '',
    title: title.slice(0, 160),
    text,
    voice: hasVoice(profile) ? voice : '',
    action: text ? 'continue' : 'draft',
    brief: prompt,
    reference,
    creative: {},
    craft: true,
    editorial: true,
  };
  if (attachment?.word) d.word = structuredClone(attachment.word);
  if (attachment?.formatting) d.formatting = structuredClone(attachment.formatting);
  if (attachment?.source) attachment.source.draftId = id;
  db.drafts.unshift(d);
  db.active = projects.current().active = id;
  projects.current().updated = Date.now();
  changed();
  go('editor');
  if (!text) $('#title').focus();
}
function resetPreview() {
  preview = {};
  choice = 1;
}
function previewPage() {
  resetPreview();
  brief = v().demo ? prompts[v().demo - 1] : '';
  go('compare');
  $('#brief').focus();
}
async function updateNotes() {
  const p = v();
  if (page === 'flow') {
    work().regenerate = true;
    invalidateVoice();
    changed();
    return;
  }
  if (p.trainingOnly) {
    changed();
    await voiceTraining.sourcesChanged(p.id);
    return;
  }
  if (p.setup) {
    // Reconcile edits in the regular library explicitly when resuming.
    p.setup.libraryChanged = true;
  }
  const custom = p.notes.filter((n) => n.custom);
  const notes = await api.analyze(p.samples);
  for (const n of notes) {
    const old = byId(p.notes, n.id);
    n.enabled = old?.enabled ?? true;
    if (old?.edited) {
      n.text = old.text;
      n.edited = true;
    }
  }
  p.notes = [...notes, ...custom];

  resetPreview();
  changed();
  await voiceTraining.sourcesChanged(p.id);
}
async function addSamples(results) {
  let total =
      totalChars() +
      (page === 'flow'
        ? work().samples.reduce((n, x) => n + x.text.length, 0) -
          v().samples.reduce((n, x) => n + x.text.length, 0)
        : 0),
    added = 0;
  const failures = [];
  for (const s of results) {
    const text = s.text?.trim();
    const reason =
      s.error ||
      (!text
        ? 'No readable text.'
        : text.length > 400000
          ? 'Longer than 400,000 characters.'
          : sampleData().samples.some((x) => x.text === text)
            ? 'Already in this voice.'
            : total + text.length > 7500000
              ? 'Not enough library space.'
              : '');
    if (reason) {
      failures.push('<p><b>' + esc(s.title) + '</b> · ' + esc(reason) + '</p>');
      continue;
    }
    total += text.length;
    added++;
    sampleData().samples.push({
      id: uid(),
      title: s.title.slice(0, 300) || 'Untitled',
      text,
      type: s.type || 'Imported document',
      enabled: true,
    });
  }
  if (added) await updateNotes();
  if (failures.length)
    modal(
      'Some pieces were skipped',
      '<div class="excerpt">' + failures.join('') + '</div>' + btn('close', 'Done', '', 'primary full'),
    );
  else if (added) say(added === 1 ? 'Added to ' + v().name : added + ' pieces added to ' + v().name);
}
async function sampleSet() {
  let sample = db.voices.find((x) => x.demo === 1);
  if (!sample) {
    for (let i = 0; i < 2; i++) {
      if (db.voices.some((x) => x.demo === i + 1)) continue;
      const p = nextVoice(i ? 'Sample · Work' : 'Sample · Essays');
      p.demo = i + 1;
      db.voices.push(p);
      db.voice = p.id;
      p.samples = example.slice(3 * i, 3 * i + 3).map(([title, type, text]) => ({
        id: uid(),
        title,
        type: 'Fictional ' + type.toLowerCase(),
        text,
        enabled: true,
      }));
      await updateNotes();
      if (!i) sample = p;
    }
  }
  db.voice = sample.id;
  if (!sample.samples.length) {
    sample.samples = example.slice(0, 3).map(([title, type, text]) => ({
      id: uid(),
      title,
      type: 'Fictional ' + type.toLowerCase(),
      text,
      enabled: true,
    }));
    await updateNotes();
  }
  changed();
  return startSetup(0);
}
function promptInput(range = selection) {
  const d = doc(),
    [a, b] = range;
  const p = byId(db.voices, d.voice);
  return {
    draftId: d.id,
    voice: !!p,
    voiceId: p?.id,
    craft: d.craft !== false,
    creative: d.creative || {},
    editorial: d.editorial !== false,
    reference: d.reference,
    draft: d.text,
    selection: d.text.slice(a, b),
    selectionStart: a,
    action: d.action,
    brief: d.action === 'draft' ? d.brief : d.direction || '',
  };
}
async function runPreview() {
  if (!brief.trim()) {
    $('#brief')?.focus();
    return say('Add a short brief first.');
  }
  if (!model.available) return startSetup(0);
  resetPreview();
  try {
    for (const i of [1, 0]) {
      busy = 'compare' + i;
      render();
      preview[i] = await api.write({
        action: 'draft',
        voice: !!i,
        voiceId: i ? v().id : undefined,
        preview: true,
        previewModelId: model.id,
        craft: true,
        samples: i ? examplesFor(v()) : [],

        brief,
      });
    }
  } catch (error) {
    resetPreview();
    throw error;
  } finally {
    busy = '';
    rememberModel(await api.model(model.id));
    render();
  }
}
function confirmAction(title, text, key, label) {
  modal(
    title,
    muted(esc(text)) +
      btn(key, label, 'Trash2', 'danger primary full') +
      btn('close', 'Cancel', '', 'quiet full'),
  );
}
function useMode(id) {
  db.voice = id;
  resetPreview();
  changed();
  render();
}
async function act(key) {
  const [a, k] = key.split(':'),
    p = v(),
    d = doc();
  if (busy === 'training') {
    if (a === 'close') return close();
    if (['ft-stop', 'ft-cancel', 'ft-pause'].includes(a)) return voiceTraining.act(a, k);
    return;
  }
  if (busy && a !== 'stop' && a !== 'pauseReading') return;
  if (page === 'editor' && d && !dlg.open && !canLeaveComment(a)) return;
  if (page === 'instructions' && !['close', 'mdAbandon', 'mdCopyLocal'].includes(a) && !flushFile()) return;
  if (a === 'update') return appUpdates.run(k);
  if (page === 'editor' && d?.word && a.startsWith('word-')) return wordView.act(a, k);
  if (page === 'editor' && d && a === 'fmt') return manuscript.format(k);
  if (page === 'editor' && d && Object.hasOwn(draftTools.actions, a)) return draftTools.actions[a](k);
  if (a.startsWith('pj-')) return projects.act(a, k);
  if (a === 'configureModels') return openModels();
  if (page === 'models' && Object.hasOwn(modelActions, a)) return modelActions[a](k);
  if (a === 'training' || a.startsWith('ft-')) return voiceTraining.act(a, k);
  if (Object.hasOwn(flowActions, a) && (page === 'flow' || ['resumeSetup', 'begin', 'manage'].includes(a)))
    return flowActions[a](k);
  if (Object.hasOwn(fileActions, a)) return fileActions[a](k);
  if (Object.hasOwn(directionActions, a)) return directionActions[a]();
  if (Object.hasOwn(editActions, a)) return editActions[a](k);
  switch (a) {
    case 'close':
      return close();
    case 'demo':
      close();
      return sampleSet();
    case 'stop':
      return api.cancel();
    case 'privacy':
      return modal(
        'Your writing stays here',
        muted(
          'Tern keeps private Word packages and local copies of imports, Markdown instructions, proposed changes, history, creative direction, notes, briefs, comments, drafts and pending editorial versions. Upgrades can leave local studio-v1.json and studio-v2.json backups until you erase local writing or remove the backups. No sign-in, tracking or cloud writing service is used.',
        ) +
          muted(
            'Your Mac stores this library in plain text under ' +
              esc(device.folder) +
              '. Local backups may include it. Training versions contain information learned from your writing. Keep them private. Exports follow the privacy settings of the folder you choose.',
          ) +
          muted(
            'Removing a sample clears its library copy. Delete and retrain any affected versions to remove what they learned from it. Existing drafts, notes and exports stay as written.',
          ) +
          btn('close', 'Got it', '', 'primary full'),
      );
    case 'aboutmodel':
      return modal(
        'Your local writing model',
        muted(
          esc(model.name) +
            ' uses a 4-bit model file from Unsloth. It runs locally with llama.cpp. Tern checks the exact file before using it.',
        ) +
          '<div class="excerpt">' +
          esc(model.file) +
          '</div>' +
          muted(
            'A download contacts Hugging Face for the model only. You can also transfer the file from another computer.',
          ) +
          btn('close', 'Done', '', 'primary full'),
      );
    case 'mode':
      return useMode(k);
    case 'import': {
      busy = 'import';
      render();
      try {
        await addSamples(await api.import());
      } finally {
        busy = '';
        render();
      }
      return;
    }
    case 'paste':
      modal(
        'Paste a writing sample',
        muted('Add your own writing to ' + esc(p.name) + '. You can review or remove it at any time.') +
          '<label>Title<input id="pt" placeholder="Untitled" maxlength="120"></label><label>Passage<textarea maxlength="400000" id="pd" rows="8" placeholder="Paste your writing here…"></textarea></label>' +
          btn('addPaste', page === 'flow' ? 'Add sample' : 'Add to library', 'Plus', 'primary full'),
      );
      return $('#pt').focus();
    case 'addPaste': {
      const text = $('#pd').value.trim(),
        title = $('#pt').value.trim() || 'Pasted passage';
      if (!text) {
        $('#pd').setCustomValidity('Paste a passage.');
        return $('#pd').reportValidity();
      }
      close();
      await addSamples([{ title, text, type: 'Pasted text' }]);
      render();
      return;
    }
    case 'inspect': {
      const s = byId(sampleData().samples, k);
      return modal(
        s.title,
        '<div class="excerpt prose">' +
          esc(s.text) +
          '</div>' +
          muted(format(words(s.text)) + ' words · ' + esc(p.name)) +
          btn(
            'toggle:' + k,
            p.trainingOnly
              ? s.enabled
                ? 'Exclude from training'
                : 'Include in training'
              : s.enabled
                ? 'Exclude from voice'
                : 'Use for this voice',
            s.enabled ? 'Minus' : 'Check',
            'outline full',
          ),
      );
    }
    case 'toggle': {
      const s = byId(sampleData().samples, k);
      s.enabled = !s.enabled;
      close();
      await updateNotes();
      render();
      return;
    }
    case 'remove':
      return confirmAction(
        'Remove this sample?',
        byId(sampleData().samples, k).title +
          (p.trainingOnly ? ' will leave this collection.' : ' will leave this instruction set.') +
          ' Trained versions that used it may become unavailable. Delete and retrain those versions to remove its influence. Your original document stays unchanged.',
        'removeNow:' + k,
        'Remove sample',
      );
    case 'removeNow':
      close();
      sampleData().samples = sampleData().samples.filter((s) => s.id !== k);
      await updateNotes();
      render();
      return;
    case 'why':
      return modal(
        'How your voice works',
        muted(
          'Tern checks sentence length, rhythm and recurring habits in the selected pieces. Short samples are less reliable. Some patterns are specific to English.',
        ) +
          muted(
            'Tern uses only approved Markdown files for this voice. If you include example passages, it also uses up to three relevant excerpts. Review the result for repetition or mistakes.',
          ) +
          muted(
            'Propose adds an observation to a file for review. Changing samples leaves approved instructions untouched.',
          ) +
          btn('close', 'Got it', '', 'primary full'),
      );
    case 'rename':
    case 'addVoice':
      modal(
        a === 'rename'
          ? p.trainingOnly
            ? 'Rename collection'
            : 'Rename instruction set'
          : 'Create an instruction set',
        '<label>Name<input id="name" maxlength="36" placeholder="Personal essays" value="' +
          (a === 'rename' ? esc(p.name) : '') +
          '"></label>' +
          btn(
            a === 'rename' ? 'saveName' : 'createVoice',
            a === 'rename' ? 'Save name' : 'Create set',
            'Check',
            'primary full',
          ),
      );
      $('#name').focus();
      return $('#name').select();
    case 'createVoice':
    case 'saveName': {
      const name = $('#name').value.trim();
      if (
        !name ||
        db.voices.some((x) => (x !== p || a === 'createVoice') && x.name.toLowerCase() === name.toLowerCase())
      ) {
        $('#name').setCustomValidity('Choose a name that isn’t already in use.');
        return $('#name').reportValidity();
      }
      if (a === 'createVoice') {
        const voice = nextVoice(name);
        db.voices.push(voice);
        db.voice = voice.id;
      } else p.name = name;
      close();
      changed();
      if (a === 'createVoice') {
        go('voices');
        return say('Set created. Generate instructions or open Edit Markdown.');
      }
      render();
      return;
    }
    case 'preview':
      return previewPage();
    case 'resetPreview':
      resetPreview();
      render();
      return $('#brief').focus();
    case 'runPreview':
      return runPreview();
    case 'choose':
      choice = Number(k);
      render();
      $('[data-a="choose:' + k + '"]').focus({ preventScroll: true });
      return;
    case 'open':
      return newDraft(
        preview[choice].text,
        choice ? p.id : '',
        brief.trim().split(/\s+/).slice(0, 7).join(' '),
        brief,
      );
    case 'menu':
      return modal(
        'Workspace',
        [['pj-chooser', 'Switch project'], ...workspaceLinks, ['settings', 'Settings'], ['new', 'New draft']]
          .map(([key, title]) => btn(key, title, 'ChevronRight', 'outline full'))
          .join('') +
          projects
            .drafts()
            .map((x) => btn('doc:' + x.id, esc(x.title || 'Untitled'), 'FileText', 'quiet full'))
            .join(''),
      );
    case 'doc':
      if (!byId(projects.drafts(), k)) return;
      db.active = projects.current().active = k;
      projects.current().updated = Date.now();
      changed();
      return go('editor');
    case 'new':
      if (!projects.current()) return projects.chooser();
      return newDraft('', doc()?.voice || '', '', '', '', doc());
    case 'deleteVoice':
      return confirmAction(
        'Delete this voice?',
        'Remove ' +
          p.name +
          ', its trained versions, Markdown files, pending changes, history and local samples. Affected drafts will lose this instruction set or switch back to their base model.',
        'confirmVoice',
        'Delete voice',
      );
    case 'confirmVoice':
      if (instructionSets().length < 2 || p.trainingOnly) return;
      forgetVoice(p.id);
      voiceTraining.forget(p.id);
      db.voices = db.voices.filter((x) => x !== p);
      for (const x of db.drafts) {
        if (x.voice === p.id) x.voice = '';
        if (x.adapterVoiceId === p.id) x.adapterVoiceId = x.adapterId = '';
      }
      if (db.trainingSource === p.id) delete db.trainingSource;
      db.voice = instructionSets()[0].id;
      close();
      changed();
      render();
      return;
    case 'delete':
      return confirmAction(
        'Delete this draft?',
        (d.title || 'Untitled') +
          ' and its comments, revisions and private reference will be removed. This cannot be undone.',
        'confirmDelete',
        'Delete draft',
      );
    case 'confirmDelete':
      histories.delete(d.id);
      projectState.unlink(projects.current(), d.id);
      db.drafts = db.drafts.filter((x) => x !== d);
      db.active = projects.current().active = projects.drafts()[0]?.id || null;
      changed();
      return go('editor');
    case 'clear':
      return confirmAction(
        'Erase all local writing?',
        'This permanently clears all projects, attached files, drafts, comments, references, instruction files, proposed changes, version history, trained voices, notes, samples and the upgrade backups from Tern. Export anything you want to keep first. Original files, exports and the model stay on this Mac.',
        'confirmClear',
        'Erase local writing',
      );
    case 'confirmClear':
      await api.cancel();
      db = fresh();
      db.eraseBackup = true;
      dirty = true;
      if (!save()) {
        device = await api.initial();
        db = device.state || fresh();
        projectState.migrate(db, device.trained);
        dirty = false;
        close();
        go(db.started ? 'editor' : 'welcome');
        return modal(
          'Check your local files',
          muted(
            'Tern could not finish erasing your library and backups. Check your local folder and its permissions before trying again.',
          ) + btn('close', 'Close', '', 'primary full'),
        );
      }
      histories.clear();
      clearFileState();
      voiceTraining.forget();
      brief = '';
      resetPreview();
      changed();
      go('welcome');
      return projects.chooser();
    case 'reference':
      modal(
        'Reference for this draft',
        muted('Add facts or project details for this piece only. These won’t become voice samples.') +
          '<label>Project notes<textarea id="ref" maxlength="2200" rows="6" placeholder="Names, dates, places or facts…">' +
          esc(d.reference) +
          '</textarea></label>' +
          (projects.current()?.files.length
            ? btn('pj-reference', 'Choose from project files', 'FolderOpen', 'outline full')
            : '') +
          btn('saveReference', 'Save reference', 'Paperclip', 'primary full') +
          (d.reference ? btn('dropReference', 'Remove reference', 'Trash2', 'quiet full') : ''),
      );
      return $('#ref').focus();
    case 'dropReference':
    case 'saveReference':
      d.reference = a === 'dropReference' ? '' : $('#ref').value.trim();
      close();
      changed();
      render();
      return;
    case 'sources':
      return showRequest();
    case 'welcome':
    case 'compare':
    case 'editor':
      if (!projects.current()) return projects.chooser();
      return go(a);
    case 'library':
    case 'settings':
    case 'voices':
      return go(a);
  }
}
function dispatch(key) {
  act(key).catch(fail);
}
document.addEventListener('click', (e) => {
  const button = e.target.closest('button[data-a]');
  if (button && !button.disabled) dispatch(button.dataset.a);
});
document.addEventListener('change', async (e) => {
  if (e.target.matches('input[name="appearance"]')) {
    try {
      await api.setAppearance(e.target.value);
    } catch {
      reflectAppearance(device.appearance);
      say('Could not save your appearance. Check available storage and permissions.');
    }
    return;
  }
  if (busy) return;
  const f = e.target,
    t = f.dataset;
  try {
    if (f.id === 'fileVoice') {
      if (!flushFile()) {
        f.value = md.id;
        return;
      }
      return openFiles(f.value);
    }
    if (f.id === 'mode') return useMode(f.value);
    if (f.id === 'examples') {
      v().examples = f.checked;
      if (v().setup) v().setup.libraryChanged = true;
      resetPreview();
      changed();
      render();
      $('#examples').focus({ preventScroll: true });
      return;
    }
    if (f.id === 'writingModel' && page === 'editor') return selectWritingModel(f.value);
    if (f.id === 'voice') {
      resetManualSignal();
      doc().voice = f.value;
      changed();
      render();
      return;
    }
    if (t.use) {
      byId(sampleData().samples, t.use).enabled = f.checked;
      await updateNotes();
      render();
      $('[data-use="' + t.use + '"]')?.focus({ preventScroll: true });
    }
  } catch (error) {
    fail(error);
  }
});
document.addEventListener('input', (e) => {
  const el = e.target;
  el.setCustomValidity?.('');
  if (page !== 'flow' && el.id === 'brief') brief = el.value;
  if (page === 'editor' && !busy && el.id !== 'draft') onEditorInput(el, e);
});
api.onStatus((event) => {
  if (event.updateProgress) return appUpdates.progress(event.updateProgress);
  if (event.menu === 'checkForUpdates') {
    if (!device || busy || (dlg.open && !dlg.classList.contains('pj-chooser')))
      return say('Finish the current task before checking for updates.');
    if (dlg.open) close();
    return dispatch('update:check');
  }
  if (event.appearance) return reflectAppearance(event.appearance);
  if (event.appearanceError)
    return say('Could not save your appearance. Check available storage and permissions.');
  if (event.type === 'training') return voiceTraining.progress(event);
  if (event.menu === 'saveDraft' && page === 'instructions' && !dlg.open) return flushFile();
  if (event.menu === 'undo' || event.menu === 'redo') return menuHistory(event.menu);
  if (event.menu) {
    if (page === 'editor' && !dlg.open && !busy) dispatch(event.menu);
    return;
  }
  if (event.analysis) updateAnalysis(event.analysis);
  if (event.paused && $('#pauseInfo'))
    $('#pauseInfo').textContent = 'Paused between passes. Keep Tern open to retain your progress.';
  if (event.stage && $('#stage')) $('#stage').textContent = event.stage;
  if (event.text !== undefined && $('#stream')) {
    $('#stream').textContent = event.text;
    if (busy === 'write' || busy === 'testVoice') $('#stream').scrollTop = $('#stream').scrollHeight;
  }
  if (event.bytes && $('#meter')) {
    const pct = Math.floor((event.done / event.bytes) * 100);
    $('#meter').value = pct;
    $('#percent').textContent = pct + '%';
    $('#meter').setAttribute('aria-label', event.stage);
  }
});
(async () => {
  device = await api.initial();
  model = device.model;
  db = device.state || fresh();
  device.versions ||= [];
  const upgraded = projectState.migrate(db, device.trained);
  if (upgraded) {
    // Older libraries could contain approved manual files without a setup preview.
    for (const profile of instructionSets()) {
      if (profile.unconfigured && readFiles(profile.id)?.files.some(activeFile))
        profile.manualInstructions = true;
    }
    changed();
  }
  page = db.project ? (doc() ? 'editor' : 'project') : 'welcome';
  render();
  if (!dirty) projects.chooser();
  if (device.trainingWarning) say(device.trainingWarning);
})().catch((error) => {
  root.innerHTML =
    '<div class="inner">' +
    brand +
    '<h1>Tern could not open</h1>' +
    muted(
      'Your library has been left untouched. Restart Tern or check access to your Application Support folder.',
    ) +
    muted(esc(error.message)) +
    '</div>';
});
