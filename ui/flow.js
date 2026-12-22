'use strict';
// Each voice can have one unfinished setup. Its working set is stored with
// the library, separate from approved files, excerpts and model preferences.
const work = () => v().setup;
const modelStatus = (id) => byId(device.models, id) || device.models[0];
function rememberModel(status) {
  Object.assign(modelStatus(status.id), status);
}
const sizeLabel = (m) => (m.bytes / 1e9).toFixed(2) + ' GB';
const stepLabels = ['Set up', 'Add writing', 'Review instructions', 'Review voice'];
let setupTab = 'rules';
function invalidateVoice() {
  const s = work();
  if (s.result) s.outdated = true;
  s.result = null;
  s.approved = false;
}
function startSetup(first) {
  if (page === 'editor' && doc()?.voice) db.voice = doc().voice;
  if (page === 'instructions' && md.id && md.id !== '__craft__') db.voice = md.id;
  const p = v();
  if (!p.setup) {
    p.setup = {
      step: 0,
      modelId: p.modelId || defaultModel(),
      key: 'style',
      approved: false,
      closeRead: true,
      examples: p.examples !== false,
      samples: structuredClone(p.samples),
      brief: p.demo ? prompts[p.demo - 1] : prompts[0],
      regenerate: true,
    };
  }
  const s = work();
  findingIndex = 0;
  if (s.files)
    for (const f of s.files)
      if (!f.items) {
        f.items = [];
        f.rawEdited = true;
      }
  if (first != null) s.step = first;
  if (!modelStatus(s.modelId).available) s.step = 0;
  if (s.step > 0 && !modelStatus(s.modelId).ready && s.checked !== s.modelId) s.step = 0;
  if (s.step > 1 && (!s.files || s.regenerate)) s.step = 1;
  retryMessage = '';
  setupTab = 'rules';
  changed();
  go('flow');
  if (s.libraryChanged) resolveLibrary();
}
function resolveLibrary() {
  modal(
    'Your library has changed',
    muted(
      'The saved writing samples or example setting changed since you started setup. Choose which set to use. Your edits to the instruction files will be kept.',
    ) +
      btn('reconcile:live', 'Use current library', 'LibraryBig', 'primary full') +
      btn('reconcile:setup', 'Keep setup samples', 'FileText', 'outline full'),
  );
}
function flowVoice() {
  return (
    '<div class="flowVoice">' +
    ico('Feather', 17) +
    '<b>' +
    esc(v().name) +
    '</b>' +
    ib('rename', v().trainingOnly ? 'Rename collection' : 'Rename instruction set', 'Pencil') +
    '</div>'
  );
}
const setBytes = () => work().files.reduce((n, f) => n + (f.enabled ? utfSize(f.text) : 0), 0);
const selectedFile = () => work().files.find((f) => f.key === work().key);
function fileBlock() {
  if (!work().files) return 'Generate your instructions in Add writing.';
  const size = setBytes();
  if (work().files.some((f) => utfSize(f.text) > 12000)) return 'Keep each file under 12,000 bytes.';
  if (!work().files.some((f) => f.enabled && f.text.trim()))
    return 'Enable a file with instructions to try this voice.';
  if (size > 8000) return 'Shorten enabled files by ' + format(size - 8000) + ' bytes or switch one off.';
  return '';
}
function canVisit(i) {
  if (i === 0) return true;
  const s = work();
  if (!model.ready && !(model.available && s.checked === s.modelId)) return false;
  if (i === 1) return true;
  if (!active().length || s.libraryChanged) return false;
  if (i === 2) return true;
  return !!s.files && !s.regenerate && !fileBlock();
}
function flow() {
  const s = work(),
    n = s.step;
  const steps = stepLabels
    .map((t, i) => {
      const done = [
        model.ready || s.checked === s.modelId,
        active().length > 0,
        !!s.files && !s.regenerate && !fileBlock(),
        s.approved,
      ][i];
      return btn(
        'step:' + i,
        '<span>' + (i !== n && done ? ico('Check', 14) : i + 1) + '</span>' + t,
        '',
        i === n ? 'current' : done ? 'done' : '',
        'aria-label="' +
          (i + 1) +
          '. ' +
          t +
          '" ' +
          (n === i ? 'aria-current="step"' : '') +
          ' ' +
          attr(!canVisit(i)),
      );
    })
    .join('<s></s>');
  const { title, desc, body, foot } =
    busy === 'profile' ? readingProgress() : [chooseModel, chooseSamples, reviewFiles, reviewVoice][n]();
  return (
    '<header class="setupHeader">' +
    brand +
    '<div class="flex">' +
    lock() +
    (db.started
      ? btn('voices', 'Instructions', 'ArrowLeft', 'flow')
      : btn('privacy', 'Privacy', 'ShieldCheck', 'flow')) +
    '</div></header>' +
    '<div class="wizard journey w' +
    n +
    '"><nav class="stepper" aria-label="Voice setup">' +
    steps +
    '</nav>' +
    '<h1>' +
    title +
    '</h1><p class="intro">' +
    desc +
    '</p>' +
    (s.libraryChanged
      ? btn('checkLibrary', 'Choose which library changes to use', 'CircleAlert', 'outline small')
      : '') +
    body +
    (foot ? '<div class="foots">' + foot + '</div>' : '') +
    '</div>'
  );
}
function chooseModel() {
  const options = device.models
    .map((m) => {
      const checked = m.id === model.id;
      const desc =
        m.id === 'qwen4' ? 'Best for nuance and longer passages.' : 'Lighter on memory for quick drafts.';
      return btn(
        'pickModel:' + m.id,
        '<span class="stamp">' +
          ico(m.id === 'qwen4' ? 'HardDrive' : 'Zap', 24) +
          '</span>' +
          '<span class="modelDesc"><strong>' +
          esc(m.name) +
          '</strong>' +
          (m.id === 'qwen4' ? '<em>Recommended</em>' : '') +
          '<small>' +
          desc +
          '</small></span><span class="modelSize">' +
          sizeLabel(m) +
          '<small>' +
          (m.ready ? 'Checked & ready' : m.bundled ? 'Included' : m.available ? 'On this Mac' : 'Get model') +
          '</small></span>' +
          '<i class="radioMark">' +
          (checked ? ico('Check', 14) : '') +
          '</i>',
        '',
        'modelPick',
        'aria-pressed="' + checked + '"',
      );
    })
    .join('');
  const pct = Math.min(100, Math.floor((100 * model.partial) / model.bytes));
  const ready = model.ready;
  const loader =
    '<div class="paper prog"><div class="hrow">' +
    busyLabel +
    '<b id="percent"></b></div><progress id="meter" max="100"></progress><div class="hrow">' +
    btn('stop', busy === 'download' ? 'Pause download' : 'Cancel', 'Square', 'quiet') +
    '</div></div>';
  const action = ready
    ? (!db.started ? btn('craftOnly', 'Start with craft only', 'Feather', 'quiet small') : '') +
      primary('afterSetup', 'Add writing')
    : model.available
      ? primary('verify', 'Check model')
      : btn(
          'download',
          pct ? 'Resume · ' + pct + '%' : 'Download · ' + sizeLabel(model),
          'Download',
          'primary',
        );
  return {
    title: 'Choose a model for analysis',
    desc: 'This model reads your samples and previews the instructions. Each draft has its own model selection.',
    body:
      '<div class="modelOptions" role="group" aria-label="Writing model">' +
      options +
      '</div>' +
      (busy
        ? loader
        : '<div class="paper setupFacts">' +
          row(
            'Laptop',
            esc(device.chip) + ' · ' + device.memory + ' GB memory',
            'Tern runs one model at a time and frees its memory when idle.',
          ) +
          row(
            'CloudOff',
            model.available ? 'Ready for offline use' : 'Get this model once',
            model.available
              ? 'Your writing, instructions and voice tests stay on this Mac.'
              : 'Choose the matching file on disk or download it from Hugging Face.',
          ) +
          '</div>' +
          (retryMessage ? '<p class="warning">' + esc(retryMessage) + '</p>' : '') +
          (!model.available || retryMessage
            ? '<div class="hrow">' +
              btn('file', 'Choose model file', 'FolderOpen', 'link') +
              (model.available
                ? btn('download', 'Download again', 'Download', 'link')
                : btn('aboutmodel', 'File details', 'Info', 'link')) +
              '</div>'
            : '')),
    foot: busy ? '' : backBtn(db.started ? 'voices' : 'welcome') + action,
  };
}
function reviewVoice() {
  const s = work(),
    result = s.result;
  const writing = busy === 'testVoice';
  const controls =
    '<div class="testBrief"><div class="hrow"><label for="brief">Test brief</label>' +
    btn('briefExample', 'Another example', 'RefreshCw', 'quiet small') +
    '</div>' +
    '<textarea id="brief" rows="2" maxlength="1500" placeholder="Describe a scene, letter or short piece…">' +
    esc(s.brief) +
    '</textarea></div>';
  const sample = writing
    ? '<div class="hrow">' +
      busyLabel +
      btn('stop', 'Stop', 'Square', 'outline small') +
      '</div><div class="sampleProse" id="stream"></div>'
    : result
      ? '<div class="hrow"><b class="sampleTitle">' +
        ico('Feather', 16) +
        ' ' +
        esc(v().name) +
        '</b>' +
        btn('runPreview', 'Try again', 'RefreshCw', 'quiet small') +
        '</div>' +
        '<div class="sampleProse" tabindex="0">' +
        esc(result.text) +
        '</div>' +
        (result.warning
          ? '<p class="' + (device.simulated ? 'demoNotice' : 'warning') + '">' + esc(result.warning) + '</p>'
          : '') +
        '<div class="hrow approvalLine">' +
        (s.approved
          ? '<b>' +
            ico('CircleCheck', 18) +
            'Voice approved</b>' +
            btn('unapprove', 'Undo approval', '', 'link small')
          : btn('step:2', 'Edit instructions', 'Pencil', 'quiet small') +
            btn('approveVoice', 'Approve voice', 'Check', 'primary')) +
        '</div>'
      : '<div class="testEmpty">' +
        ico('Feather', 27) +
        '<h2>' +
        (s.outdated ? 'Try your changes' : 'Hear your voice') +
        '</h2>' +
        muted(
          s.outdated
            ? 'The setup changed. Generate a fresh sample to review.'
            : 'See how your instructions shape a short piece of writing.',
        ) +
        btn('runPreview', 'Generate sample', 'Sparkles', 'primary', attr(!s.brief.trim())) +
        '</div>';
  return {
    title: 'Review voice',
    desc:
      esc(model.name) +
      ' · ' +
      esc(v().name) +
      '. Hear your voice with writing craft applied. Editorial review runs in the editor.',
    body:
      controls +
      '<div id="sampleResult" class="paper testResult">' +
      sample +
      '</div>' +
      (s.approved
        ? '<label class="setupCheck"><input type="checkbox" id="keepSample" ' +
          (s.keep ? 'checked' : '') +
          '>Start my draft with this sample</label>'
        : '') +
      (s.approved
        ? '<p class="hint">Saving activates the six files and selected writing for this voice. Existing drafts stay as written.</p>'
        : ''),
    foot: writing
      ? ''
      : backBtn('step:2', 'Review instructions') +
        (s.approved
          ? primary(
              'finishVoice',
              busy === 'finish'
                ? 'Saving…'
                : s.keep || !db.project
                  ? 'Save instructions & write'
                  : 'Save instructions',
            )
          : '<span class="saveHint">' +
            ico('LockKeyhole', 15) +
            'Approve a sample to save instructions</span>'),
  };
}
function mountFlow() {
  const s = work();
  if (busy === 'profile') return;
  if (s.step === 2) mountReview();
  if (s.step === 3) {
    $('#brief').oninput = (e) => {
      const t = e.target,
        a = t.selectionStart,
        b = t.selectionEnd;
      const redraw = !!s.result;
      s.brief = t.value;
      invalidateVoice();
      changed(false);
      if (redraw) {
        render();
        $('#brief').focus({ preventScroll: true });
        $('#brief').setSelectionRange(a, b);
      } else $('[data-a="runPreview"]').disabled = !s.brief.trim();
    };
    if ($('#keepSample'))
      $('#keepSample').onchange = (e) => {
        s.keep = e.target.checked;
        changed();
      };
  }
}
function conflict(error) {
  if (error.message === 'Writing stopped. Your draft is unchanged.')
    return say('Stopped. Your setup is unchanged.');
  if (/Generate and approve a sample/.test(error.message)) {
    invalidateVoice();
    changed();
    return say('The approved instructions have changed. Generate a fresh sample to review.');
  }
  if (!/pending change|changed during setup/.test(error.message)) throw error;
  const s = work();
  invalidateVoice();
  s.regenerate = true;
  s.step = 1;
  changed();
  render();
  modal(
    'Review the saved files',
    muted(esc(error.message)) +
      muted(
        'Your working copy is still here. Once the files are settled, generate the set again to compare it with the latest saved version.',
      ) +
      btn('checkFiles', 'Open instructions', 'BookOpenText', 'primary full') +
      btn('close', 'Back to setup', '', 'outline full'),
  );
}
async function prepareFiles() {
  const s = work();
  if (!s.regenerate && s.files) return true;
  if (!save()) return false;
  busy = 'profile';
  analysisBegan = Date.now();
  window.scrollTo(0, 0);
  render();
  try {
    const proposal = await api.prepareVoice(v().id);
    s.words = proposal.words;
    s.coverage = proposal.coverage;
    if (s.closeRead && !device.simulated && !proposal.files.some((f) => f.reading)) s.readingNote = true;
    else delete s.readingNote;
    s.files = proposal.files.map((f) =>
      ruleState.merge(
        f,
        s.files?.find((n) => n.key === f.key),
      ),
    );
    if (!selectedFile()?.items.length) s.key = s.files.find((f) => f.items.length)?.key || 'style';
    findingIndex = 0;
    s.regenerate = false;
    invalidateVoice();
    changed();
    return true;
  } catch (error) {
    conflict(error);
    return false;
  } finally {
    clearInterval(analysisClock);
    busy = '';
    render();
  }
}
async function changeStep(num) {
  const n = Number(num),
    s = work();
  if (!canVisit(n)) return;
  if (n === 2 && !(await prepareFiles())) return;
  if (model.ready) s.checked = s.modelId;
  s.step = n;
  retryMessage = '';
  setupTab = 'rules';
  changed();
  go('flow');
  if (n === 2 && s.readingNote) {
    say('Qwen found no usable extra rules. Review the measured patterns or try more writing.');
    delete s.readingNote;
  }
}
async function setupAction(method) {
  const s = work();
  busy = method;
  retryMessage = '';
  render();
  try {
    const status = await api.setup({ id: s.modelId, method });
    rememberModel(status);
    if (status.ready) {
      s.checked = s.modelId;
      changed();
    }
  } catch (error) {
    s.checked = null;
    retryMessage = error.message;
    rememberModel(await api.model(s.modelId));
  } finally {
    busy = '';
    render();
  }
}
async function sampleVoice() {
  const s = work();
  if (!s.brief.trim() || !canVisit(3) || !save()) return;
  busy = 'testVoice';
  render();
  try {
    s.result = await api.testVoice(v().id);
    s.approved = false;
    s.outdated = false;
    changed();
  } catch (error) {
    conflict(error);
  } finally {
    busy = '';
    rememberModel(await api.model(s.modelId));
    render();
    if (s.result && !s.approved && !dlg.open)
      $('[data-a="approveVoice"]')?.scrollIntoView({ block: 'nearest' });
  }
}
async function finishVoice() {
  const s = work();
  if (!s.approved || !s.result || !canVisit(3) || !save()) return;
  busy = 'finish';
  render();
  try {
    const id = v().id;
    const finished = await api.finishVoice(id);
    db = finished.state;
    dirty = false;
    await voiceTraining.sourcesChanged(id);
    resetPreview();
    forgetVoice(id);
    md.cache.set(id, finished.published);
    md.update.set(id, 'Setup saved');
    busy = '';
    if (db.project && !s.keep) {
      go('voices');
      say('Instructions saved. Select this set in Write.');
      return;
    }
    newDraft(
      s.keep ? s.result.text : '',
      id,
      s.keep ? s.brief.trim().split(/\s+/).slice(0, 7).join(' ') : '',
      s.keep ? s.brief : '',
    );
  } catch (error) {
    conflict(error);
  } finally {
    busy = '';
    if (page === 'flow') render();
  }
}
const flowActions = {
  begin() {
    return startSetup(0);
  },
  manage() {
    return startSetup(0);
  },
  resumeSetup() {
    return startSetup();
  },
  checkLibrary: resolveLibrary,
  reconcile(which) {
    const s = work();
    if (which === 'live') {
      s.samples = structuredClone(v().samples);
      s.examples = v().examples !== false;
      invalidateVoice();
      s.regenerate = true;
      s.step = 1;
    }
    delete s.libraryChanged;
    close();
    changed();
    render();
  },
  pickModel(id) {
    const s = work();
    if (s.modelId === id) return;
    s.modelId = id;
    invalidateVoice();
    retryMessage = '';
    changed();
    render();
  },
  verify() {
    return setupAction('verify');
  },
  download() {
    return setupAction('download');
  },
  file() {
    return setupAction('file');
  },
  craftOnly() {
    if (db.started || !model.ready) return;
    db.modelId = work().modelId;
    newDraft('', '');
    say('Writing craft is on. Add a personal voice at any time in Voices.');
  },
  afterSetup() {
    return changeStep(1);
  },
  review() {
    return changeStep(2);
  },
  readAgain() {
    work().regenerate = true;
    invalidateVoice();
    changed();
    return changeStep(2);
  },
  nextVoiceReview() {
    return changeStep(3);
  },
  step: changeStep,
  ruleFile(key) {
    work().key = key;
    findingIndex = 0;
    setupTab = 'rules';
    changed();
    render();
  },
  ruleView(tab) {
    setupTab = tab;
    render();
  },
  checkFiles() {
    close();
    openFiles(v().id);
  },
  resetRule() {
    const f = selectedFile();
    modal(
      'Restore ' + f.key + '.md?',
      muted('This replaces just this file in setup. You can edit it again before saving.') +
        btn('useRule:generated', 'Use generated text', 'Sparkles', 'primary full') +
        (f.before ? btn('useRule:saved', 'Use saved version', 'History', 'outline full') : '') +
        btn('close', 'Cancel', '', 'quiet full'),
    );
  },
  useRule(which) {
    const f = selectedFile();
    ruleState.reset(f, which);
    findingIndex = 0;
    invalidateVoice();
    close();
    setupTab = 'rules';
    changed();
    render();
  },
  briefExample() {
    const s = work();
    const options = [
      ...prompts,
      'Write a short note to a friend about the first rain after a long, hot summer.',
      'A baker opens the shop before sunrise. Describe the first ten minutes in one paragraph.',
    ];
    s.brief = options[(options.indexOf(s.brief) + 1) % options.length];
    invalidateVoice();
    changed();
    render();
    $('#brief').focus();
  },
  runPreview: sampleVoice,
  approveVoice() {
    if (work().result) {
      work().approved = true;
      changed();
      render();
      $('[data-a="finishVoice"]').scrollIntoView({ block: 'nearest' });
    }
  },
  unapprove() {
    work().approved = false;
    changed();
    render();
  },
  finishVoice,
};
