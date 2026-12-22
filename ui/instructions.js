'use strict';
/* The renderer holds proposals and display copies only. The main process
   reopens the approved set whenever it assembles a real request. */
Object.assign(icons, {
  HeaderType: '<path d="M5 5v14M19 5v14M5 12h14"/>',
  Unordered: '<path d="M9 6h12M9 12h12M9 18h12M3 6h1M3 12h1M3 18h1"/>',
  BoldType: '<path stroke-width="2.7" d="M6 4h7a4 4 0 0 1 0 8H6zM6 12h8a4 4 0 0 1 0 8H6z"/>',
  EmType: '<path d="M11 4h9M4 20h9M15 4 9 20"/>',
  Branch:
    '<circle cx="6" cy="5" r="2"/><circle cx="18" cy="8" r="2"/><circle cx="6" cy="19" r="2"/><path d="M6 7v10M18 10c0 6-12 0-12 7"/>',
  Raw: '<path d="m7 7-5 5 5 5M17 7l5 5-5 5M14 4l-4 16"/>',
});
const fileDetails = {
  style: ['Style', 'Word choice, imagery and sentence rhythm.', 'PenTool'],
  tone: ['Tone of voice', 'Point of view, warmth and formality.', 'Feather'],
  punctuation: ['Punctuation', 'Pauses, quotation marks and sentence endings.', 'Quote'],
  structure: ['Structure', 'Openings, paragraph breaks and pacing.', 'Layers3'],
  dialogue: ['Dialogue', 'Speech, character voices and attribution.', 'MessageSquareText'],
  editing: ['Editing', 'Rewrites, cuts and the editorial review pass.', 'SquarePen'],
};
// The shared layer has a dedicated instruction store. It is never a draft voice.
const mdCraftId = '__craft__';
const mdLimit = (id) => (id === mdCraftId ? 5000 : 8000);
const md = {
  id: '',
  personalId: '',
  key: 'style',
  tab: 'raw',
  timer: 0,
  local: null,
  cache: new Map(),
  problems: new Map(),
  reviewed: null,
  returnTo: null,
  update: new Map(),
  hidden: new Set(),
  suppressed: new Set(),
  batch: null,
};
const utfSize = (s) => new TextEncoder().encode(s).length;
const voiceName = (id) => (id === mdCraftId ? 'Writing craft' : byId(db.voices, id)?.name || 'Voice');
const mdScope = (id) =>
  id === mdCraftId ? 'Writing craft · All drafts with craft on' : 'Personal voice · ' + voiceName(id);
const filesFor = (id) => md.cache.get(id)?.files || [];
const currentFile = () => filesFor(md.id).find((f) => f.key === md.key);
const activeFile = (f) => f.enabled && !!f.text.trim();
const pendingFor = (id) => filesFor(id).filter((f) => f.pending);
const choiceOf = (f) => f.pending || f;
const enabledBytes = (id, change) =>
  filesFor(id).reduce((sum, f) => {
    const item = f.key === change?.key ? change : f;
    return sum + (item.enabled ? utfSize(item.text) : 0);
  }, 0);
function readFiles(id) {
  if (!id) return;
  try {
    const previous = filesFor(id)
      .filter((f) => f.pending)
      .map((f) => f.token)
      .join();
    const data = api.instructions(id);
    md.cache.set(id, data);
    md.problems.delete(id);
    if (
      previous !==
      pendingFor(id)
        .map((f) => f.token)
        .join()
    )
      md.hidden.delete(id);
    return data;
  } catch (e) {
    md.problems.set(id, e.message);
  }
}
function modifyFile(id, file, op, options = {}) {
  const data = api.instructions(id, { key: file.key, token: file.token, op, ...options });
  md.cache.set(id, data);
  md.problems.delete(id);
  md.hidden.delete(id);
  if (op === 'approve') {
    const updated = data.files.find((f) => f.key === file.key);
    const profile = byId(db.voices, id);
    if (profile?.unconfigured && !profile.manualInstructions && data.files.some(activeFile)) {
      profile.manualInstructions = true;
      changed();
    }
    md.update.set(id, updated.key + '.md · v' + updated.version);
    if (id === mdCraftId && updated.version !== file.version) {
      // A test made against the previous foundation cannot approve a voice.
      let invalidated = false;
      for (const profile of db.voices) {
        const s = profile.setup;
        if (!s?.result) continue;
        s.approved = false;
        s.outdated = true;
        s.result = null;
        invalidated = true;
      }
      if (invalidated) changed();
    }
    resetPreview();
  }
  refreshBadge();
  return data.files.find((f) => f.key === file.key);
}
function forgetVoice(id) {
  for (const collection of [md.cache, md.problems, md.update, md.hidden]) collection.delete(id);
}
function clearFileState() {
  for (const collection of [md.cache, md.problems, md.update, md.hidden, md.suppressed]) collection.clear();
  md.local = md.reviewed = md.returnTo = null;
  md.id = md.personalId = '';
  clearTimeout(md.timer);
  resetManualSignal();
}
function signalPreference() {
  return (
    '<label class="paper examples"><input type="checkbox" id="mdSuggest" ' +
    (db.suggestRules === false ? '' : 'checked') +
    '><span><b>Suggest instructions from my edits</b><small>Notice writing habits on this Mac, like replacing a dash with a full stop. Tern always asks before applying a rule.</small></span></label>'
  );
}
function draftLayers(d) {
  if (!d) return [];
  return [d.voice, d.craft !== false && mdCraftId].filter(Boolean);
}
function bannerLayer(d) {
  const active = draftLayers(d).filter((id) => !md.hidden.has(id));
  return (
    active.find((id) => md.problems.has(id) || pendingFor(id).length) ||
    active.find((id) => md.update.has(id))
  );
}
function fileAccess(d) {
  if (d.craft !== false && !md.cache.has(mdCraftId)) readFiles(mdCraftId);
  const n = draftLayers(d).reduce((sum, id) => sum + pendingFor(id).length, 0);
  const craftFirst =
    d.craft !== false && (!d.voice || (!pendingFor(d.voice).length && pendingFor(mdCraftId).length));
  return btn(
    craftFirst ? 'craftFiles' : 'instructions',
    '<span>Instructions</span>' + (n ? '<em>' + n + '</em>' : ''),
    'BookOpenText',
    'fileAccess' + (n ? ' hasPending' : ''),
    'title="Writing instructions" aria-label="Writing instructions"',
  );
}
function fileBanner(d) {
  const id = bannerLayer(d);
  if (!id) return '';
  const pending = pendingFor(id),
    notice = md.update.get(id),
    issue = md.problems.get(id);
  if (!(pending.length || notice || issue)) return '';
  const latest = pending[0];
  const title = issue
    ? 'Check instructions'
    : latest
      ? pending.length > 1
        ? pending.length + ' instruction changes'
        : latest.key +
          '.md · ' +
          (latest.pending.external
            ? 'Outside edit'
            : latest.pending.source === 'From your edits'
              ? 'Suggested rule'
              : 'Change proposed')
      : 'Instructions updated';
  const info =
    issue ||
    (latest
      ? latest.pending.source === 'From your edits'
        ? latest.pending.reason
        : 'Only approved rules are in use.'
      : id === mdCraftId
        ? notice
        : notice + ' · ' + voiceName(id));
  return (
    '<div role="status" class="ruleBanner ' +
    (latest || issue ? 'pending' : 'done') +
    '">' +
    ico(issue ? 'CircleAlert' : latest ? 'Branch' : 'CheckCircle2', 17) +
    '<div><b>' +
    (id === mdCraftId ? 'Writing craft · ' : '') +
    esc(title) +
    '</b><span>' +
    esc(info) +
    '</span></div>' +
    (latest && !issue
      ? btn('mdReviewNext', 'Review change' + (pending.length > 1 ? 's' : ''), '', 'bannerBtn')
      : btn(id === mdCraftId ? 'craftFiles' : 'instructions', 'View files', '', 'bannerBtn')) +
    ib('mdHide', latest ? 'Remind me later' : 'Dismiss', 'X') +
    '</div>'
  );
}
function refreshBadge() {
  if (!$('#mdAccess') || !doc()) return;
  $('#mdAccess').innerHTML = fileAccess(doc());
  $('#mdBanner').innerHTML = fileBanner(doc());
}
function resetManualSignal() {
  clearTimeout(md.signalTimer);
  md.batch = null;
}
function queueManualSignal(before, d) {
  if (!d.voice || db.suggestRules === false || !before.trim()) return;
  if (!md.batch || md.batch.id !== d.id) md.batch = { id: d.id, voice: d.voice, before };
  clearTimeout(md.signalTimer);
  md.signalTimer = setTimeout(finishManualSignal, 1250);
}
function finishManualSignal() {
  const batch = md.batch;
  resetManualSignal();
  if (!batch || !db || db.suggestRules === false) return;
  const d = byId(db.drafts, batch.id);
  if (!d || batch.voice !== d.voice) return;
  proposeSignal(d, TernSignals.fromEdit(batch.before, d.text));
}
const appendRule = (text, rule, key) => {
  const content = text.trimEnd() || '# ' + fileDetails[key][0] + '\n';
  return content + '\n- ' + rule.trim().replace(/\r?\n/g, '\n  ') + '\n';
};
function proposeSignal(d, signal) {
  if (!signal || !d.voice || db.suggestRules === false || md.suppressed.has(d.voice + signal.rule)) return;
  const all = readFiles(d.voice)?.files;
  const f = all?.find((f) => f.key === signal.key);
  if (
    !f ||
    !f.enabled ||
    f.pending ||
    all.some((n) => n.text.toLowerCase().includes(signal.rule.toLowerCase()))
  )
    return;
  try {
    modifyFile(d.voice, f, 'stage', {
      text: appendRule(f.text, signal.rule, f.key),
      source: 'From your edits',
      reason: signal.reason,
    });
    md.suppressed.add(d.voice + signal.rule);
  } catch (error) {
    say('Suggestion paused. ' + error.message);
  }
}
function openFiles(id, key) {
  finishManualSignal();
  if (!save()) return;
  const fromDraft = page === 'editor' && doc();
  id = id || (fromDraft ? fromDraft.voice || mdCraftId : page === 'instructions' ? md.id : v().id);
  if (!readFiles(id)) throw Error(md.problems.get(id));
  if (page !== 'instructions') {
    md.personalId = fromDraft?.voice || v().id;
    md.returnTo = {
      page,
      draft: doc()?.id,
      selection: [...selection],
      scroll: $('.sheetScroll')?.scrollTop || 0,
      panel: ed.panel,
      review: ed.reviewMode,
      priorAction: ed.priorAction,
    };
  }
  if (id !== mdCraftId) md.personalId = id;
  md.id = id;
  md.tab = 'raw';
  md.key = key || pendingFor(id)[0]?.key || 'style';
  go('instructions');
  if (md.returnTo?.page === 'editor' && doc()) {
    if (id === mdCraftId && doc().craft === false)
      say('Writing craft is off for this draft. Turn it on in Ask Tern to use these files.');
    if (id !== mdCraftId && doc().voice !== id)
      say('Choose ' + voiceName(id) + ' in your draft to use these personal instructions.');
  }
}
function backToDraft() {
  const prior = md.returnTo;
  md.returnTo = null;
  go(prior?.page || 'editor');
  if ($('#draft') && doc().id === prior?.draft) {
    ed.panel = prior.panel;
    ed.priorAction = prior.priorAction;
    ed.reviewMode = prior.review;
    ed.hideBar = true;
    showRange(prior.selection);
    refreshInspector();
    $('.sheetScroll').scrollTop = prior.scroll;
  }
}
function writeProposal(key, txt, title, id) {
  id = id || doc()?.voice;
  if (!id) return say('Choose a voice for this draft first.');
  if (!readFiles(id)) throw Error(md.problems.get(id));
  md.add = { id, title };
  const items = Object.entries(fileDetails)
    .map(
      ([k, [name]]) =>
        '<option value="' +
        k +
        '" ' +
        (k === key ? 'selected' : '') +
        '>' +
        k +
        '.md  ·  ' +
        name +
        '</option>',
    )
    .join('');
  modal(
    'Propose an instruction',
    muted(
      'Describe a preference for future writing in ' +
        esc(voiceName(id)) +
        '. Remove any names or details that belong only to this draft.',
    ) +
      '<label>Instruction file<select id="ruleTarget">' +
      items +
      '</select></label>' +
      '<label>Rule<textarea id="instruction" maxlength="1800" rows="4" placeholder="Use short, direct sentences for moments of tension."></textarea></label>' +
      btn('saveRule:', 'Review change', 'ArrowRight', 'primary full') +
      btn('close', 'Cancel', '', 'quiet full'),
  );
  $('#instruction').value = txt || '';
  $('#instruction').focus();
}
function saveProposedRule() {
  const id = md.add.id,
    rule = $('#instruction').value.trim(),
    key = $('#ruleTarget').value;
  if (!rule) {
    $('#instruction').setCustomValidity('Write a rule.');
    return $('#instruction').reportValidity();
  }
  const f = filesFor(id).find((x) => x.key === key);
  if (f.pending) {
    $('#ruleTarget').setCustomValidity(
      'This file already has a proposal. Review it in Instructions first or choose another file.',
    );
    $('#ruleTarget').reportValidity();
    return;
  }
  if (f.text.includes(rule)) {
    $('#instruction').setCustomValidity('This rule is already in the file.');
    return $('#instruction').reportValidity();
  }
  const file = modifyFile(id, f, 'stage', {
    text: appendRule(f.text, rule, key),
    enabled: true,
    source: md.add.title,
    reason: 'This rule will apply to future requests for this voice.',
  });
  reviewFile(id, file);
}
// Only a small, safe Markdown subset is rendered. The model receives the raw source.
function previewMarkdown(text) {
  const inline = (s) =>
    esc(s)
      .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
      .replace(/\*([^*]+)\*/g, '<em>$1</em>')
      .replace(/&#96;([^&]+)&#96;/g, '<code>$1</code>');
  return text
    .split(/\r?\n/)
    .map((line) => {
      if (!line.trim()) return '<div class="mdBlank"></div>';
      const heading = line.match(/^(#{1,4})\s+(.+)/);
      if (heading)
        return '<div class="mdHeading mdH' + heading[1].length + '">' + inline(heading[2]) + '</div>';
      if (/^[-*+]\s/.test(line)) return '<div class="mdBullet">' + inline(line.slice(2)) + '</div>';
      if (/^> /.test(line)) return '<blockquote>' + inline(line.slice(2)) + '</blockquote>';
      return '<p>' + inline(line) + '</p>';
    })
    .join('');
}
function mdCompare(f) {
  const after = choiceOf(f);
  const parts = TernEdits.diff(f.text, after.text);
  const piece = (original) => {
    const data = original ? f : after;
    const label = original ? 'Approved · v' + f.version : 'Proposed';
    const body = parts
      .map((part) => {
        if (part.type === 'equal') return esc(part.text);
        if (original && part.type === 'delete') return '<del>' + esc(part.text) + '</del>';
        if (!original && part.type === 'insert') return '<ins>' + esc(part.text) + '</ins>';
        return '';
      })
      .join('');
    return (
      '<section><div class="diffLabel">' +
      label +
      '<small>' +
      (data.enabled ? 'Enabled' : 'Disabled') +
      '</small></div><pre>' +
      (body || '<span>Empty file</span>') +
      '</pre></section>'
    );
  };
  return '<div class="mdComparison">' + piece(true) + piece(false) + '</div>';
}
function layerPicker() {
  const craft = md.id === mdCraftId;
  const voice = instructionSets()
    .map(
      (p) =>
        '<option value="' +
        p.id +
        '" ' +
        (p.id === md.id ? 'selected' : '') +
        '>' +
        esc(p.name) +
        '</option>',
    )
    .join('');
  const selector = craft
    ? '<div class="mdGlobal">' + ico('Layers3', 17) + '<span>All drafts with craft on</span></div>'
    : '<div class="pick">' +
      ico('Feather', 17) +
      '<select id="fileVoice" aria-label="Personal voice">' +
      voice +
      '</select>' +
      ico('ChevronDown', 16) +
      '</div>';
  return (
    '<div class="mdLayers" role="group" aria-label="Instruction layer">' +
    btn('mdLayer:craft', 'Writing craft', '', '', 'aria-pressed="' + craft + '"') +
    btn('mdLayer:voice', 'Personal voice', '', '', 'aria-pressed="' + !craft + '"') +
    '</div>' +
    selector
  );
}
function fileList() {
  const all = filesFor(md.id);
  return (
    '<div class="fileLibrary">' +
    layerPicker() +
    '<div class="hrow fileLabel"><b>Markdown files</b><span>' +
    all.length +
    '</span></div>' +
    '<nav aria-label="Markdown files">' +
    all
      .map((f) =>
        btn(
          'mdFile:' + f.key,
          '<span>' +
            f.key +
            '.md</span><i class="fileDot ' +
            (f.pending ? 'waiting' : activeFile(f) ? 'live' : '') +
            '" aria-label="' +
            (f.pending ? 'Pending approval' : activeFile(f) ? 'In use' : 'Inactive') +
            '"></i>',
          fileDetails[f.key][2],
          f.key === md.key ? 'current' : '',
          'aria-pressed="' + (f.key === md.key) + '"',
        ),
      )
      .join('') +
    '</nav>' +
    '<div class="statusKey"><i class="fileDot live"></i>In use<i class="fileDot waiting"></i>Pending<i class="fileDot"></i>Inactive</div>' +
    '<div class="fileBudget"><div class="hrow"><b>' +
    (md.id === mdCraftId ? 'Writing craft' : 'Personal voice') +
    '</b>' +
    ib('mdHelp', 'How the model uses these files', 'CircleHelp') +
    '</div>' +
    '<progress aria-label="Approved instruction bytes" value="' +
    enabledBytes(md.id) +
    '" max="' +
    mdLimit(md.id) +
    '"></progress>' +
    '<div class="hrow"><span>' +
    format(enabledBytes(md.id)) +
    ' / ' +
    format(mdLimit(md.id)) +
    ' bytes</span><span>' +
    all.filter(activeFile).length +
    ' active</span></div>' +
    btn('mdPrompt', 'Inspect prompt', 'Eye', 'outline full small') +
    '</div></div>'
  );
}
function fileBody(f) {
  if (md.tab === 'preview')
    return (
      '<article class="mdPreview">' +
      (previewMarkdown(choiceOf(f).text) || muted('This file is empty.')) +
      '</article>'
    );
  if (md.tab === 'diff')
    return (
      '<div class="fileDiff">' +
      (f.pending ? mdCompare(f) : muted('There are no pending changes.')) +
      '</div>'
    );
  return (
    '<div class="mdSource"><div class="mdLines" aria-hidden="true"></div>' +
    '<textarea id="mdInput" rows="12" aria-label="Markdown source" placeholder="Write your instructions or insert the starter text…" spellcheck="false" autocorrect="off" autocapitalize="off"></textarea></div>'
  );
}
function instructions() {
  const f = currentFile(),
    [name, desc, icon] = fileDetails[f.key],
    candidate = choiceOf(f);
  const prior = md.returnTo?.page;
  const dir = prior === 'editor' ? 'Back to draft' : prior === 'flow' ? 'Back to setup' : 'Back to workspace';
  return (
    '<div class="space writer mdStudio">' +
    nav() +
    '<section class="desk"><div class="editbar"><div class="path">' +
    btn('menu', '', 'Menu', 'ib mobilenav', 'aria-label="Workspace menu"') +
    '<span class="mdTrail">Instructions</span>' +
    ico('ChevronRight', 15) +
    '<span class="mdPathLayer">' +
    (md.id === mdCraftId ? 'Writing craft' : 'Personal voice') +
    '</span>' +
    ico('ChevronRight', 15) +
    '<strong>' +
    f.key +
    '.md</strong></div>' +
    '<div class="flex">' +
    btn('mdFolder', 'Open folder', 'FolderOpen', 'quiet small') +
    btn('mdBack', dir, 'ArrowLeft', 'outline small') +
    '</div></div>' +
    '<div class="mdBody"><section class="fileDesk"><div class="fileHeader"><div class="hrow"><div><h1>' +
    name +
    '</h1><p>' +
    desc +
    '</p></div>' +
    '<label class="mdToggle"><input type="checkbox" id="fileEnabled" aria-label="Enable ' +
    md.key +
    '.md for ' +
    esc(mdScope(md.id)) +
    '" ' +
    (candidate.enabled ? 'checked' : '') +
    '><span></span>' +
    (candidate.enabled ? 'Enabled' : 'Disabled') +
    '</label></div></div>' +
    '<div class="fileTop"><nav>' +
    [
      ['raw', 'Markdown'],
      ['preview', 'Preview'],
      ['diff', 'Changes'],
    ]
      .map(([key, title]) =>
        btn(
          'mdView:' + key,
          title +
            (key === 'diff' ? '<span class="changedDot" ' + (f.pending ? '' : 'hidden') + '></span>' : ''),
          '',
          '',
          'aria-pressed="' + (md.tab === key) + '"',
        ),
      )
      .join('') +
    '</nav>' +
    btn('mdHistory', 'History', 'History', 'quiet small') +
    '</div>' +
    '<div class="filePad"><div class="mdTools"><span>' +
    ico('FileText', 16) +
    f.key +
    '.md</span><div class="flex">' +
    (md.tab === 'raw'
      ? [
          ['heading', 'Heading', 'HeaderType'],
          ['bold', 'Bold', 'BoldType'],
          ['italic', 'Italic', 'EmType'],
          ['list', 'Bullet list', 'Unordered'],
          ['quote', 'Quotation', 'Quote'],
        ]
          .map(([key, label, icon]) => ib('mdInsert:' + key, label, icon))
          .join('') + '<i></i>'
      : '') +
    ib('mdMore', 'File options', 'MoreHorizontal') +
    '</div></div>' +
    fileBody(f) +
    '<div class="mdMeta"><span id="fileMeasure"></span><span id="fileSave" role="status"></span></div></div>' +
    '<div id="mdFooter"></div></section>' +
    fileList() +
    '</div></section></div>'
  );
}

function mountFile() {
  const f = currentFile(),
    el = $('#mdInput');
  if (el) {
    el.value = choiceOf(f).text;
    el.oninput = () => {
      md.local = { text: el.value, enabled: $('#fileEnabled').checked };
      clearTimeout(md.timer);
      paintFooter();
      lineNumbers();
      md.timer = setTimeout(flushFile, 450);
    };
    el.onscroll = () => {
      $('.mdLines').scrollTop = el.scrollTop;
    };
    el.onkeydown = (e) => {
      if (e.metaKey || e.ctrlKey) {
        if (['b', 'i', 's'].includes(e.key.toLowerCase())) {
          e.preventDefault();
          if (e.key.toLowerCase() === 's') flushFile();
          else insertMarkdown(e.key.toLowerCase() === 'b' ? 'bold' : 'italic');
        }
      }
    };
    lineNumbers();
    document.fonts.ready.then(lineNumbers);
  }
  $('#fileEnabled').onchange = (e) => {
    const checked = e.target.checked;
    if (!flushFile()) {
      e.target.checked = !checked;
      return;
    }
    try {
      modifyFile(md.id, currentFile(), 'stage', {
        enabled: checked,
        source: 'File setting',
        reason: checked
          ? 'Enable this file for future requests.'
          : 'Stop including this file in future requests.',
      });
      render();
    } catch (error) {
      e.target.checked = !checked;
      fail(error);
    }
  };
  paintFooter();
}
function lineNumbers() {
  const el = $('#mdInput');
  if (!el) return;
  // Measure wrapped rows with the same metrics as the source, without parsing HTML.
  const numbers = $('.mdLines');
  const spacer = document.createElement('div');
  spacer.className = 'mdMeasure';
  spacer.style.width = el.clientWidth - 38 + 'px';
  const lines = el.value.split('\n');
  for (const text of lines.slice(0, 800)) {
    const row = document.createElement('div');
    row.textContent = text || ' ';
    spacer.append(row);
  }
  el.parentNode.append(spacer);
  const heights = [...spacer.children].map((c) => c.offsetHeight);
  spacer.remove();
  numbers.replaceChildren();
  heights.forEach((h, i) => {
    const line = document.createElement('div');
    line.textContent = i + 1;
    line.style.height = h + 'px';
    numbers.append(line);
  });
  numbers.scrollTop = el.scrollTop;
}
function insertMarkdown(format) {
  const el = $('#mdInput');
  if (!el) return;
  let a = el.selectionStart,
    b = el.selectionEnd;
  const inline = format === 'bold' || format === 'italic';
  if (!inline) a = el.value.lastIndexOf('\n', a - 1) + 1;
  const marker = { heading: '## ', bold: '**', italic: '*', list: '- ', quote: '> ' }[format];
  const body = el.value.slice(a, b);
  el.focus();
  const next = inline
    ? marker + (body || 'text') + marker
    : body
        .split('\n')
        .map((s) => marker + s)
        .join('\n');
  el.setSelectionRange(a, b);
  document.execCommand('insertText', false, next);
  if (inline) el.setSelectionRange(a + marker.length, a + next.length - marker.length);
}
function paintFooter() {
  if (!$('#mdFooter')) return;
  const f = currentFile(),
    tmp = md.local || choiceOf(f),
    diff = tmp.text !== f.text || tmp.enabled !== f.enabled || !!f.pending;
  const n = utfSize(tmp.text);
  const total = enabledBytes(md.id, { ...f, ...tmp });
  $('#fileMeasure').textContent = wc(tmp.text) + '  ·  ' + format(n) + ' bytes';
  $('#fileSave').textContent = md.local
    ? 'Saving proposal…'
    : f.pending
      ? 'Proposal saved locally'
      : 'Saved on this Mac';
  $('.changedDot').hidden = !diff;
  const limit = mdLimit(md.id);
  const block = (total > limit && total >= enabledBytes(md.id)) || n > 12000;
  const note =
    n > 12000
      ? 'Remove ' + format(n - 12000) + ' bytes to save this file.'
      : block
        ? 'Shorten enabled files by ' + format(total - limit) + ' bytes.'
        : diff
          ? 'The approved version stays in use.'
          : !f.enabled
            ? 'This file is disabled.'
            : !f.text.trim()
              ? 'Empty files are skipped.'
              : md.id === mdCraftId
                ? 'Shared by drafts with writing craft on.'
                : 'Applies to ' + voiceName(md.id) + '.';
  $('#mdFooter').innerHTML =
    '<div class="approvalState ' +
    (diff ? 'waiting' : '') +
    '">' +
    ico(diff ? 'Clock3' : 'CircleCheck', 20) +
    '<div><b>' +
    (diff ? 'Pending approval' : 'Approved · v' + f.version) +
    '</b><small>' +
    esc(note) +
    '</small></div></div>' +
    (diff
      ? btn('mdReview', 'Review changes' + ico('ArrowRight', 16), '', 'primary small')
      : !f.text.trim()
        ? btn(
            'mdTemplate',
            md.id === mdCraftId ? 'Restore default' : 'Use starter text',
            'FileText',
            'outline small',
          )
        : btn('mdMore', 'File options', 'SlidersHorizontal', 'outline small'));
}
function flushFile() {
  clearTimeout(md.timer);
  if (!md.local) return true;
  try {
    const f = currentFile();
    const saved = modifyFile(md.id, f, 'stage', {
      ...md.local,
      source: 'Instruction editor',
      reason: 'You edited ' + f.key + '.md in Tern.',
    });
    md.local = null;
    paintFooter();
    const dot = $('.fileLibrary .current .fileDot');
    if (dot) {
      dot.className = 'fileDot ' + (saved.pending ? 'waiting' : activeFile(saved) ? 'live' : '');
      dot.setAttribute(
        'aria-label',
        saved.pending ? 'Pending approval' : activeFile(saved) ? 'In use' : 'Inactive',
      );
    }
    return true;
  } catch (error) {
    if ($('#fileSave')) $('#fileSave').textContent = 'Not saved';
    if (!dlg.open)
      modal(
        'Keep your unsaved edit',
        muted(esc(error.message)) +
          muted('Copy your changes before reloading. The last approved instructions are still in use.') +
          btn('mdCopyLocal', 'Copy my edit', 'Copy', 'outline full') +
          btn('close', 'Continue editing', 'Pencil', 'primary full') +
          btn('mdAbandon', 'Discard unsaved edit and reload', '', 'quiet full'),
      );
    return false;
  }
}
function reviewFile(id, f) {
  if (!f?.pending) {
    refreshBadge();
    return say('No pending changes.');
  }
  const p = f.pending;
  md.reviewed = { id, file: f };
  const proposedSize = enabledBytes(id, { ...f, ...p });
  const over = proposedSize > mdLimit(id) && proposedSize >= enabledBytes(id);
  modal(
    'Update ' + f.key + '.md?',
    '<div class="mdSummary">' +
      ico(id === mdCraftId ? 'Layers3' : 'Feather', 16) +
      esc(mdScope(id)) +
      '<i></i>' +
      esc(p.source) +
      '</div>' +
      muted(
        esc(p.reason) +
          ' ' +
          (!p.enabled
            ? 'The file will be disabled.'
            : !p.text.trim()
              ? 'Empty files are skipped.'
              : f.key === 'editing'
                ? 'Used for rewrites, cuts and editorial review.'
                : id === mdCraftId
                  ? 'Future writing with craft enabled will use this version.'
                  : 'Applies to future requests for this voice.'),
      ) +
      (p.external ? muted('Declining will restore the approved Markdown on disk.') : '') +
      mdCompare(f) +
      (over
        ? '<p class="warning">This change would use ' +
          format(proposedSize) +
          ' of ' +
          format(mdLimit(id)) +
          ' bytes. Shorten it or disable a file first.</p>'
        : '') +
      '<div class="mdDecision">' +
      btn('mdReject', 'Decline', '', 'outline small', 'title="Keep the approved version"') +
      btn('mdEditPending', 'Edit first', 'Pencil', 'quiet small') +
      btn('mdApprove', 'Approve update', 'Check', 'primary small', attr(over)) +
      '</div>',
  );
  dlg.className = 'mdDialog';
  for (const pre of dlg.querySelectorAll('.mdComparison pre')) {
    const hit = pre.querySelector('ins,del');
    if (hit)
      pre.scrollTop = Math.max(0, hit.getBoundingClientRect().top - pre.getBoundingClientRect().top - 50);
  }
}
function decide(op) {
  const { id, file } = md.reviewed;
  try {
    modifyFile(id, file, op);
    md.reviewed = null;
    close();
    if (page === 'instructions') {
      md.tab = 'raw';
      render();
    }
    if (page === 'voices' || page === 'flow') render();
    say(
      op === 'approve'
        ? file.key + '.md updated for ' + voiceName(id) + '.'
        : 'Declined. The approved version stays in use.',
    );
  } catch (error) {
    readFiles(id);
    refreshBadge();
    if (page === 'instructions') render();
    throw error;
  }
}
function showHistory() {
  const f = currentFile();
  modal(
    'Version history',
    muted(esc(mdScope(md.id)) + ' · ' + f.key + '.md. Restoring a version creates a proposal.') +
      '<div class="historyEntries">' +
      [f, ...f.history]
        .map(
          (version, i) =>
            '<details ' +
            (!i ? 'open' : '') +
            '><summary>v' +
            version.version +
            (i === 0 ? ' · Current' : '') +
            ' · ' +
            (version.enabled ? 'Enabled' : 'Disabled') +
            '<small>' +
            esc(new Date(version.at).toLocaleString()) +
            '</small></summary><pre>' +
            esc(version.text || 'Empty file') +
            '</pre>' +
            (i
              ? btn('mdRestore:' + i, 'Propose this version', 'RotateCcw', 'outline small', attr(!!f.pending))
              : '') +
            '</details>',
        )
        .join('') +
      '</div>' +
      (f.pending ? muted('Review the pending change before restoring another version.') : '') +
      btn('close', 'Done', '', 'outline full'),
  );
  dlg.className = 'mdDialog';
}
function replaceByProposal(text, enabled, source, reason) {
  const f = currentFile();
  if (f.pending) throw Error('Review your existing proposal before replacing the file.');
  const saved = modifyFile(md.id, f, 'stage', { text, enabled, source, reason });
  close();
  render();
  if (saved.pending) reviewFile(md.id, saved);
  else say('This matches the current file.');
}
async function showRequest() {
  const d = doc();
  const id = page === 'instructions' ? md.id : d?.voice;
  const live =
    !!d && (id === d.voice || id === mdCraftId) && (d.action === 'draft' ? d.brief.trim() : d.text.trim());
  const p = byId(db.voices, live ? d.voice : id);
  // The text area is unmounted in Instructions. Preserve the passage that
  // would be sent after returning to the editor, including repeated phrases.
  const range =
    page === 'instructions' && md.returnTo?.page === 'editor' && md.returnTo.draft === d?.id
      ? md.returnTo.selection
      : selection;
  const input = live
    ? promptInput(range)
    : {
        action: 'draft',
        craft: true,
        voice: !!p,
        voiceId: p?.id,
        samples: examplesFor(p),
        brief: 'Write an opening paragraph about the last ferry home.',
      };
  if (!save()) return;
  const request = await api.sources(input);
  const scope = { draft: 'New draft', continue: 'Continue', rewrite: 'Rewrite', shorten: 'Shorten' }[
    input.action
  ];
  const layer = (n, name, summary, files = []) =>
    '<section><b>' +
    n +
    '</b><div><strong>' +
    name +
    '</strong><span>' +
    esc(summary) +
    '</span>' +
    (files.length
      ? '<div class="appliedFiles">' +
        files.map((f) => '<span>' + esc(f.key) + '.md · v' + f.version + '</span>').join('') +
        '</div>'
      : '') +
    '</div></section>';
  const draftFields = [
    input.brief?.trim() && 'Brief',
    ...['viewpoint', 'tense', 'tone', 'goals'].filter((key) => input.creative?.[key]?.trim()),
    input.reference?.trim() && 'reference',
  ].filter(Boolean);
  modal(
    'What Tern is using',
    '<div class="mdSummary">' +
      ico('Eye', 16) +
      scope +
      '<i></i>' +
      format(request.bytes) +
      ' / ' +
      format(request.limit) +
      ' bytes</div>' +
      muted(
        live
          ? 'These messages go to the writing model first. Pending changes are excluded.'
          : 'Example request with approved instructions. Add a brief or open a draft in this voice to inspect a live request.',
      ) +
      '<div class="mdRequestLayers">' +
      layer(
        '1',
        'Writing craft',
        input.craft ? (request.craftApplied.length ? 'On' : 'No active files for this action') : 'Off',
        request.craftApplied,
      ) +
      layer('2', 'Personal voice', p?.name || 'No voice', request.applied) +
      layer('3', 'Creative direction', draftFields.join(' · ') || 'No added direction') +
      '</div>' +
      (request.sources.length
        ? muted('Writing samples · ' + request.sources.map((s) => esc(s.title)).join(', '))
        : '') +
      (live
        ? muted(
            input.editorial
              ? 'Editorial review is on. A second request checks the first response and can use enabled editing.md files, including on drafts and continuations.'
              : 'Editorial review is off. Tern will make one writing request.',
          )
        : '') +
      request.messages
        .map(
          (msg, i) =>
            '<details class="promptPart" open><summary>' +
            (i ? 'User · task and context' : 'System · writing instructions') +
            '</summary><pre>' +
            esc(msg.content) +
            '</pre></details>',
        )
        .join('') +
      btn('close', 'Done', 'Check', 'primary full'),
  );
  dlg.className = 'mdDialog promptDialog';
}
function refreshChanges() {
  if (!db || busy || dlg.open || md.local || !['editor', 'instructions'].includes(page)) return;
  for (const id of page === 'editor' ? draftLayers(doc()) : [md.id]) refreshLayer(id);
}
function refreshLayer(id) {
  if (!id) return;
  const previous = filesFor(id)
    .map((f) => f.token)
    .join();
  const issue = md.problems.get(id);
  if (!readFiles(id)) {
    refreshBadge();
    if (page === 'instructions' && !issue) say(md.problems.get(id));
    return;
  }
  if (
    previous ===
      filesFor(id)
        .map((f) => f.token)
        .join() &&
    !issue
  )
    return;
  if (page === 'editor') refreshBadge();
  else {
    render();
    say('Files refreshed. Review outside edits before using them.');
  }
}
window.addEventListener('focus', refreshChanges);
setInterval(() => {
  if (document.hasFocus()) refreshChanges();
}, 4000);
window.addEventListener('resize', lineNumbers);
document.addEventListener('change', (e) => {
  if (e.target.id === 'mdSuggest') {
    db.suggestRules = e.target.checked;
    resetManualSignal();
    changed();
  }
});
const fileActions = {
  instructions() {
    openFiles();
  },
  craftFiles() {
    openFiles(mdCraftId);
  },
  mdLayer(target) {
    const id = target === 'craft' ? mdCraftId : md.personalId;
    if (md.id === id) return;
    openFiles(id, md.key);
    $('.mdLayers [aria-pressed="true"]')?.focus({ preventScroll: true });
  },
  mdBack: backToDraft,
  mdFile(key) {
    md.key = key;
    md.tab = 'raw';
    readFiles(md.id);
    render();
  },
  mdView(tab) {
    md.tab = tab;
    render();
  },
  mdReview() {
    reviewFile(md.id, currentFile());
  },
  mdApprove() {
    decide('approve');
  },
  mdReject() {
    decide('reject');
  },
  mdReviewNext() {
    const id = bannerLayer(doc());
    reviewFile(id, pendingFor(id)[0]);
  },
  mdHide() {
    md.hidden.add(bannerLayer(doc()));
    refreshBadge();
  },
  mdEditPending() {
    const { id, file } = md.reviewed;
    close();
    openFiles(id, file.key);
    $('#mdInput')?.focus();
  },
  mdInsert: insertMarkdown,
  mdHistory: showHistory,
  mdPrompt: showRequest,
  mdFolder() {
    return api.showInstructions(md.id);
  },
  mdAbandon() {
    md.local = null;
    close();
    readFiles(md.id);
    render();
  },
  mdCopyLocal() {
    const t = document.createElement('textarea');
    t.value = md.local.text;
    dlg.append(t);
    t.select();
    const ok = document.execCommand('copy');
    t.remove();
    if (ok) close();
  },
  mdMore() {
    const f = currentFile();
    const craft = md.id === mdCraftId;
    modal(
      f.key + '.md',
      muted(esc(mdScope(md.id)) + '. Review changes before they take effect.') +
        (f.pending
          ? muted('Review the current proposal first.') +
            btn('mdReview', 'Review changes', 'Eye', 'primary full')
          : '') +
        btn('mdImport', 'Import Markdown…', 'Upload', 'outline full', attr(f.pending)) +
        btn(
          'mdTemplate',
          craft ? 'Restore default craft file' : 'Use starter text',
          craft ? 'RotateCcw' : 'FileText',
          'outline full',
          attr(f.pending),
        ) +
        btn('mdHistory', 'Version history', 'History', 'outline full') +
        btn('mdFolder', 'Open folder', 'FolderOpen', 'outline full') +
        muted(esc(md.cache.get(md.id).folder)),
    );
  },
  mdTemplate() {
    const craft = md.id === mdCraftId;
    replaceByProposal(
      (craft ? device.craftStarters : device.starters)[md.key],
      true,
      craft ? 'Writing craft defaults' : 'Starter text',
      craft
        ? 'Restore Tern’s original craft instructions for this file.'
        : 'Replace the file with the starter instructions.',
    );
  },
  mdRestore(index) {
    const previous = currentFile().history[index - 1];
    replaceByProposal(
      previous.text,
      previous.enabled,
      'Version history',
      'Restore version ' + previous.version + '.',
    );
  },
  async mdImport() {
    const { id, key } = md;
    const source = await api.importRule();
    if (page !== 'instructions' || md.id !== id || md.key !== key) return;
    if (source)
      replaceByProposal(
        source.text,
        true,
        'Markdown import',
        'Replace with ' + short(source.name, 100) + '.',
      );
  },
  mdHelp() {
    modal(
      'How the layers work',
      muted(
        '<b>1 · Writing craft</b><br>Shared across drafts with craft on. The six files have 5,000 bytes between them. Restore the original text for a file in File options.',
      ) +
        muted(
          '<b>2 · Personal voice</b><br>Each voice has its own six files and 8,000 bytes. These preferences take priority over craft. Choose No voice to omit personal instructions and samples.',
        ) +
        muted(
          '<b>3 · Creative direction</b><br>Set it in Ask Tern for one draft. It takes priority over both sets of files. Your immediate brief comes first.',
        ) +
        muted(
          '<b>Editorial review</b><br>When enabled, Tern checks its first response in a second pass. The editing.md files apply to this pass and to rewrites and cuts.',
        ) +
        muted(
          'Only enabled, approved text reaches the model. Edits made outside Tern require approval too. Declining an outside edit restores the last approved file on disk.',
        ) +
        btn('close', 'Got it', '', 'primary full'),
    );
  },
  editRule() {
    writeProposal('style', '', 'Your rule', v().id);
  },
  addObservation(id) {
    const n = byId(v().notes, id);
    writeProposal(
      {
        person: 'tone',
        contractions: 'tone',
        punctuation: 'punctuation',
        paragraphs: 'structure',
        rhythm: 'style',
      }[id] || TernSignals.classify(n.text),
      n.text,
      'Writing samples',
      v().id,
    );
  },
  requestToFile() {
    const text = $('#request').value.trim();
    const signal = TernSignals.fromRequest(text);
    writeProposal(signal?.key || TernSignals.classify(text), signal?.rule || text, 'From a direction');
  },
  commentToFile(id) {
    const text = byId(comments(), id).body;
    const signal = TernSignals.fromRequest(text);
    if (!doc().voice) {
      close();
      return say('Choose a voice for this draft first.');
    }
    writeProposal(signal?.key || TernSignals.classify(text), signal?.rule || text, 'From a comment');
  },
  saveRule: saveProposedRule,
};
