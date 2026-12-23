'use strict';

// Preserve the package, including style definitions, images, annotations,
// relationships, numbering, page settings and headers. Only patch the XML
// spans identified by our importer. Never evaluate fields or follow links.
const { unzipSync, zipSync } = require('fflate');
const { SaxesParser } = require('saxes');
const { isDeepStrictEqual: same } = require('node:util');
const { readWord } = require('./import-word.cjs');
const { decode } = require('./import-common.cjs');
const { lines } = require('../ui/format-state.js');
const { diff } = require('../ui/edits.js');

const bodyKey = 'word/document.xml',
  notesKey = 'word/footnotes.xml';
const mainNS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const office = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const safeError =
  'Tern could not preserve this Word layout. Undo the structural change or save to another format. The original is unchanged.';
function check(ok, message = safeError) {
  if (!ok) throw Error(message);
}
function archive(data) {
  const seen = new Set();
  let total = 0;
  return unzipSync(data, {
    filter(entry) {
      const name = entry.name;
      check(
        !seen.has(name) &&
          !name.startsWith('/') &&
          !/[\\\0]/.test(name) &&
          !name.split('/').includes('..') &&
          !Object.hasOwn(Object.prototype, name),
      );
      seen.add(name);
      total += entry.originalSize;
      check(seen.size <= 4096 && total <= 96 * 1024 * 1024, 'The Word package is too large to edit safely.');
      check(
        !/^_xmlsignatures\//i.test(name),
        'This Word document has a signature. Use an unsigned copy to save edits.',
      );
      return true;
    },
  });
}
function encoded(original, text) {
  if (original?.[0] === 255 && original[1] === 254) return Buffer.from('\uFEFF' + text, 'utf16le');
  if (original?.[0] === 254 && original[1] === 255) return Buffer.from('\uFEFF' + text, 'utf16le').swap16();
  return Buffer.from(
    (original?.[0] === 239 && original[1] === 187 && original[2] === 191 ? '\uFEFF' : '') + text,
  );
}
const escape = (s) =>
  s
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff\ufffe\uffff]/gu, '\ufffd')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
function literal(q, text) {
  return text
    .split(/([\t\n])/)
    .map((t) =>
      !t
        ? ''
        : t === '\t'
          ? '<' + q + 'tab/>'
          : t === '\n'
            ? '<' + q + 'br/>'
            : '<' + q + 't xml:space="preserve">' + escape(t) + '</' + q + 't>',
    )
    .join('');
}
function patch(xml, edits, from = 0, to = xml.length) {
  let at = from,
    out = '';
  edits.sort((a, b) => a.start - b.start || a.end - b.end);
  for (const { start, end, value } of edits) {
    check(at <= start && start <= end && end <= to);
    out += xml.slice(at, start) + value;
    at = end;
  }
  return out + xml.slice(at, to);
}

// Parse only changed elements. Keep their original text and namespaces
// available for splicing. Never reserialise foreign content through a DOM.
function scan(xml, visit) {
  const parser = new SaxesParser(),
    stack = [];
  parser.on('doctype', () => check(false));
  parser.on('opentag', (tag) => {
    const open = parser.position,
      start = xml.lastIndexOf('<', open - 1);
    check(stack.length < 256);
    stack.push({
      name: tag.name.split(':').at(-1),
      q: tag.name.slice(0, tag.name.lastIndexOf(':') + 1),
      start,
      open,
      empty: tag.isSelfClosing,
      attrs: tag.attributes,
    });
  });
  parser.on('closetag', () => {
    const el = stack.pop();
    el.end = parser.position;
    el.close = el.empty ? el.open : xml.lastIndexOf('<', el.end - 1);
    visit(el, stack);
  });
  parser.write(xml).close();
}
function element(xml) {
  let root;
  const children = [];
  scan(xml, (node, parents) => {
    if (!parents.length) root = node;
    if (parents.length === 1) children.push(node);
  });
  check(root);
  return { ...root, children };
}
function propOrder(name) {
  return (
    name === 'pPr'
      ? 'pStyle keepNext keepLines pageBreakBefore framePr widowControl numPr suppressLineNumbers pBdr shd tabs spacing ind jc textDirection textAlignment outlineLvl rPr sectPr pPrChange'
      : 'rStyle rFonts b bCs i iCs caps smallCaps strike dstrike outline shadow emboss imprint noProof snapToGrid vanish webHidden color spacing w kern position sz szCs highlight u effect bdr shd vertAlign lang rPrChange'
  ).split(' ');
}
// Retain unrecognised properties verbatim. Each change targets a direct
// child, never a historic value nested in a tracked formatting change.
function properties(q, name, raw, changes) {
  const keys = Object.keys(changes);
  if (!keys.length) return raw;
  const order = propOrder(name);
  const el = raw && element(raw);
  const open = el ? raw.slice(0, el.open).replace(/\/>$/, '>') : '<' + q + name + '>';
  let at = el ? el.open : 0,
    body = '';
  const pending = keys.filter((k) => changes[k]).sort((a, b) => order.indexOf(a) - order.indexOf(b));
  for (const child of el?.children || []) {
    const rank = order.indexOf(child.name);
    while (pending.length && order.indexOf(pending[0]) <= rank) body += changes[pending.shift()];
    body += raw.slice(at, child.start);
    if (!Object.hasOwn(changes, child.name)) body += raw.slice(child.start, child.end);
    at = child.end;
  }
  body += pending.map((k) => changes[k]).join('');
  if (el) body += raw.slice(at, el.close);
  return body ? open + body + '</' + (el ? el.q : q) + name + '>' : '';
}

const val = (q, k, v) => '<' + q + k + ' ' + q + 'val="' + escape(String(v)) + '"/>';
function overrides(q, old, next) {
  const changes = {};
  if (old === next) return changes;
  for (const [key, names] of [
    ['bold', ['b', 'bCs']],
    ['italic', ['i', 'iCs']],
    ['strike', ['strike', 'dstrike']],
    ['underline', ['u']],
  ]) {
    if (!!old?.[key] === !!next?.[key]) continue;
    for (const n of names)
      changes[n] =
        next?.[key] && n !== 'dstrike'
          ? n === 'u'
            ? val(q, n, 'single')
            : '<' + q + n + '/>'
          : val(q, n, n === 'u' ? 'none' : 0);
  }
  const a = old?.type || {},
    b = next?.type || {};
  if (a.color !== b.color) changes.color = val(q, 'color', b.color || 'auto');
  if (a.font !== b.font)
    changes.rFonts = b.font
      ? '<' + q + 'rFonts ' + q + 'ascii="' + escape(b.font) + '" ' + q + 'hAnsi="' + escape(b.font) + '"/>'
      : '';
  if (a.size !== b.size) for (const n of ['sz', 'szCs']) changes[n] = b.size ? val(q, n, b.size) : '';
  return changes;
}
function newRun(q, run) {
  return (
    '<' +
    q +
    'r>' +
    properties(q, 'rPr', '', overrides(q, null, run)) +
    literal(q, run.text) +
    '</' +
    q +
    'r>'
  );
}

// Align insertions against source runs. Match exact text on both sides
// first. Within a multi-edit gap Tern's bounded diff supplies word matches.
// A genuinely new character inherits the closest original run's unmodelled
// properties. Any explicit changes made in Write are applied separately.
function origins(before, after) {
  const map = new Uint32Array(after.length);
  let a = 0,
    b = 0;
  // Keep the actual Word line breaks (including page and column breaks)
  // at the same boundaries when prose on both sides is rewritten.
  if (before.includes('\n')) {
    const old = before.split('\n'),
      next = after.split('\n');
    if (old.length === next.length) {
      for (const [i, row] of next.entries()) {
        const offsets = origins(old[i], row);
        for (const at of offsets) map[b++] = a + Math.min(at, old[i].length);
        a += old[i].length;
        if (i + 1 < next.length) map[b++] = a++;
      }
      if (!old.at(-1)) while (b && map[b - 1] >= a) map[--b] = a - 1;
      return map;
    }
  }
  function gap(end, stop) {
    while (a < end && b < stop && before[a] === after[b]) map[b++] = a++;
    let last = end,
      right = stop;
    while (last > a && right > b && before[last - 1] === after[right - 1]) map[--right] = --last;
    const source = last - a,
      target = right - b;
    for (let i = 0; i < target; i++)
      map[b + i] = source ? a + Math.floor((i * source) / target) : Math.max(0, a - 1);
    a = end;
    b = stop;
  }
  let end = 0;
  for (const part of diff(before, after)) {
    if (part.type === 'delete') end += part.text.length;
    else if (part.type === 'insert') gap(end, b + part.text.length);
    else {
      gap(end, b);
      for (let i = 0; i < part.text.length; i++) map[b++] = a++;
      end = a;
    }
  }
  // An insertion between the two UTF-16 halves of an emoji must never
  // produce two separately escaped surrogate code units.
  for (let i = 1; i < after.length; i++) if (/[\udc00-\udfff]/.test(after[i])) map[i] = map[i - 1];
  return map;
}

function sourceSlice(xml, node) {
  return node ? xml.slice(node.start, node.end) : '';
}
function fragmentWriter(q, raw, original) {
  const isText = /^<(?:[^\s<>:]+:)?t(?:\s|>)/.test(raw);
  let reused = false,
    el;
  return (text) => {
    if (!text) return '';
    if (!isText) {
      // Reuse a single existing tab, nonbreaking hyphen or page break.
      const at = text.indexOf(original);
      if (reused || at < 0) return literal(q, text);
      reused = true;
      return literal(q, text.slice(0, at)) + raw + literal(q, text.slice(at + original.length));
    }
    if (text === original) return raw;
    if (/[\t\n]/.test(text)) return literal(q, text);
    // Retain original attributes and whitespace policy on the text element.
    el ??= element(raw);
    let open = raw.slice(0, el.open);
    if (/^\s|\s$/.test(text) && el.attrs['xml:space'] !== 'preserve') {
      open =
        open.replace(/\sxml:space\s*=\s*(?:"[^"]*"|'[^']*')/, '').slice(0, -1) + ' xml:space="preserve">';
    }
    return open + escape(text) + raw.slice(el.close);
  };
}
function reviseRun(xml, run) {
  const original = sourceSlice(xml, run);
  if (!run.edits.length) return original;
  if (run.edits.every((e) => !e.style)) {
    return patch(xml, run.edits, run.start, run.end);
  }
  // Split a styled selection within a run. Reuse its original properties
  // on both sides, including things Tern cannot edit such as language and
  // highlighting. Emit drawings, field codes and references exactly once.
  const el = element(original);
  const pr = el.children.find((c) => c.name === 'rPr');
  const raw = sourceSlice(original, pr);
  const opening = original.slice(0, el.open),
    closing = original.slice(el.close);
  let at = run.start + (pr?.end ?? el.open),
    out = '';
  const add = (inside, style = raw) => {
    if (inside.trim()) out += opening + style + inside + closing;
    // Duplicating an unusually large rPr across many styled ranges must
    // never grow a single run beyond the document reader's input bound.
    check(out.length <= 16 * 1024 * 1024);
  };
  for (const e of run.edits.sort((a, b) => a.start - b.start || a.end - b.end)) {
    check(at <= e.start);
    add(xml.slice(at, e.start));
    add(e.value, e.style ? properties(el.q, 'rPr', raw, e.style) : raw);
    at = e.end;
  }
  add(xml.slice(at, run.start + el.close));
  return out;
}

function resize(xml, anchor) {
  const { next, previous } = anchor;
  if (next.width === previous.width && next.height === previous.height) return;
  for (const n of [next.width, next.height]) check(Number.isInteger(n) && n >= 1 && n <= 4096);
  const value = sourceSlice(xml, anchor);
  const edits = [];
  scan(value, (node, parents) => {
    if (node.name !== 'extent' && !(node.name === 'ext' && parents.at(-1)?.name === 'xfrm')) return;
    if (!node.attrs.cx || !node.attrs.cy) return;
    const tag = value.slice(node.start, node.open);
    const changed = tag.replace(
      /\s(cx|cy)\s*=\s*(?:"[^"]*"|'[^']*')/g,
      (_, key) => ' ' + key + '="' + (key === 'cx' ? next.width : next.height) * 9525 + '"',
    );
    edits.push({ start: node.start, end: node.open, value: changed });
  });
  check(
    edits.length,
    'The original Word image uses a different sizing method. Undo the resize and try saving again.',
  );
  return patch(value, edits);
}

// A section is bounded by the paragraph edges and any Word objects.
// Its text may be redistributed over runs, never across an image or note.
function writeSection(xml, q, entries, before, after, oldStyles, newStyles, from, to) {
  check(before === entries.map((e) => e.text).join(''));
  const origin = origins(before, after);
  let a = 0,
    b = 0;
  for (const entry of entries) {
    const first = b,
      limit = a + entry.text.length;
    const chunks = [];
    while (b < after.length && origin[b] < limit) {
      const start = b;
      const style = newStyles?.[to + b],
        was = oldStyles?.[from + origin[b]];
      do b++;
      while (
        b < after.length &&
        origin[b] < limit &&
        style === newStyles?.[to + b] &&
        was === oldStyles?.[from + origin[b]]
      );
      const changes = overrides(q, was, style);
      chunks.push({ text: after.slice(start, b), style: Object.keys(changes).length ? changes : undefined });
    }
    a = limit;
    if (after.slice(first, b) === entry.text && chunks.every((c) => !c.style)) continue;
    const value = chunks.length ? chunks : [{ text: '' }];
    const render = fragmentWriter(q, sourceSlice(xml, entry), entry.text);
    for (const [i, c] of value.entries()) {
      entry.run.edits.push({
        start: i ? entry.end : entry.start,
        end: entry.end,
        value: render(c.text),
        style: c.style,
      });
    }
  }
  check(b === after.length);
}

function addedText(q, text, styles, start) {
  let out = '';
  for (let i = 0; i < text.length; ) {
    const style = styles?.[start + i];
    let end = i + 1;
    while (end < text.length && style === styles?.[start + end]) end++;
    out += newRun(q, { ...style, text: text.slice(i, end) });
    i = end;
  }
  return out;
}

function changeParagraph(xml, p, old, next, anchors, props) {
  const raw = sourceSlice(xml, p);
  const el = element(raw),
    q = el.q;
  const pr = el.children.find((c) => c.name === 'pPr');
  const edits = [];
  if (Object.keys(props).length) {
    const start = p.start + (pr?.start ?? el.open);
    const value = properties(q, 'pPr', sourceSlice(raw, pr), props);
    edits.push({ start, end: pr ? p.start + pr.end : start, value });
  }
  const fragments = [];
  for (const run of p.runs) {
    run.edits = [];
    for (const fragment of run.fragments) fragments.push({ ...fragment, run });
  }
  let a = 0,
    b = 0,
    f = 0,
    previous;
  for (const anchor of [...anchors, null]) {
    const end = anchor ? anchor.previous.at - old.start : old.text.length;
    const stop = anchor ? anchor.next.at - next.start : next.text.length;
    check(a <= end && b <= stop && stop <= next.text.length && end <= old.text.length);
    const first = f;
    while (f < fragments.length && (!anchor || fragments[f].end <= anchor.start)) f++;
    const target = next.text.slice(b, stop);
    if (f > first) {
      writeSection(
        xml,
        q,
        fragments.slice(first, f),
        old.text.slice(a, end),
        target,
        old.styles,
        next.styles,
        a,
        b,
      );
    } else if (target) {
      // A reference run usually carries a superscript character style.
      // Insert new prose beside it, never into its formatting.
      const adjacent = previous || anchor;
      let at = p.start + el.close;
      if (adjacent) {
        const owner = p.runs.find((r) => r.start <= adjacent.start && r.end >= adjacent.end);
        check(owner);
        at = previous ? owner.end : owner.start;
      }
      edits.push({ start: at, end: at, value: addedText(q, target, next.styles, b) });
    }
    if (anchor?.next.kind === 'image') {
      const changed = resize(xml, anchor);
      if (changed) {
        const owner = p.runs.find((r) => r.start <= anchor.start && r.end >= anchor.end);
        check(owner);
        owner.edits.push({ start: anchor.start, end: anchor.end, value: changed });
      }
    }
    a = end;
    b = stop;
    previous = anchor;
  }
  for (const run of p.runs)
    if (run.edits.length) edits.push({ start: run.start, end: run.end, value: reviseRun(xml, run) });
  if (!edits.length) return raw;
  if (el.empty) {
    const name = q + 'p';
    return raw.replace(/\/>$/, '>') + edits.map((e) => e.value).join('') + '</' + name + '>';
  }
  return patch(xml, edits, p.start, p.end);
}

function paragraphChanges(q, old, next, numPr) {
  const c = {};
  if (old.kind !== next.kind) {
    const h = /^h[1-6]$/.test(next.kind) ? Number(next.kind.slice(1)) : 0;
    const style = h ? 'Heading' + h : next.kind === 'quote' ? 'Quote' : numPr ? 'ListParagraph' : null;
    c.pStyle = style ? val(q, 'pStyle', style) : '';
    c.outlineLvl = h ? val(q, 'outlineLvl', h - 1) : '';
    c.numPr = numPr || '';
  }
  const a = old.layout || {},
    b = next.layout || {};
  if (a.align !== b.align) c.jc = b.align ? val(q, 'jc', b.align) : '';
  if (a.firstLine !== b.firstLine)
    c.ind = b.firstLine !== undefined ? '<' + q + 'ind ' + q + 'firstLine="' + b.firstLine + '"/>' : '';
  if (['before', 'after', 'line'].some((k) => a[k] !== b[k])) {
    const attrs = ['before', 'after', 'line']
      .filter((k) => b[k] !== undefined)
      .map((k) => ' ' + q + k + '="' + b[k] + '"')
      .join('');
    c.spacing = attrs ? '<' + q + 'spacing' + attrs + (b.line ? ' ' + q + 'lineRule="auto"' : '') + '/>' : '';
  }
  return c;
}

const listKind = (kind) => kind === 'number' || kind === 'bullet';
const numProperties = (q, num, level = 0) =>
  '<' + q + 'numPr>' + val(q, 'ilvl', level) + val(q, 'numId', num) + '</' + q + 'numPr>';

// Create actual Word numbering only for newly styled lists. Existing IDs,
// multi-level templates, overrides and start values are never renumbered.
function numbering(files, document) {
  const key = 'word/numbering.xml';
  const ns = document.includes('http://purl.oclc.org/ooxml/wordprocessingml/main')
    ? 'http://purl.oclc.org/ooxml/wordprocessingml/main'
    : mainNS;
  const existing = files[key] ? decode(files[key]) : '<w:numbering xmlns:w="' + ns + '"></w:numbering>';
  let root,
    abstractId = 0,
    numId = 0,
    defs = '',
    instances = '';
  function add(kind) {
    if (!root) {
      root = element(existing);
      check(root.name === 'numbering');
      for (const row of root.children) {
        const attr = (name) =>
          Number(Object.entries(row.attrs).find(([key]) => key.split(':').at(-1) === name)?.[1] || 0);
        if (row.name === 'num') numId = Math.max(numId, attr('numId'));
        if (row.name === 'abstractNum') abstractId = Math.max(abstractId, attr('abstractNumId'));
      }
    }
    check(abstractId < 2147483646 && numId < 2147483646);
    const bullet = kind === 'bullet';
    defs +=
      '<w:abstractNum xmlns:w="' +
      ns +
      '" w:abstractNumId="' +
      ++abstractId +
      '"><w:multiLevelType w:val="singleLevel"/>' +
      '<w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="' +
      (bullet ? 'bullet' : 'decimal') +
      '"/>' +
      '<w:lvlText w:val="' +
      (bullet ? '•' : '%1.') +
      '"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum>';
    instances +=
      '<w:num xmlns:w="' +
      ns +
      '" w:numId="' +
      ++numId +
      '"><w:abstractNumId w:val="' +
      abstractId +
      '"/></w:num>';
    return String(numId);
  }
  function finish() {
    if (!root) return;
    const pos = root.children.find((c) => ['num', 'numIdMacAtCleanup'].includes(c.name))?.start ?? root.close;
    const end = root.children.find((c) => c.name === 'numIdMacAtCleanup')?.start ?? root.close;
    const xml = root.empty
      ? existing.slice(0, root.open - 2) + '>' + defs + instances + '</' + root.q + 'numbering>'
      : existing.slice(0, pos) + defs + existing.slice(pos, end) + instances + existing.slice(end);
    if (!files[key]) {
      const rel = 'word/_rels/document.xml.rels',
        types = '[Content_Types].xml';
      const linkNS = 'http://schemas.openxmlformats.org/package/2006/relationships';
      const typeNS = 'http://schemas.openxmlformats.org/package/2006/content-types';
      const linkType = ns === mainNS ? office : 'http://purl.oclc.org/ooxml/officeDocument/relationships';
      function append(name, container, uri, entry) {
        const original = files[name]
          ? decode(files[name])
          : '<' + container + ' xmlns="' + uri + '"></' + container + '>';
        const root = element(original);
        check(root.name === container);
        const value = entry(root.children);
        const updated = root.empty
          ? original.slice(0, root.open - 2) + '>' + value + '</' + root.q + container + '>'
          : original.slice(0, root.close) + value + original.slice(root.close);
        files[name] = encoded(files[name], updated);
      }
      append(rel, 'Relationships', linkNS, (children) => {
        const used = new Set(children.map((c) => c.attrs.Id));
        let n = 1;
        while (used.has('rId' + n)) n++;
        return (
          '<Relationship xmlns="' +
          linkNS +
          '" Id="rId' +
          n +
          '" Type="' +
          linkType +
          '/numbering" Target="numbering.xml"/>'
        );
      });
      append(types, 'Types', typeNS, (children) =>
        children.some((c) => c.attrs.PartName === '/' + key)
          ? ''
          : '<Override xmlns="' +
            typeNS +
            '" PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>',
      );
    }
    files[key] = encoded(files[key], xml);
  }
  return { add, finish };
}

function groupLines(doc, source) {
  const values = lines(doc.text, doc.formatting);
  const groups = [];
  check(values.length === doc.word.map.length);
  let previous = -1;
  for (const [i, row] of values.entries()) {
    const index = doc.word.map[i];
    check(index === -1 || (Number.isInteger(index) && index > previous && index < source.rows.length));
    if (index >= 0) previous = index;
    const origin = source.rows[index],
      p = origin?.p ?? -1;
    const { start, kind, layout, runs } = row;
    if (p < 0 || groups.at(-1)?.p !== p) groups.push({ start, p, origin, kind, layout, lines: [] });
    groups.at(-1).lines.push({ kind, layout, runs });
  }
  for (const [i, g] of groups.entries())
    g.text = doc.text.slice(g.start, groups[i + 1] ? groups[i + 1].start - 1 : doc.text.length);
  return groups;
}
function attachStyles(group) {
  const styles = new Array(group.text.length);
  let at = 0;
  for (const row of group.lines) {
    for (const run of row.runs) {
      styles.fill(run, at, at + run.text.length);
      at += run.text.length;
    }
    at++;
  }
  group.styles = styles;
  return group;
}

function attachAnchors(trace, source, draft) {
  const spans = [...trace.images, ...trace.refs].sort((a, b) => a.start - b.start);
  check(source.objects.length === spans.length && draft.objects.length === spans.length);
  let paragraph = 0,
    last = 0;
  for (const [i, span] of spans.entries()) {
    while (trace.paragraphs[paragraph]?.end <= span.start) paragraph++;
    const p = trace.paragraphs[paragraph],
      previous = source.objects[i],
      next = draft.objects[i];
    check(
      p &&
        span.start >= p.start &&
        span.end <= p.end &&
        span.id === previous.id &&
        next.id === previous.id &&
        next.kind === previous.kind,
    );
    check(Number.isInteger(next.at) && next.at >= last);
    last = next.at;
    (p.anchors ??= []).push({ ...span, previous, next });
  }
}

function updateBody(files, trace, original, draft) {
  const xml = decode(files[bodyKey]),
    spans = trace.paragraphs;
  const old = groupLines(original, original.word);
  const next = groupLines(draft, original.word);
  check(old.length === spans.length);
  attachAnchors(trace, original.word, draft.word);
  const edits = [],
    numbers = numbering(files, xml);
  let cursor = 0,
    last = -1,
    list;
  function originalList(row) {
    const info = row.origin?.list;
    return info && { id: info.id, paragraph: row.p };
  }
  function inheritList(q, list) {
    // Display depth isn't necessarily ilvl. Word's List Bullet 2 can
    // reference a single-level template entirely through its pStyle.
    // Continue the source paragraph's explicit numbering properties and
    // let that style resolve any properties which were inherited.
    if (!list.values) {
      const values = (list.values = {});
      scan(sourceSlice(xml, spans[list.paragraph]), (node, parents) => {
        if (parents[1]?.name !== 'pPr') return;
        const style = parents.length === 2 && node.name === 'pStyle';
        const num =
          parents.length === 3 && parents[2].name === 'numPr' && ['ilvl', 'numId'].includes(node.name);
        if (style || num)
          values[node.name] = Object.entries(node.attrs).find(
            ([name]) => name.split(':').at(-1) === 'val',
          )?.[1];
      });
    }
    const { pStyle, ilvl, numId } = list.values;
    const direct = (ilvl != null ? val(q, 'ilvl', ilvl) : '') + (numId != null ? val(q, 'numId', numId) : '');
    return {
      pStyle: pStyle ? val(q, 'pStyle', pStyle) : '',
      numPr: direct ? '<' + q + 'numPr>' + direct + '</' + q + 'numPr>' : '',
    };
  }
  function remove(pos) {
    const p = spans[pos],
      raw = sourceSlice(xml, p);
    // Do not discard objects or Word-only structure just because the user
    // removed a paragraph boundary. Text-only paragraphs can be removed.
    check(
      !old[pos].origin.cell &&
        !p.anchors &&
        !/<(?:[^\s<>:]+:)?(?:drawing|pict|object|sectPr|bookmarkStart|bookmarkEnd|commentRangeStart|commentRangeEnd|commentReference|footnoteReference|endnoteReference|fldChar|fldSimple|del|ins|moveFrom|moveTo|sdt|customXml|permStart|permEnd|vanish|webHidden|hyperlink|AlternateContent|oMath|sym)\b/.test(
          raw,
        ),
      'Keep the paragraph containing a Word object, bookmark, section break or table cell. Edit its text instead.',
    );
    edits.push({ start: p.start, end: p.end, value: '' });
  }
  for (const [i, group] of next.entries()) {
    const { p, kind } = group;
    const incoming = p < 0;
    const prior = old[p];
    if (!incoming) while (cursor < p) remove(cursor++);
    // Immediately after the last cell, insert before the following body
    // paragraph so new text doesn't accidentally become part of the table.
    const insertAfter = last >= 0 && !old[last].origin.cell;
    const anchor = incoming ? (insertAfter ? last : cursor) : p;
    const span = spans[anchor];
    check(span);
    const q = (xml.slice(span.start, span.start + 160).match(/^<([^\s<>:]+:)p\b/) || [])[1] || '';
    const changed = incoming || prior.kind !== kind;
    if (!listKind(kind)) list = null;
    else if (!changed) {
      list = originalList(group);
    } else {
      const following = next[i + 1];
      if (next[i - 1]?.kind !== kind) list = following?.kind === kind ? originalList(following) : null;
      if (!/^\d+$/.test(list?.id ?? '')) list = { id: numbers.add(kind), level: 0 };
    }
    const num = changed && list && list.paragraph == null ? numProperties(q, list.id, list.level) : null;
    const props = paragraphChanges(q, prior || { kind: 'p' }, group, num);
    if (changed && list?.paragraph != null) Object.assign(props, inheritList(q, list));
    if (incoming) {
      check(
        !old[anchor].origin.cell,
        'Keep table cell boundaries in place. Insert a paragraph outside the table.',
      );
      const at = insertAfter ? span.end : span.start;
      const value =
        '<' +
        q +
        'p>' +
        properties(q, 'pPr', '', props) +
        group.lines[0].runs.map((r) => newRun(q, r)).join('') +
        '</' +
        q +
        'p>';
      edits.push({ start: at, end: at, value });
    } else {
      check(prior.lines.length === group.lines.length, 'Keep the original Word line breaks in place.');
      const anchors = span.anchors || [];
      if (
        !same(prior.lines, group.lines) ||
        anchors.some(
          (a) =>
            a.previous.at - prior.start !== a.next.at - group.start ||
            a.previous.width !== a.next.width ||
            a.previous.height !== a.next.height,
        )
      ) {
        const value = changeParagraph(xml, span, attachStyles(prior), attachStyles(group), anchors, props);
        edits.push({ start: span.start, end: span.end, value });
      }
      last = p;
      cursor = p + 1;
    }
  }
  while (cursor < old.length) remove(cursor++);
  numbers.finish();
  if (edits.length) files[bodyKey] = encoded(files[bodyKey], patch(xml, edits));
}

function updateNotes(files, trace, original, next) {
  if (same(original, next)) return;
  check(files[notesKey] && same(Object.keys(original).sort(), Object.keys(next).sort()));
  const xml = decode(files[notesKey]),
    edits = [];
  for (const [id, value] of Object.entries(next)) {
    if (original[id] === value) continue;
    const note = trace.notes[id];
    const paragraphs = note?.paragraphs;
    check(paragraphs?.length && typeof value === 'string' && value.length <= 400000);
    const pieces = value.split('\n');
    const oldLines = original[id].split('\n');
    const keepLines = 'Keep the line breaks in this Word footnote. Edit the text inside each line.';
    // Both w:br and paragraph boundaries appear as newlines in the note
    // editor. With a changed line count there is no reliable way to tell
    // which boundary moved. Only accept an unambiguous addition at the
    // end, or removal of complete, text-only trailing paragraphs.
    if (paragraphs.length > 1 && oldLines.length !== pieces.length) {
      const appending = value.startsWith(original[id] + '\n');
      const trimming = oldLines.length === paragraphs.length && original[id].startsWith(value + '\n');
      check(appending || trimming, keepLines);
    }
    if (pieces.length < paragraphs.length) {
      check(
        !/<(?:[^\s<>:]+:)?tbl\b/.test(sourceSlice(xml, note)),
        'Keep the table paragraphs in this footnote. Edit only the text inside each one.',
      );
    }
    let line = 0;
    for (const [i, p] of paragraphs.entries()) {
      const before = p.runs.map((run) => run.fragments.map((f) => f.text).join('')).join('');
      if (line >= pieces.length) {
        // Refuse to remove hidden content, bookmarks, embedded objects,
        // fields or any unfamiliar Word-only structure with a paragraph.
        scan(sourceSlice(xml, p), (node, parents) => {
          const inProps = parents.some((parent) => parent.name === 'pPr' || parent.name === 'rPr');
          const plain = ['p', 'pPr', 'r', 'rPr', 't', 'tab', 'softHyphen', 'noBreakHyphen'].includes(
            node.name,
          );
          check((inProps || plain) && !['sectPr', 'vanish', 'webHidden'].includes(node.name), keepLines);
        });
        edits.push({ start: p.start, end: p.end, value: '' });
      } else {
        const end = i === paragraphs.length - 1 ? pieces.length : line + before.split('\n').length;
        const after = pieces.slice(line, end).join('\n');
        line = end;
        if (before === after) continue;
        edits.push({
          start: p.start,
          end: p.end,
          value: changeParagraph(xml, p, { text: before }, { text: after }, [], {}),
        });
      }
    }
  }
  files[notesKey] = encoded(files[notesKey], patch(xml, edits));
}

function saveWord(data, draft) {
  check(data instanceof Uint8Array && data.length <= 20 * 1024 * 1024);
  check(draft?.word && typeof draft.text === 'string' && draft.text.length <= 400000);
  const trace = {};
  const original = readWord(data, { preserve: true, trace });
  const { word } = draft;
  if (
    original.text === draft.text &&
    same(original.formatting, draft.formatting) &&
    same(original.word.map, word.map) &&
    same(original.word.objects, word.objects) &&
    same(original.word.notes, word.notes)
  )
    return Buffer.from(data);
  const files = archive(data);
  updateBody(files, trace, original, draft);
  updateNotes(files, trace, original.word.notes, word.notes);
  const bytes = Buffer.from(zipSync(files, { level: 6 }));
  // Fail before DraftFiles writes anything if a structural boundary or
  // reference could not be represented faithfully in the output.
  const checkup = readWord(bytes, { preserve: true });
  check(checkup.text === draft.text && same(checkup.word.notes, word.notes));
  check(checkup.word.objects.length === word.objects.length);
  for (const [i, obj] of checkup.word.objects.entries()) {
    const expected = word.objects[i];
    check(obj.kind === expected.kind && obj.id === expected.id && obj.at === expected.at);
    if (obj.kind === 'image')
      check(obj.part === expected.part && obj.width === expected.width && obj.height === expected.height);
  }
  return bytes;
}

module.exports = { saveWord };
