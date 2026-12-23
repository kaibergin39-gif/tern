'use strict';

// Plain draft text and all anchors use UTF-16 indices. Keep styling separate
// so prompts, comments and proofreading can use the same positions as before.
const TernFormat = (() => {
  const blockKinds = new Set(['h1', 'h2', 'h3', 'bullet', 'number', 'quote']);
  const markKinds = ['bold', 'italic'];
  const hasFormatting = (state) => Boolean(state && (state.blocks.length || state.marks.length));

  function validBoundary(text, index) {
    return (
      Number.isInteger(index) &&
      index >= 0 &&
      index <= text.length &&
      !(/[\ud800-\udbff]/.test(text[index - 1]) && /[\udc00-\udfff]/.test(text[index]))
    );
  }

  function validate(text, state) {
    if (state === undefined) return;
    if (!Array.isArray(state?.blocks) || !Array.isArray(state?.marks))
      throw Error('Invalid draft formatting.');
    let last = -1;
    for (const block of state.blocks) {
      if (
        !blockKinds.has(block?.kind) ||
        !validBoundary(text, block.start) ||
        block.start <= last ||
        (block.start && text[block.start - 1] !== '\n')
      )
        throw Error('Invalid paragraph style.');
      last = block.start;
    }
    const ends = { bold: 0, italic: 0 };
    last = -1;
    for (const mark of state.marks) {
      if (
        !markKinds.includes(mark?.kind) ||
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

  // At most one range of each kind covers a character. A compact byte mask
  // lets us group arbitrary overlaps without scanning all marks per paragraph.
  function mask(text, marks) {
    const styles = new Uint8Array(text.length);
    for (const { start, end, kind } of marks) {
      const bit = kind === 'bold' ? 1 : 2;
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
      const kind = blocks[b]?.start === start ? blocks[b++].kind : 'p';
      number = kind === 'number' ? number + 1 : 0;
      const runs = [];
      let i = start;
      while (i < end) {
        const bits = styles ? styles[i] : 0;
        let j = styles ? i + 1 : end;
        while (j < end && styles[j] === bits) j++;
        runs.push({ text: text.slice(i, j), bold: !!(bits & 1), italic: !!(bits & 2) });
        i = j;
      }
      result.push({ start, kind, number, runs });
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

  function spans(bits) {
    const marks = [];
    // Open spans in document order so nested emphasis stays sorted by start.
    const active = [null, null];
    for (let i = 0; i <= bits.length; i++) {
      for (let m = 0; m < 2; m++) {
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
    }
    return marks;
  }

  function common(bits, from, to) {
    // At an insertion point, only carry a style through its interior.
    if (from === to) return bits[from - 1] & bits[from];
    let both = 3;
    for (let i = from; i < to && both; i++) both &= bits[i];
    return both;
  }

  function remapMarks(marks, before, after, from, to) {
    if (!marks.length) return [];
    const old = mask(before, marks);
    const bits = new Uint8Array(after.length);
    const end = to + after.length - before.length;
    bits.set(old.subarray(0, from));
    bits.set(old.subarray(to), end);
    // A replacement of an entirely bold or italic passage inherits that
    // style, including any newly inserted words at its edges.
    const all = common(old, from, to);
    bits.fill(all, from, end);
    if (to > from && end > from && all !== 3) {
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
    return spans(bits);
  }

  function remapBlocks(blocks, before, after, from, to) {
    if (!blocks.length) return [];
    const delta = after.length - before.length;
    const end = to + delta;
    const result = [];
    let left = from,
      right = from;
    for (const { start, kind } of blocks) {
      if (start < from) {
        result.push({ start, kind });
      } else if (start >= to) {
        // A whole paragraph inserted before a heading moves the heading.
        // Typing at its beginning leaves the heading on the same line.
        const next = start + delta;
        if (!next || after[next - 1] === '\n') result.push({ start: next, kind });
        else if (from === to && start === from) result.push({ start: from, kind });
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
          result.push({ start: right, kind });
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

  return { lines, validate, hasFormatting, remap };
})();

if (typeof module !== 'undefined') module.exports = TernFormat;
