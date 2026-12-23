'use strict';
// The editable working copy lives on the draft. The review baseline stays
// immutable until the writer keeps the changes or restores the original.
Object.assign(icons, {
  Redo: '<path d="M15 5l5 5-5 5M20 10H9a5 5 0 0 0 0 10h3"/>',
  Focus: '<path d="M8 4H4v4m12-4h4v4M4 16v4h4m12-4v4h-4"/>',
  Shrink: '<path d="M4 8h4V4m8 0v4h4M4 16h4v4m8 0v-4h4"/>',
  Side: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16"/>',
  Bubble: '<path d="M20.5 14.5a3 3 0 0 1-3 3H10l-6 4V6.5a3 3 0 0 1 3-3h10.5a3 3 0 0 1 3 3z"/>',
  Shorten: '<path d="M4 6h16M4 12h10M4 18h6"/>',
  Key: '<rect x="2" y="5" width="20" height="14" rx="3"/><path d="M6 9h.1M10 9h.1M14 9h.1M18 9h.1M6 12h.1M10 12h.1M14 12h.1M18 12h.1M8 15h8"/>',
  CheckCloud: '<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
});
const histories = new Map();
const editorState = () => ({
  panel: 'ask',
  filter: 'open',
  focus: false,
  hidden: false,
  rail: false,
  active: '',
  composing: null,
  reviewMode: false,
  hideBar: true,
  lastInput: null,
  pendingRange: null,
  lastTyped: 0,
  reviewVisited: false,
});
let ed = editorState();
function leaveEditor() {
  const { rail } = ed;
  ed = editorState();
  ed.rail = rail;
  CSS.highlights?.clear();
}
const comments = () => doc().comments || [];
const openNotes = () => comments().filter((c) => !c.resolved);
const selected = () => doc().text.slice(...selection);
const hasSelection = () => !!selected().trim();
const revising = () => ['shorten', 'rewrite'].includes(doc().action);
const attr = (test) => (test ? 'disabled' : '');
const short = (s, n = 140) => (s.length > n ? s.slice(0, n).trimEnd() + '…' : s);
const button = (key, icon, title, more = '') =>
  btn(key, '', icon, 'ib', 'aria-label="' + esc(title) + '" title="' + esc(title) + '" ' + more);
const wc = (s) => format(words(s)) + (words(s) === 1 ? ' word' : ' words');
function reviewDiff() {
  const d = doc();
  if (ed.diff?.text === d.text && ed.diff.original === d.review.original) return ed.diff.parts;
  const { original } = d.review;
  const parts = TernEdits.diff(original, d.text);
  ed.diff = { original, text: d.text, parts };
  return parts;
}
const orderNotes = () =>
  comments()
    .slice()
    .sort((a, b) => (a.start < 0 ? Infinity : a.start) - (b.start < 0 ? Infinity : b.start));
function historyFor(d = doc()) {
  if (!histories.has(d.id)) histories.set(d.id, { undo: [], redo: [] });
  if (histories.size > 12) histories.delete(histories.keys().next().value);
  return histories.get(d.id);
}
function snapshot() {
  const { text, formatting, comments = [], action, review = null, direction = '' } = doc();
  return {
    text,
    formatting,
    word: doc().word,
    comments,
    action,
    review,
    direction,
    range: [...selection],
    priorAction: ed.priorAction,
  };
}
function remember(typing = false) {
  const h = historyFor();
  if (
    !typing ||
    Date.now() - ed.lastTyped > 900 ||
    ed.lastInput !== ed.pendingRange?.[0] ||
    ed.pendingRange?.[0] !== ed.pendingRange?.[1]
  ) {
    h.undo.push(snapshot());
    if (h.undo.length > Math.min(60, Math.max(8, Math.floor(4000000 / Math.max(1, doc().text.length)))))
      h.undo.shift();
  }
  h.redo = [];
  ed.lastTyped = typing ? Date.now() : 0;
}
function stepHistory(key) {
  resetManualSignal();
  const h = historyFor(),
    next = h[key].pop();
  if (!next) return;
  h[key === 'undo' ? 'redo' : 'undo'].push(snapshot());
  const { range, priorAction, ...state } = next;
  ed.priorAction = priorAction;
  Object.assign(doc(), state);
  ed.lastTyped = 0;
  ed.active = '';
  ed.composing = null;
  ed.reviewMode = !!state.review;
  ed.hideBar = true;
  selection = range;
  if (state.review) ed.panel = 'ask';
  changed();
  render();
  showRange(range, true);
}
function menuHistory(key) {
  const el = document.activeElement;
  if (el.id !== 'draft' && el.matches('input,textarea,[contenteditable=true]'))
    return document.execCommand(key);
  if (!dlg.open && !busy && $('#draft')) dispatch(key);
}
function editor() {
  const d = doc();
  if (!d)
    return inner(
      'Write',
      'Drafts',
      'Start a new draft',
      'Write freely or choose saved instructions and a model in Ask Tern.',
      btn('new', 'New draft', 'Plus', 'primary'),
    );
  if (!ed.reviewVisited) {
    ed.reviewMode = !!d.review;
    ed.reviewVisited = true;
    if (!d.review && openNotes().length) ed.panel = 'comments';
  }
  const h = historyFor();
  return (
    '<div class="space writer' +
    (ed.focus ? ' focused' : '') +
    (ed.rail ? ' railOff' : '') +
    (ed.hidden ? ' panelOff' : '') +
    '">' +
    nav() +
    '<section class="desk"><div class="editbar"><div class="path">' +
    button('sidebar', 'Side', 'Show or hide drafts') +
    btn('menu', '', 'Menu', 'ib mobilenav', 'aria-label="Workspace menu"') +
    btn('pj-project', esc(projects.current().name), '', 'trail projectTrail') +
    ico('ChevronRight', 15) +
    '<strong id="crumb">' +
    esc(d.title || 'Untitled') +
    '</strong></div>' +
    '<div class="editTools">' +
    '<div id="mdAccess">' +
    fileAccess(d) +
    '</div>' +
    '<span class="saveState">' +
    ico('CheckCloud', 15) +
    '<span id="saveStatus">' +
    (dirty ? 'Saving…' : 'Saved in Tern') +
    '</span></span>' +
    '<i></i>' +
    button('undo', 'Undo2', 'Undo (⌘Z)', attr(!h.undo.length)) +
    button('redo', 'Redo', 'Redo (⇧⌘Z)', attr(!h.redo.length)) +
    button('focus', ed.focus ? 'Shrink' : 'Focus', ed.focus ? 'Exit focus (Esc)' : 'Focus mode') +
    button(
      'panel',
      ed.hidden ? 'PanelRightOpen' : 'PanelRightClose',
      ed.hidden ? 'Show editing panel' : 'Hide editing panel',
    ) +
    '<i></i>' +
    button('options', 'MoreHorizontal', 'Draft options') +
    draftTools.toolbar() +
    '</div></div>' +
    '<div id="mdBanner" role="status">' +
    fileBanner(d) +
    '</div>' +
    '<div class="editbody"><section class="canvas" aria-label="Manuscript">' +
    manuscript.toolbar() +
    '<div class="sheetScroll"><div class="sheet">' +
    '<input id="title" aria-label="Draft title" maxlength="160" placeholder="Untitled" value="' +
    esc(d.title) +
    '">' +
    (d.word ? wordView.summary(d.word, true) : '') +
    '<div class="writing"><div id="draft" spellcheck="false"></div>' +
    '<div id="pins"></div></div></div></div>' +
    '<div class="readout"><div><span id="wc"></span><span id="reading"></span></div>' +
    (d.review
      ? btn('seeReview', 'Review changes', 'History', 'reviewBadge')
      : '<span class="shortcutHint">' + ico('MousePointer2', 14) + 'Select text to edit or comment</span>') +
    button('shortcuts', 'Key', 'Keyboard shortcuts') +
    '</div></section>' +
    '<section class="inspector" aria-label="Editing panel">' +
    inspector() +
    '</section></div></section>' +
    '<div id="selectBar" hidden role="group" aria-label="Selected text">' +
    btn('askSelection', 'Ask Tern <kbd>⌘K</kbd>', 'Sparkles') +
    '<i></i>' +
    btn('comment', 'Comment', 'Bubble', '', 'title="Add comment (⇧⌘M)"') +
    '<i></i>' +
    btn('quick', 'Shorten', 'Shorten') +
    '<i></i>' +
    button('proofread', 'Proof', 'Proofread selection (⌘;)') +
    '<i></i>' +
    button('copy', 'Copy', 'Copy selection') +
    '</div></div>'
  );
}
function inspector() {
  const count = openNotes().length;
  return (
    '<div class="editTabs">' +
    btn('askTab', 'Ask Tern', 'Sparkles', '', 'aria-pressed="' + (ed.panel === 'ask') + '"') +
    btn(
      'commentsTab',
      'Comments <span>' + count + '</span>',
      'Bubble',
      '',
      'aria-pressed="' + (ed.panel === 'comments') + '"',
    ) +
    '</div>' +
    '<div class="panelBody">' +
    (busy === 'write'
      ? '<div class="hrow writingStatus">' +
        busyLabel +
        btn('stop', 'Stop', 'Square', 'outline small') +
        '</div>' +
        (doc().editorial !== false
          ? '<p class="passHint">Tern writes a first pass, then checks it against your instructions. Stop to leave your draft as it was.</p>'
          : '') +
        '<div class="prose" id="stream"></div>'
      : ed.panel === 'comments'
        ? commentList()
        : ed.reviewMode && doc().review
          ? comparison()
          : promptForm()) +
    '</div>'
  );
}
function refreshInspector(reset = false) {
  if (!$('.inspector')) return;
  const scroll = $('.panelBody')?.scrollTop || 0;
  $('.inspector').innerHTML = inspector();
  fillPanel();
  if (!reset) $('.panelBody').scrollTop = scroll;
}
function openPanel(tab, review = false) {
  ed.focus = false;
  ed.hidden = false;
  ed.panel = tab;
  ed.reviewMode = review;
  ed.hideBar = true;
  $('.writer').classList.remove('focused', 'panelOff');
  refreshInspector(true);
  resize();
  if (innerWidth <= 760) $('.inspector').scrollIntoView({ block: 'start' });
}
const operations = [
  ['draft', 'New draft', 'SquarePen'],
  ['continue', 'Continue', 'Feather'],
  ['rewrite', 'Rewrite', 'RefreshCw'],
  ['shorten', 'Shorten', 'Shorten'],
];
function layerSwitch(key, name, checked) {
  return btn(
    key,
    '<i></i>',
    '',
    'layerSwitch',
    'role="switch" aria-checked="' +
      checked +
      '" aria-label="' +
      name +
      '" title="' +
      name +
      ' for this draft"',
  );
}
function layerControls(d, opts) {
  const c = d.creative || {};
  const summary = [c.viewpoint, c.tense, c.tone, c.goals]
    .map((s) => s?.trim())
    .filter(Boolean)
    .join(' · ');
  const active = byId(db.voices, d.voice);
  return (
    '<section class="writingLayers" aria-label="Writing layers for this draft">' +
    draftModels(d) +
    '<div class="layerRow"><span class="layerNo">1</span>' +
    btn(
      'craftFiles',
      'Writing craft' + ico('ChevronRight', 15),
      '',
      'layerName',
      'title="Open the shared craft files"',
    ) +
    layerSwitch('toggleCraft', 'Writing craft', d.craft !== false) +
    '</div>' +
    '<div class="layerRow"><span class="layerNo">2</span>' +
    '<div class="layerVoice"><label for="voice">Saved instructions</label><div class="pick">' +
    '<select id="voice" title="' +
    esc(active?.name || 'No voice') +
    '">' +
    '<option value="" ' +
    (!d.voice ? 'selected' : '') +
    '>None</option>' +
    opts +
    '</select>' +
    ico('ChevronDown', 15) +
    '</div></div>' +
    (active ? button('instructions', 'BookOpenText', 'Open personal voice files') : '') +
    '</div>' +
    '<div class="layerRow"><span class="layerNo">3</span>' +
    btn(
      'creativeDirection',
      '<span>Creative direction<small>' +
        esc(summary || 'Viewpoint, tense, tone and goals') +
        '</small></span>' +
        ico('Pencil', 15),
      '',
      'layerName layerDirection',
      'title="' + esc(summary || 'Set direction for this draft') + '"',
    ) +
    '</div></section>' +
    '<div class="layerReview">' +
    ico('CheckCheck', 19) +
    '<div>Editorial review<small>Refine the first pass</small></div>' +
    layerSwitch('toggleEditorial', 'Editorial review', d.editorial !== false) +
    '</div>'
  );
}
function promptForm() {
  const d = doc(),
    s = hasSelection() && revising(),
    empty = !d.text.trim();
  const opts = instructionSets()
    .filter((p) => hasVoice(p) || p.id === d.voice)
    .map(
      (p) =>
        '<option value="' +
        p.id +
        '" ' +
        (d.voice === p.id ? 'selected ' : '') +
        '>' +
        esc(p.name) +
        '</option>',
    )
    .join('');
  const placeholder = {
    draft: 'What would you like to write?',
    continue: 'Where should the story go next?',
    rewrite: 'Make this sound more like a letter to a friend…',
    shorten: 'Keep the last line intact…',
  };
  const scope = s
    ? 'Selection · ' + wc(selected())
    : d.action === 'draft'
      ? empty
        ? 'New draft'
        : 'New draft · separate copy'
      : d.action === 'continue'
        ? 'End of draft'
        : 'Whole draft · ' + wc(d.text);
  const scopeQuote = s ? '<p>' + esc(short(selected(), 240)) + '</p>' : '';
  return (
    '<h2 class="askHeading">' +
    (s ? 'Edit selection' : empty ? 'Start a draft' : 'Writing help') +
    '</h2>' +
    '<div class="editOps">' +
    operations
      .map(([key, title, icon]) =>
        btn(
          'op:' + key,
          title,
          icon,
          '',
          'aria-pressed="' + (d.action === key) + '" ' + attr(empty && key !== 'draft'),
        ),
      )
      .join('') +
    '</div>' +
    (d.action === 'draft' && empty
      ? ''
      : '<div class="scope' +
        (s ? ' passage' : '') +
        '"><div class="hrow"><b>' +
        ico(s ? 'MousePointer2' : 'FileText', 15) +
        scope +
        '</b>' +
        (s ? button('unselect', 'X', 'Clear selection') : '') +
        '</div>' +
        scopeQuote +
        '</div>') +
    '<label for="request">' +
    (d.action === 'draft'
      ? 'Your brief'
      : s
        ? 'How should this change?'
        : 'This request <span>Optional</span>') +
    '</label>' +
    '<textarea rows="4" maxlength="1500" id="request" placeholder="' +
    placeholder[d.action] +
    '"></textarea>' +
    '<div class="refrow">' +
    btn(
      'reference',
      d.reference ? 'Edit reference' : 'Add reference',
      d.reference ? 'FileCheck2' : 'Paperclip',
      'inlineAct',
    ) +
    '<div class="flex">' +
    button('requestToFile', 'BookmarkPlus', 'Propose this direction as an instruction') +
    button('sources', 'Eye', 'Inspect the model prompt') +
    '</div>' +
    '</div>' +
    layerControls(d, opts) +
    '<div class="suggestControls">' +
    btn(
      'suggest',
      (d.action === 'draft'
        ? 'Generate draft'
        : d.action === 'continue'
          ? 'Continue writing'
          : 'Suggest changes') + '<kbd>⌘↵</kbd>',
      'Sparkles',
      'primary full',
    ) +
    (d.review ? btn('seeReview', 'Back to review', 'History', 'quiet full') : '') +
    '</div>' +
    '<div class="privateHint">' +
    ico('LockKeyhole', 14) +
    'Runs on this Mac</div>'
  );
}
function commentList() {
  const sorted = orderNotes();
  const list = sorted.filter((c) => c.resolved === (ed.filter === 'resolved'));
  let composer = '';
  const c = ed.composing;
  if (c)
    composer =
      '<div class="noteCard composer"><div class="hrow"><b>' +
      (c.id ? 'Edit comment' : 'New comment') +
      '</b>' +
      button('cancelComment', 'X', 'Cancel comment') +
      '</div>' +
      '<div class="quote">' +
      esc(short(c.quote)) +
      '</div><textarea maxlength="2000" id="commentBody" aria-label="Comment" rows="3" placeholder="Leave a note on this passage…"></textarea>' +
      '<div class="hrow">' +
      btn('cancelComment', 'Cancel', '', 'quiet small') +
      btn('saveComment', c.id ? 'Save' : 'Add comment', 'Check', 'primary small') +
      '</div></div>';
  return (
    '<div class="hrow noteHead"><select aria-label="Filter comments" id="filter"><option value="open">Open (' +
    openNotes().length +
    ')</option><option value="resolved" ' +
    (ed.filter === 'resolved' ? 'selected' : '') +
    '>Resolved (' +
    (comments().length - openNotes().length) +
    ')</option></select>' +
    ico('ChevronDown', 15) +
    btn('addNote', 'Add', 'Plus', 'inlineAct', attr(!!c)) +
    '</div>' +
    composer +
    (!list.length && !composer
      ? '<div class="noNotes">' +
        ico('MessageSquareText', 31) +
        '<h2>' +
        (ed.filter === 'resolved' ? 'No resolved comments' : 'A place for your notes') +
        '</h2>' +
        muted(
          ed.filter === 'resolved'
            ? 'Comments you resolve will appear here.'
            : 'Select a passage and choose Comment. You can turn any note into an instruction for Tern.',
        ) +
        '</div>'
      : '') +
    list
      .filter((n) => n.id !== c?.id)
      .map((n) => {
        const num = sorted.indexOf(n) + 1;
        const bound = n.start >= 0;
        return (
          '<article class="noteCard' +
          (ed.active === n.id ? ' current' : '') +
          '" id="note-' +
          n.id +
          '">' +
          '<div class="hrow"><button data-a="jump:' +
          n.id +
          '" class="noteLabel" ' +
          attr(!bound) +
          '><span class="number">' +
          num +
          '</span>' +
          (bound ? 'Comment ' + num : 'Passage removed') +
          '</button>' +
          '<div class="noteTools">' +
          button(
            'resolve:' + n.id,
            n.resolved ? 'RotateCcw' : 'Check',
            n.resolved ? 'Reopen comment' : 'Resolve comment',
          ) +
          button('noteOptions:' + n.id, 'MoreHorizontal', 'Comment options') +
          '</div></div>' +
          (bound
            ? btn('jump:' + n.id, esc(short(n.quote, 130)), '', 'quote', 'title="Show passage"')
            : '<div class="quote">' + esc(short(n.quote, 130)) + '</div>') +
          '<p>' +
          esc(n.body) +
          '</p>' +
          (bound
            ? btn('useComment:' + n.id, 'Ask Tern' + ico('ArrowRight', 14), 'Sparkles', 'inlineAct')
            : btn('relink:' + n.id, 'Attach to selection', 'Link2', 'inlineAct')) +
          '</article>'
        );
      })
      .join('') +
    (list.length
      ? '<div class="privateHint">' + ico('LockKeyhole', 14) + 'Comments stay out of exports</div>'
      : '')
  );
}
function editorialSummary() {
  const d = doc(),
    pass = d.review?.editorial;
  if (!pass) return '';
  const revised = pass.status === 'changed';
  const skipped = pass.status === 'skipped';
  const canChoose = TernEdits.canSwitch(pass, d.text);
  const heading = skipped ? 'Review skipped' : revised ? 'Editorial changes' : 'Review complete';
  return (
    '<section class="passResult' +
    (skipped ? ' skipped' : '') +
    '"><div class="hrow">' +
    '<b>' +
    ico(skipped ? 'CircleHelp' : 'CheckCheck', 17) +
    heading +
    '</b>' +
    (revised ? btn('comparePasses', 'Compare', '', 'inlineAct') : '') +
    '</div>' +
    (pass.note ? '<p>' + esc(pass.note) + '</p>' : '') +
    (canChoose
      ? '<div class="passPick" role="group" aria-label="Version in the draft">' +
        ['first', 'reviewed']
          .map((key) =>
            btn(
              'choosePass:' + key,
              key === 'first' ? 'First pass' : 'Reviewed',
              pass.choice === key ? 'Check' : '',
              '',
              'aria-pressed="' + (pass.choice === key) + '"',
            ),
          )
          .join('') +
        '</div>'
      : revised
        ? '<p>You edited this passage. Undo your edits to switch versions.</p>'
        : '') +
    '</section>'
  );
}
function comparePasses() {
  const d = doc(),
    pass = d.review?.editorial;
  if (pass?.status !== 'changed') return;
  const parts = TernEdits.diff(pass.original, pass.reviewed);
  const available = TernEdits.canSwitch(pass, d.text);
  const pair = ['first', 'reviewed']
    .map((key) => {
      const first = key === 'first';
      const name = first ? 'First pass' : 'Reviewed';
      const tag = first ? 'del' : 'ins';
      const text = parts
        .map((p) => {
          if (p.type === 'equal') return esc(p.text);
          if ((p.type === 'delete') !== first) return '';
          return '<' + tag + '>' + esc(p.text) + '</' + tag + '>';
        })
        .join('');
      const control = available
        ? pass.choice === key
          ? '<span>' + ico('Check', 15) + 'In draft</span>'
          : btn('choosePass:' + key, 'Use ' + (first ? 'first pass' : 'reviewed'), '', 'outline small')
        : '';
      return (
        '<section><div class="hrow"><b>' +
        name +
        '</b>' +
        control +
        '</div><p>' +
        text.trim() +
        '</p></section>'
      );
    })
    .join('');
  modal(
    'Compare passes',
    muted(
      'These are the two versions of Tern’s latest suggestion. ' +
        (available
          ? 'Choose either one, then review the draft before keeping it.'
          : 'Your later edits are only in the draft.'),
    ) +
      '<div class="passPair">' +
      pair +
      '</div>' +
      btn('close', 'Back to draft', 'ArrowLeft', 'quiet full'),
  );
  dlg.className = 'passDialog';
}
function choosePass(choice) {
  const d = doc();
  const swap = TernEdits.switchPass(d.review?.editorial, choice, d.text, comments());
  if (!swap) return;
  if (swap.text.length > 400000 || totalChars() + swap.text.length - d.text.length > 8000000)
    throw new Error('Free some library space before switching versions.');
  const nextWord = TernWord.remap(d.word, d.text, swap.text, [
    swap.editorial.start,
    swap.caret - swap.text.length + d.text.length,
  ]);
  if (dlg.open) close();
  finishManualSignal();
  remember();
  d.word = nextWord;
  d.review = { ...d.review, editorial: swap.editorial };
  d.formatting = TernFormat.remap(d.formatting, d.text, swap.text, [
    swap.editorial.start,
    swap.caret - swap.text.length + d.text.length,
  ]);
  d.text = swap.text;
  d.comments = swap.comments;
  ed.hideBar = true;
  ed.priorAction = null;
  ed.active = '';
  d.action = 'continue';
  selection = [swap.caret, swap.caret];
  changed();
  render();
  showSuggestion(swap.editorial.start, swap.caret);
  $('[data-a="choosePass:' + choice + '"]')?.focus({ preventScroll: true });
}
function comparison() {
  const d = doc();
  return (
    '<h2>Review changes</h2>' +
    (d.review.editorial
      ? editorialSummary()
      : '<p class="reviewHint">Edit the draft directly or select a passage to ask Tern again.</p>') +
    '<div class="diffCard"><div id="diffView"></div></div>' +
    (d.review.warning ? '<p class="warning">' + esc(d.review.warning) + '</p>' : '') +
    '<div class="reviewControls">' +
    btn('accept', 'Keep changes', 'Check', 'primary full') +
    '<div class="hrow">' +
    btn('discard', 'Restore original', 'RotateCcw', 'inlineAct') +
    btn('revise', 'Refine', 'Sparkles', 'inlineAct') +
    '</div></div>'
  );
}
function updateDiff() {
  const el = $('#diffView');
  if (!el) return;
  const parts = reviewDiff();
  if (parts.every((p) => p.type === 'equal')) {
    el.innerHTML = '<div class="variant"><p class="muted">No text changes.</p></div>';
    return;
  }
  function context(text, i) {
    const first = i === 0,
      last = i === parts.length - 1;
    if (!first && !last && text.length <= 135) return esc(text);
    const head = text.split('\n')[0],
      tail = text.split('\n').at(-1);
    const prefix = head.length > 60 ? head.slice(0, 60).replace(/\s+\S*$/, '') + '…' : head;
    const suffix = tail.length > 95 ? '…' + tail.slice(-95).replace(/^\S*\s+/, '') : tail;
    return (first ? '' : esc(prefix)) + (!first && !last ? '\n…\n' : '') + (last ? '' : esc(suffix));
  }
  function variant(old) {
    const tag = old ? 'del' : 'ins';
    const html = parts
      .map(({ type, text }, i) => {
        if (type === 'equal') return context(text, i);
        if ((type === 'delete') !== old) return '';
        return '<' + tag + '>' + esc(text) + '</' + tag + '>';
      })
      .join('')
      .trim();
    return (
      '<div class="variant"><b>' +
      (old ? 'Original' : 'Current draft') +
      '</b>' +
      (html || '<span class="muted">No text</span>') +
      '</div>'
    );
  }
  el.innerHTML = (doc().review.original.trim() ? variant(true) : '') + variant(false);
}
function fillPanel() {
  const d = doc();
  if ($('#request')) $('#request').value = (d.action === 'draft' ? d.brief : d.direction) || '';
  if ($('#commentBody')) $('#commentBody').value = ed.composing?.body || '';
  updateDiff();
}
function mountEditor(oldScroll) {
  draftTools.mount();
  const field = $('#draft');
  manuscript.mount(field);
  fillPanel();
  resize();
  const sheet = $('.sheetScroll');
  sheet.scrollTop = oldScroll;
  sheet.onscroll = positionToolbar;
  field.onselect = trackSelection;
  field.onblur = () => {
    requestAnimationFrame(markText);
  };
  field.onfocus = () => {
    requestAnimationFrame(markText);
  };
  field.onpointerdown = () => {
    ed.dragging = true;
    $('#selectBar').hidden = true;
  };
  if (busy) return;
  positionToolbar();
}
function resize() {
  const f = $('#draft');
  if (!f) return;
  drawStatus();
  markText();
}
function drawStatus() {
  const d = doc(),
    s = hasSelection();
  $('#wc').textContent = s ? wc(selected()) + ' selected' : wc(d.text);
  $('#reading').textContent = s ? wc(d.text) : Math.max(1, Math.ceil(words(d.text) / 220)) + ' min read';
  const h = historyFor();
  for (const a of ['undo', 'redo']) $('[data-a="' + a + '"]').disabled = busy || !h[a].length;
}
function bounds(start, end) {
  return manuscript.bounds(start, end);
}
function markText() {
  const m = $('#draft');
  if (!m || !m.firstChild) return;
  CSS.highlights.clear();
  const d = doc(),
    pins = $('#pins'),
    marked = [],
    current = [],
    chosen = [],
    added = [];
  const base = m.getBoundingClientRect();
  const sorted = orderNotes();
  pins.replaceChildren();
  let bottom = -24;
  sorted.forEach((c, i) => {
    if (c.start < 0 || (c.resolved && ed.active !== c.id)) return;
    const r = bounds(c.start, c.end);
    (ed.active === c.id ? current : marked).push(r);
    const rect = r.getClientRects()[0];
    if (!rect) return;
    const pin = document.createElement('button');
    pin.type = 'button';
    pin.className = 'pin' + (ed.active === c.id ? ' active' : '');
    pin.dataset.a = 'jump:' + c.id;
    pin.setAttribute('aria-label', 'Go to comment ' + (i + 1));
    pin.title = short(c.body, 100);
    pin.textContent = i + 1;
    const y = Math.max(bottom + 3, rect.y - base.y + rect.height / 2 - 11);
    pin.style.top = y + 'px';
    pins.append(pin);
    bottom = y + 22;
  });
  if (ed.composing && ed.composing.start >= 0) chosen.push(bounds(ed.composing.start, ed.composing.end));
  else if (hasSelection() && document.activeElement !== $('#draft')) chosen.push(bounds(...selection));
  if (d.review) {
    let pos = 0;
    for (const { text, type } of reviewDiff()) {
      if (type === 'insert') added.push(bounds(pos, pos + text.length));
      if (type !== 'delete') pos += text.length;
    }
  }
  for (const [name, list] of Object.entries({ marked, current, added, chosen }))
    if (list.length) CSS.highlights.set(name, new Highlight(...list));
  positionToolbar();
}
function positionToolbar() {
  const b = $('#selectBar');
  if (!b) return;
  b.hidden = true;
  if (ed.hideBar || busy || ed.dragging || !hasSelection() || dlg.open || ed.composing) return;
  const r = bounds(...selection).getClientRects(),
    sheet = $('.sheetScroll').getBoundingClientRect();
  const first = r[0],
    last = r[r.length - 1];
  const top = Math.max(sheet.top, 0),
    bottom = Math.min(innerHeight, sheet.bottom);
  if (!first || first.top > bottom || last.bottom < top) return;
  b.hidden = false;
  const rect = b.getBoundingClientRect();
  const left = first.x + first.width / 2 - rect.width / 2;
  b.style.left = Math.max(sheet.left + 6, Math.min(sheet.right - rect.width - 6, left)) + 'px';
  let y = first.top - rect.height - 9;
  if (y < top + 4) y = last.bottom + 8;
  b.style.top = Math.min(Math.max(top + 4, y), bottom - rect.height - 4) + 'px';
}
function showRange(range, focus = false) {
  const f = $('#draft');
  if (!f) return;
  selection = [...range];
  f.setSelectionRange(...range);
  if (focus) f.focus({ preventScroll: true });
  const rect = bounds(...range).getClientRects()[0],
    sheet = $('.sheetScroll'),
    area = sheet.getBoundingClientRect();
  if (rect && (rect.top < area.top + 35 || rect.bottom > area.bottom - 35))
    sheet.scrollTop += rect.top - area.top - area.height * 0.32;
  drawStatus();
  markText();
}
function trackSelection() {
  const el = $('#draft');
  if (!el || document.activeElement !== el || busy) return;
  const [a, b] = [el.selectionStart, el.selectionEnd];
  if (selection[0] === a && selection[1] === b) return;
  const was = hasSelection();
  selection = [a, b];
  ed.hideBar = false;
  if (ed.dragging) return;
  syncRange(was);
}
function syncRange(was) {
  const d = doc();
  if (!d || !$('#draft')) return;
  if (hasSelection() && !revising()) {
    ed.priorAction = d.action;
    d.action = 'rewrite';
  } else if (!hasSelection() && ed.priorAction) {
    d.action = ed.priorAction;
    ed.priorAction = null;
  }
  if (ed.panel === 'ask' && !ed.reviewMode && (was || hasSelection())) refreshInspector();
  drawStatus();
  markText();
}
document.addEventListener('selectionchange', trackSelection);
document.addEventListener('pointerup', () => {
  if (!ed.dragging) return;
  trackSelection();
  ed.dragging = false;
  ed.hideBar = false;
  syncRange(true);
});
document.addEventListener('pointerdown', (e) => {
  if (!$('#draft') || e.target.closest('#selectBar, #draft')) return;
  ed.hideBar = true;
  $('#selectBar').hidden = true;
});
window.addEventListener('resize', resize);
window.addEventListener('scroll', positionToolbar);
document.fonts.ready.then(resize);
document.addEventListener('change', (e) => {
  if (e.target.id !== 'filter') return;
  ed.filter = e.target.value;
  ed.active = '';
  refreshInspector(true);
  markText();
});
function onEditorInput(el, e) {
  const d = doc();
  if (el.id === 'commentBody') {
    ed.composing.body = el.value;
    return;
  }
  if (el.id === 'title') {
    d.title = el.value;
    for (const label of [$('.recent .active span'), $('#crumb')])
      if (label) label.textContent = d.title || 'Untitled';
  } else if (el.id === 'request') d[d.action === 'draft' ? 'brief' : 'direction'] = el.value;
  else if (el.id === 'draft') {
    const before = d.text,
      was = hasSelection();
    const shrink = before.length - el.value.length;
    let hint = ed.pendingRange;
    if (hint && hint[0] === hint[1] && shrink > 0) {
      const offset = hint[0];
      if (ed.deletion?.endsWith('Backward')) hint = [offset - shrink, offset];
      if (ed.deletion?.endsWith('Forward')) hint = [offset, offset + shrink];
    }
    // When the user types over a marked span, keep the entire replacement
    // word or phrase anchored, not just its first character.
    const typing = e.inputType === 'insertText';
    const extending =
      typing &&
      hint &&
      hint[0] === hint[1] &&
      hint[0] === ed.lastInput &&
      ed.lastTyped &&
      Date.now() - ed.lastTyped <= 900;
    if (!extending) {
      ed.carry =
        typing && hint && hint[0] !== hint[1]
          ? new Set(
              comments()
                .filter((c) => c.end === hint[1] && c.start <= hint[0])
                .map((c) => c.id),
            )
          : null;
    }
    remember(typing);
    ed.lastInput = el.selectionStart;
    ed.pendingRange = null;
    const remap = (arr) => TernEdits.remap(arr, before, el.value, hint);
    d.comments = remap(comments());
    if (extending && ed.carry?.size && el.selectionStart > hint[0]) {
      d.comments = d.comments.map((c) =>
        ed.carry.has(c.id) && c.end === hint[0]
          ? { ...c, end: el.selectionStart, quote: el.value.slice(c.start, el.selectionStart) }
          : c,
      );
    }
    if (ed.composing) ed.composing = remap([ed.composing])[0];
    d.text = el.value;
    d.formatting = e.formatting;
    d.word = e.word;
    if (e.inputType !== 'proofreading') queueManualSignal(before, d);
    draftTools.update();
    if (ed.priorAction) {
      d.action = ed.priorAction;
      ed.priorAction = null;
    }
    selection = [el.selectionStart, el.selectionEnd];
    let update = was || ed.panel === 'comments' || !d.text.trim() !== !before.trim();
    if (!d.text.trim() && d.action !== 'draft') {
      d.action = 'draft';
      update = true;
    }
    if (d.review) {
      const prev = d.review.editorial;
      const editorial = TernEdits.trackPass(prev, before, d.text, hint);
      if (prev?.start !== editorial?.start && editorial?.start === -1) update = true;
      d.review = { ...d.review, touched: true, editorial };
    }
    resize();
    if (update) refreshInspector();
    else updateDiff();
    const caret = bounds(el.selectionEnd, el.selectionEnd).getClientRects()[0];
    const sheet = $('.sheetScroll'),
      viewport = sheet.getBoundingClientRect();
    if (caret && caret.bottom > viewport.bottom - 10) sheet.scrollTop += caret.bottom - viewport.bottom + 35;
    else if (caret && caret.top < viewport.top + 6) sheet.scrollTop += caret.top - viewport.top - 25;
  } else return;
  changed(false);
}
function canLeaveComment(a) {
  const n = ed.composing;
  if (
    !n ||
    ['saveComment', 'cancelComment', 'close', 'shortcuts', 'copy', 'saveDraft', 'saveAs', 'stop'].includes(a)
  )
    return true;
  if (n.body.trim() && n.body !== byId(comments(), n.id)?.body) {
    say('Save or cancel this comment first.');
    $('#commentBody')?.focus();
    return false;
  }
  ed.composing = null;
  refreshInspector();
  markText();
  return true;
}
function startComment(note) {
  if (!note && !hasSelection()) return say('Select a passage in the draft first.');
  ed.active = note?.id || '';
  ed.composing = note
    ? { ...note }
    : { body: '', start: selection[0], end: selection[1], quote: selected(), resolved: false };
  openPanel('comments');
  $('#commentBody').focus();
}
function jumpNote(id) {
  const n = byId(comments(), id);
  if (!n) return;
  ed.active = id;
  ed.filter = n.resolved ? 'resolved' : 'open';
  openPanel('comments');
  if (n.start >= 0) showRange([n.start, n.end]);
  $('#note-' + id)?.scrollIntoView({ block: 'nearest' });
}
function changeComments(list, active = '') {
  remember();
  doc().comments = list;
  if (doc().review) doc().review = { ...doc().review, touched: true };
  ed.active = active;
  changed();
  refreshInspector();
  drawStatus();
  markText();
}
function replaceNote(id, props, active) {
  changeComments(
    comments().map((n) => (n.id === id ? { ...n, ...props } : n)),
    active,
  );
}
function saveComment() {
  const n = ed.composing;
  if (!n.body.trim()) {
    $('#commentBody').focus();
    return say('Write a comment first.');
  }
  n.body = n.body.trim();
  ed.composing = null;
  if (ed.priorAction) {
    doc().action = ed.priorAction;
    ed.priorAction = null;
  }
  ed.filter = n.resolved ? 'resolved' : 'open';
  selection = [n.end < 0 ? 0 : n.end, n.end < 0 ? 0 : n.end];
  if (n.id) replaceNote(n.id, n, n.id);
  else {
    n.id = uid();
    changeComments([...comments(), n], n.id);
  }
  $('#draft').setSelectionRange(...selection);
  $('#note-' + n.id)?.scrollIntoView({ block: 'nearest' });
}
function chooseAction(action, focus = false, direction) {
  const d = doc();
  ed.priorAction = null;
  d.action = action;
  if (!revising()) selection = [0, 0];
  if (direction !== undefined) d.direction = direction;
  changed();
  openPanel('ask');
  showRange(selection);
  if (focus) $('#request').focus();
}
function askSelection() {
  if (!hasSelection()) return say('Select some text first.');
  chooseAction('rewrite', true);
  $('#request').select();
}
function useComment(id) {
  const c = byId(comments(), id);
  if (c.start < 0 || !c.quote.trim()) return say('Attach this comment to a passage first.');
  if (c.body.length > 1500) return say('Shorten this comment to 1,500 characters to use it as a prompt.');
  selection = [c.start, c.end];
  ed.active = id;
  chooseAction('rewrite', true, c.body);
}
function shortcuts() {
  modal(
    'Editing shortcuts',
    '<div class="keyList">' +
      [
        ['Ask Tern about selection', '⌘ K'],
        ['Comment on selection', '⇧ ⌘ M'],
        ['Send prompt or save comment', '⌘ Return'],
        ['Undo or redo', '⌘ Z  /  ⇧ ⌘ Z'],
        ['Focus mode', '⇧ ⌘ F'],
        ['Leave focus or dismiss', 'Esc'],
        ['New draft', '⌘ N'],
        ['Bold or italic', '⌘ B  /  ⌘ I'],
        ['Underline', '⌘ U'],
        ['Heading level', '⌥ ⌘ 1–6'],
        ['Paragraph', '⌥ ⌘ 0'],
        ['Proofread draft or selection', '⌘ ;'],
        ['Save draft to file', '⌘ S'],
        ['Save As', '⇧ ⌘ S'],
      ]
        .map(([label, key]) => '<p class="hrow">' + label + '<kbd>' + key + '</kbd></p>')
        .join('') +
      '</div>',
  );
}
async function generate() {
  if (!doc().adapterId && !model.available) return openModels();
  if (doc().adapterId && (!versionFor(doc()) || versionFor(doc()).stale))
    return say('This version is unavailable. Choose another writing model.');
  finishManualSignal();
  const input = promptInput(),
    d = doc();
  if (d.action === 'draft' && !input.brief.trim()) {
    $('#request')?.focus();
    return say('Describe what you’d like to write.');
  }
  if (revising() && selection[0] !== selection[1] && !hasSelection())
    return say('Select a passage with words to revise.');
  if (revising() && !hasSelection() && !ed.wholeConfirmed) {
    return modal(
      'Revise the whole draft?',
      muted(
        'No passage is selected. Tern will suggest changes to all ' +
          wc(d.text) +
          '. You can review them before keeping the new text.',
      ) +
        btn('whole', 'Revise whole draft', 'Sparkles', 'primary full') +
        btn('close', 'Cancel', '', 'quiet full'),
    );
  }
  const [start, end] =
    d.action === 'continue'
      ? [d.text.length, d.text.length]
      : revising() && hasSelection()
        ? selection
        : [0, d.text.length];
  const action = d.action;
  ed.hideBar = true;
  if (!save()) return;
  busy = 'write';
  render();
  let result;
  try {
    result = await api.write(input);
  } finally {
    try {
      rememberModel(await api.model(model.id));
    } finally {
      busy = '';
      render();
    }
  }
  if (!result?.text?.trim()) throw new Error('Try giving Tern a little more detail.');
  if (action === 'draft' && d.text.trim()) {
    newDraft('', d.voice, (d.title || 'Untitled') + ' · Alternative', d.brief, d.reference, d);
    Object.assign(doc(), {
      craft: d.craft !== false,
      editorial: d.editorial !== false,
      creative: { ...d.creative },
    });
    return applyOutput(result, 0, 0, 'draft');
  }
  applyOutput(result, start, end, action);
  if (d.review && ['rewrite', 'shorten'].includes(action))
    d.review.preference = TernSignals.fromRequest(input.brief) || null;
  changed();
}
function applyOutput(result, start, end, action) {
  const d = doc(),
    original = d.text.slice(start, end);
  const insert = (raw) => {
    const text = raw.trim().replace(/\r\n?/g, '\n');
    if (action === 'continue' && d.text) return (d.text.endsWith('\n') ? '\n' : '\n\n') + text;
    if (['rewrite', 'shorten'].includes(action) && original.trim())
      return original.match(/^\s*/)[0] + text + original.match(/\s*$/)[0];
    return text;
  };
  const replacement = insert(result.text);
  const next = d.text.slice(0, start) + replacement + d.text.slice(end);
  if (next.length > 400000 || totalChars() + next.length - d.text.length > 8000000)
    throw new Error('This draft or library is full. Export some work to make space.');
  const nextWord = TernWord.remap(d.word, d.text, next, [start, end]);
  remember();
  const previous = d.review;
  d.review = previous
    ? { ...previous, touched: true }
    : {
        original: d.text,
        originalFormatting: d.formatting,
        originalWord: d.word,
        originalComments: comments(),
        start,
        end,
        action,
      };
  d.review.warning = [previous?.warning, result.warning].filter(Boolean).join(' ').slice(-5000);
  delete d.review.editorial;
  if (result.editorial) {
    const pass = result.editorial;
    d.review.editorial = {
      status: pass.status,
      note: pass.note || '',
      start,
      original: insert(pass.original || result.text),
      reviewed: replacement,
      choice: 'reviewed',
    };
  }
  d.comments = TernEdits.remap(comments(), d.text, next, [start, end]);
  d.formatting = TernFormat.remap(d.formatting, d.text, next, [start, end]);
  d.text = next;
  d.word = nextWord;
  d.direction = '';
  d.action = 'continue';
  ed.priorAction = null;
  ed.panel = 'ask';
  ed.reviewMode = true;
  ed.active = '';
  ed.hideBar = true;
  selection = [start + replacement.length, start + replacement.length];
  changed();
  render();
  showSuggestion(start, start + replacement.length);
}
function showSuggestion(start, caret) {
  // Keep the beginning of a long suggestion on screen while the insertion
  // point stays at its end, ready for the next continuation.
  showRange([start, start]);
  selection = [caret, caret];
  $('#draft').setSelectionRange(...selection);
  drawStatus();
}
function finishReview(restore) {
  const d = doc(),
    r = d.review;
  if (!r) return;
  if (restore) resetManualSignal();
  else finishManualSignal();
  if (restore) {
    if (totalChars() - d.text.length + r.original.length > 8000000)
      throw new Error('Free some library space before restoring this draft.');
    remember();
    d.text = r.original;
    d.formatting = r.originalFormatting;
    d.word = r.originalWord;
    d.comments = r.originalComments || [];
    d.action = r.action;
    selection = [r.start, r.end];
  } else {
    if (!historyFor().undo.length)
      historyFor().undo.push({
        text: r.original,
        formatting: r.originalFormatting,
        word: r.originalWord,
        comments: r.originalComments || [],
        action: r.action,
        review: null,
        direction: '',
        range: [r.start, r.end],
      });
    historyFor().redo = [];
    d.action = d.text.trim() ? 'continue' : 'draft';
    selection = [0, 0];
  }
  if (!restore && r.preference) proposeSignal(d, r.preference);
  d.review = null;
  ed.active = '';
  ed.reviewMode = false;
  ed.hideBar = true;
  ed.priorAction = null;
  ed.diff = null;
  changed();
  render();
  if (restore) showRange(selection);
  say(restore ? 'Original restored. Undo brings back your edits.' : 'Changes kept.');
}
function toggleFocus() {
  ed.hideBar = true;
  ed.focus = !ed.focus;
  render();
  $('#draft').focus({ preventScroll: true });
  if (hasSelection()) showRange(selection, true);
}
const editActions = {
  toggleCraft() {
    doc().craft = doc().craft === false;
    changed();
    $('[data-a="toggleCraft"]').setAttribute('aria-checked', String(doc().craft));
    refreshBadge();
    resize();
  },
  toggleEditorial() {
    doc().editorial = doc().editorial === false;
    changed();
    $('[data-a="toggleEditorial"]').setAttribute('aria-checked', String(doc().editorial));
  },
  comparePasses,
  choosePass,
  sidebar() {
    ed.rail = !ed.rail;
    render();
  },
  focus: toggleFocus,
  panel() {
    ed.hidden = !ed.hidden;
    render();
  },
  options() {
    modal(
      'Draft options',
      btn('saveDraft', 'Save', 'Save', 'outline full') +
        btn('saveAs', 'Save As…', 'FileDown', 'outline full') +
        btn('proofread', 'Proofread…', 'Proof', 'outline full') +
        btn('shortcuts', 'Keyboard shortcuts', 'Key', 'outline full') +
        btn('delete', 'Delete draft…', 'Trash2', 'quiet full'),
    );
  },
  shortcuts,
  askTab() {
    if (hasSelection() && !doc().review && !revising()) doc().action = 'rewrite';
    openPanel('ask', !!doc().review);
  },
  commentsTab() {
    openPanel('comments');
  },
  comment() {
    startComment();
  },
  addNote() {
    startComment();
  },
  saveComment,
  cancelComment() {
    ed.composing = null;
    ed.active = '';
    refreshInspector();
    markText();
  },
  jump: jumpNote,
  useComment,
  noteOptions(id) {
    const c = byId(comments(), id);
    modal(
      'Comment options',
      muted(esc(short(c.body, 180))) +
        btn('commentToFile:' + id, 'Propose as instruction', 'BookOpenText', 'outline full') +
        btn('editComment:' + id, 'Edit comment', 'Pencil', 'outline full') +
        btn('relink:' + id, 'Attach to selection', 'Link2', 'outline full', attr(!hasSelection())) +
        btn('removeComment:' + id, 'Delete comment', 'Trash2', 'quiet full'),
    );
  },
  editComment(id) {
    close();
    startComment(byId(comments(), id));
  },
  removeComment(id) {
    close();
    changeComments(comments().filter((c) => c.id !== id));
    say('Comment removed. Undo to bring it back.');
  },
  resolve(id) {
    const c = byId(comments(), id);
    replaceNote(id, { resolved: !c.resolved });
    say(c.resolved ? 'Comment reopened.' : 'Comment resolved.');
  },
  relink(id) {
    close();
    if (!hasSelection()) return say('Select a new passage in your draft first.');
    replaceNote(id, { quote: selected(), start: selection[0], end: selection[1] }, id);
    say('Comment attached to this selection.');
  },
  op: chooseAction,
  askSelection,
  openRequest() {
    chooseAction(doc().action, true);
  },
  unselect() {
    selection = [0, 0];
    chooseAction(doc().action);
  },
  quick() {
    if (hasSelection()) {
      chooseAction('shorten', true, '');
      return generate();
    }
  },
  copy() {
    const f = $('#draft');
    f.focus();
    f.setSelectionRange(...selection);
    if (document.execCommand('copy')) say('Selection copied.');
    ed.hideBar = true;
    positionToolbar();
  },
  suggest: generate,
  async whole() {
    close();
    ed.wholeConfirmed = true;
    try {
      await generate();
    } finally {
      ed.wholeConfirmed = false;
    }
  },
  accept() {
    finishReview(false);
  },
  discard() {
    if (doc().review?.touched)
      return modal(
        'Restore original?',
        muted(
          'This restores the text, formatting and comments from before this review, including any passages you have changed by hand. You can undo it during this session.',
        ) +
          btn('restoreNow', 'Restore original', 'RotateCcw', 'primary full') +
          btn('close', 'Cancel', '', 'quiet full'),
      );
    finishReview(true);
  },
  restoreNow() {
    close();
    finishReview(true);
  },
  seeReview() {
    openPanel('ask', true);
  },
  revise() {
    const d = doc();
    if (!d.text.trim()) return chooseAction('draft', true);
    if (!hasSelection() && !d.review.touched) {
      const { start, end, original } = d.review;
      selection = [start, end + d.text.length - original.length];
    } else if (!hasSelection()) {
      const parts = reviewDiff();
      let index = 0,
        from = -1,
        to = 0;
      for (const p of parts) {
        if (p.type === 'delete') continue;
        if (p.type === 'insert') {
          if (from < 0) from = index;
          to = index + p.text.length;
        }
        index += p.text.length;
      }
      if (from >= 0) selection = [from, to];
    }
    chooseAction('rewrite', true, '');
  },
  undo() {
    stepHistory('undo');
  },
  redo() {
    stepHistory('redo');
  },
};
document.addEventListener('keydown', (e) => {
  if (dlg.open || busy || !$('#draft') || e.isComposing) return;
  const cmd = e.metaKey || e.ctrlKey,
    k = e.key.toLowerCase();
  let action;
  if (k === 'escape') {
    if (ed.composing) action = 'cancelComment';
    else if (!$('#selectBar').hidden) {
      ed.hideBar = true;
      positionToolbar();
      return;
    } else if (ed.focus) action = 'focus';
    else if (e.target.id === 'request') {
      showRange(selection, true);
      return;
    }
  } else if (cmd && k === 'z' && (e.target.id === 'draft' || !e.target.matches('input,textarea')))
    action = e.shiftKey ? 'redo' : 'undo';
  else if (cmd && k === 's') action = e.shiftKey ? 'saveAs' : 'saveDraft';
  else if (cmd && k === ';') action = 'proofread';
  else if (cmd && k === 'k') action = hasSelection() ? 'askSelection' : 'openRequest';
  else if (cmd && k === 'm' && e.shiftKey) action = 'comment';
  else if (cmd && k === 'f' && e.shiftKey) action = 'focus';
  else if (cmd && k === 'enter' && e.target.id === 'commentBody') action = 'saveComment';
  else if (cmd && k === 'enter' && $('#request')) action = 'suggest';
  if (action) {
    e.preventDefault();
    dispatch(action);
  }
});
