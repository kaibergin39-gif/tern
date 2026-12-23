'use strict';

const { unzipSync } = require('fflate');
const { SaxesParser } = require('saxes');
const { decode, ImportError, AGAIN } = require('./import-common.cjs');

const relationshipURIs = new Set([
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
  'http://purl.oclc.org/ooxml/officeDocument/relationships',
]);

// Collect locations only when saving. Hidden runs and fields are left in the
// source, without exposing their text in the editable manuscript.
function capture(paragraphs) {
  let paragraph, run, fragment;
  return {
    open(name, start) {
      if (name === 'p') {
        paragraph = { start, runs: [] };
        paragraphs.push(paragraph);
      }
      if (name === 'r' && paragraph) {
        run = { start, fragments: [] };
        paragraph.runs.push(run);
      }
      if (run && ['t', 'br', 'cr', 'noBreakHyphen', 'softHyphen', 'tab'].includes(name))
        fragment = { start, text: '' };
    },
    append(value) {
      if (fragment) fragment.text += value;
    },
    close(name, end) {
      if (fragment && ['t', 'br', 'cr', 'noBreakHyphen', 'softHyphen', 'tab'].includes(name)) {
        if (fragment.text && run) run.fragments.push({ ...fragment, end });
        fragment = null;
      }
      if (name === 'r' && run) {
        run.end = end;
        run = null;
      }
      if (name === 'p' && paragraph) {
        paragraph.end = end;
        paragraph = null;
      }
    },
  };
}

function localPart(part) {
  return (
    typeof part === 'string' &&
    part.length <= 256 &&
    /^word\/media\/[\p{L}\p{M}\p{N}_. -]+\.(?:png|jpe?g|gif|webp)$/iu.test(part)
  );
}

function relationships(bytes) {
  const links = new Map();
  if (!bytes) return links;
  const parser = new SaxesParser({ xmlns: true });
  parser.on('doctype', () => {
    throw Error('Unexpected XML declaration');
  });
  parser.on('opentag', (tag) => {
    if (
      tag.local !== 'Relationship' ||
      tag.uri !== 'http://schemas.openxmlformats.org/package/2006/relationships'
    )
      return;
    const { Type, Target, TargetMode, Id } = tag.attributes;
    if (TargetMode && TargetMode.value !== 'Internal') return;
    if (!Type?.value.endsWith('/image') || !relationshipURIs.has(Type.value.slice(0, -6))) return;
    if (!Target || !Id || Id.value.length > 256 || Target.value.length > 768) return;
    const src = Target.value;
    let part = src.startsWith('/') ? src.slice(1) : 'word/' + src;
    try {
      part = decodeURIComponent(part);
    } catch {
      return;
    }
    if (localPart(part)) links.set(Id.value, part);
    // Keep an anchor for embedded formats that cannot be safely previewed.
    // Never send their names or bytes to the renderer.
    else if (/^word\/media\/[\p{L}\p{M}\p{N}_. -]+\.(?:svg|tiff?|bmp|wmf|emf|eps|pict|heic)$/iu.test(part))
      links.set(Id.value, '');
  });
  let depth = 0;
  parser.on('opentagstart', () => {
    if (++depth > 256) throw Error('Excess nesting');
  });
  parser.on('closetag', () => {
    depth--;
  });
  parser.write(decode(bytes)).close();
  return links;
}

const MiB = 1024 * 1024;
function media(data, parts) {
  if (!parts.size) return {};
  let total = 0;
  const seen = new Set();
  return unzipSync(data, {
    filter(entry) {
      if (!parts.has(entry.name)) return false;
      if (seen.has(entry.name)) throw Error('Duplicate image part');
      seen.add(entry.name);
      const amount = Math.max(entry.size, entry.originalSize);
      if (amount > 12 * MiB || total + amount > 32 * MiB) return false;
      total += amount;
      return true;
    },
  });
}

// Only expose local, size-limited bitmap payloads. Match the bytes, not
// merely the file name. Never pass an SVG, linked URL, or OLE object through.
function bitmap(bytes) {
  if (!bytes || bytes.length < 24 || bytes.length > 12 * MiB) return;
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let width, height, type;
  if (b.toString('hex', 0, 8) === '89504e470d0a1a0a' && b.toString('latin1', 12, 16) === 'IHDR') {
    type = 'png';
    width = b.readUInt32BE(16);
    height = b.readUInt32BE(20);
  } else if (['GIF87a', 'GIF89a'].includes(b.toString('latin1', 0, 6))) {
    type = 'gif';
    width = b.readUInt16LE(6);
    height = b.readUInt16LE(8);
  } else if (
    b.toString('latin1', 0, 4) === 'RIFF' &&
    b.toString('latin1', 8, 12) === 'WEBP' &&
    b.length >= 30
  ) {
    type = 'webp';
    switch (b.toString('latin1', 12, 16)) {
      case 'VP8X':
        width = 1 + b.readUIntLE(24, 3);
        height = 1 + b.readUIntLE(27, 3);
        break;
      case 'VP8L':
        width = 1 + (b.readUInt16LE(21) & 16383);
        height = 1 + ((b.readUInt32LE(21) >>> 14) & 16383);
        break;
      case 'VP8 ':
        width = b.readUInt16LE(26) & 16383;
        height = b.readUInt16LE(28) & 16383;
        break;
    }
  } else if (b.readUInt16BE(0) === 0xffd8) {
    type = 'jpeg';
    for (let i = 2; i + 9 <= b.length && b[i] === 255; ) {
      const code = b[i + 1];
      if (code === 255) {
        i++;
        continue;
      }
      if (code === 0xda || code === 0xd9) break;
      const length = b.readUInt16BE(i + 2);
      if (length < 2 || i + 2 + length > b.length) return;
      if (code >= 0xc0 && code <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(code) && length >= 7) {
        width = b.readUInt16BE(i + 7);
        height = b.readUInt16BE(i + 5);
        break;
      }
      i += length + 2;
    }
  }
  if (!width || !height || width > 8192 || height > 8192 || width * height > 20000000) return;
  return { type, width, height };
}
function readImages(data, parts) {
  const wanted = new Set(parts.filter(localPart));
  if (wanted.size > 1024) throw new ImportError(AGAIN);
  const bytes = media(data, wanted);
  const urls = {};
  let used = 0;
  for (const part of wanted) {
    const info = bitmap(bytes[part]);
    if (!info) continue;
    const prefix = 'data:image/' + info.type + ';base64,';
    const size = prefix.length + 4 * Math.ceil(bytes[part].length / 3);
    if (used + size > 30 * MiB) continue;
    used += size;
    urls[part] = prefix + Buffer.from(bytes[part]).toString('base64');
  }
  return urls;
}

function readImage(data, part) {
  return localPart(part) ? (readImages(data, [part])[part] ?? null) : null;
}

function numbered(value, format) {
  if (format === 'lowerLetter' || format === 'upperLetter') {
    let n = value,
      label = '';
    while (n > 0) {
      n--;
      label = String.fromCharCode(65 + (n % 26)) + label;
      n = Math.floor(n / 26);
    }
    return format === 'lowerLetter' ? label.toLowerCase() : label;
  }
  if ((format === 'lowerRoman' || format === 'upperRoman') && value > 0 && value <= 3999) {
    let label = '',
      n = value;
    for (const [unit, glyph] of [
      [1000, 'M'],
      [900, 'CM'],
      [500, 'D'],
      [400, 'CD'],
      [100, 'C'],
      [90, 'XC'],
      [50, 'L'],
      [40, 'XL'],
      [10, 'X'],
      [9, 'IX'],
      [5, 'V'],
      [4, 'IV'],
      [1, 'I'],
    ]) {
      while (n >= unit) {
        label += glyph;
        n -= unit;
      }
    }
    return format === 'lowerRoman' ? label.toLowerCase() : label;
  }
  return format === 'decimalZero' ? String(value).padStart(2, '0') : String(value);
}

function structure(data, files, footnotes, trace) {
  const links = relationships(files['word/_rels/document.xml.rels']);
  const rows = [],
    objects = [],
    notes = {},
    tables = [],
    counters = new Map(),
    labels = new Map();
  let p = -1,
    tableIndex = 0,
    images = 0,
    ref,
    named = 0;
  const add = (object) => {
    if (objects.length >= 1024) throw new ImportError(AGAIN);
    objects.push(object);
  };
  const doc = {
    simplified: false,
    open(name, value, parent) {
      if (name === 'p') p++;
      if (name === 'tbl' && tableIndex >= 50000) throw new ImportError(AGAIN);
      if (name === 'tbl')
        tables.push({
          table: tableIndex++,
          row: -1,
          col: 0,
          columns: 0,
          grid: 0,
          cells: [],
          vertical: new Map(),
        });
      const t = tables.at(-1);
      if (!t) return;
      if (name === 'tr') {
        if (++t.row > 50000) throw new ImportError(AGAIN);
        t.col = 0;
      }
      if (name === 'gridCol' && parent === 'tblGrid') t.columns = ++t.grid;
      if (name === 'gridBefore' && parent === 'trPr' && /^\d{1,2}$/.test(value)) t.col = Number(value);
      if (name === 'tc') {
        if (t.row < 0 || t.cell) throw Error('Invalid table cell');
        t.cell = { table: t.table, row: t.row, col: t.col, span: 1, columns: 1 };
        t.cells.push(t.cell);
      }
      if (name === 'gridSpan' && parent === 'tcPr' && t.cell && /^\d{1,3}$/.test(value))
        t.cell.span = Math.max(1, Number(value));
      if (name === 'vMerge' && parent === 'tcPr' && t.cell) {
        const c = t.cell,
          first = t.vertical.get(c.col);
        if (value === 'restart') t.vertical.set(c.col, c);
        else if (first && first.row + (first.rowSpan || 1) === c.row) {
          first.rowSpan = (first.rowSpan || 1) + 1;
          c.rowSpan = 0;
        }
      }
    },
    close(name, end) {
      if (name === 'footnoteReference' && ref) {
        ref.end = end;
        ref = null;
      }
      const t = tables.at(-1);
      if (!t) return;
      if (name === 'tc' && t.cell) {
        t.col += t.cell.span;
        t.columns = Math.max(t.columns, t.col);
        if (t.columns > 100) throw new ImportError(AGAIN);
        t.cell = null;
      }
      if (name === 'tbl') {
        if (t.columns > 100) throw new ImportError(AGAIN);
        for (const cell of t.cells) cell.columns = t.columns;
        tables.pop();
      }
    },
    line(list) {
      if (rows.length >= 50000) throw new ImportError(AGAIN);
      const cell = tables.at(-1)?.cell;
      rows.push({ p, ...(cell && { cell }), ...(list && { list }) });
      if (!list) named = 0;
    },
    namedList(kind, style) {
      const level = Math.min(8, Math.max(0, Number(style?.match(/\d$/)?.[0] || 1) - 1));
      return { id: '0', level, label: kind === 'bullet' ? '•' : ++named + '.' };
    },
    list(key, { index, kind, levelAt, style }) {
      const id = /^\d{1,10}$/.test(key) ? key : '0';
      const level = /^[0-8]$/.test(index) ? Number(index) : 0;
      const counts = counters.get(id) || [];
      counters.set(id, counts);
      const def = levelAt(level);
      const first = (val) => (/^\d{1,6}$/.test(val.start) ? Number(val.start) : 1);
      counts[level] = (counts[level] ?? first(def) - 1) + 1;
      for (let n = level + 1; n < counts.length; n++) {
        const restart = levelAt(n).restart;
        if (restart !== '0' && (!restart || Number(restart) - 1 === level)) counts[n] = undefined;
      }
      // Microsoft Word also ships separate single-level definitions for
      // List Bullet 2/3 and List Number 2/3, each with a deeper left indent.
      const namedLevel = Number(style?.match(/^List(?:Number|Bullet)\s*([2-9])$/i)?.[1] || 1) - 1;
      const depth = level || namedLevel;
      const label =
        kind === 'bullet'
          ? ['•', '◦', '▪'][depth % 3]
          : (def.template || '%' + (level + 1) + '.').replace(/%([1-9])/g, (_, n) => {
              const i = Number(n) - 1,
                props = levelAt(i);
              return numbered(counts[i] ?? first(props), props.format);
            });
      return { id, level: depth, label: label.slice(0, 64) || '•' };
    },
    reference(id, start, at) {
      if (!/^\d{1,10}$/.test(id) || !Object.hasOwn(footnotes, id)) {
        doc.simplified = true;
        return;
      }
      if (!labels.has(id)) labels.set(id, String(labels.size + 1));
      notes[id] = footnotes[id];
      add({ kind: 'footnote', id, label: labels.get(id), at });
      if (trace) {
        ref = { id, start };
        trace.refs.push(ref);
      }
    },
    graphic(tag, start, at) {
      let part,
        width,
        height,
        masked = false,
        alt = '';
      return {
        visit(child) {
          const attrs = child.attributes;
          // Word may store the entire uncropped bitmap. Inspect every child
          // (including VML fallbacks) before exposing any part or alt text.
          // An absent or explicit zero crop is the only safe rectangle.
          if (!masked) {
            const edges =
              child.local === 'srcRect' || child.local === 'fillRect'
                ? ['l', 'r', 't', 'b']
                : child.local === 'imagedata'
                  ? ['cropleft', 'cropright', 'croptop', 'cropbottom']
                  : [];
            masked =
              edges.some((key) => attrs[key] && !/^[+-]?0+(?:\.0+)?[%f]?$/i.test(attrs[key].value.trim())) ||
              (attrs.hidden && !/^(?:0|false|off|no)$/i.test(attrs.hidden.value.trim())) ||
              /(?:^|;)\s*(?:visibility\s*:\s*hidden|display\s*:\s*none)/i.test(attrs.style?.value || '');
          }
          if (child.local === 'extent' && !width) {
            const px = (emu) => Math.min(4096, Math.max(1, Math.round(Number(emu) / 9525)));
            width = px(attrs.cx?.value);
            height = px(attrs.cy?.value);
          }
          if (child.local === 'docPr' || child.local === 'cNvPr')
            alt ||= (attrs.descr?.value || attrs.title?.value || attrs.name?.value || '').slice(0, 512);
          if (!part && (child.local === 'blip' || child.local === 'imagedata')) {
            const key = Object.values(attrs).find(
              (a) => relationshipURIs.has(a.uri) && ['embed', 'id'].includes(a.local),
            )?.value;
            part = links.get(key);
          }
        },
        close(end) {
          if (part === undefined) {
            doc.simplified = true;
            return;
          }
          const id = 'image-' + ++images;
          add({
            kind: 'image',
            id,
            part: masked ? '' : part,
            width,
            height,
            alt: masked ? '' : alt,
            at,
            ...(masked || !width || !height ? { fixed: true } : {}),
          });
          trace?.images.push({ id, start, end });
        },
      };
    },
    finish() {
      const requested = new Set(objects.filter((o) => o.kind === 'image' && o.part).map((o) => o.part));
      const mediaFiles = media(data, requested);
      const sizes = new Map([...requested].map((part) => [part, bitmap(mediaFiles[part])]));
      for (const o of objects) {
        if (o.kind !== 'image') continue;
        const info = sizes.get(o.part);
        if (!info) {
          doc.simplified = true;
          o.part = '';
        }
        o.width ||= Math.min(4096, info?.width || 320);
        o.height ||= Math.min(4096, info?.height || 120);
      }
      return { map: rows.map((_, i) => i), rows, objects, notes };
    },
  };
  return doc;
}

module.exports = { structure, readImage, readImages, capture };
