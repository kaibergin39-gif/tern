'use strict';

// Images and references are anchored decorations. They take up space on
// the page without inserting characters into prompts or comment ranges.
const wordView = (() => {
  const { Decoration, DecorationSet } = TernPM;
  const images = new WeakMap();
  function load(item) {
    const word = item.word;
    if (!images.has(word.rows))
      images.set(
        word.rows,
        api.wordImages({ id: item.id, source: word.source }).catch(() => ({})),
      );
    return images.get(word.rows);
  }
  function bitmap(item, obj) {
    const img = document.createElement('img');
    img.alt = obj.alt || 'Word image';
    img.draggable = false;
    img.width = obj.width;
    img.height = obj.height;
    const fallback = () => {
      const text = document.createElement('span');
      text.className = 'word-unavailable';
      text.textContent = (obj.alt || 'Image') + ' · Preview unavailable. Kept in Word.';
      img.replaceWith(text);
    };
    img.onerror = fallback;
    load(item).then((files) => {
      if (!files[obj.part]) fallback();
      else img.src = files[obj.part];
    });
    return img;
  }
  function widget(item, index, editing) {
    const obj = item.word.objects[index];
    const image = obj.kind === 'image';
    const node = document.createElement(editing ? 'button' : 'span');
    node.className = image ? 'word-image' : 'word-note-ref';
    node.contentEditable = 'false';
    if (editing) {
      node.type = 'button';
      node.dataset.a = (image ? 'word-image:' : 'word-note:') + index;
      node.addEventListener('mousedown', (e) => e.preventDefault());
    }
    if (image) {
      node.title = editing ? (obj.fixed ? 'View image' : 'Resize image') : obj.alt;
      node.setAttribute(
        'aria-label',
        (editing && !obj.fixed ? 'Resize image · ' : '') + (obj.alt || 'Picture'),
      );
      node.append(bitmap(item, obj));
    } else {
      const text = item.word.notes[obj.id] || '';
      node.textContent = obj.label;
      node.title = text || 'Footnote ' + obj.label;
      node.setAttribute('aria-label', 'Footnote ' + obj.label + ' · ' + text.slice(0, 200));
    }
    return node;
  }
  // Compute one grid per document. Multiple paragraphs inside a cell
  // occupy consecutive tracks, while adjoining cells span the same height.
  function grid(word, kinds) {
    const rows = TernWord.displayRows(word, kinds);
    const grid = rows.map(() => ({}));
    if (rows.some((r) => r?.cell)) {
      let y = 1;
      for (let i = 0; i < rows.length; ) {
        if (!rows[i]?.cell) {
          grid[i++] = { row: y++ };
          continue;
        }
        const table = rows[i].cell.table,
          byRow = new Map(),
          start = i;
        while (i < rows.length && rows[i]?.cell?.table === table) {
          const c = rows[i].cell;
          if (!byRow.has(c.row)) byRow.set(c.row, { height: 1, cols: new Map() });
          const row = byRow.get(c.row);
          const offset = row.cols.get(c.col) || 0;
          row.cols.set(c.col, offset + 1);
          row.height = Math.max(row.height, offset + 1);
          grid[i++] = { offset };
        }
        for (const row of byRow.values()) {
          row.y = y;
          y += row.height;
        }
        for (let j = start; j < i; j++) {
          const { row, col, columns, span, rowSpan = 1 } = rows[j].cell,
            base = byRow.get(row),
            { offset } = grid[j];
          const bottom = byRow.get(row + rowSpan - 1) || base;
          const last = offset + 1 === base.cols.get(col);
          grid[j] = {
            row: base.y + offset,
            height: last ? bottom.y + bottom.height - base.y - offset : 1,
            left: Math.round((100 * col) / columns) + 1,
            right: Math.round((100 * (col + span)) / columns) + 1,
            first: offset === 0,
            last,
            hidden: rowSpan === 0,
          };
        }
      }
    }
    return grid.map((slot, i) => {
      const { cell, list } = rows[i] || {};
      const attrs = {},
        classes = [],
        css = [];
      if (slot.row) css.push('grid-row:' + slot.row + ' / span ' + (slot.height || 1));
      if (cell) {
        classes.push('word-cell');
        if (!cell.row) classes.push('word-head');
        if (slot.first) classes.push('word-cell-top');
        if (slot.last) classes.push('word-cell-bottom');
        if (!cell.col) classes.push('word-cell-left');
        css.push('grid-column:' + slot.left + ' / ' + slot.right);
        if (slot.hidden) css.push('display:none');
        attrs['data-column'] = String(cell.col);
        attrs['data-row'] = String(cell.row);
        attrs['aria-label'] =
          'Table ' + (cell.table + 1) + ', row ' + (cell.row + 1) + ', column ' + (cell.col + 1);
      }
      if (list) {
        classes.push('word-list');
        attrs['data-label'] = list.label;
        attrs['data-level'] = String(list.level);
        css.push('margin-inline-start:' + Math.min(8, list.level) * 1.5 + 'em');
      }
      if (classes.length) attrs.class = classes.join(' ');
      if (css.length) attrs.style = css.join(';');
      return attrs;
    });
  }
  function decorations(item, tree, word, index, position) {
    if (!word) return DecorationSet.empty;
    const kinds = [];
    tree.forEach((node) => kinds.push(node.attrs.kind));
    const decos = [],
      attrs = grid(word, kinds);
    tree.forEach((node, offset, i) => {
      const a = attrs[i];
      if (a?.style) decos.push(Decoration.node(offset, offset + node.nodeSize, a));
    });
    word.objects.forEach((obj, i) => {
      decos.push(
        Decoration.widget(position(index, obj.at), () => widget(item, i, true), {
          key: word.source + '-' + i + '-' + obj.width + '-' + obj.height,
          side: obj.kind === 'footnote' ? -1 : 1,
          stopEvent: () => true,
        }),
      );
    });
    return DecorationSet.create(tree, decos);
  }
  function preview(container, item) {
    const word = item.word,
      attrs = grid(
        word,
        Array.from(container.children, (el) => el.dataset.kind),
      );
    if (word.rows.some((r) => r.cell)) container.classList.add('word-grid');
    const children = Array.from(container.children);
    const starts = [];
    let at = 0;
    for (const [i, el] of children.entries()) {
      starts.push(at);
      at += el.textContent.length + 1;
      for (const [key, value] of Object.entries(attrs[i] || {})) {
        if (key === 'style') el.style.cssText += ';' + value;
        else el.setAttribute(key, value);
      }
    }
    // Insert right-to-left to keep all previous text positions stable.
    let row = children.length - 1;
    for (let i = word.objects.length - 1; i >= 0; i--) {
      const obj = word.objects[i];
      while (row > 0 && starts[row] > obj.at) row--;
      const line = children[row];
      const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
      let n = walker.nextNode(),
        off = obj.at - starts[row];
      while (n && off > n.length) {
        off -= n.length;
        n = walker.nextNode();
      }
      const el = widget(item, i, false);
      if (!n) line.append(el);
      else {
        const range = document.createRange();
        range.setStart(n, Math.max(off, 0));
        range.collapse(true);
        range.insertNode(el);
      }
    }
  }
  function summary(word, editable = false) {
    const tables = new Set(word.rows.filter((r) => r.cell).map((r) => r.cell.table)).size;
    const photos = word.objects.filter((o) => o.kind === 'image').length;
    const notes = Object.keys(word.notes).length;
    const describe = (num, label) => (num ? num + ' ' + label + (num === 1 ? '' : 's') : '');
    const label = [describe(photos, 'image'), describe(tables, 'table'), describe(notes, 'footnote')]
      .filter(Boolean)
      .join(' · ');
    return (
      '<div class="word-summary">' +
      ico('FileText', 15) +
      '<b>Word</b><span>' +
      (label || 'Original layout retained on save') +
      '</span>' +
      (editable ? btn('word-details', 'Document details', '', 'word-details') : '') +
      '</div>'
    );
  }
  function change(word) {
    const d = doc();
    remember();
    d.word = word;
    if (d.review) d.review = { ...d.review, touched: true };
    close();
    changed();
    render();
  }
  function act(key, arg) {
    const d = doc(),
      word = d.word;
    if (key === 'word-details') {
      const entries = word.objects.map((obj, i) => {
        const image = obj.kind === 'image';
        const text = image ? obj.alt || 'Image' : word.notes[obj.id] || '';
        return btn(
          (image ? 'word-image:' : 'word-note:') + i,
          '<b>' +
            esc(image ? 'Image' : 'Footnote ' + obj.label) +
            '</b><span>' +
            esc(text.slice(0, 90)) +
            '</span>',
          '',
          'word-entry',
        );
      });
      return modal(
        'Word document',
        muted(
          'Click a picture to resize it, a footnote number to edit its text or a table cell to write in it. Use Tab to move between cells.',
        ) +
          (entries.length ? '<div class="word-entries">' + entries.join('') + '</div>' : '') +
          muted(
            'Save as Word to preserve the original document, including its page layout, metadata, comments and revisions. The editor approximates the printed layout.',
          ) +
          btn('close', 'Back to writing', '', 'primary full'),
      );
    }
    if (key === 'word-note-save') arg = $('#word-note-body')?.dataset.index;
    if (!/^\d+$/.test(arg)) return;
    const obj = word.objects[Number(arg)];
    if (!obj) return;
    const buttons =
      btn('close', 'Cancel', '', 'quiet') +
      btn(
        obj.kind === 'image' ? 'word-image-save:' + arg : 'word-note-save',
        'Apply changes',
        'Check',
        'primary',
      );
    if (key === 'word-note' && obj.kind === 'footnote') {
      if (!Object.hasOwn(word.notes, obj.id))
        return say('This note is preserved in Word but has no editable text.');
      modal(
        'Footnote ' + obj.label,
        '<label>Note text<textarea rows="6" maxlength="400000" id="word-note-body" data-index="' +
          arg +
          '"></textarea></label>' +
          muted('The reference stays in place. Save as Word to keep the footnote with your text.') +
          '<div class="pj-actions">' +
          buttons +
          '</div>',
      );
      const field = $('#word-note-body');
      field.value = word.notes[obj.id];
      field.focus();
    } else if (key === 'word-note-save' && obj.kind === 'footnote') {
      const notes = { ...word.notes, [obj.id]: $('#word-note-body').value };
      if (Object.values(notes).reduce((n, s) => n + s.length, 0) > 400000)
        return say('Shorten this note before saving.');
      change({ ...word, notes });
    } else if (key === 'word-image' && obj.kind === 'image') {
      if (obj.fixed) {
        modal(
          'Word image',
          '<div class="word-photo"></div>' +
            muted(
              'Tern keeps this picture in Word at its original size. Open it in Word to change its size.',
            ) +
            btn('close', 'Back to writing', '', 'primary full'),
        );
        $('.word-photo').append(bitmap(d, obj));
        return;
      }
      const max = Math.min(4096, Math.floor((4096 * obj.width) / obj.height));
      modal(
        'Resize image',
        '<div class="word-photo"></div><label>Width in pixels<input type="number" min="1" max="' +
          max +
          '" id="word-width" value="' +
          obj.width +
          '"></label>' +
          muted('Tern keeps the original proportions and the full-resolution image in Word.') +
          '<div class="pj-actions">' +
          buttons +
          '</div>',
      );
      $('.word-photo').append(bitmap(d, obj));
      $('#word-width').select();
    } else if (key === 'word-image-save' && obj.kind === 'image') {
      const field = $('#word-width'),
        width = field.valueAsNumber;
      if (!field.reportValidity() || !Number.isInteger(width)) return;
      const objects = word.objects.slice();
      objects[arg] = { ...obj, width, height: Math.max(1, Math.round((obj.height * width) / obj.width)) };
      change({ ...word, objects });
    }
  }
  return { summary, preview, decorations, act };
})();
