'use strict';
// These routines use the same UTF-16 offsets as textarea.selectionStart/End.
(() => {
  function splitsPair(text, pos) {
    return /[\uD800-\uDBFF]/.test(text[pos - 1]) && /[\uDC00-\uDFFF]/.test(text[pos]);
  }

  // A single input transaction replaces [start,end) in the old draft. Repeated
  // words make the edit ambiguous, so prefer an exact range from beforeinput.
  function spliceRange(before, after, range) {
    const delta = after.length - before.length;
    if (range) {
      const [start, end] = range;
      if (
        Number.isInteger(start) &&
        Number.isInteger(end) &&
        start >= 0 &&
        end >= start &&
        end <= before.length &&
        end + delta >= start &&
        after.startsWith(before.slice(0, start)) &&
        after.endsWith(before.slice(end))
      )
        return [start, end];
    }

    let start = 0,
      end = before.length;
    while (start < Math.min(before.length, after.length) && before[start] === after[start]) start++;
    if (splitsPair(before, start) || splitsPair(after, start)) start--;
    while (end > start && end + delta > start && before[end - 1] === after[end + delta - 1]) end--;
    if (splitsPair(before, end) || splitsPair(after, end + delta)) end++;
    return [start, end];
  }

  function remap(comments, oldText, newText, range) {
    if (!comments.length || oldText === newText) return comments.map((c) => ({ ...c }));
    const [from, to] = spliceRange(oldText, newText, range);
    const delta = newText.length - oldText.length;
    return comments.map((c) => {
      let { start, end } = c;
      if (start < 0 || end <= from) return { ...c };
      if (start >= to) return { ...c, start: start + delta, end: end + delta };
      // Include a replacement contained within the passage, including a rewrite
      // of the exact passage. At a partial overlap only the surviving side is
      // unambiguous. A wider rewrite or deletion leaves a recoverable orphan.
      if (start <= from && end >= to) end += delta;
      else if (start < from) end = from;
      else if (end > to) {
        start = to + delta;
        end += delta;
      } else return { ...c, start: -1, end: -1 };
      if (start === end) return { ...c, start: -1, end: -1 };
      return { ...c, start, end, quote: newText.slice(start, end) };
    });
  }

  // Only align words and punctuation. Aligning the spaces between unrelated
  // words produces noisy highlights, so compare those in the intervening gaps.
  const segmenter = new Intl.Segmenter('und', { granularity: 'word' });
  function tokens(text) {
    const result = [];
    for (const { segment, index, isWordLike } of segmenter.segment(text)) {
      if (segment.trim()) result.push({ text: segment, index, weight: isWordLike ? 4 : 1 });
    }
    return result;
  }

  function diff(oldText, newText) {
    const result = [];
    function add(type, text) {
      if (!text) return;
      const last = result.at(-1);
      if (last?.type === type) last.text += text;
      else result.push({ type, text });
    }
    if (oldText === newText) {
      add('equal', oldText);
      return result;
    }
    // Bound tokenisation for very large drafts and the LCS matrix to 2 MiB.
    // Even the coarse fallback reconstructs both versions exactly.
    if (oldText.length + newText.length > 65536) {
      // A local edit in a long document should not mark the entire draft.
      const [start, end] = spliceRange(oldText, newText);
      add('equal', oldText.slice(0, start));
      add('delete', oldText.slice(start, end));
      add('insert', newText.slice(start, end + newText.length - oldText.length));
      add('equal', oldText.slice(end));
      return result;
    }
    const a = tokens(oldText),
      b = tokens(newText);
    let left = 0,
      right = 0;
    function gap(aEnd, bEnd) {
      const prefix = left;
      while (left < aEnd && right < bEnd && oldText[left] === newText[right] && /\s/.test(oldText[left])) {
        left++;
        right++;
      }
      add('equal', oldText.slice(prefix, left));
      const end = aEnd;
      while (
        aEnd > left &&
        bEnd > right &&
        oldText[aEnd - 1] === newText[bEnd - 1] &&
        /\s/.test(oldText[aEnd - 1])
      ) {
        aEnd--;
        bEnd--;
      }
      add('delete', oldText.slice(left, aEnd));
      add('insert', newText.slice(right, bEnd));
      add('equal', oldText.slice(aEnd, end));
    }
    function match(i, j) {
      gap(a[i].index, b[j].index);
      add('equal', a[i].text);
      left = a[i].index + a[i].text.length;
      right = b[j].index + b[j].text.length;
    }
    let first = 0,
      ae = a.length,
      be = b.length;
    while (first < ae && first < be && a[first].text === b[first].text) {
      match(first, first);
      first++;
    }
    while (ae > first && be > first && a[ae - 1].text === b[be - 1].text) {
      ae--;
      be--;
    }
    const width = be - first + 1,
      cells = (ae - first + 1) * width;
    if (ae > first && be > first && cells <= 1048576) {
      // Weighted longest common subsequence. Matching words matters more than
      // matching punctuation. A tie consumes old text first.
      const scores = new Uint16Array(cells);
      for (let i = ae - 1; i >= first; i--) {
        for (let j = be - 1; j >= first; j--) {
          const pos = (i - first) * width + (j - first);
          scores[pos] =
            a[i].text === b[j].text
              ? scores[pos + width + 1] + a[i].weight
              : Math.max(scores[pos + width], scores[pos + 1]);
        }
      }
      let i = first,
        j = first;
      while (i < ae && j < be) {
        const pos = (i - first) * width + (j - first);
        if (a[i].text === b[j].text) match(i++, j++);
        else if (scores[pos + width] >= scores[pos + 1]) i++;
        else j++;
      }
    }
    while (ae < a.length) match(ae++, be++);
    gap(oldText.length, newText.length);
    return result;
  }

  // The editorial switch affects just the latest suggestion. Keep an exact
  // anchor through unrelated edits, and retire it on overlap. Never look for
  // the suggestion elsewhere in the draft, which may contain repeated prose.
  function passText(pass) {
    return pass.choice === 'first' ? pass.original : pass.reviewed;
  }
  function canSwitch(pass, text) {
    return (
      pass?.status === 'changed' &&
      Number.isInteger(pass.start) &&
      pass.start >= 0 &&
      pass.original.trim() !== '' &&
      pass.reviewed.trim() !== '' &&
      pass.original !== pass.reviewed &&
      text.startsWith(passText(pass), pass.start)
    );
  }
  function trackPass(pass, before, after, hint) {
    if (!canSwitch(pass, before) || before === after) return pass;
    const [from, to] = spliceRange(before, after, hint);
    if (to <= pass.start) return { ...pass, start: pass.start + after.length - before.length };
    if (from >= pass.start + passText(pass).length) return pass;
    return { ...pass, start: -1 };
  }
  function switchPass(pass, choice, text, comments) {
    if (!canSwitch(pass, text) || choice === pass.choice || !['first', 'reviewed'].includes(choice))
      return null;
    const next = { ...pass, choice };
    const old = passText(pass),
      replacement = passText(next);
    const start = pass.start,
      end = start + old.length;
    const updated = text.slice(0, start) + replacement + text.slice(end);
    // Apply just the changed runs so notes on unchanged words in the middle
    // of a generated passage stay anchored when the writer switches passes.
    let updatedComments = comments;
    if (comments.length) {
      const ranges = [];
      let cursor = start;
      for (const part of diff(old, replacement)) {
        if (part.type !== 'equal') {
          if (ranges.at(-1)?.to !== cursor) ranges.push({ from: cursor, to: cursor, insert: '' });
          if (part.type === 'delete') ranges.at(-1).to += part.text.length;
          else ranges.at(-1).insert += part.text;
        }
        if (part.type !== 'insert') cursor += part.text.length;
      }
      if (ranges.length > 96) updatedComments = remap(comments, text, updated, [start, end]);
      else {
        let working = text;
        for (const { from, to, insert } of ranges.reverse()) {
          const patched = working.slice(0, from) + insert + working.slice(to);
          updatedComments = remap(updatedComments, working, patched, [from, to]);
          working = patched;
        }
      }
    }
    return { text: updated, comments: updatedComments, editorial: next, caret: start + replacement.length };
  }
  const api = { remap, diff, canSwitch, trackPass, switchPass };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.TernEdits = api;
})();
