'use strict';

// A project owns its drafts and source attachments. Files become part of a
// writing request only when the writer copies text into a draft's reference.
const projects = (() => {
  const current = () => byId(db.projects, db.project);
  const drafts = (project = current()) => db.drafts.filter((d) => d.projectId === project?.id);
  const draftTitle = (d) => d.title || 'Untitled';
  const recent = () => db.projects.slice().sort((a, b) => b.updated - a.updated);
  const touch = (project) => (project.updated = Date.now());
  const count = (n, label) => format(n) + ' ' + label + (n === 1 ? '' : 's');
  const summary = (project) =>
    count(drafts(project).length, 'draft') + ' · ' + count(project.files.length, 'file');
  const footer = (action, back = 'close') =>
    '<div class="pj-actions">' + btn(back, 'Cancel', '', 'quiet') + action + '</div>';
  const icon = (name) => '<span class="pj-icon">' + ico(name, 19) + '</span>';
  const file = (id) => byId(current().files, id);
  const draft = (id) => byId(drafts(), id);
  const show = () => (current() ? go('project') : chooser());

  function select(project) {
    db.project = project.id;
    const all = drafts(project);
    const target = byId(all, project.active) || all[0];
    db.active = project.active = target?.id || null;
    db.started = true;
    touch(project);
  }
  function open(id) {
    const project = byId(db.projects, id);
    if (!project) return;
    if (!save()) return close();
    select(project);
    changed();
    go(db.active ? 'editor' : 'project');
  }
  function chooser() {
    const project = current();
    if (!project) {
      modal(
        'Start a writing project',
        '<div class="pj-welcome">' +
          muted('Keep drafts, notes and source files together. You can start writing straight away.') +
          btn('pj-new', 'Create project', 'Plus', 'primary') +
          '</div><div class="pj-start">' +
          (v().setup
            ? btn('resumeSetup', 'Resume setup', 'ArrowRight', 'quiet')
            : btn('begin', 'Set up my Mac', 'Laptop', 'quiet')) +
          btn('demo', 'Try sample writing', 'Feather', 'quiet') +
          '</div>',
      );
      dlg.className = 'pj-chooser';
      dlg.querySelector('[data-a="pj-new"]').focus();
      return;
    }
    const last = draft(project.active);
    const list = recent().filter((p) => p !== project);
    const otherProjects = list.length
      ? '<div class="pj-list-head">' +
        tag('Other projects') +
        (list.length > 4
          ? '<input id="pj-search" aria-label="Find a project" type="search" placeholder="Find a project…">'
          : '') +
        '</div><div class="pj-list">' +
        list
          .map(
            (p) =>
              '<div class="pj-row">' +
              btn(
                'pj-open:' + p.id,
                icon('FolderOpen') +
                  '<span class="pj-name">' +
                  esc(p.name) +
                  '<small>' +
                  summary(p) +
                  '</small></span>' +
                  ico('ChevronRight', 16),
                '',
                'pj-link',
              ) +
              ib('pj-manage:' + p.id, 'Manage ' + p.name, 'MoreHorizontal') +
              '</div>',
          )
          .join('') +
        '<p hidden id="pj-none" class="muted">No matching projects.</p></div>'
      : '';
    modal(
      'Your projects',
      '<div class="pj-resume">' +
        tag('Last open') +
        '<h3>' +
        esc(project.name) +
        '</h3>' +
        '<p class="muted">' +
        (last ? esc(draftTitle(last)) + ' · ' + count(words(last.text), 'word') : summary(project)) +
        '</p>' +
        '<div class="pj-buttons">' +
        btn('pj-open:' + project.id, 'Continue' + ico('ArrowRight'), '', 'primary') +
        btn('pj-project', 'View project', '', 'quiet') +
        '</div></div>' +
        btn('pj-new', 'New project', 'Plus', 'outline full') +
        otherProjects,
    );
    dlg.className = 'pj-chooser';
    $('.pj-resume .primary').focus();
    $('#pj-search')?.addEventListener('input', (e) => {
      const term = e.target.value.trim().toLowerCase();
      const rows = dlg.querySelectorAll('.pj-list .pj-row');
      rows.forEach((row, i) => {
        row.hidden = !list[i].name.toLowerCase().includes(term);
      });
      $('#pj-none').hidden = !!$('.pj-list .pj-row:not([hidden])');
    });
  }

  function documentRow(item, isFile) {
    const name = isFile ? item.title : draftTitle(item);
    const info = [count(words(item.text), 'word')];
    if (isFile) {
      info.push(item.type);
      if (item.draftId) info.push('Draft started');
      else if (item.formatting) info.push('Formatted');
    } else if (item.review) info.push('In review');
    else if (item.reference) info.push('Has reference');
    return (
      '<div class="pj-row">' +
      btn(
        (isFile ? 'pj-file:' : 'doc:') + item.id,
        icon(isFile ? 'FileText' : 'NotebookPen') +
          '<span class="pj-name">' +
          esc(name) +
          '<small>' +
          esc(info.join(' · ')) +
          '</small></span>' +
          (!isFile && item.id === db.active ? '<span class="pj-last">Last open</span>' : ''),
        '',
        'pj-link',
        'title="' + esc(name) + '"',
      ) +
      ib((isFile ? 'pj-edit-file:' : 'pj-edit-draft:') + item.id, 'Manage ' + name, 'MoreHorizontal') +
      '</div>'
    );
  }
  function group(items, isFile) {
    const add = isFile ? ['pj-attach', 'Attach files', 'Paperclip'] : ['new', 'New draft', 'Plus'];
    const empty = isFile
      ? '<b>Keep your sources close</b>' +
        muted('Attach a Word file, text PDF, Markdown or plain text document.')
      : '<b>Begin your first draft</b>' +
        muted('Open a blank page. You can choose writing assistance later.');
    return (
      '<section class="pj-group"><div class="hrow"><h2>' +
      (isFile ? 'Project files' : 'Drafts') +
      '</h2>' +
      (items.length ? btn(...add, isFile ? 'outline small' : 'primary small') : '') +
      '</div><div class="paper">' +
      (items.length
        ? items.map((item) => documentRow(item, isFile)).join('')
        : '<div class="pj-empty">' +
          icon(isFile ? 'Files' : 'PenLine') +
          empty +
          btn(...add, isFile ? 'outline' : 'primary') +
          '</div>') +
      '</div>' +
      (isFile
        ? '<p class="pj-hint">' +
          ico('LockKeyhole', 15) +
          '<span>Tern keeps Word originals on this Mac, including embedded content and metadata. Open a file in Write to edit a copy.</span></p>'
        : '') +
      '</section>'
    );
  }
  function view() {
    const p = current();
    if (!p)
      return inner(
        'Projects',
        'Writing',
        'Your projects',
        'Create a home for your writing.',
        btn('pj-new', 'New project', 'Plus', 'primary'),
      );
    const all = drafts();
    const total = all.reduce((n, d) => n + words(d.text), 0);
    return space(
      'Project',
      '<div class="pj-page"><div class="pj-banner"><div class="pj-kicker">' +
        tag('Writing project') +
        ib('pj-manage', 'Manage project', 'MoreHorizontal') +
        '</div><h1>' +
        esc(p.name) +
        '</h1><p class="muted">' +
        summary(p) +
        ' · ' +
        count(total, 'word') +
        ' in drafts</p>' +
        '</div>' +
        (busy === 'import'
          ? '<div class="pj-progress">' + busyLabel + '</div>'
          : '<div class="pj-groups">' + group(all, false) + group(p.files, true) + '</div>') +
        '</div>',
      btn('pj-chooser', 'Switch project', 'FolderOpen', 'quiet small') +
        btn('pj-new', 'New project', 'Plus', 'outline small'),
    );
  }

  function askName(heading, label, value, limit, key, submit) {
    modal(
      heading,
      '<label>' +
        label +
        '<input id="pj-name" maxlength="' +
        limit +
        '" value="' +
        esc(value) +
        '" placeholder="' +
        (value ? '' : 'e.g. Short stories') +
        '"></label>' +
        (key === 'pj-create'
          ? muted('You can add drafts and attach files after creating the project.')
          : '') +
        footer(btn(key, submit, 'Check', 'primary'), key === 'pj-create' ? 'pj-chooser' : 'close'),
    );
    const field = $('#pj-name');
    field.focus();
    field.select();
    field.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.isComposing) {
        event.preventDefault();
        dispatch(key);
      }
    });
  }
  function readName() {
    const field = $('#pj-name'),
      name = field.value.trim();
    if (name) return name;
    field.setCustomValidity('Enter a name to continue.');
    field.reportValidity();
  }
  function saveName(id) {
    const name = readName();
    if (!name) return;
    if (db.projects.some((p) => p.id !== id && p.name.toLowerCase() === name.toLowerCase())) {
      $('#pj-name').setCustomValidity('There is already a project with this name.');
      return $('#pj-name').reportValidity();
    }
    if (!id) {
      const p = { id: uid(), name, updated: Date.now(), active: null, files: [] };
      db.projects.unshift(p);
      select(p);
      changed();
      return show();
    }
    const p = byId(db.projects, id);
    p.name = name;
    touch(p);
    changed();
    close();
    render();
    if (p !== current()) chooser();
  }
  function removeProject(p) {
    if (!p) return;
    for (const d of drafts(p)) histories.delete(d.id);
    db.drafts = db.drafts.filter((d) => d.projectId !== p.id);
    db.projects = db.projects.filter((item) => item !== p);
    const switched = p.id === db.project;
    if (!db.projects.length) {
      db.active = db.project = null;
      db.started = false;
      changed();
      go('welcome');
      return chooser();
    }
    if (switched) select(recent()[0]);
    changed();
    if (switched) show();
    else chooser();
  }

  async function attach() {
    const p = current();
    const failures = [];
    let added = 0,
      total = totalChars();
    busy = 'import';
    render();
    try {
      for (const result of await api.import('project')) {
        const title = result.title?.trim().slice(0, 512) || 'Untitled';
        const text = result.text || '';
        const type = result.type?.slice(0, 64) || 'Imported text';
        const attachment = { id: uid(), title, text, type };
        if (['MD', 'MARKDOWN', 'DOCX'].includes(type)) {
          attachment.styledImport = true;
          if (result.word) attachment.word = result.word;
          if (result.formatting) attachment.formatting = result.formatting;
          if (result.simplified) attachment.simplified = true;
        }
        const reason =
          result.error ||
          (!text.trim() && !result.word
            ? 'No readable text.'
            : text.length > 400000
              ? 'Longer than 400,000 characters.'
              : p.files.some((x) => projectState.sameAttachment(x, attachment))
                ? 'Already in this project.'
                : total + text.length > 8000000
                  ? 'Not enough space in the local library.'
                  : '');
        if (reason) {
          failures.push('<p><b>' + esc(title) + '</b> · ' + esc(reason) + '</p>');
          continue;
        }
        total += text.length;
        added++;
        p.files.push(attachment);
      }
      if (added) {
        touch(p);
        changed();
      } else if (failures.length && !dirty) {
        // Skipped imports may have staged new Word originals. A successful
        // save prunes them too, so never discard a pending draft's source.
        await api.finishProjectImport();
      }
    } finally {
      busy = '';
      render();
    }
    if (failures.length)
      modal(
        'Some files were skipped',
        '<div class="excerpt">' + failures.join('') + '</div>' + btn('close', 'Done', '', 'primary full'),
      );
    else if (added && !dirty) say(count(added, 'file') + ' attached to ' + p.name + '.');
  }

  // Libraries made before styled imports retain the original Markdown
  // source. Preview a parsed copy without rewriting the existing attachment.
  const legacyMarkdown = new WeakMap();
  async function previewFile(item) {
    if (!item) return;
    if (!item.styledImport && ['MD', 'MARKDOWN'].includes(item.type) && !legacyMarkdown.has(item)) {
      busy = 'import';
      try {
        legacyMarkdown.set(item, await api.previewMarkdown(item.id));
      } catch {
        legacyMarkdown.set(item, { text: item.text, simplified: true });
      } finally {
        busy = '';
      }
    }
    const source = legacyMarkdown.get(item) || item;
    const linked = item.draftId && draft(item.draftId);
    const id = item.id;
    const warning =
      item.type === 'DOCX' && !item.word
        ? 'Attach the original Word file again to preserve the entire document, including pictures, tables and notes.'
        : source.word
          ? source.simplified
            ? 'This preview simplifies some Word features. Save as Word to keep the original layout and objects.'
            : ''
          : source.simplified
            ? 'Some Markdown features appear as text. Check the preview and save edits to a new file.'
            : '';
    modal(
      item.title,
      '<div class="pj-sourceMeta">' +
        esc(item.type) +
        ' · ' +
        count(words(source.text), 'word') +
        ' · Attachment preview</div>' +
        (warning ? '<p class="pj-warning">' + esc(warning) + '</p>' : '') +
        (source.word ? wordView.summary(source.word) : '') +
        '<div class="pj-body pj-pageText" tabindex="0" dir="auto" aria-label="Attached document"></div>' +
        '<p class="pj-where">' +
        (linked
          ? 'Continue your edits in <b>' + esc(draftTitle(linked)) + '</b> or start a fresh copy.'
          : 'Your edits will be saved in a new draft. The original stays unchanged.') +
        '</p>' +
        '<div class="pj-actions">' +
        ib('pj-edit-file:' + id, 'Manage file', 'MoreHorizontal') +
        '<div class="pj-buttons">' +
        (linked ? btn('pj-copy:' + id, 'New copy', 'FilePlus2', 'quiet small') : '') +
        (drafts().length ? btn('pj-ref:' + id, 'Use as reference', 'Paperclip', 'outline small') : '') +
        btn('pj-write:' + id, linked ? 'Continue in Write' : 'Open in Write', 'Pencil', 'primary small') +
        '</div></div>',
    );
    dlg.className = 'pj-reading';
    $('.pj-body').append(manuscript.preview(source));
    if (source.word) wordView.preview($('.pj-body'), source);
  }

  function manageItem(item, isFile) {
    const suffix = isFile ? 'file' : 'draft';
    modal(
      draftTitle(item),
      muted(
        isFile ? 'The original on disk stays unchanged.' : 'Comments and revisions stay with the draft.',
      ) +
        btn('pj-name-' + suffix + ':' + item.id, 'Rename ' + suffix, 'Pencil', 'outline full') +
        (db.projects.length > 1
          ? btn('pj-move-' + suffix + ':' + item.id, 'Move to another project', 'FolderOpen', 'outline full')
          : '') +
        btn('pj-export-' + suffix + ':' + item.id, 'Export plain text', 'FileDown', 'outline full') +
        btn(
          'pj-remove-' + suffix + ':' + item.id,
          isFile ? 'Remove file' : 'Delete draft',
          'Trash2',
          'quiet full pj-danger',
        ),
    );
  }
  function moveItem(item, isFile) {
    const target = byId(db.projects, $('#pj-destination').value);
    const source = current();
    if (!target || target === source) return;
    if (isFile) {
      if (target.files.some((x) => projectState.sameAttachment(x, item))) {
        $('#pj-destination').setCustomValidity('This file is already attached to that project.');
        return $('#pj-destination').reportValidity();
      }
      delete item.draftId;
      source.files = source.files.filter((x) => x !== item);
      target.files.push(item);
    } else {
      projectState.unlink(source, item.id);
      item.projectId = target.id;
      if (db.active === item.id) db.active = source.active = drafts()[0]?.id || null;
      target.active ||= item.id;
    }
    touch(target);
    touch(source);
    changed();
    close();
    render();
    if (!dirty) say('Moved to ' + target.name + '.');
  }

  // Embed the excerpt picker in the editor's existing reference dialog. When
  // opened from Projects, collect the same explicit approval for one draft.
  function reference(id, target = doc()) {
    const p = current();
    if (!p?.files.length || $('.pj-picker')) return;
    let field = $('#ref');
    const files = p.files;
    const initial = file(id) || files[0];
    if (!field) {
      if (!target || target.projectId !== p.id) return;
      modal(
        'Reference for ' + draftTitle(target),
        '<label>Draft reference<textarea id="pj-notes" maxlength="2200" rows="3">' +
          esc(target.reference) +
          '</textarea></label>' +
          footer(btn('pj-save-reference:' + target.id, 'Save reference', 'Check', 'primary')),
      );
      field = $('#pj-notes');
    }
    const picker = document.createElement('div');
    picker.className = 'pj-picker';
    picker.innerHTML =
      '<div class="hrow">' +
      tag('From project files') +
      ib('pj-hide', 'Hide file picker', 'X') +
      '</div>' +
      '<select aria-label="Project file">' +
      files
        .map(
          (item) =>
            '<option value="' +
            item.id +
            '"' +
            (initial === item ? ' selected' : '') +
            '>' +
            esc(item.title) +
            '</option>',
        )
        .join('') +
      '</select>' +
      '<textarea readonly id="pj-text" rows="6" aria-label="Select text to use as reference"></textarea>' +
      '<div class="pj-selection"><span id="pj-usage"></span>' +
      btn('pj-insert', 'Add selection', 'Plus', 'outline small') +
      '</div>';
    const link = $('[data-a="pj-reference"]');
    if (link) link.hidden = true;
    field.closest('label').before(picker);
    dlg.classList.add('pj-reading');
    const source = $('#pj-text');
    const pick = picker.querySelector('select');
    const add = picker.querySelector('[data-a="pj-insert"]');
    const usage = $('#pj-usage');
    const fragment = () => source.value.slice(source.selectionStart, source.selectionEnd) || source.value;
    const combined = () => [field.value, fragment()].filter(Boolean).join('\n\n');
    function updateUsage() {
      const selected = source.selectionStart !== source.selectionEnd;
      const tooLong = combined().length > 2200;
      add.disabled = tooLong || !fragment().trim();
      add.lastChild.textContent = selected || tooLong ? 'Add selection' : 'Add full text';
      usage.textContent = tooLong
        ? 'Select a shorter excerpt. ' +
          format(Math.max(0, 2200 - field.value.length - (field.value ? 2 : 0))) +
          ' characters available.'
        : format(combined().length) + ' / 2,200 characters after adding';
    }
    function load() {
      source.value = file(pick.value).text;
      source.setSelectionRange(0, 0);
      source.scrollTop = 0;
      updateUsage();
    }
    function hide() {
      picker.remove();
      dlg.classList.remove('pj-reading');
      if (link) link.hidden = false;
      field.removeEventListener('input', updateUsage);
      field.focus();
    }
    pick.addEventListener('change', load);
    source.addEventListener('selectionchange', updateUsage);
    source.addEventListener('select', updateUsage);
    field.addEventListener('input', updateUsage);
    picker.addEventListener('click', (event) => {
      const action = event.target.closest('button')?.dataset.a;
      if (!action) return;
      event.stopPropagation();
      if (action === 'pj-hide') return hide();
      if (action !== 'pj-insert' || combined().length > 2200 || !fragment().trim()) return;
      field.value = combined();
      hide();
      field.setSelectionRange(field.value.length, field.value.length);
    });
    load();
    source.focus();
  }

  async function act(key, arg) {
    const currentProject = current();
    const p = arg ? byId(db.projects, arg) : currentProject;
    switch (key) {
      case 'pj-chooser':
        return chooser();
      case 'pj-project':
        return show();
      case 'pj-open':
        return open(arg);
      case 'pj-new':
        return askName('New project', 'Project name', '', 80, 'pj-create', 'Create project');
      case 'pj-create':
        return saveName();
      case 'pj-manage':
        return modal(
          p.name,
          muted(summary(p)) +
            btn('pj-rename:' + p.id, 'Rename project', 'Pencil', 'outline full') +
            btn('pj-delete:' + p.id, 'Delete project', 'Trash2', 'quiet full pj-danger'),
        );
      case 'pj-rename':
        return askName('Rename project', 'Project name', p.name, 80, 'pj-save-name:' + p.id, 'Save name');
      case 'pj-save-name':
        return saveName(p.id);
      case 'pj-delete':
        return confirmAction(
          'Delete this project?',
          p.name +
            ' and its contents (' +
            summary(p) +
            ') will be permanently removed from Tern, including comments and revisions. Original files, instructions and training are unchanged.',
          'pj-delete-now:' + p.id,
          'Delete project',
        );
      case 'pj-delete-now':
        return removeProject(p);
      case 'pj-attach':
        return attach();
      case 'pj-file':
        return previewFile(file(arg));
      case 'pj-write':
      case 'pj-copy': {
        const item = file(arg);
        if (!item) return;
        const resume = key === 'pj-write';
        if (resume && item.draftId && draft(item.draftId)) return dispatch('doc:' + item.draftId);
        const content = legacyMarkdown.get(item) || item;
        if (totalChars() + content.text.length > 8000000)
          throw Error('There is not enough library space for another copy of this text.');
        const title = resume ? item.title : item.title.slice(0, 153) + ' · Copy';
        return newDraft(content.text, '', title, '', '', null, {
          formatting: content.formatting,
          word: content.word,
          source: resume ? item : null,
        });
      }
      case 'pj-reference':
        return reference();
      case 'pj-ref': {
        const all = drafts();
        if (all.length === 1) return reference(arg, all[0]);
        return modal(
          'Choose a draft',
          muted('Choose which draft should use an excerpt from ' + esc(file(arg).title) + '.') +
            '<div class="pj-list" id="pj-targets" data-file="' +
            arg +
            '">' +
            all
              .map((d) => btn('pj-target:' + d.id, esc(draftTitle(d)), 'FileText', 'outline full'))
              .join('') +
            '</div>',
        );
      }
      case 'pj-target':
        return reference($('#pj-targets').dataset.file, draft(arg));
      case 'pj-save-reference':
        draft(arg).reference = $('#pj-notes').value.trim();
        touch(currentProject);
        changed();
        close();
        render();
        if (!dirty) say('Reference saved to ' + draftTitle(draft(arg)) + '.');
        return;
    }
    const isFile = key.endsWith('-file');
    const item = isFile ? file(arg) : draft(arg);
    if (!item) return;
    const kind = isFile ? 'file' : 'draft';
    switch (key) {
      case 'pj-edit-draft':
      case 'pj-edit-file':
        return manageItem(item, isFile);
      case 'pj-name-draft':
      case 'pj-name-file':
        return askName(
          'Rename ' + kind,
          'Title',
          item.title,
          isFile ? 512 : 160,
          'pj-rename-' + kind + ':' + arg,
          'Save title',
        );
      case 'pj-rename-draft':
      case 'pj-rename-file': {
        const title = readName();
        if (!title) return;
        item.title = title;
        break;
      }
      case 'pj-export-draft':
      case 'pj-export-file':
        if (await api.export({ title: item.title, text: item.text })) {
          close();
          say('Exported as plain text.');
        }
        return;
      case 'pj-move-file':
      case 'pj-move-draft':
        return modal(
          'Move ' + kind,
          muted(
            'Move ' +
              esc(draftTitle(item)) +
              ' to another project.' +
              (isFile
                ? ' References already saved in drafts stay unchanged.'
                : ' Draft notes and references move with it.'),
          ) +
            '<label>Destination<select id="pj-destination">' +
            recent()
              .filter((dest) => dest !== currentProject)
              .map((dest) => '<option value="' + dest.id + '">' + esc(dest.name) + '</option>')
              .join('') +
            '</select></label>' +
            footer(btn('pj-transfer-' + kind + ':' + arg, 'Move ' + kind, 'FolderOpen', 'primary')),
        );
      case 'pj-transfer-file':
      case 'pj-transfer-draft':
        return moveItem(item, isFile);
      case 'pj-remove-file':
        return confirmAction(
          'Remove project file?',
          item.title +
            ' will be removed from this project. The original and any text copied into drafts stay untouched.',
          'pj-drop-file:' + arg,
          'Remove file',
        );
      case 'pj-remove-draft':
        return confirmAction(
          'Delete this draft?',
          draftTitle(item) + ' and its comments, revisions and reference will be permanently removed.',
          'pj-drop-draft:' + arg,
          'Delete draft',
        );
      case 'pj-drop-file':
        currentProject.files = currentProject.files.filter((x) => x !== item);
        break;
      case 'pj-drop-draft':
        histories.delete(arg);
        projectState.unlink(currentProject, arg);
        db.drafts = db.drafts.filter((x) => x !== item);
        if (db.active === arg) db.active = currentProject.active = drafts()[0]?.id || null;
        break;
      default:
        return;
    }
    touch(currentProject);
    changed();
    close();
    render();
  }

  return { current, drafts, open, show, view, chooser, reference, act };
})();
