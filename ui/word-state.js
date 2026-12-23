'use strict';

// The Word package stays in the host. A draft holds an ordered mapping to
// its original paragraphs and plain-text anchors for its inline objects.
const TernWord = (() => {
  const { diff } = typeof module === 'undefined' ? window.TernEdits : require('./edits.js');
  const count = (s, end = s.length) => {
    let n = 0;
    for (let i = 0; i < end; i++) if (s.charCodeAt(i) === 10) n++;
    return n;
  };
  const id = (s) => typeof s === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(s);
  const digest = (s) => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s);
  const short = (s, n) => typeof s === 'string' && s.length <= n;
  const integer = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;
  function check(condition) {
    if (!condition) throw Error('Invalid Word document structure.');
  }
  function validate(text, word) {
    if (word === undefined) return;
    check(digest(word?.source));
    const { map, rows, objects, notes } = word;
    check(
      Array.isArray(map) && map.length === count(text) + 1 && Array.isArray(rows) && rows.length <= 50000,
    );
    let prev = -1;
    for (const n of map) {
      if (n === -1) continue;
      check(integer(n, prev + 1, rows.length - 1));
      prev = n;
    }
    for (const r of rows) {
      check(integer(r?.p, 0, 50000));
      const { cell, list } = r;
      if (cell) {
        check(integer(cell.table, 0, 50000) && integer(cell.row, 0, 50000) && integer(cell.columns, 1, 100));
        check(integer(cell.col, 0, 99) && integer(cell.span, 1, 100) && cell.col + cell.span <= cell.columns);
        if (cell.rowSpan !== undefined) check(integer(cell.rowSpan, 0, 50000));
      }
      if (list)
        check(
          ['number', 'bullet'].includes(list.kind) &&
            integer(list.level, 0, 8) &&
            short(list.id, 80) &&
            short(list.label, 64),
        );
    }
    check(notes && typeof notes === 'object' && !Array.isArray(notes));
    let total = 0;
    for (const [key, value] of Object.entries(notes)) {
      check(id(key) && short(value, 400000));
      total += value.length;
    }
    check(total <= 400000 && Array.isArray(objects) && objects.length <= 1024);
    let lastAt = 0;
    for (const obj of objects) {
      check(integer(obj.at, lastAt, text.length) && id(obj.id));
      lastAt = obj.at;
      if (obj.kind === 'image') {
        check(
          integer(obj.width, 1, 4096) &&
            integer(obj.height, 1, 4096) &&
            short(obj.alt, 512) &&
            (obj.fixed === undefined || obj.fixed === true),
        );
        check(short(obj.part, 256) && (!obj.part || /^word\/media\/[^/\\\0]+$/.test(obj.part)));
      } else check(obj.kind === 'footnote' && short(obj.label, 64));
    }
  }

  // Pull the changed portion in from both ends. Retain the supplied edit
  // position around repeated text, including adjacent empty paragraphs.
  function changedRange(before, after, hint) {
    const delta = after.length - before.length;
    let a = 0,
      b = before.length;
    if (hint) {
      const [x, y] = hint;
      if (
        x >= 0 &&
        x <= y &&
        y <= b &&
        y + delta >= x &&
        after.startsWith(before.slice(0, x)) &&
        after.endsWith(before.slice(y))
      ) {
        a = x;
        b = y;
      }
    }
    while (a < b && a < b + delta && before[a] === after[a]) a++;
    while (b > a && b + delta > a && before[b - 1] === after[b + delta - 1]) b--;
    return [a, b];
  }

  function remap(word, before, after, hint) {
    if (!word || before === after) return word;
    const [start, end] = changedRange(before, after, hint);
    const delta = after.length - before.length;
    const replacement = after.slice(start, end + delta);
    const row = count(before, start),
      removed = count(before.slice(start, end)),
      added = count(replacement);
    const { rows } = word;
    let map = word.map;
    if (removed || added) {
      const affected = map.slice(row, row + removed + 1);
      const constrained = affected.some(
        (n) => rows[n]?.cell || (n >= 0 && (rows[n - 1]?.p === rows[n].p || rows[n + 1]?.p === rows[n].p)),
      );
      if (constrained && removed !== added)
        throw Error(
          'Keep each table cell and Word line break in place. Edit the text inside one line at a time.',
        );
      if (removed !== added) {
        let middle = affected;
        if (added > removed) {
          const fresh = Array(added - removed).fill(-1);
          const beforeRow = (start === 0 || before[start - 1] === '\n') && replacement.endsWith('\n');
          middle = beforeRow ? fresh.concat(affected) : affected.concat(fresh);
        } else {
          const keepNext = (start === 0 || before[start - 1] === '\n') && before[end - 1] === '\n';
          middle = keepNext ? affected.slice(removed - added) : affected.slice(0, added + 1);
        }
        map = map.slice(0, row).concat(middle, map.slice(row + removed + 1));
      }
    }
    // A rewrite can change both sides of a citation. Keep each reference
    // beside surviving words, even when they move inside the replacement.
    let matched;
    function anchor(at) {
      if (!matched) {
        let old = start,
          next = start;
        matched = [];
        for (const part of diff(before.slice(start, end), replacement)) {
          const size = part.text.length;
          if (part.type === 'equal' && part.text.trim()) matched.push([old, old + size, next - old]);
          if (part.type !== 'insert') old += size;
          if (part.type !== 'delete') next += size;
        }
      }
      const span = matched.find(([left, right]) => left <= at && at <= right);
      if (!span)
        throw Error(
          'This edit would move an image or footnote. Edit a shorter passage on either side of the reference.',
        );
      return at + span[2];
    }
    const objects = word.objects.map((obj) => {
      let at = obj.at;
      if (at > end || (at === end && start !== end)) at += delta;
      else if (at > start) at = anchor(at);
      else if (
        at === start &&
        start === end &&
        (replacement.endsWith('\n') ||
          (obj.kind === 'image' && before[start] !== undefined && before[start] !== '\n'))
      )
        at += delta;
      return at === obj.at ? obj : { ...obj, at };
    });
    if (objects.some((obj, i) => i && obj.at < objects[i - 1].at))
      throw Error('Keep images and footnotes in order. Edit on either side of the references.');
    // Objects may move within their paragraph, but must never migrate into
    // another cell or be silently orphaned by a multi-paragraph rewrite.
    if (removed || added) {
      const indices = (text, items) => {
        const ids = [];
        let at = 0,
          line = 0;
        for (const o of items) {
          while (at < o.at) if (text[at++] === '\n') line++;
          ids.push(line);
        }
        return ids;
      };
      const a = indices(before, word.objects),
        b = indices(after, objects);
      if (a.some((line, i) => word.map[line] !== map[b[i]]))
        throw Error('Keep image and footnote paragraphs in place. Edit the text around the reference.');
    }
    return { ...word, map, objects };
  }
  // The original list definitions remain authoritative for Word saves.
  // Project them onto today's paragraphs for the editor and PDF. An item
  // inserted with Return continues the previous item's depth and marker.
  function displayRows(word, kinds) {
    const offsets = new Map();
    function adjust(list, change = 0) {
      const counts = offsets.get(list.id) || [];
      offsets.set(list.id, counts);
      counts.length = list.level + 1;
      return (counts[list.level] = (counts[list.level] || 0) + change);
    }
    function shifted(list, delta) {
      if (!delta || list.kind !== 'number') return list;
      // Preserve the original prefix, suffix and start value. Word computes
      // custom number formats from the preserved numbering definitions.
      const label = list.label.replace(/(\d+|[a-zA-Z])([.)]?)$/, (_, value, suffix) => {
        if (/^\d+$/.test(value)) return String(Math.max(1, Number(value) + delta)) + suffix;
        const code = value.charCodeAt(0) + delta;
        return (
          ((code >= 65 && code <= 90) || (code >= 97 && code <= 122) ? String.fromCharCode(code) : value) +
          suffix
        );
      });
      return { ...list, label };
    }
    let prior,
      cursor = 0;
    return word.map.map((n, i) => {
      const original = word.rows[n];
      const kind = kinds[i];
      if (n !== -1) {
        while (cursor < n) {
          const removed = word.rows[cursor++].list;
          if (removed) adjust(removed, -1);
        }
        cursor = n + 1;
      }
      const list = original?.list;
      if (list && list.kind === kind) {
        prior = shifted(list, adjust(list));
        return prior === list ? original : { ...original, list: prior };
      }
      if (list) adjust(list, -1);
      const next = word.rows[word.map[i + 1]]?.list;
      if (prior && prior.kind === kind) {
        adjust(prior, 1);
        prior = shifted(prior, 1);
      } else if (next && next.kind === kind && kinds[i + 1] === kind) {
        prior = shifted(next, adjust(next));
        adjust(next, 1);
      } else prior = null;
      return list || prior ? { ...original, list: prior } : original;
    });
  }
  return { validate, remap, digest, displayRows };
})();
if (typeof module !== 'undefined') module.exports = TernWord;
