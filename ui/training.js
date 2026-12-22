'use strict';

// This controller keeps temporary briefs and blind votes out of the library.
// Training receives source IDs and editable prompts. Only the main process
// can load original targets, verify model packs or write adapter weights.
const voiceTraining = (() => {
  const screens = ['writing', 'examples', 'plan', 'compare'];
  const names = ['Writing', 'Examples', 'Train', 'Compare'];
  const defaults = [
    'A neighbour returns a spare key after many years. Write the opening in first person. No dialogue.',
    'A child wants to stop piano lessons. Write the exchange in four lines, without explaining how anyone feels.',
    'Close a scene at a laundrette on the day it changes hands. Keep the focus on one physical detail.',
  ];
  const modelName = (id) => (id === 'qwen4' ? 'Qwen3 · 4B Instruct' : 'Qwen3 · 1.7B');
  const panes = new Map();
  let s,
    pending = false;
  const fresh = (id) => ({
    id,
    screen: 'home',
    status: null,
    works: null,
    modelId: 'qwen17',
    selected: null,
    prompts: [...defaults],
    approved: false,
    trial: null,
    reveal: null,
    votes: [],
    misses: [],
    index: 0,
    run: null,
    error: '',
    extra: null,
    prompt: 'A visitor in an empty house finds a sign that somebody has been there. Write two sentences.',
  });
  const call = (op, args = {}, voiceId = s.id) => api.training({ op, voiceId, ...args });
  const visible = (pane) => page === 'training' && pane === s && pane.id === v().id;
  function setStatus(id, status) {
    device.versions = [
      ...device.versions.filter((x) => x.voiceId !== id),
      ...status.versions.map(({ id: versionId, name, modelId, stale }) => ({
        voiceId: id,
        id: versionId,
        name,
        modelId,
        stale,
      })),
    ];
  }
  async function refresh(pane) {
    const status = await call('status', {}, pane.id);
    if (panes.get(pane.id) !== pane) return;
    if (!pane.status && !status.models.some((m) => m.id === pane.modelId && m.ready)) {
      pane.modelId = status.models.find((m) => m.ready)?.id || 'qwen17';
    }
    pane.status = status;
    setStatus(pane.id, status);
  }
  function forget(id) {
    if (id === undefined) {
      panes.clear();
      s = null;
      device.versions = [];
    } else {
      panes.delete(id);
      if (s?.id === id) s = null;
      device.versions = device.versions.filter((x) => x.voiceId !== id);
    }
  }
  async function sourcesChanged(id) {
    const trained = device.versions.some((x) => x.voiceId === id);
    const trial = panes.get(id)?.trial;
    forget(id);
    if (trial) await call('discard', { trial: trial.trial }, id).catch(() => {});
    if (trained) {
      try {
        setStatus(id, await call('status', {}, id));
      } catch {
        say('Check the trained version under Fine-tuning before writing.');
      }
    }
  }
  async function open(id, screen = 'home') {
    if (!save()) return;
    const sources = db.voices.filter((x) => !x.unconfigured);
    const voiceId = (
      byId(sources, id) ||
      byId(sources, db.trainingSource) ||
      sources[0] ||
      byId(db.voices, db.voice)
    ).id;
    if (db.trainingSource !== voiceId) {
      db.trainingSource = voiceId;
      changed();
    }

    const pane = panes.get(voiceId) || fresh(voiceId);
    s = pane;
    panes.set(voiceId, pane);
    pane.screen = screen;
    pane.error = '';
    go('training');
    if (v().unconfigured) return;
    try {
      await refresh(pane);
    } catch (e) {
      pane.error = e.message;
      pane.status = null;
    }
    if (visible(pane)) render();
  }
  function redraw() {
    const list = $('.ft-index');
    const y = list?.scrollTop || 0;
    render();
    if ($('.ft-index')) $('.ft-index').scrollTop = y;
  }
  function show(screen) {
    close();
    s.screen = screen;
    render();
    window.scrollTo(0, 0);
    $('.ft-page h1')?.focus({ preventScroll: true });
  }
  function collectionPicker() {
    const choices = db.voices.filter((x) => !x.unconfigured);
    return (
      '<div class="ftCollection"><label>Training source<select id="trainingSource">' +
      choices
        .map(
          (x) =>
            '<option value="' +
            x.id +
            '" ' +
            (x === v() ? 'selected' : '') +
            '>' +
            esc(x.name) +
            (x.trainingOnly ? '' : ' · Voice samples') +
            '</option>',
        )
        .join('') +
      '</select></label>' +
      btn('ft-create', 'New collection', 'Plus', 'outline small') +
      (v().trainingOnly ? btn('ft-files', 'Documents', 'Files', 'outline small') : '') +
      '<small>' +
      (v().trainingOnly
        ? 'These files are only used for training and evaluation.'
        : 'Using enabled samples from this instruction set. Create a separate collection to use different documents.') +
      '</small></div>'
    );
  }
  function newCollection() {
    modal(
      'New training collection',
      muted('Keep training documents separate from your projects and writing instructions.') +
        '<label>Collection name<input id="ft-collection" maxlength="60" placeholder="Short fiction"></label>' +
        cancel(btn('ft-created', 'Create collection', 'Check', 'primary')),
    );
    $('#ft-collection').focus();
  }
  function createCollection() {
    const el = $('#ft-collection');
    const name = el.value.trim();
    if (!name || db.voices.some((x) => x.name.toLowerCase() === name.toLowerCase())) {
      el.setCustomValidity('Choose a unique collection name.');
      return el.reportValidity();
    }
    const source = {
      id: uid(),
      name,
      modelId: defaultModel(),
      trainingOnly: true,
      examples: false,
      notes: [],
      samples: [],
    };
    db.voices.push(source);
    db.trainingSource = source.id;
    changed();
    go('trainingFiles');
  }
  function deleteCollection() {
    const id = v().id;
    if (!v().trainingOnly) return;
    if (db.drafts.some((x) => x.adapterVoiceId === id))
      return say('Choose another model on the drafts using this collection first.');
    forget(id);
    db.voices = db.voices.filter((x) => x.id !== id);
    delete db.trainingSource;
    changed();
    return open();
  }

  const link = (key, t, icon = '', disabled = false) =>
    btn('ft-' + key, t, icon, 'quiet small', disabled ? 'disabled' : '');
  const next = (key, t, disabled = false) => primary('ft-' + key, t, disabled);
  const pill = (text, shade = '') => `<span class="ft-pill ${shade}">${esc(text)}</span>`;
  const hint = (text, alert = false) =>
    `<div class="ft-hint ${alert ? 'ft-warn' : ''}">${ico(alert ? 'TriangleAlert' : 'Info', 18)}<div>${text}</div></div>`;
  const data = (title, value) => `<div class="hrow ft-data"><span>${title}</span><b>${value}</b></div>`;
  const item = (icon, t, sub, extra = '', shade = '') => `<div class="ft-line">
      <span class="ft-tile ${shade}">${ico(icon, 21)}</span><div class="ft-grow"><strong>${esc(t)}</strong><small>${esc(sub)}</small></div>${extra}</div>`;
  const footer = (back, action, helper = '', title = 'Back') =>
    `<div class="ft-foot">${link(back, title, 'ArrowLeft')}<span class="ft-grow ft-note">${helper}</span>${action}</div>`;
  const cancel = (submit, action = 'Cancel') =>
    `<div class="ft-foot">${btn('close', action, '', 'quiet')}<span class="ft-grow"></span>${submit}</div>`;
  const textBox = (t) => `<div class="ft-prose" dir="auto">${esc(t)}</div>`;
  const title = (t) => `<h1 tabindex="-1">${esc(t)}</h1>`;
  function steps(n, locked = false) {
    return (
      `<nav class="ft-steps" aria-label="Fine-tuning progress">` +
      names
        .map((name, i) => {
          const key = screens[i],
            current = n === i,
            done = i < n;
          const enabled = !current && !locked && (done || (i === 1 && canSplit()) || (i === 2 && s.approved));
          return btn(
            'ft-' + key,
            `<span>${done ? ico('Check', 15) : i + 1}</span>${name}`,
            '',
            current ? 'ft-current' : done ? 'ft-done' : '',
            current ? 'disabled aria-current="step"' : enabled ? '' : 'disabled',
          );
        })
        .join('<i></i>') +
      '</nav>'
    );
  }
  function heading(n, t, desc) {
    return steps(n) + title(t) + `<p class="ft-intro">${desc}</p>`;
  }
  function trainingSteps() {
    return `<section><h2>How it works</h2>
      ${item('BookOpenText', 'Choose what to teach', 'Pick finished work. Review the passages Tern will learn from.')}
      ${item('Laptop', 'Train on your Mac', 'Save a version you can select in Write. Your original model and instructions stay intact.', '', 'ft-blue')}
      ${item('Eye', 'Compare the writing', 'Read two versions of each scene without labels. Decide which sounds more like you.', '', 'ft-orange')}
      </section>`;
  }
  function home() {
    const versionCount = s.status.versions.length;

    const needsPack = s.status.supported && !s.status.models.some((m) => m.ready);
    return `<div class="ft-hero">
      <div class="tag">${ico('Feather', 16)} ${esc(v().name)}</div>
      ${title('Train a writing model')}
      <p>Teach Tern the rhythms of your prose with passages you choose. Compare samples before you decide to use it.</p>
      ${s.trial ? next('resume', s.reveal ? 'Review results' : 'Compare writing') : needsPack ? next('install', 'Prepare training pack') : s.approved ? next('plan', 'Continue setup') : next('writing', 'Choose writing')}
    </div>
    ${needsPack ? hint('<b>Set up before choosing passages.</b> Quit Tern and open Prepare Training.command from your download. Quitting clears unsaved training selections and trial results. ' + link('writing', 'Preview writing choices', 'BookOpen')) : ''}
    <div class="ft-home">
      ${trainingSteps()}
      <section class="ft-panel ft-pad">
      <div class="hrow"><span class="tag">Training source</span>${ico('Feather')}</div>
      <h2>${esc(v().name)}</h2>
<small>${v().trainingOnly ? 'Training collection' : 'Voice samples'}</small>
      <hr>
      ${data('Library', active().length + ' enabled pieces')}
${data('Saved versions', versionCount)}
${data('Comparison model', modelName(v().modelId || 'qwen4'))}

      <hr>
      ${versionCount ? link('manage', 'Trained versions (' + versionCount + ')', 'History') : link('why', 'When should I fine-tune?', 'CircleHelp')}
      </section>
    </div>
    ${s.status.problem ? hint(esc(s.status.problem), true) : ''}`;
  }
  const trainWorks = () => s.works.filter((w) => w.role === 'train');
  const checkWorks = () => s.works.filter((w) => w.role === 'check');
  const trainPairs = () => trainWorks().flatMap((w) => w.pairs);
  const kept = () => trainPairs().filter((p) => !p.skip);
  const checks = () => checkWorks().flatMap((w) => w.pairs);
  function splitProblem() {
    if (!s.works || s.works.filter((w) => !w.duplicate && w.pairs.length).length < 2)
      return 'Add at least two distinct pieces in the library. Short passages and duplicates may be left out.';
    if (trainPairs().length < 3)
      return 'Choose at least three training passages. You can add longer pieces in the library.';
    if (!checks().length) return 'Set one complete work to Check only.';
    if (checks().length > 40) return 'Choose fewer check works. Up to 40 passages can be held back.';
    return '';
  }
  const canSplit = () => !splitProblem();
  function pairProblem() {
    const pairs = kept();
    if (pairs.length < 3 || pairs.length > 120) return 'Include between 3 and 120 examples.';
    if (pairs.some((p) => !p.brief.trim())) return 'Fill in each included brief.';
    if (pairs.some((p) => /<\||<\/?think\s*>/i.test(p.brief)))
      return 'Remove model control tags from briefs.';
    return '';
  }
  async function loadWorks() {
    const pane = s;
    if (!pane.works) {
      const action = $('[data-a="ft-writing"]');
      if (action) {
        action.disabled = true;
        action.textContent = 'Preparing passages…';
      }
      let works;
      try {
        works = await call('works');
      } catch (error) {
        if (visible(pane)) redraw();
        throw error;
      }
      if (!visible(pane)) return;
      // Keep each document on exactly one side of the split. Hold out the
      // smallest eligible work so a small library retains enough train pairs.
      const eligible = works.filter((w) => !w.duplicate && w.pairs.length);
      const held =
        eligible.length > 1 && eligible.reduce((a, b) => (a.pairs.length < b.pairs.length ? a : b));
      pane.works = works.map((w) => ({
        ...w,
        role: !eligible.includes(w) ? 'out' : held === w ? 'check' : 'train',
        pairs: w.pairs.map((p) => ({ ...p, brief: p.brief.slice(0, 400), skip: false, title: w.title })),
      }));
    }
    show('writing');
  }
  function writing() {
    const reason = splitProblem();
    return (
      heading(
        0,
        'Choose your writing',
        'Choose your own finished work. Set one whole piece aside so Tern can check its progress without learning from it.',
      ) +
      `<div class="hrow ft-wrap"><strong>From your library</strong>
    <span class="ft-count">${trainWorks().length} to train &nbsp; · &nbsp; ${checkWorks().length} to check</span></div>
    ${
      s.works.length
        ? `<section class="ft-panel ft-list">${s.works
            .map((w, i) =>
              item(
                w.duplicate ? 'Files' : 'FileText',
                w.title,
                format(w.words) + ' words · ' + w.pairs.length + ' passages',
                w.duplicate
                  ? pill('Duplicate excluded', 'ft-grey')
                  : !w.pairs.length
                    ? pill('Too short', 'ft-grey')
                    : `<select aria-label="Use ${esc(w.title)}" data-ft-role="${i}">${[
                        ['train', 'Train'],
                        ['check', 'Check only'],
                        ['out', 'Leave out'],
                      ]
                        .map(
                          ([value, label]) =>
                            `<option value="${value}" ${w.role === value ? 'selected' : ''}>${label}</option>`,
                        )
                        .join('')}</select>`,
                w.role === 'check' ? 'ft-blue' : w.role === 'out' ? 'ft-orange' : '',
              ),
            )
            .join('')}</section>`
        : ''
    }
    <div class="hrow ft-wrap ft-mini"><small>Only enabled, readable pieces from ${esc(v().name)} appear here.</small>
      ${btn(v().trainingOnly ? 'ft-files' : 'ft-samples', v().trainingOnly ? 'Manage documents' : 'Manage voice samples', 'Files', 'outline small')}</div>
    ${reason ? hint(esc(reason), true) : hint('Keep related drafts together. Leave out work by others. You can exclude quotations and private details on the next screen.')}
    ${footer('home', next('examples', 'Review examples', !!reason), reason ? '' : trainPairs().length + ' candidate passages')}`
    );
  }
  function examples() {
    const pairs = trainPairs(),
      index = Math.max(
        0,
        pairs.findIndex((p) => p.id === s.selected),
      );
    const current = pairs[index],
      included = kept().length,
      reason = pairProblem();
    s.selected = current.id;
    let n = 0;
    const groups = trainWorks()
      .map((w) => {
        // Limit the number of buttons recreated on every selection in big collections.
        if (pairs.length > 120 && !w.pairs.includes(current)) {
          const start = n;
          n += w.pairs.length;
          return btn(
            'ft-pair:' + start,
            esc(w.title) + ' (' + w.pairs.filter((p) => !p.skip).length + '/' + w.pairs.length + ')',
            'BookOpen',
          );
        }
        return (
          `<p>${esc(w.title)}</p>` +
          w.pairs
            .map((p, j) => {
              const selected = p === current;
              return btn(
                'ft-pair:' + n++,
                'Passage ' + (j + 1),
                p.skip ? 'Minus' : p.brief.trim() ? 'CircleCheck' : 'TriangleAlert',
                selected ? 'ft-selected' : '',
                'aria-pressed="' + selected + '" title="' + esc(p.text.slice(0, 100)) + '"',
              );
            })
            .join('')
        );
      })
      .join('');
    return (
      heading(
        1,
        'Review the examples',
        'Check each practice brief against your original words. You can change the brief or leave out the entire example.',
      ) +
      `<section class="ft-panel ft-pairs">
        <div class="ft-index">${groups}</div>
        <div class="ft-passage">
          <div class="hrow"><b>${esc(current.title)}</b>${current.skip ? pill('Left out', 'ft-grey') : pill('Included')}</div>
          <label for="ft-brief" class="tag">Practice brief · editable</label>
          <textarea id="ft-brief" maxlength="400" rows="3" dir="auto">${esc(current.brief)}</textarea>
          <small>Briefs can contain preceding text, including skipped passages. Edit any private details here.</small>
          <hr>
          <div class="hrow"><span class="tag">Your original passage</span><small>${words(current.text)} words</small></div>
          ${textBox(current.text)}
          <div class="hrow ft-wrap">
            ${btn('ft-skip', current.skip ? 'Include passage' : 'Leave out', current.skip ? 'Plus' : 'Minus', 'outline small')}
            <div class="flex">
            ${link('pair:' + Math.max(index - 1, 0), 'Previous', 'ChevronLeft', !index)}
            ${link('pair:' + ((index + 1) % pairs.length), index === pairs.length - 1 ? 'First' : 'Next', 'ChevronRight')}
            </div>
          </div>
        </div>
      </section>
      <div class="hrow ft-wrap ft-mini">
        ${link('held', checks().length + ' check passages kept separate', 'Lock')}
        <div class="flex">
        ${included > 120 ? link('sample', 'Sample 120 passages', 'ListFilter') : ''}
        ${included ? link('clear', 'Leave out all', 'Minus') : link('include', 'Include all', 'Plus')}
        </div>
      </div>
      ${footer('writing', next('approve', 'Approve ' + included + ' examples', !!reason), '<span id="ft-included">' + (reason || included + ' of ' + pairs.length + ' included') + '</span>')}`
    );
  }

  const ready = () =>
    s.status.supported && !s.status.problem && s.status.models.some((m) => m.id === s.modelId && m.ready);
  function plan() {
    const status = s.status;
    const picked = status.models.find((m) => m.id === s.modelId);
    const issue =
      status.problem ||
      (!status.supported
        ? 'Local fine-tuning needs Apple silicon and macOS 14 or later.'
        : !picked?.ready
          ? picked?.error || 'Prepare this model pack to start training.'
          : '');
    return (
      heading(
        2,
        'Train a new version',
        'Choose the model for this voice. Fine-tuning needs a separate MLX pack, even if you already write with the same model.',
      ) +
      `<div class="ft-grid">
    ${status.models
      .map((m) =>
        btn(
          'ft-model:' + m.id,
          `<div><strong>${modelName(m.id)}</strong>
      <small>${m.id === 'qwen17' ? 'Try first on 16 GB · 0.97 GB of weights' : 'More demanding · 2.26 GB of weights'}</small>
      ${m.ready ? pill('Installed') : pill('Needs setup', 'ft-orange')}</div>`,
          m.id === s.modelId ? 'CircleCheck' : 'CircleDashed',
          'ft-panel ft-model' + (m.id === s.modelId ? ' ft-chosen' : ''),
          'aria-pressed="' + (m.id === s.modelId) + '"',
        ),
      )
      .join('')}
    </div>
    <div class="ft-panel ft-pad ft-block">
      <div class="hrow ft-wrap"><strong class="flex">${ico('Laptop')} ${esc(device.chip)} · ${status.memory} GB memory</strong>
      ${link('refresh', 'Check again', 'RefreshCw')}</div>
      <div class="hrow ft-wrap"><small>${kept().length} approved examples · ${checks().length} check passages</small>
      ${link('details', 'Training details', 'Settings2')}</div>
      <hr>
      <div class="hrow ft-wrap"><div><b>Three blind comparisons</b><small>Use fresh tasks to judge the result.</small></div>
        ${btn('ft-prompts', 'Review briefs', 'Pencil', 'outline small')}</div>
    </div>
    ${
      issue
        ? hint(
            esc(issue) +
              (status.supported && !picked?.ready
                ? ' ' + link('install', 'How to install', 'FolderOpen')
                : ''),
            true,
          )
        : hint(
            '<b>Plug in your Mac and close other heavy apps.</b> Tern verifies the pack before training. Writing assistance pauses until the comparison is ready. This can take a while.',
          )
    }
    ${footer('examples', next('start', 'Start training', !ready()), 'Experimental · Runs on this Mac')}`
    );
  }
  function running() {
    const r = s.run;
    return (
      steps(2, true) +
      `<section class="ft-run">
      <div class="flex"><span class="ft-tile">${ico(r.paused ? 'Pause' : 'Feather', 30)}</span>
      <div>${title(r.stopping ? 'Stopping…' : r.paused ? 'Training paused' : 'Training your voice')}
      <p class="ft-intro">${esc(v().name)} · ${modelName(s.modelId)} · ${kept().length} examples</p></div></div>
      <div class="ft-panel ft-pad">
      <div class="hrow"><strong role="status" id="ft-stage">${esc(r.phase)}</strong><b id="ft-percent">${r.progress}%</b></div>
      <progress id="ft-meter" aria-label="Training progress" value="${r.progress}" max="100"></progress>
      ${item('BookOpenText', 'Learn from your examples', 'Update a separate add-on. Keep the original model and instructions.')}
      ${item('Eye', 'Prepare three comparisons', 'Write each scene with the add-on switched off and on.', '', 'ft-blue')}
      </div>
      ${hint(r.paused ? 'Keep this session open. Resume when you’re ready, or stop to discard the unfinished version.' : 'Keep Tern open. After review, save the version and choose it in Write.')}
      <div class="ft-foot">${link('stop', 'Stop', 'Square', r.stopping)}
      <span class="ft-grow"></span>
      ${btn('ft-pause', r.paused ? 'Resume' : 'Pause', r.paused ? 'Play' : 'Pause', 'outline small', r.pausable && !r.stopping && !r.wait ? '' : 'disabled')}</div>
    </section>`
    );
  }
  function progress(event) {
    if (!s?.run || s.run.everyday || !visible(s)) return;
    const r = s.run;
    r.progress = Math.min(100, Math.max(0, Number(event.progress) || 0));
    if (event.phase) r.phase = event.phase;
    r.pausable = !!event.pausable;
    if ($('#ft-meter')) {
      $('#ft-meter').value = r.progress;
      $('#ft-percent').textContent = r.progress + '%';
      $('#ft-stage').textContent = r.phase;
      $('[data-a="ft-pause"]').disabled = !r.pausable || r.stopping || r.wait;
    }
  }
  const votes = [
    ['a', 'Prefer A'],
    ['b', 'Prefer B'],
    ['tie', 'Tie'],
    ['neither', 'Neither'],
  ];
  function compare() {
    const n = s.index,
      scene = s.trial.scenes[n];
    const cards = ['a', 'b']
      .map(
        (key) => `<section class="ft-panel ft-pad">
       <span class="tag">Version ${key.toUpperCase()}</span>
       ${textBox(scene[key])}
       <label class="flex"><input type="checkbox" data-ft-miss="${key}" ${s.misses[n][key] ? 'checked' : ''}>Missed the brief</label>
    </section>`,
      )
      .join('');
    return (
      steps(3, true) +
      `<div class="hrow ft-wrap">${title('Which sounds more like you?')}${pill('Scene ' + (n + 1) + ' of 3')}</div>
      <div class="hrow ft-wrap ft-mini"><p>Read both versions. The order can change with each scene.</p>${link('fair', 'How we compare', 'Info')}</div>
      <div class="ft-task"><b class="tag">The brief</b><p>${esc(scene.prompt)}</p></div>
      <div class="ft-grid ft-duo">${cards}</div>
      <div class="ft-votes">${votes.map(([key, label]) => btn('ft-vote:' + key, label, s.votes[n] === key ? 'Check' : '', 'outline' + (s.votes[n] === key ? ' ft-chosen' : ''), 'aria-pressed="' + (s.votes[n] === key) + '"')).join('')}</div>
      ${footer(n ? 'previous' : 'keep', next('next', n === 2 ? 'Reveal results' : 'Next scene', !s.votes[n]), 'Trial retained until you quit.', n ? 'Previous scene' : 'Discard trial')}`
    );
  }
  const identity = (i, key) =>
    key === 'tie' ? 'Tie' : key === 'neither' ? 'Neither' : s.reveal.tuned[i] === key ? 'Tuned' : 'Base';
  const misses = (i) => ['a', 'b'].filter((key) => s.misses[i][key]);
  function results() {
    const tuned = s.reveal.wins,
      base = s.votes.filter((key, i) => identity(i, key) === 'Base').length;
    const missed = s.misses.some((_, i) => s.misses[i][s.reveal.tuned[i]]);
    return `<div class="hrow ft-mini"><span class="tag">Blind comparison</span>${link('fair', 'Test details', 'Info')}</div>
    ${title(tuned === base ? 'No clear favourite' : tuned > base ? 'You preferred the tuned voice' : 'You preferred the base voice')}
    <p class="ft-intro">You compared the same ${modelName(s.modelId)} model with this add-on off and on. Your everyday setup hasn’t changed.</p>
    <section class="ft-scores">
    ${[
      [tuned, 'Tuned voice'],
      [base, 'Base voice'],
      [3 - tuned - base, 'Tie or neither'],
    ]
      .map(([n, label]) => `<div><strong>${n} <span>of 3</span></strong>${label}</div>`)
      .join('')}
    </section>
    <section class="ft-panel ft-block ft-table"><table>
    <thead><tr><th>Scene</th><th>Tuned version</th><th>You preferred</th><th>Missed brief</th></tr></thead>
    <tbody>${s.trial.scenes
      .map(
        (scene, i) =>
          `<tr><td>${link('read:' + i, 'Scene ' + (i + 1), 'ArrowUpRight')}</td><td>${s.reveal.tuned[i].toUpperCase()}</td><td><b>${identity(i, s.votes[i])}</b></td><td>${
            misses(i)
              .map((key) => identity(i, key))
              .join(', ') || '—'
          }</td></tr>`,
      )
      .join('')}
    </tbody></table></section>
    ${
      s.trial.overlap
        ? hint(
            'The copying check found wording from your source material. Saving is on hold. ' +
              link('match', 'Review the match', 'Quote'),
            true,
          )
        : hint(
            (missed ? 'One or more tuned samples missed the brief. ' : '') +
              'Three scenes offer a first impression. Check for copied phrases. You can save the version for later or keep your current setup.',
            missed || tuned <= base,
          )
    }
    <div class="ft-foot">${s.trial.overlap ? '' : link('everyday', 'Compare with base setup', 'Eye')}${link('retry', 'Refine', 'RotateCcw')}<span class="ft-grow"></span>
      ${btn('ft-keep', 'Keep current', '', 'outline') + next('name', 'Save version', !!s.trial.overlap)}
    </div>`;
  }
  function everyday() {
    const running = !!s.run;
    const current = v().modelId || 'qwen4',
      name = 'Base model';

    const sample = (label, t) => `<section class="ft-panel ft-pad">
      <span class="tag">${label}</span>${textBox(t)}</section>`;
    return (
      title('Compare with the base setup') +
      `<p class="ft-intro">${v().trainingOnly ? 'Both versions use shared craft and editorial review.' : 'Both versions use the source’s instructions, enabled examples and editorial review.'} The underlying model can also change. This comparison doesn’t affect the blind vote.</p>
      <div class="ft-task"><b class="tag">The brief</b><p>${esc(s.prompt)}</p></div>` +
      (running
        ? `<div class="ft-panel ft-pad"><div class="working"><i></i><span id="stage" role="status">${s.run.stopping ? 'Stopping…' : 'Writing both versions locally…'}</span></div></div>
        <div class="ft-foot">${link('stop', 'Stop comparison', 'Square', s.run.stopping)}</div>`
        : `<div class="ft-grid ft-duo">
          ${sample('Current · ' + modelName(current) + ' · ' + name, s.extra.current)}
          ${sample('Candidate · ' + modelName(s.modelId) + ' · Tuned', s.extra.candidate)}
        </div>
        ${s.trial.overlap ? hint('The copying check found wording from your source material. Saving is on hold. ' + link('match', 'Review the match', 'Quote'), true) : ''}
        ${footer('backresults', next('everyday', 'Try another brief', !!s.trial.overlap), '', 'Back to results')}`)
    );
  }
  async function compareCurrent() {
    const input = $('#ft-everyday');
    if (!input || !s.reveal || s.trial.overlap) return;
    const prompt = input.value.trim();
    if (!prompt) {
      input.setCustomValidity('Give both versions a task.');
      input.reportValidity();
      return;
    }
    s.prompt = prompt;
    s.extra = null;
    s.run = { everyday: true, stopping: false };
    busy = 'training';
    show('everyday');
    try {
      s.extra = await call('everyday', { trial: s.trial.trial, prompt });
      if (s.extra.overlap) s.trial.overlap = s.extra.overlap;
    } catch (error) {
      if (!s.run.stopping || !/stopp|cancel|abort/i.test(error.message)) throw error;
    } finally {
      busy = '';
      s.run = null;
      show(s.extra ? 'everyday' : 'results');
    }
  }
  function manage() {
    const { versions } = s.status;
    return `<span class="tag">${esc(v().name)}</span>
    ${title('Trained versions')}
    <p class="ft-intro">In Write, choose a saved version under Writing model. Each draft can use different instructions.</p>
    <div class="ft-panel ft-list">

    ${versions
      .map((x, i) =>
        item(
          'Feather',
          x.name,
          modelName(x.modelId) + ' · ' + x.count + ' examples · ' + x.wins + ' of 3 preferred',
          `<div class="flex">${x.stale ? pill('Source changed', 'ft-orange') : pill('Saved')}${ib('ft-version:' + i, 'Manage ' + x.name, 'MoreHorizontal')}</div>`,
          'ft-blue',
        ),
      )
      .join('')}
    </div>
    ${versions.some((x) => x.stale) ? hint('A source has changed. Delete the affected version and train again with the writing you want to keep.', true) : ''}
    ${!versions.length ? hint('You haven’t saved a trained version of this voice yet.') : ''}
    ${s.trial ? hint('A trial version is waiting for your decision. ' + link('resume', 'Review', 'ChevronRight')) : ''}
    <div class="ft-foot">${link('home', 'Fine-tuning', 'ArrowLeft')}<span class="ft-grow"></span>
      ${s.trial ? '' : btn('ft-writing', 'New version', 'Plus', 'outline')}
      ${next('editor', 'Go to writing')}</div>`;
  }
  const views = { home, writing, examples, plan, running, compare, results, everyday, manage };
  function view() {
    const intro = v().unconfigured
      ? `<div class="ft-hero">
          <div class="tag">${ico('Layers3', 16)} Optional</div>
          ${title('Train a writing model')}
          <p>Start a collection of finished writing. Its documents stay separate from your projects and saved instructions.</p>
          ${primary('ft-create', 'New training collection')}
        </div>
        <div class="ft-home">
          ${trainingSteps()}
          <section class="ft-panel ft-pad">
            <div class="tag">${ico('Laptop', 16)} Before you start</div>
            <h2>What you’ll need</h2>
            <p>Choose at least two pieces you wrote. Set one aside to check the results.</p>
            <hr>
            <small>Training requires Apple silicon, macOS 14 or later and 16 GB of memory. Use Prepare Training.command from your download to install a training pack.</small>
          </section>
        </div>`
      : s?.error
        ? hint(esc(s.error), true) + btn('training', 'Try again', 'RefreshCw', 'outline small')
        : busyLabel;
    return space(
      'Fine-tuning',
      `<div class="ft-page ft-stage-${s.screen}">${s.status && ['home', 'manage'].includes(s.screen) ? collectionPicker() : ''}${s.status ? views[s.screen]() : intro}</div>`,
      (s.status && !['home', 'manage'].includes(s.screen)
        ? `<span class="ft-voice">${ico('Feather', 15)} ${esc(v().name)}</span>`
        : '') +
        (s.status && s.screen !== 'manage' && !s.run
          ? btn('ft-manage', 'Versions', 'History', 'outline small')
          : ''),
    );
  }
  function modalActions(key, n) {
    switch (key) {
      case 'ft-why':
        return modal(
          'When to fine-tune',
          muted(
            'Start with editable instructions. Try training when you have several finished pieces with recurring habits that are hard to describe.',
          ) +
            muted(
              'The model can learn patterns in your rhythm, dialogue or pacing. A small or repetitive collection can lead to copied passages. Keep changing story facts in your project notes.',
            ) +
            cancel(next('writing', 'Choose writing'), 'Close'),
        );
      case 'ft-held':
        return modal(
          'Check passages',
          muted('Tern uses these separate works to evaluate progress without learning from them.') +
            checkWorks()
              .map((w) => `<h3>${esc(w.title)}</h3>` + w.pairs.map((p) => textBox(p.text)).join('<hr>'))
              .join('<hr>') +
            btn('close', 'Done', '', 'outline full'),
        );
      case 'ft-details':
        return modal(
          'Training details',
          muted(
            'The local worker trains a small set of extra weights called an adapter. It requires the exact matching pack each time you use it.',
          ) +
            data('Local model', s.modelId === 'qwen4' ? 'Qwen3 · 4B Instruct 2507' : modelName(s.modelId)) +
            data('Method', '4-bit MLX · QLoRA') +
            data('Learns from', 'Approved passages only') +
            data('Compares', 'Three new scenes') +
            muted(
              'Pack sizes describe weights on disk. Training requires additional memory and space. A small collection may overfit. Review every result.',
            ) +
            btn('ft-install', 'Pack setup instructions', 'FolderOpen', 'outline full'),
        );
      case 'ft-install':
        return modal(
          'Prepare a training pack',
          muted(
            'Use an Apple silicon Mac with at least 16 GB of memory and macOS 14 or later. Internet is needed once, unless you have an offline Training Assets folder.',
          ) +
            `<ol class="ft-install"><li>Quit Tern. Unsaved training selections, edited practice briefs and trial results will be lost. Saved versions stay on this Mac.</li>
        <li>In the folder from your Tern download, double-click <b>Prepare Training.command</b> beside Tern.app.</li>
        <li>In Terminal, choose <b>${s.modelId === 'qwen17' ? '1' : '2'}</b> for ${modelName(s.modelId)}. Wait for setup to finish.</li>
        <li>Reopen Tern and choose <b>Fine-tuning</b> in the sidebar.</li></ol>` +
            muted(
              'The helper prepares only the runtime and selected model. Your writing stays on this Mac. Training and writing work offline after setup.',
            ) +
            btn('close', 'Got it', 'Check', 'primary full'),
        );
      case 'ft-prompts':
        return modal(
          'Comparison briefs',
          muted(
            'Set three different tasks that aren’t in your writing samples. Both versions will receive the same briefs.',
          ) +
            s.prompts
              .map(
                (p, i) =>
                  `<label>Scene ${i + 1}<textarea data-ft-prompt maxlength="400" rows="3" dir="auto">${esc(p)}</textarea></label>`,
              )
              .join('') +
            cancel(next('setprompts', 'Use briefs')),
        );
      case 'ft-start':
        if (!ready() || !s.approved || pairProblem()) return;
        return modal(
          'Start local training?',
          muted(
            'Train ' +
              esc(v().name) +
              ' on ' +
              kept().length +
              ' approved passages using ' +
              modelName(s.modelId) +
              '. Tern will also generate six samples for your review.',
          ) +
            muted(
              'Only include writing you have permission to use. Training may reproduce phrases. Treat saved versions as private, even if you later remove the original writing.',
            ) +
            muted('Keep Tern open. The current model will be available again after the run.') +
            cancel(btn('ft-confirm', 'Start training', 'Play', 'primary')),
        );
      case 'ft-stop':
        return modal(
          'Stop training?',
          muted(
            'Stopping removes the unfinished version. Your approved examples stay ready for another attempt.',
          ) + cancel(btn('ft-cancel', 'Stop & discard', 'Square', 'danger primary'), 'Continue'),
        );
      case 'ft-fair':
        return modal(
          'What changes between A and B?',
          muted(
            'Only the voice add-on. Both versions use the same local ' +
              modelName(s.modelId) +
              ' pack, instructions and scene brief. Tern shuffles the order for each pair.',
          ) +
            muted(
              'Library excerpts and the editorial pass stay off for both runs. Switching to this pack for everyday writing can also change model size or format.',
            ) +
            btn('close', 'Got it', '', 'primary full'),
        );
      case 'ft-everyday':
        modal(
          'Compare with base setup',
          muted(
            'Give the original model and tuned candidate the same task. This extra scene uses the full writing process, including editorial review.',
          ) +
            `<label>New brief<textarea id="ft-everyday" maxlength="400" rows="4" dir="auto">${esc(s.prompt)}</textarea></label>` +
            cancel(next('compare-now', 'Generate both')),
        );
        return $('#ft-everyday').focus();
      case 'ft-read': {
        const scene = s.trial.scenes[n];
        return modal(
          'Scene ' + (n + 1),
          muted(esc(scene.prompt)) +
            ['a', 'b']
              .map(
                (k) =>
                  tag(
                    k.toUpperCase() +
                      ' · ' +
                      identity(n, k) +
                      (s.votes[n] === k ? ' · Your pick' : '') +
                      (s.misses[n][k] ? ' · Missed brief' : ''),
                  ) + textBox(scene[k]),
              )
              .join('<hr>'),
        );
      }
      case 'ft-match': {
        const overlap = s.trial.overlap;
        return modal(
          'A passage looks familiar',
          muted(
            'Tern found matching wording from ' +
              esc(overlap.source) +
              ' in a generated sample. The match below ignores punctuation and letter case.',
          ) +
            textBox(overlap.match) +
            muted(
              'Review examples from that work. Exclude repetitive passages and try again. A clean check can still miss a copy.',
            ) +
            cancel(next('retry', 'Review examples'), 'Back'),
        );
      }
      case 'ft-name':
        if (!s.reveal || s.trial.overlap) return;
        modal(
          'Save this version',
          muted(
            'Keep the add-on with ' +
              esc(v().name) +
              '. This leaves the six personal Markdown files editable.',
          ) +
            `<label>Version name<input id="ft-name" maxlength="40" value="Version ${s.status.versions.length + 1}"></label>` +
            muted(
              'Select this version in Write under Writing model. Saving leaves all drafts and instruction settings unchanged.',
            ) +
            cancel(btn('ft-save', 'Save version', 'Check', 'primary')),
        );
        return $('#ft-name').select();
      case 'ft-keep':
      case 'ft-retry':
        return modal(
          'Discard this trial?',
          muted(
            'The trial weights and comparison results will be removed. Your existing versions and original writing stay unchanged.',
          ) +
            cancel(
              btn(
                key === 'ft-retry' ? 'ft-rebuild' : 'ft-discard',
                'Discard trial',
                'Trash2',
                'danger primary',
              ),
            ),
        );
      case 'ft-version': {
        const x = s.status.versions[n];
        return modal(
          x.name,
          muted(
            modelName(x.modelId) +
              ' · ' +
              x.count +
              ' examples · ' +
              new Date(x.created).toLocaleDateString(),
          ) +
            tag('Used in') +
            muted(
              esc(
                db.drafts
                  .filter((d) => d.adapterId === x.id && d.adapterVoiceId === s.id)
                  .map((d) => byId(db.projects, d.projectId).name + ' / ' + (d.title || 'Untitled'))
                  .join(', ') || 'No drafts',
              ),
            ) +
            tag('Learned from') +
            x.sources.map((t) => `<p class="ft-source">${ico('FileText', 15)} ${esc(t)}</p>`).join('') +
            muted(
              'Removing a source doesn’t undo training. To remove its influence, delete this version and train again without that work.',
            ) +
            cancel(btn('ft-delete:' + n, 'Delete version', 'Trash2', 'outline'), 'Done'),
        );
      }
      case 'ft-delete':
        return modal(
          'Delete this version?',
          muted(
            'This permanently deletes ' +
              esc(s.status.versions[n].name) +
              ' and its learned weights. The original model, documents, drafts and Markdown files stay intact.',
          ) + cancel(btn('ft-remove:' + n, 'Delete version', 'Trash2', 'danger primary')),
        );
    }
  }

  function clearTrial(pane) {
    pane.trial = null;
    pane.reveal = null;
    pane.votes = [];
    pane.misses = [];
    pane.index = 0;
    pane.extra = null;
  }
  async function begin() {
    if (!ready() || !s.approved || pairProblem() || s.trial || !save()) return;
    const pane = s;
    const other = [...panes.values()].find((x) => x.trial && x !== pane);
    if (other) {
      return modal(
        'Finish the other trial first',
        muted(
          'A trial is waiting for review in ' +
            esc(byId(db.voices, other.id)?.name || 'another voice') +
            '. Save or discard it before starting a new run.',
        ) + cancel(btn('training:' + other.id, 'View other voice', 'Feather', 'primary')),
      );
    }
    const job = {
      modelId: pane.modelId,
      train: kept().map((p) => ({ id: p.id, brief: p.brief.trim() })),
      valid: checks().map((p) => p.id),
      prompts: pane.prompts,
    };
    busy = 'training';
    pane.run = {
      phase: 'Checking the training pack…',
      progress: 0,
      paused: false,
      pausable: false,
      wait: false,
      stopping: false,
    };
    show('running');
    try {
      const result = await call('train', job);
      clearTrial(pane);
      pane.trial = result;
      pane.misses = result.scenes.map(() => ({ a: false, b: false }));
    } catch (error) {
      if (pane.run.stopping && /stopp|cancel|abort/i.test(error.message)) {
        pane.stopped = true;
      } else throw error;
    } finally {
      busy = '';
      pane.run = null;
      show(pane.trial ? 'compare' : 'plan');
      if (pane.stopped) {
        pane.stopped = false;
        say('Stopped. Your current writing setup is unchanged.');
      }
    }
  }
  async function control(key) {
    const r = s.run;
    if (!r || r.stopping) return;
    if (key === 'ft-stop' && r.everyday) key = 'ft-cancel';
    if (key === 'ft-stop') return modalActions(key);
    if (key === 'ft-cancel') {
      close();
      r.stopping = true;
      redraw();
      try {
        await call('stop');
      } catch (e) {
        if (s.run === r) {
          r.stopping = false;
          redraw();
          throw e;
        }
      }
      return;
    }
    if (key === 'ft-pause' && r.pausable && !r.wait) {
      r.wait = true;
      redraw();
      try {
        await call('pause', { paused: !r.paused });
        r.paused = !r.paused;
      } finally {
        r.wait = false;
        if (s.run === r) redraw();
      }
    }
  }
  async function transact(key, arg) {
    const pane = s,
      n = Number(arg);
    if (key === 'training' || key === 'ft-versions')
      return open(arg, key === 'ft-versions' ? 'manage' : 'home');
    if (key === 'ft-create') return newCollection();
    if (key === 'ft-created') return createCollection();
    if (key === 'ft-files' && v().trainingOnly) return go('trainingFiles');
    if (key === 'ft-samples' && !v().trainingOnly) {
      db.voice = v().id;
      changed();
      return go('library');
    }
    if (key === 'ft-dropCollection' && v().trainingOnly) {
      if (db.drafts.some((x) => x.adapterVoiceId === v().id))
        return say('Choose another model on the drafts using this collection first.');
      return confirmAction(
        'Delete training collection?',
        v().name +
          ' and all its saved versions and training documents will be removed. Your original files stay untouched.',
        'ft-dropConfirmed',
        'Delete collection',
      );
    }
    if (key === 'ft-dropConfirmed') return deleteCollection();

    if (!pane || !visible(pane)) return;
    const validPair = () => trainPairs().find((p) => p.id === s.selected);
    switch (key) {
      case 'ft-home':
        return show('home');
      case 'ft-refresh':
      case 'ft-manage':
      case 'ft-plan':
        close();
        await refresh(pane);
        if (visible(pane)) show(key === 'ft-manage' ? 'manage' : 'plan');
        return;
      case 'ft-writing':
        return loadWorks();
      case 'ft-examples':
        if (canSplit()) show('examples');
        return;
      case 'ft-pair': {
        s.selected = trainPairs()[n].id;
        redraw();
        $('.ft-selected')?.scrollIntoView({ block: 'nearest' });
        $('.ft-prose').scrollTop = 0;
        return;
      }
      case 'ft-skip':
        validPair().skip = !validPair().skip;
        s.approved = false;
        return redraw();
      case 'ft-sample': {
        // Draw from the currently included passages without restoring exclusions.
        const eligible = kept();
        const keep = new Set(
          Array.from({ length: 120 }, (_, i) => eligible[Math.round((i * (eligible.length - 1)) / 119)]),
        );
        for (const p of eligible) p.skip = !keep.has(p);
        s.approved = false;
        return redraw();
      }
      case 'ft-include':
      case 'ft-clear':
        for (const p of trainPairs()) p.skip = key === 'ft-clear';
        s.approved = false;
        return redraw();
      case 'ft-approve':
        if (!canSplit() || pairProblem()) return;
        pane.approved = true;
        await refresh(pane);
        if (visible(pane)) show('plan');
        return;
      case 'ft-model':
        s.modelId = arg;
        return redraw();
      case 'ft-setprompts': {
        const inputs = [...dlg.querySelectorAll('[data-ft-prompt]')];
        const prompts = inputs.map((el) => el.value.trim());
        const normal = prompts.map((t) => t.toLowerCase());
        const bad = normal.findIndex((t, i) => !t || normal.indexOf(t) !== i);
        if (bad >= 0) {
          inputs[bad].setCustomValidity('Give each scene a different brief.');
          inputs[bad].reportValidity();
          return;
        }
        s.prompts = prompts;
        return close();
      }
      case 'ft-backresults':
        s.extra = null;
        return show('results');
      case 'ft-resume':
        return show(s.reveal ? 'results' : 'compare');
      case 'ft-vote':
        s.votes[s.index] = arg;
        redraw();
        $('[data-a="ft-next"]').focus({ preventScroll: true });
        return;
      case 'ft-next':
        if (!s.votes[s.index]) return;
        if (s.index < 2) {
          s.index++;
          return show('compare');
        }
        pane.reveal = await call('reveal', { trial: s.trial.trial, votes: s.votes });
        if (visible(pane)) show('results');
        return;
      case 'ft-previous':
        s.index--;
        return show('compare');
      case 'ft-rebuild':
      case 'ft-discard': {
        const source = pane.trial.overlap?.source;
        await call('discard', { trial: pane.trial.trial });
        clearTrial(pane);
        pane.approved = false;
        if (visible(pane)) {
          if (source) pane.selected = trainPairs().find((p) => p.title === source)?.id;
          show(key === 'ft-rebuild' ? 'examples' : 'home');
        }
        return;
      }
      case 'ft-save': {
        const field = $('#ft-name'),
          name = field.value.trim();

        if (!name || s.status.versions.some((x) => x.name.toLowerCase() === name.toLowerCase())) {
          field.setCustomValidity('Enter a unique version name.');
          return field.reportValidity();
        }
        await call('save', { trial: s.trial.trial, name, activate: false });
        clearTrial(pane);
        pane.approved = false;
        await refresh(pane);
        if (visible(pane)) {
          show('manage');
          say('Version saved. Choose it under Writing model in Write.');
        }
        return;
      }
      case 'ft-remove': {
        const selected = s.status.versions[n];
        if (db.drafts.some((d) => d.adapterId === selected.id && d.adapterVoiceId === pane.id)) {
          close();
          return say('Choose another model on the drafts using this version first.');
        }
        await call('delete', { id: selected.id });
        await refresh(pane);
        if (visible(pane)) {
          close();
          redraw();
          say('Version removed.');
        }
        return;
      }

      case 'ft-editor':
        return toEditor();
      default:
        return modalActions(key, n);
    }
  }
  function toEditor() {
    go('editor');
    if (doc()) openPanel('ask', !!doc().review);
  }
  async function act(key, arg) {
    if (busy === 'training') return control(key);
    if (pending) return;
    if (key === 'ft-confirm') return begin();
    if (key === 'ft-compare-now') return compareCurrent();
    pending = true;
    try {
      return await transact(key, arg);
    } finally {
      pending = false;
    }
  }
  document.addEventListener('change', (e) => {
    if (page !== 'training' || busy) return;
    const t = e.target,
      d = t.dataset;
    if (t.id === 'trainingSource') return dispatch('training:' + t.value);
    if (d.ftRole !== undefined) {
      s.works[+d.ftRole].role = t.value;
      s.approved = false;
      redraw();
      $('[data-ft-role="' + d.ftRole + '"]')?.focus({ preventScroll: true });
    }
    if (d.ftMiss) s.misses[s.index][d.ftMiss] = t.checked;
  });
  document.addEventListener('input', (e) => {
    if (page !== 'training' || busy || e.target.id !== 'ft-brief') return;
    trainPairs().find((p) => p.id === s.selected).brief = e.target.value;
    s.approved = false;
    const reason = pairProblem();
    $('[data-a="ft-approve"]').disabled = !!reason;
    $('.ft-steps [data-a="ft-plan"]').disabled = true;
    $('#ft-included').textContent = reason || kept().length + ' of ' + trainPairs().length + ' included';
  });
  return { act, view, forget, sourcesChanged, progress };
})();
