'use strict';

const { unzipSync } = require('fflate');
const { SaxesParser } = require('saxes');
const { ImportError, LIMIT, MAX_CHARS, AGAIN, decode } = require('./import-common.cjs');

const namespaces = new Set([
  'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
  'http://purl.oclc.org/ooxml/wordprocessingml/main',
]);
const ignored = new Set(['del', 'moveFrom', 'rPrChange', 'pPrChange', 'numberingChange']);
const objects = new Set(['drawing', 'pict', 'object', 'txbxContent', 'altChunk']);
const attr = (tag, key = 'val') =>
  Object.values(tag.attributes).find((a) => a.local === key && namespaces.has(a.uri))?.value;
const enabled = (value) => !['0', 'false', 'off', 'no', 'none'].includes(value?.toLowerCase());

// Only these local parts are required. No embedded document, macro, image,
// relationship, stylesheet link or external target is opened.
function parts(data) {
  const limits = new Map([
    ['word/document.xml', 16],
    ['word/styles.xml', 4],
    ['word/numbering.xml', 4],
  ]);
  const seen = new Set();
  const files = unzipSync(data, {
    filter(part) {
      if (!limits.has(part.name)) return false;
      if (seen.has(part.name)) throw Error('Duplicate document part');
      seen.add(part.name);
      const cap = limits.get(part.name) * 1024 * 1024;
      if (part.originalSize > cap || part.size > cap) throw new ImportError(AGAIN);
      return true;
    },
  });
  if (!files['word/document.xml']) throw Error('Missing document');
  return files;
}

// Stream the XML, ignoring revision history and unsupported object subtrees.
// Names are matched by URI, including Strict OOXML and localised producers.
function parse(bytes, { open, close, text, object }) {
  if (!bytes) return;
  const parser = new SaxesParser({ xmlns: true });
  const stack = [];
  let skip = 0;
  parser.on('doctype', () => {
    throw Error('Unexpected XML declaration');
  });
  parser.on('opentag', (tag) => {
    if (stack.length + skip >= 256) throw Error('Excess nesting');
    if (skip) {
      skip++;
      return;
    }
    const name = namespaces.has(tag.uri) ? tag.local : '';
    if (objects.has(name) || tag.local === 'AlternateContent') {
      object?.();
      skip = 1;
      return;
    }
    if (ignored.has(name)) {
      skip = 1;
      return;
    }
    if (name) open(name, tag, stack.at(-1));
    stack.push(name);
  });
  const content = (value) => {
    if (!skip && stack.at(-1) === 't') text?.(value);
  };
  parser.on('text', content);
  parser.on('cdata', content);
  parser.on('closetag', () => {
    if (skip) {
      skip--;
      return;
    }
    const name = stack.pop();
    if (name) close?.(name);
  });
  parser.write(decode(bytes)).close();
}

function namedBlock(id) {
  const key = id
    ?.normalize('NFKC')
    .toLowerCase()
    .replace(/[\s_-]/g, '');
  if (!key) return;
  const heading =
    /^(?:heading|überschrift|titre|título|titolo|encabezado|kop|rubrik|заголовок|标题|見出し)([1-9])$/.exec(
      key,
    );
  if (heading) return { level: Number(heading[1]) - 1 };
  if (key === 'title' || key === 'subtitle') return { level: key === 'title' ? 0 : 1, simplified: true };
  if (/^(?:quote|intensequote|quotations?|blockquote|blocktext|zitat|citation)$/.test(key))
    return { kind: 'quote' };
  if (/^listbullet[1-9]?$/.test(key)) return { kind: 'bullet' };
  if (/^listnumber[1-9]?$/.test(key)) return { kind: 'number' };
}

// Keep OOXML units until rendering. Only explicit formatting and custom
// styles override the editor's theme. Built-in styles supply the semantics.
const typeFields = ['font', 'size', 'color'];
const layoutFields = ['align', 'firstLine', 'line', 'before', 'after'];
function pick(source, fields) {
  let result;
  for (const field of fields) if (source[field] !== undefined) (result ??= {})[field] = source[field];
  return result;
}
function dimension(target, key, raw, min = 0, max = 2880) {
  if (raw === undefined) return;
  if (/^\d+$/.test(raw) && Number(raw) >= min && Number(raw) <= max) target[key] = Number(raw);
  else target.simplified = true;
}

function paragraphProperty(p, name, tag, parent, custom) {
  const value = attr(tag);
  if (name === 'pStyle') p.style = value;
  if (name === 'outlineLvl' && /^\d$/.test(value)) p.level = Number(value);
  if (parent === 'numPr' && name === 'numId') p.list = value;
  if (parent === 'numPr' && name === 'ilvl') p.indent = value;
  if (name === 'pageBreakBefore' && enabled(value)) p.simplified = true;
  if (!custom) return;
  if (name === 'jc') {
    if (['left', 'start'].includes(value)) p.align = undefined;
    else if (['center', 'right', 'both', 'end'].includes(value)) p.align = value === 'end' ? 'right' : value;
    else p.simplified = true;
  }
  if (name === 'ind') {
    dimension(p, 'firstLine', attr(tag, 'firstLine'));
    if (
      [
        'hanging',
        'left',
        'right',
        'start',
        'end',
        'firstLineChars',
        'hangingChars',
        'leftChars',
        'rightChars',
      ].some((key) => Number(attr(tag, key) ?? 0) !== 0)
    )
      p.simplified = true;
  }
  if (name === 'spacing') {
    for (const key of ['before', 'after']) {
      dimension(p, key, attr(tag, key));
      if (attr(tag, key + 'Lines') !== undefined || enabled(attr(tag, key + 'Autospacing') ?? '0'))
        p.simplified = true;
    }
    if ((attr(tag, 'lineRule') ?? 'auto') === 'auto') dimension(p, 'line', attr(tag, 'line'), 120, 720);
    else p.simplified = true;
  }
  if (['pBdr', 'shd', 'tabs'].includes(name)) p.simplified = true;
}
function runProperty(r, name, tag, custom) {
  const value = attr(tag);
  if (name === 'rStyle') r.style = value;
  if (['b', 'i', 'vanish', 'webHidden'].includes(name)) r[name] = enabled(value);
  if (name === 'u') {
    r.u = enabled(value);
    if (r.u && value && !['single', 'true', '1', 'on'].includes(value)) r.simplified = true;
  }
  if (name === 'strike' || name === 'dstrike') {
    if (name === 'strike' || enabled(value)) r.s = enabled(value);
    if (name === 'dstrike' && enabled(value)) r.simplified = true;
  }
  if (['bCs', 'iCs'].includes(name)) r[name[0]] ??= enabled(value);
  if (
    ['caps', 'smallCaps', 'highlight', 'vertAlign', 'outline', 'shadow', 'effect', 'em', 'shd'].includes(
      name,
    ) &&
    enabled(value)
  )
    r.simplified = true;
  if (!custom) return;
  if (name === 'sz' || (name === 'szCs' && r.size === undefined)) dimension(r, 'size', value, 12, 192);
  if (name === 'rFonts') {
    const families = ['ascii', 'hAnsi', 'eastAsia', 'cs'].map((key) => attr(tag, key)).filter(Boolean);
    const font = families[0]?.trim();
    if (font && /^[\p{L}\p{M}\p{N} ._-]{1,64}$/u.test(font)) r.font = font;
    else r.simplified = true;
    if (families.some((f) => f.trim() !== font)) r.simplified = true;
  }
  if (name === 'color') {
    if (value === 'auto') r.color = undefined;
    else if (/^[a-fA-F0-9]{6}$/.test(value)) r.color = value.toUpperCase();
    else r.simplified = true;
  }
  if (['spacing', 'position'].includes(name) && value !== '0') r.simplified = true;
}

// Resolve definitions lazily, since a Word template can contain hundreds of
// unrelated styles. Cache each result and bound even cyclic basedOn chains.
function readStyles(bytes) {
  const styles = new Map(),
    defaults = {},
    defaultIds = {};
  let style,
    inDefaults = false,
    properties;
  parse(bytes, {
    open(name, tag, parent) {
      if (name === 'docDefaults') inDefaults = true;
      if (name === 'style') {
        const id = attr(tag, 'styleId'),
          type = attr(tag, 'type') ?? 'paragraph';
        if (!id || !['paragraph', 'character'].includes(type)) return;
        if (styles.size >= 16384) throw new ImportError(AGAIN);
        style = { id, type, props: {}, custom: enabled(attr(tag, 'customStyle') ?? '0') };
        if (enabled(attr(tag, 'default') ?? '0')) defaultIds[type] = id;
        styles.set(id, style);
      }
      if (name === 'name' && parent === 'style' && style) style.name = attr(tag);
      if (name === 'basedOn' && parent === 'style' && style) style.base = attr(tag);
      if (name === 'rPr' || name === 'pPr')
        properties = inDefaults ? defaults : parent === 'style' ? style?.props : undefined;
      if (!properties) return;
      if (parent === 'rPr') runProperty(properties, name, tag, style?.custom);
      if (parent === 'pPr' || parent === 'numPr')
        paragraphProperty(properties, name, tag, parent, style?.custom);
    },
    close(name) {
      if (name === 'style') style = null;
      if (name === 'docDefaults') inDefaults = false;
      if (name === 'pPr' || name === 'rPr') properties = null;
    },
  });
  function resolve(id, depth = 0) {
    const s = styles.get(id);
    if (!s) return;
    if (s.resolved) return s.resolved;
    if (depth > 64) throw new ImportError(AGAIN);
    const base = resolve(s.base, depth + 1) ?? (s.type === 'paragraph' && namedBlock(s.base));
    const named = s.type === 'paragraph' && (namedBlock(s.name) || namedBlock(s.id));
    s.resolved = { ...base, ...named, ...s.props };
    // Word toggles emphasis in basedOn chains. Direct run properties below
    // are absolute values, including explicit false overrides.
    for (const key of ['b', 'i', 's']) {
      if (base?.[key] && key in s.props) s.resolved[key] = !s.props[key];
    }
    return s.resolved;
  }
  function lookup(id, type) {
    const key = id || defaultIds[type];
    const declared = resolve(key);
    if (declared) return declared;
    if (type === 'paragraph') return namedBlock(key);
    if (/^strong$/i.test(key)) return { b: true };
    if (/^emphasis$/i.test(key)) return { i: true };
  }
  return {
    paragraph: (p) => ({ ...defaults, ...lookup(p.style, 'paragraph'), ...p }),
    character: (r) => lookup(r.style, 'character'),
  };
}

// A paragraph references a numbering instance, which in turn references an
// abstract list. A particular instance can override any level of that list.
function readNumbering(bytes) {
  const abstracts = new Map(),
    instances = new Map();
  let current, level;
  parse(bytes, {
    open(name, tag) {
      if (name === 'abstractNum' || name === 'num') {
        const abstract = name === 'abstractNum',
          index = abstract ? abstracts : instances;
        if (index.size >= 65536) throw new ImportError(AGAIN);
        current = { levels: new Map() };
        index.set(attr(tag, abstract ? 'abstractNumId' : 'numId'), current);
      }
      if (!current) return;
      if (name === 'abstractNumId') current.base = attr(tag);
      if (name === 'lvl' || name === 'lvlOverride') {
        const key = attr(tag, 'ilvl') || '0';
        if (current.levels.size > 16) throw new ImportError(AGAIN);
        level = current.levels.get(key) || {};
        current.levels.set(key, level);
      }
      if (!level) return;
      if (name === 'numFmt') level.format = attr(tag);
      if (name === 'pStyle') level.style = attr(tag);
      if (name === 'start' || name === 'startOverride') level.start = attr(tag);
    },
    close(name) {
      if (name === 'num' || name === 'abstractNum') current = null;
      if (name === 'lvl' || name === 'lvlOverride') level = null;
    },
  });
  return (p) => {
    const list = instances.get(p.list);
    const levels = abstracts.get(list?.base)?.levels;
    const index =
      p.indent ?? (p.style && levels && [...levels].find(([, v]) => v.style === p.style)?.[0]) ?? '0';
    const { format, start } = { ...levels?.get(index), ...list?.levels.get(index) };
    const kind =
      format === 'none' ? undefined : format === 'bullet' ? 'bullet' : !format && p.kind ? p.kind : 'number';
    return {
      kind,
      simplified:
        index !== '0' || !['bullet', 'decimal', 'none'].includes(format) || (start && start !== '1'),
    };
  };
}

function readWord(data) {
  const files = parts(data);
  const styles = readStyles(files['word/styles.xml']);
  const listFor = readNumbering(files['word/numbering.xml']);
  const blocks = [],
    marks = [],
    last = {};
  const numberedLists = new Set();
  let text = '',
    simplified = false,
    body = false,
    paragraph,
    run,
    first = true,
    previousList;
  function startLine(kind, layout) {
    if (!first) {
      if (text.length >= MAX_CHARS) throw new ImportError(LIMIT);
      text += '\n';
    }
    first = false;
    if (layout) blocks.push({ start: text.length, kind: kind || 'p', layout });
    else if (kind) blocks.push({ start: text.length, kind });
  }
  function begin() {
    if (paragraph.started) return;
    const p = styles.paragraph(paragraph);
    if (p.simplified) simplified = true;
    if (p.level != null && p.level < 9) {
      if (p.level > 5 || (p.list && p.list !== '0')) simplified = true;
      p.kind = 'h' + Math.min(p.level + 1, 6);
      // The heading itself already supplies the weight. Preserve additional
      // emphasis from runs, without adding bold markers to every heading.
      p.b = false;
    } else if (p.list === '0') {
      if (p.kind === 'bullet' || p.kind === 'number') p.kind = undefined;
    } else if (p.list) {
      const list = listFor(p);
      if (list.simplified) simplified = true;
      if (list.kind === 'number') {
        // The editor restarts at one after a paragraph and groups adjacent
        // numbered lines. Word may instead resume or start a separate list.
        if (previousList !== p.list && (previousList || numberedLists.has(p.list))) simplified = true;
        numberedLists.add(p.list);
      }
      p.kind = list.kind;
    }
    previousList = p.kind === 'number' ? p.list : undefined;
    paragraph = { ...p, started: true };
    startLine(p.kind, pick(p, layoutFields));
  }
  function append(value) {
    if (!body || !paragraph || !run || !value) return;
    begin();
    const r = { ...paragraph, ...styles.character(run), ...run };
    if (r.vanish || r.webHidden) return;
    if (r.simplified) simplified = true;
    const type = pick(r, typeFields);
    const pieces = value.replace(/\r\n?/g, '\n').split('\n');
    for (let i = 0; i < pieces.length; i++) {
      if (i) {
        const { kind } = paragraph;
        if (kind && kind !== 'quote') simplified = true;
        startLine(kind === 'quote' ? kind : undefined, pick(paragraph, ['align', 'line']));
      }
      const str = pieces[i];
      if (!str) continue;
      const start = text.length,
        end = start + str.length;
      if (end > MAX_CHARS) throw new ImportError(LIMIT);
      text += str;
      for (const kind of ['bold', 'italic', 'underline', 'strike']) {
        if (!r[kind[0]]) continue;
        if (last[kind]?.end === start) last[kind].end = end;
        else {
          last[kind] = { start, end, kind };
          marks.push(last[kind]);
        }
      }
      if (type) {
        const previous = last.type;
        if (previous?.end === start && typeFields.every((key) => previous.type[key] === type[key]))
          previous.end = end;
        else {
          last.type = { start, end, kind: 'type', type };
          marks.push(last.type);
        }
      }
    }
  }
  parse(files['word/document.xml'], {
    object() {
      simplified = true;
    },
    open(name, tag, parent) {
      if (name === 'body') body = true;
      if (!body) return;
      if (
        [
          'tbl',
          'hyperlink',
          'footnoteReference',
          'endnoteReference',
          'headerReference',
          'footerReference',
          'commentReference',
          'sym',
        ].includes(name)
      )
        simplified = true;
      if (name === 'p') {
        if (paragraph) throw Error('Invalid nested paragraph');
        paragraph = {};
      }
      if (!paragraph) return;
      if (parent === 'pPr' || parent === 'numPr') paragraphProperty(paragraph, name, tag, parent, true);
      if (name === 'r') run = {};
      if (!run) return;
      if (parent === 'rPr') runProperty(run, name, tag, true);
      if (parent !== 'r') return;
      if (name === 'br' || name === 'cr') {
        if (['page', 'column'].includes(attr(tag, 'type'))) simplified = true;
        append('\n');
      }
      if (name === 'tab') append('\t');
      if (name === 'noBreakHyphen') append('‑');
      if (name === 'softHyphen') append('\u00ad');
    },
    close(name) {
      if (name === 'r') run = null;
      if (name === 'p' && paragraph) {
        begin();
        paragraph = null;
      }
      if (name === 'body') body = false;
    },
    text: append,
  });
  if (!text.trim()) throw new ImportError('No readable writing found. Choose a document with text.');
  const result = { text };
  if (blocks.length || marks.length) result.formatting = { blocks, marks };
  if (simplified) result.simplified = true;
  return result;
}

module.exports = { readWord };
