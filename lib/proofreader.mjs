import { parentPort } from 'node:worker_threads';
import { LocalLinter, Dialect, SuggestionKind } from 'harper.js';
import { binaryInlined } from 'harper.js/binaryInlined';

// Harper loads its inlined WASM via fetch. Restrict this worker to the exact
// bundled data URL and decode the bytes locally without the network stack.
const prefix = 'data:application/wasm;base64,';
globalThis.fetch = async (url) => {
  if (url !== binaryInlined.url || !url.startsWith(prefix)) throw Error('Offline resources only.');
  return new Response(Buffer.from(url.slice(prefix.length), 'base64'), {
    headers: { 'Content-Type': 'application/wasm' },
  });
};

const linter = new LocalLinter({ binary: binaryInlined, dialect: Dialect.British });
const limit = 100;
const spelling = new Set(['Spelling', 'Typo', 'Capitalization', 'BoundaryError']);
const grammar = new Set(['Agreement', 'Grammar', 'Repetition', 'WordOrder']);

function categoryFor(kind, original, message) {
  if (spelling.has(kind)) return 'Spelling';
  if (grammar.has(kind) || (kind === 'Miscellaneous' && /indefinite article/i.test(message)))
    return 'Grammar';
  if (kind === 'Punctuation' || (kind === 'Formatting' && /^ +$/.test(original))) return 'Punctuation';
  // Creative choices such as sentence length and Oxford commas stay with the writer.
}

// Harper’s JavaScript spans and textarea selections both use UTF-16 offsets.
// Verify every span against the unmasked source before offering an edit.
function readIssue(lint, passage, base) {
  const span = lint.span();
  const { start, end } = span;
  span.free();
  if (start == null || end == null || start > end || end - start > 100) return;
  const original = passage.slice(start, end);
  if (original !== lint.get_problem_text() || /[\x00-\x1f]/u.test(original)) return;
  if (/^ +$/.test(original) && (!start || /[\r\n]/.test(passage[start - 1]))) return;
  const message = lint.message().replace(/`([^`]+)`/g, '“$1”');
  const category = categoryFor(lint.lint_kind(), original, message);
  if (!category) return;
  const choices = lint.suggestions();
  const replacements = new Set();
  try {
    for (const suggestion of choices) {
      let value = suggestion.get_replacement_text();
      if (suggestion.kind() === SuggestionKind.InsertAfter) value = original + value;
      if (value !== original && value.length <= 100 && !/[\x00-\x1f]/u.test(value)) replacements.add(value);
      if (replacements.size === 3) break;
    }
  } finally {
    for (const suggestion of choices) suggestion.free();
  }
  if (!replacements.size) return;
  return {
    start: base + start,
    end: base + end,
    original,
    replacements: [...replacements],
    message,
    category,
  };
}

// Handle specific gaps in the English rules without requesting a rewrite.
function supplemental(passage, base) {
  const issues = [];
  for (const m of passage.matchAll(/\b(?:he|she|it)[ \t]+(don['’]?t)\b/gi)) {
    const original = m[1];
    const end = base + m.index + m[0].length;
    const value = original.includes('’') ? 'doesn’t' : "doesn't";
    issues.push({
      start: end - original.length,
      end,
      original,
      replacements: [original === original.toUpperCase() ? value.toUpperCase() : value],
      message: 'Use the singular verb with this pronoun.',
      category: 'Grammar',
    });
  }
  for (const m of passage.matchAll(/(?<=[a-z]{3})[.!?](?=[A-Z][a-z])/g)) {
    const start = base + m.index;
    issues.push({
      start,
      end: start + 1,
      original: m[0],
      replacements: [m[0] + ' '],
      message: 'Add a space between sentences.',
      category: 'Punctuation',
    });
  }
  return issues;
}

function chunkEnd(text, start) {
  const max = start + 8192;
  if (max >= text.length) return text.length;
  const chunk = text.slice(start, max);
  for (const sep of ['\n', '. ', ' ']) {
    const stop = chunk.lastIndexOf(sep);
    if (stop >= 4096) return start + stop + sep.length;
  }
  return /[\uD800-\uDBFF]/.test(text[max - 1]) ? max - 1 : max;
}

async function check(text, dialect) {
  await linter.setDialect(Dialect[dialect]);
  const issues = [];
  // Large unbroken tokens (IDs, encoded blobs) can overwhelm fuzzy spelling.
  // Mask them at equal UTF-16 width, and reject any result over masked text.
  const source = text.replace(/\S{40,}/gu, (token) => ' '.repeat(token.length));
  for (let base = 0, end; base < source.length; base = end) {
    end = chunkEnd(source, base);
    const part = source.slice(base, end);
    if (!part.trim()) continue;
    const passage = text.slice(base, end);
    const candidates = supplemental(part, base);
    const lints = await linter.lint(part, { language: 'plaintext' });
    try {
      for (const lint of lints) {
        const issue = readIssue(lint, passage, base);
        if (issue) candidates.push(issue);
      }
    } finally {
      for (const lint of lints) lint.free();
    }
    candidates.sort((a, b) => a.start - b.start);
    for (const issue of candidates) {
      const previous = issues.at(-1);
      if (previous && (previous.end > issue.start || previous.start === issue.start)) continue;
      if (issues.length === limit) return { issues, truncated: true };
      issues.push(issue);
    }
  }
  return { issues, truncated: false };
}

parentPort.on('message', async ({ text, dialect }) => {
  try {
    parentPort.postMessage(await check(text, dialect));
  } catch {
    // Let the host retire this worker. Keep traces and draft text out of IPC.
    parentPort.postMessage(null);
  }
});
