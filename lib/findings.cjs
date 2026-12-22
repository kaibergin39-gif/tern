'use strict';
// The renderer and the offline exercise share this compiler. Only the rule
// sentences belong to the Markdown; labels, quotes and counts stay local.
const sections = {
  style: 'Style',
  tone: 'Tone of voice',
  punctuation: 'Punctuation',
  structure: 'Structure',
  dialogue: 'Dialogue',
  editing: 'Editing',
};
const bytes = (text) => new TextEncoder().encode(text).length;
const normalize = (text) =>
  text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
const measure = (lines) => lines.reduce((n, x) => n + bytes(x), 0);
function markdown(key, items) {
  const rules = items.filter((x) => x.include);
  return rules.length
    ? '# ' + sections[key] + '\n\n' + rules.map((x) => '- ' + x.rule.trim()).join('\n') + '\n'
    : '';
}
function similar(a, b) {
  if (a === b) return true;
  const left = new Set(a.split(' ').filter((x) => x.length > 3)),
    right = new Set(b.split(' ').filter((x) => x.length > 3));
  if (Math.min(left.size, right.size) < 4) return false;
  const common = [...left].filter((x) => right.has(x)).length;
  return common >= Math.max(left.size, right.size) * 0.76;
}
function uniqueRefs(refs) {
  const seen = new Set(),
    list = [];
  for (const s of refs) {
    const value = [s.id, s.start, s.end].join('/');
    if (!seen.has(value)) {
      list.push({ id: s.id, start: s.start, end: s.end });
      seen.add(value);
    }
  }
  // Prefer one excerpt per document before showing multiple in one piece.
  const docs = new Set(),
    later = [],
    first = [];
  for (const s of list) {
    (docs.has(s.id) ? later : first).push(s);
    docs.add(s.id);
  }
  return first.concat(later).slice(0, 5);
}
function assemble(base, metrics, learned, samples, meta = {}) {
  const docs = new Map(
    samples.filter((s) => s.enabled !== false && s.text.trim()).map((s) => [s.id, s.text]),
  );
  const files = base.files.map((f) => ({ ...f, items: [], text: '', reading: false }));
  const candidates = [],
    groups = new Map();
  for (const row of [...metrics.rules, ...learned]) {
    if (!row.rule?.trim() || !Object.hasOwn(sections, row.key)) continue;
    const refs = uniqueRefs(
      (row.sources || []).filter((s) => {
        const text = docs.get(s.id);
        return (
          text &&
          Number.isInteger(s.start) &&
          Number.isInteger(s.end) &&
          s.start >= 0 &&
          s.end > s.start &&
          s.end <= text.length &&
          text.slice(s.start, s.end).trim()
        );
      }),
    );
    if (!refs.length) continue;
    const norm = normalize(row.rule);
    const group = row.key + ':' + row.label;
    const found = candidates.find((x) => similar(x.norm, norm));
    if (found) {
      // Do not imply that different rules are supported by identical evidence.
      if (found.norm === norm && found.kind === row.kind)
        found.sources = uniqueRefs([...found.sources, ...refs]);
      continue;
    }
    const candidate = {
      key: row.key,
      label: row.label,
      kind: row.kind,
      rule: row.rule.trim(),
      norm,
      evidence: row.evidence || '',
      sources: refs,
    };
    candidates.push(candidate);
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(candidate);
  }
  // Across multiple batches first take one well-supported finding for each
  // feature, then alternatives. Never silently trim a rule to fit the budget.
  const queue = [];
  for (const rows of groups.values()) {
    const support = (x) => new Set(x.sources.map((s) => s.id)).size * 10 + x.sources.length;
    rows.sort((a, b) => support(b) - support(a));
    queue.push(rows[0]);
  }
  for (const rows of groups.values()) if (rows[1]) queue.push(rows[1]);
  let total = measure(files.map((f) => '# ' + sections[f.key] + '\n\n'));
  const seen = new Set();
  for (const row of queue) {
    const f = files.find((x) => x.key === row.key);
    const size = bytes(row.rule) + 3;
    const name = row.key + ':' + row.label;
    const include = total + size <= 7100 && !seen.has(name);
    if (include) total += size;
    seen.add(name);
    f.items.push({
      label: row.label,
      kind: row.kind,
      rule: row.rule,
      original: row.rule,
      sources: row.sources,
      evidence: row.evidence,
      include,
      initial: include,
    });
    if (row.kind === 'model') f.reading = true;
  }
  for (const f of files) {
    f.items.sort((a, b) => Number(b.kind === 'model') - Number(a.kind === 'model'));
    f.text = markdown(f.key, f.items);
    f.evidence = f.items.length ? f.items[0].evidence : 'No clear pattern in the selected writing.';
  }
  return {
    words: metrics.words,
    files,
    coverage: {
      ...meta,
      scanned: metrics.scannedWords,
      documents: docs.size,
      model: files.flatMap((f) => f.items).filter((x) => x.kind === 'model').length,
      measured: files.flatMap((f) => f.items).filter((x) => x.kind === 'measured').length,
    },
  };
}
module.exports = { assemble, markdown };
