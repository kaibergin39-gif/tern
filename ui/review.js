'use strict';
// Only a working copy is edited here. The selected Markdown becomes active
// once a test piece has been approved and saved in Review voice.
let analysisClock,
  analysisBegan = 0,
  findingIndex = 0,
  draftIndex = -1;
const pieceCount = (n) => format(n) + (n === 1 ? ' document' : ' documents');
function chooseSamples() {
  const s = work(),
    count = active().length,
    deep = s.closeRead !== false,
    current = s.files && !s.regenerate;
  const mode = (id, title, copy, isSelected) =>
    btn(
      'readMode:' + id,
      '<i class="radioMark">' +
        (isSelected ? ico('Check', 14) : '') +
        '</i><span><b>' +
        title +
        '</b><small>' +
        copy +
        '</small></span>',
      '',
      'readMethod',
      'aria-pressed="' + isSelected + '"',
    );
  const switched = current && s.coverage?.mode === 'deep' && s.coverage.modelId !== s.modelId;
  const subtitle = switched
    ? 'Your current reading is from ' +
      esc(modelStatus(s.coverage.modelId).name) +
      '. Read again with ' +
      esc(model.name) +
      ' or review the existing instructions.'
    : current
      ? 'Your instructions are ready. Change the selection to read again or continue to your review.'
      : 'Choose pieces that sound like you. Tern will turn patterns in the selected writing into instructions you can edit.';
  const preview = device.simulated
    ? '<div class="readNote">Preview · The three essays include a recorded Qwen 4B reading. Other selections use Quick scan. Changes last until you reload.</div>'
    : '';
  return {
    title: 'Add your writing',
    desc: subtitle,
    body:
      '<div class="readLayout"><div class="readDocs">' +
      samplePanel() +
      (s.files && s.regenerate
        ? '<div class="readNote">Your refinements will carry over. Files edited as Markdown keep their text, with fresh suggestions available to add.</div>'
        : '') +
      preview +
      '</div><div role="complementary" class="methods"><h2>How should Tern read?</h2>' +
      mode(
        'deep',
        'Deep reading',
        'Read every section with ' +
          esc(model.name) +
          '. Study language, structure and voice, then check suggestions against the text.',
        deep,
      ) +
      mode(
        'quick',
        'Quick scan',
        'Measure sentence patterns, paragraphs and punctuation without running the model.',
        !deep,
      ) +
      '<div class="readTime">' +
      ico(deep ? 'BookOpenText' : 'Zap', 17) +
      '<span>' +
      (deep
        ? 'Allow several minutes. Book-length work can take hours. You can follow each pass.'
        : 'Useful for a first look. You can switch to a deep reading later.') +
      '</span></div></div></div>',
    foot:
      backBtn('step:0', 'Set up') +
      '<div class="flex">' +
      (current ? btn('readAgain', 'Read again', 'RefreshCw', 'quiet small') : '') +
      primary(
        'review',
        current ? 'Review instructions' : count ? 'Analyse ' + pieceCount(count) : 'Analyse writing',
        !count || !!busy || s.libraryChanged,
      ) +
      '</div>',
  };
}
function readingProgress() {
  clearInterval(analysisClock);
  analysisClock = setInterval(() => {
    if (!$('#elapsed')) return clearInterval(analysisClock);
    const seconds = Math.floor((Date.now() - analysisBegan) / 1000);
    $('#elapsed').textContent = Math.floor(seconds / 60) + 'm ' + String(seconds % 60).padStart(2, '0') + 's';
  }, 1000);
  return {
    title: 'Reading your writing',
    desc: pieceCount(active().length) + ' · ' + esc(model.name) + ' · On this Mac',
    body:
      '<section class="paper progressPaper"><div class="hrow">' +
      busyLabel +
      '<span id="elapsed">0m 00s</span></div>' +
      '<progress id="passBar" aria-label="Progress in the current phase"></progress><div id="passCount">Measuring sentence and paragraph patterns…</div>' +
      '<ol class="readPhases"><li class="now">Measure patterns</li><li>Study language, structure and voice</li><li>Check the proposed instructions</li></ol></section>' +
      '<div id="pauseInfo" class="afterRead">Keep Tern open while it reads. You can use other apps. Your current voice stays active until you approve the new instructions.</div>',
    foot:
      btn('stop', 'Cancel reading', 'Square', 'quiet') +
      (device.simulated
        ? ''
        : btn('pauseReading', 'Pause after this pass', '', 'outline', 'aria-pressed="false"')),
  };
}
function updateAnalysis(a) {
  if (!$('#passCount')) return;
  const review = a.phase === 'review',
    phase = a.phase === 'measure' ? 0 : review ? 2 : 1;
  document
    .querySelectorAll('.readPhases li')
    .forEach((el, i) => (el.className = i === phase ? 'now' : i < phase ? 'past' : ''));
  if (!a.total) return;
  $('#passBar').max = a.total;
  $('#passBar').value = a.index - 1;
  $('#passCount').textContent =
    (review ? 'Check ' : 'Pass ') +
    a.index +
    ' of ' +
    a.total +
    (a.groups > 1 ? ' · ' + (a.overview ? 'Overview' : 'Section') + ' ' + a.group + ' of ' + a.groups : '') +
    (a.found ? ' · ' + format(a.found) + ' possible rules' : '') +
    (a.tokens ? ' · Reading…' : '');
}
function readingDetails() {
  const s = work(),
    c = s.coverage;
  if (!c) return;
  const measured =
    format(c.scanned) +
    ' words measured' +
    (c.scanned < s.words
      ? ' from ' +
        format(s.words) +
        ' words. Long works use spaced sections for sentence and paragraph statistics.'
      : '.');
  const details =
    c.mode === 'deep'
      ? '<h3>' +
        esc(modelStatus(c.modelId).name) +
        '</h3>' +
        muted(
          (c.recorded ? 'Recorded reading of the fictional essays. ' : '') +
            (c.full
              ? 'Tern divides the selected writing into sections and reads each one for language, structure and voice. '
              : 'Tern reads representative passages. ') +
            c.completed +
            ' of ' +
            c.jobs +
            ' reading passes finished across ' +
            pieceCount(c.read) +
            '.',
        ) +
        muted(
          format(c.candidates) +
            ' initial suggestions. ' +
            c.checked +
            ' of ' +
            c.checks +
            ' editorial checks finished. Qwen checks a shortlist for each feature against its cited passages and can rewrite or drop weak suggestions.',
        ) +
        (c.failed
          ? muted(c.failed + ' reading passes returned no usable suggestions or did not finish.')
          : '') +
        muted('A passage shows where a suggestion came from. Check the interpretation before you keep it.')
      : '';
  modal(
    'How Tern read your writing',
    '<div class="readingReport"><h3>' +
      pieceCount(c.documents) +
      ' · ' +
      format(s.words) +
      ' words</h3>' +
      muted(measured) +
      details +
      '<h3>' +
      c.model +
      ' model suggestions · ' +
      c.measured +
      ' measured patterns</h3>' +
      muted(
        'Only the enabled Markdown goes into your instructions. The excerpts beside each rule help you review it. You can separately choose to include writing examples when drafting.',
      ) +
      '</div>' +
      btn('close', 'Back to instructions', 'ArrowLeft', 'outline full'),
  );
}
function sourceText(ref) {
  const sample = byId(work().samples, ref.id);
  if (!sample?.enabled || ref.start < 0 || ref.end > sample.text.length || ref.start >= ref.end) return null;
  return { sample, quote: sample.text.slice(ref.start, ref.end) };
}
const sourceName = (item) =>
  item.kind === 'measured' ? 'Measured' : item.kind === 'user' ? 'Your rule' : 'Model';
function evidencePane(f) {
  const item = f.items[findingIndex];
  if (!item)
    return (
      '<div class="evidenceEmpty">' +
      ico('BookOpenText', 22) +
      '<h3>Source passages</h3>' +
      muted('Select a suggestion to see where it came from.') +
      '</div>'
    );
  const excerpts = item.sources
    .map((ref, i) => {
      const source = sourceText(ref);
      if (!source) return '';
      const { sample, quote } = source;
      return (
        '<div class="excerpt"><div>' +
        ico('FileText', 14) +
        '<b>' +
        esc(sample.title) +
        '</b></div><blockquote>' +
        esc(quote.length > 380 ? quote.slice(0, 378) + '…' : quote) +
        '</blockquote>' +
        btn('seePassage:' + i, 'Read in context' + ico('ArrowRight', 13), '', 'link small') +
        '</div>'
      );
    })
    .join('');
  return (
    '<div class="whyTop">' +
    ico(item.kind === 'model' ? 'Sparkles' : item.kind === 'user' ? 'Pencil' : 'Search', 16) +
    (item.kind === 'model'
      ? 'Model interpretation · ' +
        item.sources.length +
        (item.sources.length === 1 ? ' passage' : ' passages')
      : item.kind === 'user'
        ? 'Your instruction'
        : 'Measured pattern') +
    '</div>' +
    '<h3>' +
    esc(item.label) +
    '</h3>' +
    muted(esc(item.evidence || 'You wrote this instruction. It has no linked passages.')) +
    (item.original !== item.rule
      ? '<div class="wasRule"><b>Original suggestion</b>' +
        muted(esc(item.original)) +
        btn('undoFinding', 'Restore original', 'RotateCcw', 'link small') +
        '</div>'
      : '') +
    excerpts
  );
}
function findingRows(f) {
  const list = f.items
    .map(
      (item, i) =>
        '<div class="findingRow ' +
        (item.include ? '' : 'excluded') +
        (i === findingIndex ? ' picked' : '') +
        '">' +
        '<input type="checkbox" data-finding="' +
        i +
        '" aria-label="Include ' +
        esc(item.label) +
        '" ' +
        (item.include ? 'checked' : '') +
        '>' +
        btn(
          'showFinding:' + i,
          '<span class="findingTitle">' +
            esc(item.label) +
            '<small class="badge ' +
            item.kind +
            '">' +
            (item.rule !== item.original ? 'Refined' : sourceName(item)) +
            '</small></span>' +
            '<span class="ruleSentence">' +
            esc(item.rule) +
            '</span>',
          '',
          'findingText',
          'aria-pressed="' + (findingIndex === i) + '"',
        ) +
        btn(
          'refine:' + i,
          '<span>Refine</span>',
          'Pencil',
          'refineLink',
          'aria-label="Refine ' + esc(item.label) + '"',
        ) +
        '</div>',
    )
    .join('');
  return (
    (f.rawEdited
      ? '<div class="rawReminder">Your Markdown is preserved. These checks show which suggestions match complete lines. ' +
        btn('ruleView:edit', 'See all text', '', 'link small') +
        '</div>'
      : '') +
    (!f.enabled
      ? '<div class="rawReminder">This file is off. Enable it above to use these instructions.</div>'
      : '') +
    (list ||
      '<div class="emptyRules"><h3>' +
        (f.text
          ? 'Custom Markdown'
          : 'No clear ' + (f.key === 'dialogue' ? 'dialogue' : 'writing') + ' pattern here') +
        '</h3>' +
        muted(
          f.text
            ? 'Open Markdown to read or edit this file.'
            : 'You can leave this file empty, add your own rule or include more writing.',
        ) +
        btn(
          f.text ? 'ruleView:edit' : 'step:1',
          f.text ? 'View Markdown' : 'Add writing',
          f.text ? 'FileText' : 'Plus',
          'link small',
        ) +
        '</div>')
  );
}
function reviewFiles() {
  const s = work(),
    f = selectedFile(),
    c = s.coverage;
  if (!f.items[findingIndex]) findingIndex = 0;
  const nav = ['style', 'structure', 'tone', 'punctuation', 'dialogue', 'editing']
    .map((key) => {
      const n = s.files.find((x) => x.key === key);
      return btn(
        'ruleFile:' + key,
        '<span>' +
          fileDetails[key][0] +
          '</span><small>' +
          (!n.enabled ? 'Off' : n.rawEdited ? 'MD' : n.items.filter((x) => x.include).length) +
          '</small>',
        fileDetails[key][2],
        '',
        'aria-pressed="' + (f.key === key) + '" title="' + key + '.md"',
      );
    })
    .join('');
  const tabs = [
    ['rules', 'Rules'],
    ['edit', 'Markdown'],
    ['preview', 'Preview'],
    ...(f.before ? [['compare', 'Changes']] : []),
  ]
    .map(([key, title]) => btn('ruleView:' + key, title, '', '', 'aria-pressed="' + (key === setupTab) + '"'))
    .join('');
  const source =
    setupTab === 'rules'
      ? '<div id="findings" aria-label="Suggested instructions">' + findingRows(f) + '</div>'
      : setupTab === 'edit'
        ? '<textarea id="setupText" aria-label="' +
          f.key +
          '.md instruction text" spellcheck="false" maxlength="12000"></textarea>'
        : setupTab === 'compare'
          ? '<div class="setupHistory">' +
            mdCompare({ ...f, text: f.before, enabled: f.beforeEnabled, pending: f }) +
            '</div>'
          : '<div class="mdPreview">' +
            (f.text ? previewMarkdown(f.text) : muted('No instructions in this file.')) +
            '</div>';
  const summary = c
    ? btn(
        'readingDetails',
        pieceCount(c.documents) +
          ' · ' +
          c.measured +
          ' measured · ' +
          c.model +
          ' from Qwen' +
          ico('Info', 15),
        '',
        'readingDetails',
      )
    : btn('readAgain', 'Generate detailed instructions', 'Sparkles', 'link small');
  const caution = !c
    ? 'This setup uses an earlier reading. Your Markdown has been kept.'
    : c.mode === 'deep' && (c.completed < c.jobs || c.checked < c.checks)
      ? 'Some passes didn’t finish. Review the partial results or read again.'
      : c.recorded
        ? 'Recorded Qwen reading · Sample essays'
        : device.simulated
          ? 'Preview · Measured patterns only'
          : c.mode === 'quick'
            ? 'Quick scan · Measured patterns only'
            : '';
  return {
    title: 'Review instructions',
    desc: 'These personal rules sit above the shared craft files. Select a rule to see its source, refine it or leave it out.',
    body:
      '<div class="summaryLine">' +
      summary +
      (caution ? '<span>' + esc(caution) + '</span>' : '') +
      btn('step:1', 'Change writing', 'Pencil', 'link small') +
      '</div>' +
      '<div class="reviewBoard ' +
      (setupTab === 'rules' ? '' : 'wideSheet') +
      '">' +
      '<div role="complementary" class="categories"><b>Instructions</b><nav aria-label="Instruction files">' +
      nav +
      '</nav>' +
      '<div class="byteBox"><progress id="setMeter" aria-label="Enabled instruction bytes" max="8000" value="' +
      setBytes() +
      '"></progress><span id="setSize"></span></div></div>' +
      '<section class="ruleSheet"><div class="sectionTop"><div><h2>' +
      fileDetails[f.key][0] +
      '</h2><small>' +
      f.key +
      '.md' +
      (f.key === 'editing' ? ' · Edits and review' : '') +
      '</small></div>' +
      '<label class="mdToggle"><input id="setupEnabled" type="checkbox" ' +
      (f.enabled ? 'checked' : '') +
      '><span></span>' +
      (f.enabled ? 'Enabled' : 'Disabled') +
      '</label></div>' +
      '<div class="sourceTabs"><nav>' +
      tabs +
      '</nav><div class="flex">' +
      (setupTab === 'rules' ? btn('addFinding', 'Add rule', 'Plus', 'link small') : '') +
      ib('resetRule', 'Choose generated or approved text', 'RotateCcw') +
      '</div></div>' +
      source +
      '</section>' +
      (setupTab === 'rules'
        ? '<div role="complementary" id="whyRule" aria-label="Evidence for the selected instruction">' +
          evidencePane(f) +
          '</div>'
        : '') +
      '</div>' +
      '<div id="sizeBlock" class="warning" role="alert" hidden></div>' +
      '<div class="summaryBottom"><label class="setupCheck"><input type="checkbox" id="setupExamples" ' +
      (s.examples ? 'checked' : '') +
      '>Include up to three writing excerpts as examples</label>' +
      '<span>' +
      ico('LockKeyhole', 14) +
      'Working copy · Save after voice approval</span></div>',
    foot: backBtn('step:1', 'Add writing') + primary('nextVoiceReview', 'Review voice', !!fileBlock()),
  };
}
function paintBudget() {
  const block = fileBlock();
  $('#setSize').textContent = format(setBytes()) + ' / 8,000 bytes';
  $('#setMeter').value = setBytes();
  $('#sizeBlock').hidden = !block;
  $('#sizeBlock').textContent = block;
  for (const a of ['step:3', 'nextVoiceReview']) $('[data-a="' + a + '"]').disabled = !!block;
  if (selectedFile().rawEdited) $('.categories [aria-pressed=true] small').textContent = 'MD';
}
function paintFinding(index, focus) {
  const top = $('#findings')?.scrollTop || 0;
  findingIndex = index;
  render();
  if ($('#findings')) {
    $('#findings').scrollTop = top;
    const target = $('[data-a="showFinding:' + index + '"]');
    if (target && focus) {
      target.focus({ preventScroll: true });
      const area = $('#findings').getBoundingClientRect(),
        box = target.getBoundingClientRect();
      if (box.bottom > area.bottom || box.top < area.top) target.scrollIntoView({ block: 'nearest' });
    }
  }
}
function findingChanged(index, focus = true) {
  invalidateVoice();
  changed();
  paintFinding(index, focus);
}
function mountReview() {
  const f = selectedFile();
  const t = $('#setupText');
  if (t) {
    t.value = f.text;
    t.oninput = () => {
      ruleState.raw(f, t.value);
      invalidateVoice();
      changed(false);
      paintBudget();
    };
  }
  for (const el of document.querySelectorAll('[data-finding]')) {
    el.onchange = () => {
      const i = +el.dataset.finding;
      ruleState.toggle(f, i, el.checked);
      findingChanged(i, false);
      $('[data-finding="' + i + '"]').focus({ preventScroll: true });
    };
  }
  $('#setupEnabled').onchange = (e) => {
    f.enabled = e.target.checked;
    findingChanged(findingIndex, false);
  };
  $('#setupExamples').onchange = (e) => {
    work().examples = e.target.checked;
    invalidateVoice();
    changed();
  };
  paintBudget();
}
function editFinding(index) {
  const f = selectedFile(),
    item = f.items[index];
  draftIndex = index;
  modal(
    item ? 'Refine this rule' : 'Add a rule',
    muted(esc(fileDetails[f.key][0] + ' · ' + f.key + '.md')) +
      '<label class="refineLabel" for="ruleDraft">Instruction for the writing model</label>' +
      '<textarea id="ruleDraft" rows="5" maxlength="1000" placeholder="Describe what the writer should do and when…">' +
      esc(item?.rule || '') +
      '</textarea>' +
      muted('This adds the rule to your working copy. You can try it before saving.') +
      '<div class="hrow">' +
      btn('close', 'Cancel', '', 'quiet') +
      btn('saveFinding', item ? 'Apply refinement' : 'Add rule', 'Check', 'primary') +
      '</div>',
  );
  const draft = $('#ruleDraft');
  draft.oninput = () => {
    $('[data-a="saveFinding"]').disabled = !draft.value.trim();
  };
  draft.oninput();
  draft.focus();
}
Object.assign(flowActions, {
  async pauseReading() {
    const el = $('[data-a="pauseReading"]'),
      pause = el.getAttribute('aria-pressed') !== 'true';
    el.setAttribute('aria-pressed', String(pause));
    el.textContent = pause ? 'Resume reading' : 'Pause after this pass';
    $('#pauseInfo').textContent = pause
      ? 'Finishing the current pass before pausing. Keep Tern open.'
      : 'Reading will continue on this Mac.';
    await api.readingPause(pause);
  },
  readMode(mode) {
    const s = work();
    if ((s.closeRead !== false) === (mode === 'deep')) return;
    s.closeRead = mode === 'deep';
    s.regenerate = true;
    invalidateVoice();
    changed();
    render();
  },
  readingDetails,
  showFinding(index) {
    paintFinding(+index, true);
    if (window.innerWidth <= 760) $('#whyRule').scrollIntoView({ block: 'nearest' });
  },
  refine(index) {
    editFinding(+index);
  },
  addFinding() {
    editFinding(-1);
  },
  saveFinding() {
    const f = selectedFile(),
      rule = $('#ruleDraft')
        .value.trim()
        .replace(/\s*[\r\n]+\s*/g, ' ');
    if (!rule) return;
    findingIndex = draftIndex;
    const i = f.items.findIndex((x) => x.rule === rule);
    if (i !== -1 && findingIndex !== i && findingIndex !== -1)
      return say('That rule already exists in this file.');
    if (findingIndex < 0) {
      ruleState.add(f, rule);
      findingIndex = f.items.findIndex((x) => x.rule === rule);
    } else ruleState.edit(f, findingIndex, rule);
    close();
    findingChanged(findingIndex);
  },
  undoFinding() {
    const f = selectedFile();
    ruleState.edit(f, findingIndex, f.items[findingIndex].original);
    findingChanged(findingIndex);
  },
  seePassage(index) {
    const item = selectedFile().items[findingIndex];
    const ref = item.sources[index],
      source = sourceText(ref);
    if (!source) return;
    const { sample, quote } = source;
    const left = Math.max(0, ref.start - 460),
      right = Math.min(sample.text.length, ref.end + 460);
    modal(
      sample.title,
      muted('Highlighted passage · ' + esc(item.label)) +
        '<div class="contextQuote">' +
        (left ? '…' : '') +
        esc(sample.text.slice(left, ref.start)) +
        '<mark>' +
        esc(quote) +
        '</mark>' +
        esc(sample.text.slice(ref.end, right)) +
        (right < sample.text.length ? '…' : '') +
        '</div>' +
        btn('close', 'Back to instructions', 'ArrowLeft', 'outline full'),
    );
    $('.contextQuote mark').scrollIntoView({ block: 'center' });
  },
});
