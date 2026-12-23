'use strict';

const MarkdownIt = require('markdown-it');
const { ImportError, LIMIT, MAX_CHARS, AGAIN } = require('./import-common.cjs');
const { validate } = require('../ui/format-state.js');

// Consume tokens only. Never render HTML, resolve URLs or load resources.
// Keep link targets, image descriptions and reference definitions in the prose.
const nesting = 48;
const parser = new MarkdownIt({ html: true, maxNesting: nesting }).disable([
  'link',
  'image',
  'autolink',
  'reference',
]);
const styles = {
  b: 'bold',
  strong: 'bold',
  em: 'italic',
  i: 'italic',
  u: 'underline',
  ins: 'underline',
  s: 'strike',
  del: 'strike',
  strike: 'strike',
};

// Tern's Markdown exporter uses fixed tags where Markdown emphasis delimiters
// would collide. Unpaired, escaped and attributed tags stay literal.
function emphasisPairs(tokens) {
  const stack = [],
    pairs = new Map();
  for (const token of tokens) {
    if (token.type !== 'html_inline') continue;
    const match = /^<(\/?)(b|strong|em|i|u|ins|s|del|strike)>$/i.exec(token.content);
    if (!match) continue;
    const tag = match[2].toLowerCase();
    if (!match[1]) stack.push({ tag, token });
    else if (stack.at(-1)?.tag === tag) {
      pairs.set(stack.pop().token, { name: styles[tag], step: 1 });
      pairs.set(token, { name: styles[tag], step: -1 });
    }
  }
  return pairs;
}

function readMarkdown(source) {
  if (source.length > MAX_CHARS * 4) throw new ImportError(LIMIT);
  if (source.includes('\x00'))
    throw new ImportError('Save this document as UTF-8 text or paste its contents.');
  source = source.replace(/\r\n?/g, '\n').replace(/[\x01-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '');
  const rows = source.split('\n');
  if (rows.at(-1) === '') rows.pop();
  const tokens = parser.parse(source, {});
  const blocks = [],
    marks = [],
    parts = [],
    lists = [];
  let length = 0,
    quoteDepth = 0,
    previousEnd,
    simplified = false;

  function append(text) {
    length += text.length;
    if (length > MAX_CHARS) throw new ImportError(LIMIT);
    parts.push(text);
  }
  function block(kind, [begin, end]) {
    // One blank separator in Markdown corresponds to one paragraph break
    // in Write. Preserve extra empty lines, including leading blank lines.
    append('\n'.repeat(previousEnd === undefined ? begin : Math.max(1, begin - previousEnd)));
    previousEnd = end;
    if (kind) blocks.push({ start: length, kind });
  }

  function inline(paragraph, kind) {
    const tokens = paragraph.children;
    const pairs = emphasisPairs(tokens);
    const rawLines = paragraph.content.split('\n');
    let row = 0;
    const depth = { bold: 0, italic: 0, underline: 0, strike: 0 };
    const last = {};
    let wordEnd = length;
    for (const token of tokens) {
      const pair = pairs.get(token);
      if (pair) {
        depth[pair.name] += pair.step;
        continue;
      }
      const style = styles[token.tag];
      if (style && token.nesting) {
        depth[style] += token.nesting;
        continue;
      }
      if (token.type === 'softbreak' || token.type === 'hardbreak') {
        const previous = rawLines[row++];
        if (kind === 'number' || kind === 'bullet') {
          // A wrapped list item is still one item.
          if (token.type === 'softbreak') {
            append(' ');
            continue;
          }
          simplified = true;
        }
        // Two spaces before a hard break are syntax. Any additional
        // spaces and the following line's indentation belong to the author.
        if (previous.endsWith('  ')) append(previous.slice(previous.trimEnd().length, -2));
        append('\n');
        wordEnd = length;
        if (kind === 'quote') blocks.push({ start: length, kind });
        if (kind === 'quote' || !kind) append(rawLines[row].match(/^[ \t]*/)[0]);
        continue;
      }
      let value = token.content.replace(/\r\n?/g, '\n');
      if (!value) continue;
      if (token.type === 'code_inline') value = token.markup + value + token.markup;
      if (token.type !== 'text' || /\]\s*[(\[]|\]:\s*\S|<(?:https?:|mailto:)/i.test(value)) simplified = true;
      const start = length;
      append(value);
      for (const name of Object.keys(depth)) {
        if (!depth[name]) continue;
        // Reunite a style split around nested emphasis. The exporter moves
        // spaces outside each pair of Markdown delimiters.
        if (last[name] && last[name].end >= wordEnd) last[name].end = length;
        else {
          const mark = { start, end: length, kind: name };
          marks.push(mark);
          last[name] = mark;
        }
      }
      if (/\S/u.test(value)) wordEnd = length;
    }
  }

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i],
      next = tokens[i + 1];
    if (token.level >= nesting - 1) throw new ImportError(AGAIN);
    const list = lists.at(-1);
    switch (token.type) {
      case 'blockquote_open':
        if (quoteDepth++ || list) simplified = true;
        if (next.type === 'blockquote_close') block('quote', token.map);
        break;
      case 'blockquote_close':
        quoteDepth--;
        break;
      case 'bullet_list_open':
      case 'ordered_list_open': {
        const kind = token.tag === 'ol' ? 'number' : 'bullet';
        if (quoteDepth || list || token.attrGet('start')) simplified = true;
        lists.push({ kind });
        break;
      }
      case 'bullet_list_close':
      case 'ordered_list_close':
        lists.pop();
        break;
      case 'list_item_open':
        list.first = true;
        if (next.type === 'list_item_close') block(list.kind, token.map);
        break;
      case 'heading_open':
      case 'paragraph_open': {
        let kind = quoteDepth ? 'quote' : null;
        if (list) {
          if (list.first) kind = list.kind;
          else simplified = true;
          list.first = false;
        }
        if (token.type === 'heading_open') {
          if (kind) simplified = true;
          kind = token.tag;
        }
        block(kind, token.map);
        // The Markdown parser strips whitespace around each paragraph.
        // Preserve manuscript indentation and trailing spaces outside markup.
        const first = rows[token.map[0]],
          final = rows[token.map[1] - 1];
        if (!kind && !list) append(first.match(/^[ \t]*/)[0]);
        else if (next.content) {
          const prefix = first.match(/^[ \t]*(?:#{1,6}|>|[+*-]|\d{1,9}[.)])[ \t]([ \t]*)/);
          if (prefix) append(prefix[1]);
        }
        inline(next, kind);
        if (next.content) append(final.slice(final.trimEnd().length));
        break;
      }
      case 'html_block': {
        // Tern places a separator between independent runs of the same
        // list type so a Markdown renderer restarts their numbering.
        const prev = tokens[i - 1];
        if (
          token.content.trim() === '<!-- -->' &&
          prev?.type.endsWith('_list_close') &&
          next?.type === prev.type.replace('_close', '_open')
        ) {
          previousEnd++;
          break;
        }
      }
      // Preserve unsupported blocks verbatim, including fence delimiters.
      case 'hr':
      case 'fence':
      case 'code_block':
      case 'table_open':
        simplified = true;
        block(null, token.map);
        append(rows.slice(...token.map).join('\n'));
        if (token.type === 'table_open') while (i < tokens.length && tokens[i].type !== 'table_close') i++;
        break;
    }
  }
  if (previousEnd !== undefined && rows.length > previousEnd) append('\n'.repeat(rows.length - previousEnd));
  // With no styles, Tern saves .md verbatim. Keep the source spacing
  // and any literal syntax, including code, when that path applies.
  const text = marks.length || blocks.length ? parts.join('') : source;
  if (text.length > MAX_CHARS) throw new ImportError(LIMIT);
  if (!text.trim()) throw new ImportError('No readable writing found. Choose a document with text.');
  const result = { text };
  if (marks.length || blocks.length) {
    result.formatting = { blocks, marks };
    validate(text, result.formatting);
  }
  if (simplified) result.simplified = true;
  return result;
}

module.exports = { readMarkdown };
