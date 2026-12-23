'use strict';

// The rich view uses one text block for every manuscript line. Structural
// markers are decorations, so a comment or prompt never includes a list label.
const manuscript = (() => {
  const {
    Schema,
    DOMSerializer,
    Fragment,
    Slice,
    EditorState,
    EditorView,
    TextSelection,
    toggleMark,
    splitBlockAs,
    baseKeymap,
  } = TernPM;
  const labels = {
    p: 'Paragraph',
    h1: 'Heading 1',
    h2: 'Heading 2',
    h3: 'Heading 3',
    h4: 'Heading 4',
    h5: 'Heading 5',
    h6: 'Heading 6',
    bullet: 'Bulleted list',
    number: 'Numbered list',
    quote: 'Block quote',
  };
  const tags = {
    p: 'p',
    h1: 'h1',
    h2: 'h2',
    h3: 'h3',
    h4: 'h4',
    h5: 'h5',
    h6: 'h6',
    bullet: 'p',
    number: 'p',
    quote: 'blockquote',
  };
  const artwork = {
    bold: '<path stroke-width="2.8" d="M6 4h7a4 4 0 0 1 0 8H6zM6 12h8a4 4 0 0 1 0 8H6z"/>',
    underline: '<path d="M6 4v7a6 6 0 0 0 12 0V4M4 21h16"/>',
    strike: '<path d="M17 6c-1-2-3-3-6-3-4 0-6 3-4 6M4 12h16M16 12c5 4 1 9-4 9-3 0-5-1-6-3"/>',
    italic: '<path stroke-width="2.3" d="M11 4h9M4 20h9M15 4 9 20"/>',
    bullet: '<path d="M9 5h12M9 12h12M9 19h12"/><path stroke-width="3.1" d="M3 5h.2M3 12h.2M3 19h.2"/>',
    number: '<path d="M10 5h11M10 12h11M10 19h11M3 4l1.5-1v6m-2 0h4M2.5 15a2 2 0 0 1 4 0c0 1-1 2-4 5h4"/>',
    quote: '<path d="M4 4v16M9 6h12M9 12h9M9 18h11" />',
    clear: '<path d="M5 5h14M13 5 8 19M4 19h7M15 15l6 6M15 21l6-6"/>',
  };
  Object.assign(icons, artwork);
  function pastedStyle(el, name) {
    try {
      const value = JSON.parse(el.dataset[name] || 'null');
      if (TernFormat.allowed(name, value)) return value;
    } catch {
      /* Treat malformed clipboard metadata as plain text. */
    }
    return null;
  }
  const schema = new Schema({
    nodes: {
      doc: { content: 'line+' },
      line: {
        content: 'text*',
        group: 'block',
        attrs: { kind: { default: 'p' }, layout: { default: null } },
        parseDOM: Object.keys(labels)
          .map((kind) => ({
            tag: tags[kind] + '[data-kind="' + kind + '"]',
            getAttrs: (el) => ({ kind, layout: pastedStyle(el, 'layout') }),
          }))
          .concat([{ tag: 'p' }, { tag: 'div' }]),
        toDOM(node) {
          const { kind, layout } = node.attrs;
          const dom = document.createElement(tags[kind]);
          dom.dataset.kind = kind;
          if (layout) {
            dom.dataset.layout = JSON.stringify(layout);
            TernFormat.display(dom, layout);
          }
          return { dom, contentDOM: dom };
        },
      },
      text: { group: 'inline' },
    },
    marks: {
      bold: { parseDOM: [{ tag: 'strong' }, { tag: 'b' }], toDOM: () => ['strong', 0] },
      italic: { parseDOM: [{ tag: 'em' }, { tag: 'i' }], toDOM: () => ['em', 0] },
      underline: { parseDOM: [{ tag: 'u' }], toDOM: () => ['u', 0] },
      strike: { parseDOM: [{ tag: 's' }, { tag: 'del' }], toDOM: () => ['s', 0] },
      type: {
        attrs: { type: {} },
        parseDOM: [
          {
            tag: 'span[data-type]',
            getAttrs(el) {
              const type = pastedStyle(el, 'type');
              return type ? { type } : false;
            },
          },
        ],
        toDOM(mark) {
          const dom = document.createElement('span');
          dom.dataset.type = JSON.stringify(mark.attrs.type);
          TernFormat.display(dom, null, mark.attrs.type);
          // Lift dark Word ink for this display only. Keep the original colour
          // in the mark, clipboard metadata and all file and print paths.
          if (mark.attrs.type.color) {
            const ink = '#' + mark.attrs.type.color;
            dom.style.color = 'light-dark(' + ink + ', oklch(from ' + ink + ' max(l, 0.81) c h))';
          }
          return { dom, contentDOM: dom };
        },
      },
    },
  });
  const kinds = Object.keys(labels);
  let view, cache, pendingType;
  function toolbar() {
    const action = (name, title) =>
      btn(
        'fmt:' + name,
        '',
        name,
        'formatButton',
        'aria-label="' +
          title +
          '" title="' +
          title +
          '"' +
          (name === 'clear' ? '' : ' aria-pressed="false"'),
      );
    return (
      '<div class="formatBar" role="toolbar" aria-label="Text formatting">' +
      '<div class="blockPick"><select id="blockStyle" aria-label="Paragraph style">' +
      kinds.map((kind) => '<option value="' + kind + '">' + labels[kind] + '</option>').join('') +
      '<option disabled value="mixed">Mixed styles</option></select>' +
      ico('ChevronDown', 15) +
      '</div><i></i>' +
      action('bold', 'Bold (⌘B)') +
      action('italic', 'Italic (⌘I)') +
      action('underline', 'Underline (⌘U)') +
      action('strike', 'Strikethrough') +
      '<i></i>' +
      action('bullet', 'Bulleted list') +
      action('number', 'Numbered list') +
      action('quote', 'Block quote') +
      '<i></i>' +
      action('clear', 'Clear formatting') +
      '</div>'
    );
  }

  function build(text, formatting) {
    return schema.node(
      'doc',
      null,
      TernFormat.lines(text, formatting).map(({ kind, runs, layout }) =>
        schema.node(
          'line',
          { kind, layout },
          runs.map((run) =>
            schema.text(run.text, [
              ...TernFormat.markKinds.filter((style) => run[style]).map((style) => schema.mark(style)),
              ...(run.type ? [schema.mark('type', { type: run.type })] : []),
            ]),
          ),
        ),
      ),
    );
  }

  // ProseMirror has two boundary tokens per line. Our storage format has
  // a single line feed. Index the starts once per change for offset lookups.
  function read(tree) {
    const lines = [],
      starts = [],
      blocks = [],
      marks = [];
    tree.forEach((node, offset, index) => {
      const start = offset - index,
        kind = node.attrs.kind;
      starts.push(start);
      lines.push(node.textContent);
      const layout = node.attrs.layout;
      if (kind !== 'p' || layout) blocks.push({ start, kind, ...(layout && { layout }) });
      const last = {};
      node.forEach((child, at) => {
        for (const mark of child.marks) {
          const style = mark.type.name,
            from = start + at,
            end = from + child.nodeSize;
          const type = mark.attrs.type;
          if (
            last[style]?.end === from &&
            (!type || JSON.stringify(type) === JSON.stringify(last[style].type))
          )
            last[style].end = end;
          else {
            const span = { start: from, end, kind: style, ...(type && { type }) };
            marks.push(span);
            last[style] = span;
          }
        }
      });
    });
    return {
      text: lines.join('\n'),
      starts,
      formatting: blocks.length || marks.length ? { blocks, marks } : undefined,
    };
  }
  function lineAt(index, offset) {
    let lo = 0,
      hi = index.starts.length;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (index.starts[mid] <= offset) lo = mid;
      else hi = mid;
    }
    return lo;
  }
  function position(index, offset) {
    const n = Math.max(0, Math.min(index.text.length, offset));
    return n + lineAt(index, n) + 1;
  }
  function offsets(sel = view.state.selection) {
    const edge = (p) => Math.max(0, Math.min(cache.text.length, p.pos - p.index(0) - 1));
    return [edge(sel.$from), edge(sel.$to)];
  }
  const range = (tree, index, a, b) => TextSelection.create(tree, position(index, a), position(index, b));
  function bounds(start, end) {
    const a = view.domAtPos(position(cache, start), 1);
    const b = end === start ? a : view.domAtPos(position(cache, end), -1);
    const r = document.createRange();
    r.setStart(a.node, a.offset);
    r.setEnd(b.node, b.offset);
    return r;
  }
  function rows(state) {
    const [a, b] = offsets(state.selection);
    return [lineAt(cache, a), lineAt(cache, Math.max(a, b - 1))];
  }
  function styleAt(state) {
    const [first, last] = rows(state);
    const kind = state.doc.child(first).attrs.kind;
    for (let i = first + 1; i <= last; i++) if (state.doc.child(i).attrs.kind !== kind) return 'mixed';
    return kind;
  }
  function paint() {
    if (!view) return;
    const state = view.state,
      { empty, $from, from, to } = state.selection;
    const kind = styleAt(state);
    $('#blockStyle').value = kind;
    for (const button of document.querySelectorAll('.formatBar [aria-pressed]')) {
      const key = button.dataset.a.split(':')[1],
        type = schema.marks[key];
      const active = type
        ? empty
          ? type.isInSet(state.storedMarks || $from.marks())
          : state.doc.rangeHasMark(from, to, type)
        : kind === key;
      button.setAttribute('aria-pressed', String(!!active));
    }
    view.dom.classList.toggle('emptyDraft', !cache.word && !cache.text && kind === 'p');
  }
  function setBlock(kind, clear = false) {
    const state = view.state;
    const [first, last] = rows(state);
    const tr = state.tr;
    for (let i = first; i <= last; i++) {
      const pos = cache.starts[i] + i;
      const attrs = state.doc.child(i).attrs;
      if (attrs.kind !== kind || (clear && attrs.layout))
        tr.setNodeMarkup(pos, undefined, { kind, layout: clear ? null : attrs.layout });
    }
    if (clear) {
      const { from, to, empty } = state.selection;
      const start = cache.starts[first] + first + 1;
      tr.removeMark(empty ? start : from, empty ? start + state.doc.child(first).content.size : to);
      tr.setStoredMarks([]);
    }
    view.dispatch(tr);
  }
  function format(key, toggle = true) {
    if (!view || busy || dlg.open) return;
    ed.hideBar = false;
    if (TernFormat.markKinds.includes(key)) toggleMark(schema.marks[key])(view.state, view.dispatch);
    else if (key === 'clear') setBlock('p', true);
    else if (kinds.includes(key)) setBlock(toggle && styleAt(view.state) === key ? 'p' : key);
    view.focus();
    positionToolbar();
  }
  const split = splitBlockAs((node, atEnd) => ({
    type: node.type,
    attrs: {
      kind: atEnd && !['bullet', 'number'].includes(node.attrs.kind) ? 'p' : node.attrs.kind,
      layout: atEnd && /^h[1-6]$/.test(node.attrs.kind) ? null : node.attrs.layout,
    },
  }));
  function keys(v, event) {
    if (event.isComposing || v.composing) return false;
    const { state } = v,
      { $from, empty } = state.selection;
    const key = event.key,
      cmd = event.metaKey || event.ctrlKey;
    if (cmd && !event.altKey && ['b', 'i', 'u'].includes(key.toLowerCase())) {
      format({ b: 'bold', i: 'italic', u: 'underline' }[key.toLowerCase()]);
      return true;
    }
    if (cmd && event.altKey && /^Digit[0-6]$/.test(event.code)) {
      format(kinds[Number(event.code.at(-1))], false);
      return true;
    }
    if (cmd && key.toLowerCase() === 'a') {
      v.dispatch(state.tr.setSelection(range(state.doc, cache, 0, cache.text.length)));
      return true;
    }
    if (cmd) return false;
    if (key === 'Tab' && cache.word) {
      const { rows, map } = cache.word;
      const i = $from.index(0),
        cell = rows[map[i]]?.cell;
      if (cell) {
        const step = event.shiftKey ? -1 : 1;
        for (let j = i + step; j >= 0 && j < map.length; j += step) {
          const c = rows[map[j]]?.cell;
          if (c?.table !== cell.table) break;
          if (c.rowSpan !== 0 && (c.row !== cell.row || c.col !== cell.col)) {
            const x = cache.starts[j];
            v.dispatch(
              state.tr
                .setSelection(range(state.doc, cache, x, x + state.doc.child(j).textContent.length))
                .scrollIntoView(),
            );
            return true;
          }
        }
      }
    }
    if (
      empty &&
      $from.parent.attrs.kind !== 'p' &&
      ((key === 'Backspace' && !$from.parentOffset) || (key === 'Enter' && !$from.parent.content.size))
    ) {
      setBlock('p');
      return true;
    }
    if (key === 'Enter') return split(state, v.dispatch);
    if (key === 'Backspace' || key === 'Delete') return baseKeymap[key](state, v.dispatch);
    return false;
  }

  function initial(text, formatting, a, b, word = doc().word) {
    const tree = build(text, formatting);
    cache = read(tree);
    cache.word = word;
    return EditorState.create({ doc: tree, selection: range(tree, cache, a, b) });
  }
  function capacity(text) {
    if (text.length <= 400000 && totalChars() + text.length - doc().text.length <= 8000000) return true;
    say('The draft or library is full. Shorten this passage before adding more.');
    return false;
  }
  function transaction(tr) {
    const old = view.state,
      next = old.apply(tr);
    const before = cache;
    const hint = offsets(old.selection);
    const type = pendingType;
    pendingType = null;
    if (tr.docChanged) {
      const result = read(next.doc);
      if (!capacity(result.text)) {
        view.updateState(old);
        return;
      }
      try {
        result.word = TernWord.remap(before.word, before.text, result.text, hint);
      } catch (error) {
        view.updateState(old);
        say(error.message);
        return;
      }
      cache = result;
    }
    view.updateState(next);
    if (tr.docChanged && cache.text !== before.text) {
      ed.pendingRange = hint;
      ed.deletion = type;
      onEditorInput(view.dom, {
        inputType: type || 'replace',
        formatting: cache.formatting,
        word: cache.word,
      });
    } else {
      if (tr.docChanged) {
        remember();
        doc().formatting = cache.formatting;
        if (doc().review) doc().review = { ...doc().review, touched: true };
        draftTools.update();
        changed();
        markText();
      }
      if (!old.selection.eq(next.selection)) trackSelection();
    }
    paint();
  }

  // Replace text from an external action such as a proofreader correction.
  // Keep the draft's undo, comments and revision tracker in one edit path.
  function replace(start, end, insert, inputType) {
    const before = cache.text,
      next = before.slice(0, start) + insert + before.slice(end);
    if (!capacity(next)) return;
    const styles = TernFormat.remap(cache.formatting, before, next, [start, end]);
    const caret = start + insert.length;
    const word = TernWord.remap(cache.word, before, next, [start, end]);
    view.updateState(initial(next, styles, caret, caret, word));
    ed.pendingRange = [start, end];
    onEditorInput(view.dom, { inputType, formatting: cache.formatting, word: cache.word });
    paint();
  }
  function destroy() {
    view?.destroy();
    view = null;
    cache = null;
    pendingType = null;
  }
  function mount(el) {
    const d = doc();
    view = new EditorView(
      { mount: el },
      {
        state: initial(d.text, d.formatting, ...selection),
        editable: () => !busy,
        decorations: (state) =>
          (cache.decorations ??= wordView.decorations(d, state.doc, cache.word, cache, position)),
        attributes: {
          class: d.word?.rows.some((r) => r.cell) ? 'word-grid' : '',
          spellcheck: 'false',
          'aria-label': 'Draft text',
          'aria-multiline': 'true',
          role: 'textbox',
        },
        dispatchTransaction: transaction,
        handleKeyDown: keys,
        clipboardTextSerializer: (slice) => slice.content.textBetween(0, slice.content.size, '\n'),
        handleDOMEvents: {
          beforeinput(_, event) {
            if (event.inputType === 'historyUndo' || event.inputType === 'historyRedo') {
              event.preventDefault();
              dispatch(event.inputType === 'historyUndo' ? 'undo' : 'redo');
              return true;
            }
            pendingType = event.inputType;
            return false;
          },
          paste(v, event) {
            const data = event.clipboardData;
            if (!data || data.getData('text/html').includes('data-pm-slice=')) return false;
            // External applications supply plain text. Preserve every blank line.
            const text = data.getData('text/plain').replace(/\r\n?/g, '\n');
            event.preventDefault();
            if (!text || text.length > 400000) {
              if (text) say('Paste up to 400,000 characters at a time.');
              return true;
            }
            const { state } = v;
            const marks = state.storedMarks || state.selection.$from.marks();
            const blocks = text
              .split('\n')
              .map((line) => schema.node('line', null, line ? [schema.text(line, marks)] : []));
            v.dispatch(
              state.tr.replaceSelection(new Slice(Fragment.fromArray(blocks), 1, 1)).scrollIntoView(),
            );
            return true;
          },
        },
      },
    );
    // The rest of the writing tools exchange plain text and plain offsets.
    Object.defineProperties(el, {
      value: {
        get: () => cache.text,
        set: (text) => replace(0, cache.text.length, text.replace(/\r\n?/g, '\n'), 'replace'),
      },
      selectionStart: { get: () => offsets()[0] },
      selectionEnd: { get: () => offsets()[1] },
      setSelectionRange: {
        value(a, b) {
          const { state } = view;
          view.dispatch(state.tr.setSelection(range(state.doc, cache, a, b)));
        },
      },
    });
    $('.formatBar').onmousedown = (e) => {
      if (e.target.closest('button')) e.preventDefault();
    };
    $('#blockStyle').onchange = (e) => format(e.target.value, false);
    paint();
  }
  // A read-only preview uses the same schema as Write. Never inject
  // markup supplied by a document into the project dialog.
  function preview({ text, formatting }) {
    return DOMSerializer.fromSchema(schema).serializeFragment(build(text, formatting).content);
  }
  return { mount, toolbar, destroy, bounds, format, replace, preview };
})();
