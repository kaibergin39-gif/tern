'use strict';
// Only the host creates training targets. The UI can select their content IDs and
// change prompts, never submit arbitrary target text or file paths.
const { createHash } = require('node:crypto');
const { Worker, workerData, parentPort, isMainThread } = require('node:worker_threads');
const hash = (value) => createHash('sha256').update(value, 'utf8').digest('hex');
const tokens = (s) =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .match(/\p{Script=Han}|[\p{L}\p{N}]+/gu) || [];
const unsafe = /<\||<\/?think\s*>/i;
function fingerprint(sample) {
  return hash(JSON.stringify([sample.id, sample.text]));
}

// Sample the lowest hashes of consecutive five-word groups. Related works
// should stay on one side of the split even if they have different titles.
// This is a review aid, not proof that two works are unrelated.
function sketch(words) {
  const values = new Set();
  for (let i = 0; i < words.length - 4; i++) {
    let value = 2166136261;
    for (let k = i; k < i + 5; k++) {
      const word = words[k];
      for (let j = 0; j < word.length; j++) value = Math.imul(value ^ word.charCodeAt(j), 16777619);
      value = Math.imul(value ^ 32, 16777619);
    }
    values.add(value >>> 0);
  }
  return new Set([...values].sort((a, b) => a - b).slice(0, 320));
}
function similar(a, b) {
  const n = Math.min(a.size, b.size);
  if (n < 5) return false;
  let common = 0;
  for (const key of a) if (b.has(key)) common++;
  return common >= n * 0.64;
}
function passages(sample) {
  const source = sample.text.trim();
  const sentences = source.match(/[^.!?。！？\n]+(?:[.!?。！？]+["’”']*)?[\s]*/gu) || [];
  const items = [];
  let offset = 0,
    start = 0;
  const flush = (end) => {
    const text = source.slice(start, end).trim();
    if (text.length >= 64 && text.length <= 620 && !unsafe.test(text)) {
      const prior = source
        .slice(Math.max(0, start - 168), start)
        .replace(/^[\uDC00-\uDFFF]/, '')
        .trim();
      const brief =
        prior && !unsafe.test(prior)
          ? 'Continue the passage. Return only the next lines.\n\n' + prior
          : 'Write the opening of a scene. Begin directly in the narrator’s voice.';
      items.push({ id: hash(JSON.stringify([sample.id, start, text])), brief, text });
    }
    start = end;
  };
  for (const sentence of sentences) {
    const index = source.indexOf(sentence, offset);
    if (index < 0) continue;
    if (index > start && index + sentence.length - start > 490) flush(index);
    offset = index + sentence.length;
    if (offset - start >= 330) flush(offset);
  }
  if (source.length > start) flush(source.length);
  // Cover beginnings and endings, even for book-length documents.
  if (items.length <= 40) return items;
  return Array.from({ length: 40 }, (_, i) => items[Math.round((i * (items.length - 1)) / 39)]);
}
function prepare(samples) {
  const result = [],
    seen = [],
    targets = new Set(),
    ids = new Set();
  for (const sample of samples) {
    if (sample.enabled === false || !sample.text.trim()) continue;
    if (ids.has(sample.id)) throw Error('Two works share an identifier. Reimport one in Voice setup.');
    ids.add(sample.id);
    if (ids.size > 100) throw Error('Select up to 100 works in Voice setup for training.');
    const words = tokens(sample.text);
    const signatures = sketch(words);
    const title = sample.title
      .replace(/\.[a-z]{2,8}$/i, '')
      .replace(/(?:[\s_-]+(?:draft|final|copy|revision|v[0-9]+|\(\d+\)))+$/i, '')
      .toLowerCase()
      .trim();
    const duplicate = seen.some(
      (entry) =>
        (title && !['untitled', 'pasted passage'].includes(title) && title === entry.title) ||
        similar(entry.signatures, signatures),
    );
    seen.push({ title, signatures });
    const pairs = duplicate
      ? []
      : passages(sample).filter((p) => {
          const key = hash(tokens(p.text).join(' '));
          if (targets.has(key)) return false;
          targets.add(key);
          return true;
        });
    if (pairs.length || duplicate)
      result.push({ id: sample.id, title: sample.title, words: words.length, duplicate: !!duplicate, pairs });
  }
  return result;
}
function prepareAsync(samples) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(__filename, {
      workerData: { samples },
      resourceLimits: { maxOldGenerationSizeMb: 256 },
    });
    worker.once('message', (r) => (r.error ? reject(Error(r.error)) : resolve(r.works)));
    worker.once('error', () => reject(Error('Could not prepare this collection. Try fewer works.')));
    worker.once('exit', () => reject(Error('Could not finish preparing examples.')));
  });
}
if (!isMainThread && workerData?.samples) {
  try {
    parentPort.postMessage({ works: prepare(workerData.samples) });
  } catch (e) {
    parentPort.postMessage({ error: e.message });
  }
}
function validBrief(value) {
  if (
    typeof value !== 'string' ||
    value.length > 400 ||
    !value.trim() ||
    unsafe.test(value) ||
    !value.isWellFormed()
  )
    throw Error('Use plain text briefs of 1–400 characters without model control tags.');
  return value.trim();
}
function select(works, { train, valid, prompts }) {
  if (
    !Array.isArray(train) ||
    train.length < 3 ||
    train.length > 120 ||
    !Array.isArray(valid) ||
    !valid.length ||
    valid.length > 40
  )
    throw Error('Choose 3–120 examples to train and 1–40 examples from separate works to check.');
  if (
    !Array.isArray(prompts) ||
    prompts.length !== 3 ||
    new Set(prompts.map((p) => validBrief(p).toLowerCase())).size !== 3
  )
    throw Error('Choose three different briefs for comparison.');
  const available = new Map();
  for (const work of works) for (const p of work.pairs) available.set(p.id, { p, work });
  const sources = new Set();
  function take(id, training, brief) {
    const value = available.get(id);
    if (!value) throw Error('Writing changed or was selected twice. Review the examples again.');
    available.delete(id);
    const { work, p } = value;
    if (training) sources.add(work.id);
    else if (sources.has(work.id)) throw Error('Keep each complete work on only one side of the split.');
    return { text: p.text, brief: validBrief(training ? brief : p.brief), source: work.title };
  }
  return {
    train: train.map((row) => take(row?.id, true, row?.brief)),
    valid: valid.map((id) => take(id, false)),
    sources: [...sources],
  };
}
function findMatch(output, brief, rows) {
  const phrases = (text) => {
    const words = tokens(text),
      result = new Set();
    for (let i = 0; i + 12 <= words.length; i++) result.add(words.slice(i, i + 12).join(' '));
    return result;
  };
  const draft = phrases(output);
  for (const supplied of phrases(brief)) draft.delete(supplied);
  if (!draft.size) return null;
  for (const { text, source } of rows) {
    for (const match of phrases(text)) if (draft.has(match)) return { source, match };
  }
  return null;
}
module.exports = { hash, fingerprint, prepare, prepareAsync, select, findMatch };
