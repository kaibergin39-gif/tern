'use strict';

// Plain draft text and all anchors use UTF-16 indices. Keep styling separate
// so prompts, comments and proofreading can use the same positions as before.
const TernFormat = (() => {
  const blockKinds = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'bullet', 'number', 'quote']);
  const markKinds = ['bold', 'italic', 'underline', 'strike'];
  const allStyles = (1 << markKinds.length) - 1;
  const hasFormatting = (state) => Boolean(state && (state.blocks.length || state.marks.length));

  function validBoundary(text, index) {
    return (
      Number.isInteger(index) &&
      index >= 0 &&
      index <= text.length &&
      !(/[\ud800-\udbff]/.test(text[index - 1]) && /[\udc00-\udfff]/.test(text[index]))
    );
  }

  // Keep the Word measurements as integers for a stable save/open cycle.
  // Never admit arbitrary CSS, XML, HTML or font resource URLs.
  const between = (min, max) => (n) => Number.isInteger(n) && n >= min && n <= max;
  const twips = between(0, 2880);
  const fields = {
    type: {
      font: (v) => typeof v === 'string' && /^[\p{L}\p{M}\p{N} ._-]{1,64}$/u.test(v) && !!v.trim(),
      size: between(12, 192),
      color: (v) => typeof v === 'string' && /^[0-9A-F]{6}$/.test(v),
    },
    layout: {
      align: (v) => ['center', 'right', 'both'].includes(v),
      firstLine: twips,
      line: between(120, 720),
      before: twips,
      after: twips,
    },
  };
  function allowed(name, values) {
    return (
      values &&
      typeof values === 'object' &&
      !Array.isArray(values) &&
      Object.keys(values).length > 0 &&
      Object.entries(values).every(([k, v]) => Object.hasOwn(fields[name], k) && fields[name][k](v))
    );
  }

  // Self-contained so the isolated PDF renderer can apply the same
  // validated values as the editable document and its preview.
  function display(node, layout, type) {
    const css = node.style;
    if (layout) {
      if (layout.align) css.textAlign = layout.align === 'both' ? 'justify' : layout.align;
      if (layout.firstLine != null) css.textIndent = layout.firstLine / 20 + 'pt';
      if (layout.line) css.lineHeight = String(layout.line / 240);
      if (layout.before != null) css.marginTop = layout.before / 20 + 'pt';
      if (layout.after != null) css.marginBottom = layout.after / 20 + 'pt';
    }
    if (type) {
      if (type.font) css.fontFamily = '"' + type.font + '", Georgia, serif';
      if (type.size) css.fontSize = type.size / 2 + 'pt';
      if (type.color) css.color = '#' + type.color;
    }
  }

  function validate(text, state) {
    if (state === undefined) return;
    if (!Array.isArray(state?.blocks) || !Array.isArray(state?.marks))
      throw Error('Invalid draft formatting.');
    let last = -1;
    for (const block of state.blocks) {
      if (
        (!blockKinds.has(block?.kind) && !(block?.kind === 'p' && block.layout)) ||
        (block.layout !== undefined && !allowed('layout', block.layout)) ||
        !validBoundary(text, block.start) ||
        block.start <= last ||
        (block.start && text[block.start - 1] !== '\n')
      )
        throw Error('Invalid paragraph style.');
      last = block.start;
    }
    const ends = Object.fromEntries([...markKinds, 'type'].map((kind) => [kind, 0]));
    last = -1;
    for (const mark of state.marks) {
      if (
        (mark?.kind === 'type' ? !allowed('type', mark.type) : !markKinds.includes(mark?.kind)) ||
        !validBoundary(text, mark.start) ||
        !validBoundary(text, mark.end) ||
        mark.end <= mark.start ||
        mark.start < last ||
        mark.start < ends[mark.kind]
      )
        throw Error('Invalid emphasis range.');
      ends[mark.kind] = mark.end;
      last = mark.start;
    }
  }

  // The low bits are independent toggles. Higher bits store a one-based
  // index into the mark list, so each typeface travels as a unit during edits.
  const shift = markKinds.length;
  const typeIndex = (value) => value >>> shift;
  function mask(text, marks) {
    const styles = marks.some((mark) => mark.kind === 'type')
      ? new Uint32Array(text.length)
      : new Uint8Array(text.length);
    for (let index = 0; index < marks.length; index++) {
      const { start, end, kind } = marks[index];
      const bit = kind === 'type' ? (index + 1) << shift : 1 << markKinds.indexOf(kind);
      for (let i = start; i < end; i++) styles[i] |= bit;
    }
    return styles;
  }

  function lines(text, state) {
    validate(text, state);
    const blocks = state?.blocks ?? [];
    const marks = state?.marks ?? [];
    const styles = marks.length ? mask(text, marks) : null;
    const result = [];
    let start = 0,
      b = 0,
      number = 0;
    for (const line of text.split(/\r\n?|\n/)) {
      const end = start + line.length;
      const block = blocks[b]?.start === start ? blocks[b++] : null;
      const kind = block?.kind ?? 'p';
      number = kind === 'number' ? number + 1 : 0;
      const runs = [];
      let i = start;
      while (i < end) {
        const bits = styles ? styles[i] : 0;
        let j = styles ? i + 1 : end;
        while (j < end && styles[j] === bits) j++;
        const run = { text: text.slice(i, j), bold: !!(bits & 1), italic: !!(bits & 2) };
        if (bits & 4) run.underline = true;
        if (bits & 8) run.strike = true;
        if (typeIndex(bits)) run.type = marks[typeIndex(bits) - 1].type;
        runs.push(run);
        i = j;
      }
      result.push({ start, kind, number, runs, ...(block?.layout && { layout: block.layout }) });
      start = end + (text[end] === '\r' && text[end + 1] === '\n' ? 2 : 1);
    }
    return result;
  }

  // Preserve a supplied edit range (important around repeated words). A
  // switch between generated passes can also arrive as just two snapshots.
  function splice(before, after, hint) {
    const delta = after.length - before.length;
    if (hint) {
      const [from, to] = hint;
      if (
        from <= to &&
        validBoundary(before, from) &&
        validBoundary(before, to) &&
        to + delta >= from &&
        after.startsWith(before.slice(0, from)) &&
        after.endsWith(before.slice(to))
      ) {
        return [from, to];
      }
    }
    let from = 0,
      to = before.length;
    while (from < Math.min(before.length, after.length) && before[from] === after[from]) from++;
    if (!validBoundary(before, from) || !validBoundary(after, from)) from--;
    while (to > from && to + delta > from && before[to - 1] === after[to + delta - 1]) to--;
    if (!validBoundary(before, to) || !validBoundary(after, to + delta)) to++;
    return [from, to];
  }

  function spans(bits, original) {
    const marks = [];
    // Open spans in document order so nested emphasis stays sorted by start.
    const active = Array(markKinds.length).fill(null);
    let typeMark;
    for (let i = 0; i <= bits.length; i++) {
      for (let m = 0; m < markKinds.length; m++) {
        if (bits[i] & (1 << m)) {
          if (!active[m]) {
            active[m] = { start: i, end: 0, kind: markKinds[m] };
            marks.push(active[m]);
          }
        } else if (active[m]) {
          active[m].end = i;
          active[m] = null;
        }
      }
      const type = typeIndex(bits[i]);
      if (type !== typeIndex(bits[i - 1])) {
        if (typeMark) typeMark.end = i;
        typeMark = null;
        if (type) {
          typeMark = { start: i, end: 0, kind: 'type', type: original[type - 1].type };
          marks.push(typeMark);
        }
      }
    }
    return marks;
  }

  // Never combine bits from different font references into another ID.
  function intersection(a, b) {
    return typeIndex(a) === typeIndex(b) ? a & b : a & b & allStyles;
  }

  function common(bits, from, to) {
    // At an insertion point, only carry a style through its interior.
    if (from === to) return intersection(bits[from - 1], bits[from]);
    let both = bits[from];
    for (let i = from + 1; i < to && both; i++) both = intersection(both, bits[i]);
    return both;
  }

  function remapMarks(marks, before, after, from, to) {
    if (!marks.length) return [];
    const old = mask(before, marks);
    const bits = new old.constructor(after.length);
    const end = to + after.length - before.length;
    bits.set(old.subarray(0, from));
    bits.set(old.subarray(to), end);
    // A replacement of an entirely bold or italic passage inherits that
    // style, including any newly inserted words at its edges.
    const all = common(old, from, to);
    bits.fill(all, from, end);
    if (to > from && end > from && (all !== allStyles || old.BYTES_PER_ELEMENT > 1)) {
      const edits = typeof module === 'undefined' ? window.TernEdits : require('./edits.js');
      // Reuse the bounded word alignment used for comments during review.
      // Deleted and inserted text between matches forms one replacement.
      const parts = edits.diff(before.slice(from, to), after.slice(from, end));
      let src = from,
        dst = from,
        removedFrom = from;
      for (const { type, text } of parts) {
        if (type === 'equal') {
          bits.set(old.subarray(src, src + text.length), dst);
          src += text.length;
          dst += text.length;
          removedFrom = src;
        } else if (type === 'delete') {
          src += text.length;
        } else {
          bits.fill(all | common(old, removedFrom, src), dst, dst + text.length);
          dst += text.length;
          removedFrom = src;
        }
      }
    }
    return spans(bits, marks);
  }

  function remapBlocks(blocks, before, after, from, to) {
    if (!blocks.length) return [];
    const delta = after.length - before.length;
    const end = to + delta;
    const result = [];
    let left = from,
      right = from;
    for (const block of blocks) {
      const { start } = block;
      if (start < from) {
        result.push(block);
      } else if (start >= to) {
        // A whole paragraph inserted before a heading moves the heading.
        // Typing at its beginning leaves the heading on the same line.
        const next = start + delta;
        if (!next || after[next - 1] === '\n') result.push({ ...block, start: next });
        else if (from === to && start === from) result.push({ ...block, start: from });
      } else {
        // Match replacement paragraphs by their line number within the
        // edited section. Extra paragraphs get the default style.
        while (left < start && right < end) {
          left = before.indexOf('\n', left) + 1;
          const newline = after.indexOf('\n', right);
          right = newline < 0 ? end : Math.min(end, newline + 1);
        }
        // Keep the style of an emptied paragraph if its separator survived.
        if (
          right < end ||
          (right === end &&
            before[to - 1] !== '\n' &&
            left === start &&
            (!right || after[right - 1] === '\n'))
        )
          result.push({ ...block, start: right });
      }
    }
    return result;
  }

  function remap(state, before, after, hint) {
    if (!hasFormatting(state)) return;
    if (before === after) return state;
    const [from, to] = splice(before, after, hint);
    const result = {
      blocks: remapBlocks(state.blocks, before, after, from, to),
      marks: remapMarks(state.marks, before, after, from, to),
    };
    return hasFormatting(result) ? result : undefined;
  }

  return { lines, validate, hasFormatting, remap, markKinds, allowed, display };
})();

if (typeof module !== 'undefined') module.exports = TernFormat;
