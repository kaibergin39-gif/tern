'use strict';

icons.Proof = '<path d="m3 15 5-12 5 12M5 11h6M10 19l3 3 8-9"/>';
const draftTools = (() => {
  const formats = [
    ['docx', 'Word document', 'Edit in Word or Pages', 'FilePenLine'],
    ['md', 'Markdown', 'Headings, emphasis and lists', 'BookOpenText'],
    ['txt', 'Plain text', 'Text only, without formatting', 'AlignLeft'],
    ['pdf', 'PDF', 'A paginated copy for reading or printing', 'FileText'],
  ];
  const languages = {
    British: 'English (UK)',
    American: 'English (US)',
    Canadian: 'English (Canada)',
    Australian: 'English (Australia)',
  };
  let saving = false;
  let proof = null;

  function toolbar() {
    return (
      btn(
        'proofread',
        '<span>Proofread</span>',
        'Proof',
        'checkDraft quiet small',
        'title="Check spelling, grammar and punctuation (⌘;)" aria-label="Proofread"',
      ) +
      '<div class="savePair">' +
      btn('saveDraft', 'Save', 'Save', 'primary small', 'title="Save (⌘S)"') +
      btn(
        'saveAs',
        '',
        'ChevronDown',
        'primary small',
        'title="Save As… (⇧⌘S)" aria-label="Save As…" aria-haspopup="dialog"',
      ) +
      '</div>'
    );
  }

  // The host remembers the destination. The editor only needs the filename
  // and a baseline for marking later edits that have not been saved to it.
  const savedContent = (d, format) => ({
    body: d.text,
    styles: format === 'txt' ? undefined : JSON.stringify(d.formatting),
    word: format === 'docx' || format === 'pdf' ? JSON.stringify(d.word) : undefined,
  });
  function update() {
    const button = $('.savePair [data-a="saveDraft"]');
    if (!button) return;
    const link = ed.savedFile;
    const changed =
      !!link &&
      (doc().text !== link.body ||
        ((link.format === 'docx' || link.format === 'pdf') && JSON.stringify(doc().word) !== link.word) ||
        (link.format !== 'txt' && JSON.stringify(doc().formatting) !== link.styles));
    button.classList.toggle('fileChanged', changed);
    button.title = link
      ? 'Save to ' + link.name + ' (⌘S)' + (changed ? ' · Changes saved in Tern only' : '')
      : 'Save to a file (⌘S)';
    button.setAttribute('aria-label', button.title);
  }
  function mount() {
    const d = doc();
    if (ed.savedFile !== undefined) return update();
    const snapshot = { text: d.text, formatting: d.formatting, word: d.word };
    const editor = ed;
    ed.savedFile = null;
    api
      .fileInfo(d.id)
      .then((info) => {
        if (!info || editor !== ed || doc() !== d || ed.savedFile) return;
        ed.savedFile = {
          name: info.name,
          format: info.format,
          ...(!info.changed && savedContent(snapshot, info.format)),
        };
        update();
      })
      .catch(() => {}); // Save still checks the destination in the main process.
  }
  function saveAs(conflict = false) {
    const link = ed.savedFile;
    const styles = doc().formatting;
    const wordLayout = styles?.blocks.some((b) => b.layout) || styles?.marks.some((m) => m.kind === 'type');
    modal(
      'Save As',
      (conflict
        ? '<p class="fileConflict" role="alert">Your last file was moved or changed outside Tern. It has been left alone. Choose where to save this copy.</p>'
        : '') +
        '<p class="toolIntro">Choose a format for <strong>' +
        esc(doc().title || 'Untitled') +
        '</strong>.</p>' +
        '<div class="formatList">' +
        formats
          .map(([ext, label, desc, icon]) =>
            btn(
              'saveFormat:' + ext,
              '<span class="formatIcon">' +
                ico(icon, 21) +
                '</span><span><b>' +
                label +
                '</b><small>' +
                (doc().word && ext === 'docx'
                  ? 'Keep the original Word document and your edits'
                  : wordLayout && ext === 'md'
                    ? 'Keeps text styles and lists. Omits Word fonts and spacing.'
                    : desc) +
                '</small></span><em>.' +
                ext +
                '</em>' +
                ico('ChevronRight', 16),
              '',
              'formatChoice',
            ),
          )
          .join('') +
        '</div>' +
        (link && !conflict ? '<p class="fileName">Current file · ' + esc(link.name) + '</p>' : '') +
        (doc().word
          ? '<p class="toolNote"><b>Word keeps the original package</b>, including images, tables, footnotes, existing Word comments, tracked changes and document metadata. PDF uses Tern’s layout with notes at the end. Markdown and text simplify the document. Tern comments stay private.</p>'
          : '<p class="toolNote">The draft includes pending edits. Comments and notes stay in Tern. Next time, Save updates the file you choose here.</p>'),
    );
    dlg.className = 'documentDialog';
  }
  async function saveToFile(format = null) {
    if (saving || !save()) return;
    const d = doc(),
      snapshot = { text: d.text, formatting: d.formatting, word: d.word };
    saving = true;
    try {
      modal('Saving draft', '<div class="toolWait" role="status">' + busyLabel + '</div>');
      dlg.className = 'documentDialog';
      dlg.querySelector('button').hidden = true;
      $('#stage').textContent = 'Preparing your file…';
      const result = await api.saveDocument({ id: d.id, format });
      close();
      if (doc() !== d || result.canceled) return;
      if (result.needsFormat) return saveAs(result.conflict);
      ed.savedFile = { name: result.name, format: result.format, ...savedContent(snapshot, result.format) };
      update();
      say('Saved ' + result.name);
    } finally {
      saving = false;
    }
  }

  function dismiss() {
    if (proof?.waiting) api.stopProofread().catch(() => {});
    proof = null;
  }
  function frame(p, content) {
    const options = Object.entries(languages)
      .map(
        ([key, name]) =>
          '<option value="' + key + '" ' + (p.dialect === key ? 'selected' : '') + '>' + name + '</option>',
      )
      .join('');
    modal(
      'Proofread',
      '<div class="checkScope"><span>' +
        (p.partial ? 'Selection' : 'Whole draft') +
        ' · ' +
        wc(p.body.slice(p.start, p.end)) +
        '</span><select id="checkLanguage" aria-label="Spelling preference">' +
        options +
        '</select></div>' +
        '<div class="checkResult" aria-live="polite">' +
        content +
        '</div>' +
        '<div class="checkFooter"><span>' +
        ico('LockKeyhole', 14) +
        ' On this Mac only</span>' +
        (p.partial ? btn('checkFull', 'Check whole draft', '', 'link small') : '') +
        '</div>',
    );
    dlg.className = 'proofDialog';
    $('#checkLanguage').disabled = p.waiting;
    $('#checkLanguage').onchange = (e) => {
      db.proofDialect = e.target.value;
      changed();
      startCheck(p.start, p.end, p.partial).catch(fail);
    };
  }
  function checkSelection() {
    const partial = hasSelection();
    return startCheck(partial ? selection[0] : 0, partial ? selection[1] : doc().text.length, partial);
  }
  async function startCheck(start, end, partial) {
    if (!doc().text.slice(start, end).trim()) {
      close();
      return say('Add some text to your draft first.');
    }
    if (!save()) return;
    dismiss();
    const p = (proof = {
      draft: doc(),
      body: doc().text,
      start,
      end,
      partial,
      dialect: Object.hasOwn(languages, db.proofDialect) ? db.proofDialect : 'British',
      waiting: true,
      accepted: 0,
      seen: 0,
    });
    frame(p, '<div class="toolWait">' + busyLabel + '</div>');
    $('#stage').textContent = 'Checking spelling, grammar and punctuation…';
    try {
      const result = await api.proofread({ id: p.draft.id, start, end, dialect: p.dialect });
      if (p !== proof) return;
      p.waiting = false;
      p.truncated = result.truncated;
      p.items = result.issues
        .map((i) => ({ ...i, start: start + i.start, end: start + i.end }))
        .sort((a, b) => a.start - b.start);
      paint(p);
    } catch (e) {
      if (proof !== p) return;
      proof = null;
      throw e;
    }
  }

  const visible = (word) =>
    word
      .replace(/^ +| +$/g, (spaces) => '·'.repeat(spaces.length))
      .replaceAll('\n', '↵')
      .replaceAll('\t', '⇥');
  function paint(p) {
    const item = p.items[0];
    if (!item) {
      const accepted = p.accepted + (p.accepted === 1 ? ' change applied' : ' changes applied');
      frame(
        p,
        '<div class="checkDone">' +
          ico('CircleCheck', 34) +
          '<h3>' +
          (p.seen ? accepted : 'No suggestions found') +
          '</h3><p>' +
          (p.truncated
            ? 'This pass reached its suggestion limit. Check a shorter selection to review more.'
            : p.seen
              ? 'You’ve reviewed all the suggestions for this pass.'
              : 'The checker can miss mistakes. Give it one more read before sharing.') +
          '</p></div><div class="toolActions">' +
          (p.accepted ? '<small>Undo each change with ⌘Z.</small>' : '') +
          btn('close', 'Done', 'Check', 'primary') +
          '</div>',
      );
      return;
    }
    const { start, end, category, original, replacements, message } = item;
    const left = Math.max(p.start, start - 105),
      right = Math.min(p.end, end + 105);
    const context =
      (left > p.start ? '…' : '') +
      esc(p.body.slice(left, start)) +
      '<mark>' +
      esc(original.trim() ? original : visible(original) || '▏') +
      '</mark>' +
      esc(p.body.slice(end, right)) +
      (right < p.end ? '…' : '');
    const choices = replacements
      .map((word, i) =>
        btn(
          'useFix:' + i,
          esc(visible(word) || 'Remove'),
          '',
          'replacement',
          'aria-pressed="' + (i === 0) + '"',
        ),
      )
      .join('');
    p.choice = 0;
    frame(
      p,
      '<div class="checkCount"><b>' +
        esc(category) +
        '</b><span>Suggestion ' +
        (p.seen + 1) +
        ' of ' +
        (p.seen + p.items.length) +
        (p.truncated ? '+' : '') +
        '</span></div>' +
        '<blockquote class="checkContext">' +
        context +
        '</blockquote>' +
        '<p class="checkReason">' +
        esc(message) +
        '</p>' +
        '<div class="fixLine"><s>' +
        esc(visible(original) || 'Insert') +
        '</s>' +
        ico('ArrowRight', 17) +
        '<div>' +
        choices +
        '</div></div>' +
        ([original, ...replacements].some((word) => /^ | $/.test(word))
          ? '<small class="spaceHint">A middle dot (·) marks a space.</small>'
          : '') +
        '<div class="toolActions">' +
        btn('skipFix', 'Skip', '', 'outline') +
        btn('applyFix', 'Apply change', 'Check', 'primary') +
        '</div>',
    );
    // Keep the highlighted passage in view even after a run of blank lines.
    const box = $('.checkContext');
    const mark = box.querySelector('mark').getBoundingClientRect();
    box.scrollTop = mark.top - box.getBoundingClientRect().top + (mark.height - box.clientHeight) / 2;
  }

  function decide(apply) {
    const p = proof,
      item = p?.items?.[0];
    if (!item) return;
    const { start, end, original, replacements } = item;
    if (
      doc() !== p.draft ||
      p.body !== p.draft.text ||
      p.body.slice(start, end) !== original ||
      start < p.start ||
      end < start ||
      end > p.end ||
      $('#draft').value !== p.body
    ) {
      close();
      return say('The text changed. Run Proofread again.');
    }
    if (apply) {
      const replacement = replacements[p.choice];
      const delta = replacement.length - original.length;
      if (p.body.length + delta > 400000 || totalChars() + delta > 8000000)
        throw Error('There isn’t enough room for this change. Shorten the draft first.');
      // Use the ordinary edit path for undo, comment anchors and any open review.
      resetManualSignal();
      manuscript.replace(start, end, replacement, 'proofreading');
      p.body = p.draft.text;
      p.end += delta;
      p.accepted++;
      p.items = p.items.slice(1).filter((i) => i.start >= end && i.start !== start);
      for (const other of p.items) {
        other.start += delta;
        other.end += delta;
      }
    } else p.items.shift();
    p.seen++;
    paint(p);
  }

  const actions = {
    saveDraft: () => saveToFile(),
    saveAs: () => saveAs(),
    saveFormat: saveToFile,
    proofread: checkSelection,
    checkFull: () => startCheck(0, doc().text.length, false),
    skipFix: () => decide(false),
    applyFix: () => decide(true),
    useFix(index) {
      proof.choice = Number(index);
      dlg
        .querySelectorAll('.replacement')
        .forEach((el, i) => el.setAttribute('aria-pressed', String(i === proof.choice)));
    },
  };
  document.getElementById('dialog').addEventListener('cancel', (event) => {
    if (saving) event.preventDefault();
    else dismiss();
  });
  return { toolbar, mount, update, dismiss, actions, saving: () => saving };
})();
