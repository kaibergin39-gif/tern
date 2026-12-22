'use strict';

// Setup owns a working copy. Original and initial describe the latest reading,
// even after the writer changes a suggestion or turns it off.
const ruleState = (() => {
  const headings = {
    style: 'Style',
    tone: 'Tone of voice',
    punctuation: 'Punctuation',
    structure: 'Structure',
    dialogue: 'Dialogue',
    editing: 'Editing',
  };
  // Keep the browser output byte-identical to lib/findings.cjs markdown().
  function markdown(f) {
    const lines = f.items.filter((item) => item.include).map((item) => '- ' + item.rule.trim());
    return lines.length ? '# ' + headings[f.key] + '\n\n' + lines.join('\n') + '\n' : '';
  }
  function custom(rule, include) {
    return {
      label: 'Your instruction',
      kind: 'user',
      rule,
      original: rule,
      evidence: '',
      sources: [],
      include,
      initial: false,
    };
  }

  // Only a whole line counts. A passing reference to a rule in a sentence
  // must never cause us to erase or rewrite the writer's paragraph.
  const lineRule = (line) => line.trim().replace(/^(?:[-+*]|\d+[.)])\s+/, '');
  function raw(f, text) {
    f.text = text;
    f.rawEdited = true;
    f.items ??= [];
    const lines = new Set(text.split(/\r\n?|\n/).map(lineRule));
    for (const item of f.items) item.include = lines.has(item.rule);
  }

  function merge(f, prior) {
    const items = (f.items || []).map((item) => ({
      ...item,
      original: item.rule,
      initial: item.include,
    }));
    const result = {
      ...f,
      items,
      generated: f.text,
      enabled: prior?.enabled ?? f.enabled,
      rawEdited: false,
    };
    if (!prior) return result;

    // Two batches can offer alternative rules under one label. Match exact
    // originals first so reordering them doesn't transfer an edit to its peer.
    const unmatched = new Set(prior.items || []);
    const matches = new Map();
    for (const exact of [true, false]) {
      for (const item of items) {
        if (matches.has(item)) continue;
        const old = [...unmatched].find(
          (candidate) =>
            candidate.kind === item.kind &&
            candidate.label === item.label &&
            (!exact || candidate.original === item.original),
        );
        if (old) {
          matches.set(item, old);
          unmatched.delete(old);
        }
      }
    }
    for (const [item, old] of matches) {
      if (old.rule !== old.original) item.rule = old.rule;
      item.include = old.include;
    }
    for (const old of unmatched) {
      if (old.kind === 'user' || old.rule !== old.original) items.push(custom(old.rule, old.include));
    }

    if (prior.rawEdited || (!prior.items?.length && prior.text !== prior.generated)) raw(result, prior.text);
    else if (items.length) result.text = markdown(result);
    return result;
  }

  // With manual Markdown, patch only matching lines, keeping list markers,
  // spacing, custom sections, and line endings intact.
  function update(f, from, to) {
    if (!f.rawEdited) {
      f.text = markdown(f);
      return;
    }
    let found = false;
    let text = f.text.replace(/[^\r\n]*(?:\r\n?|\n|$)/g, (line) => {
      const rule = lineRule(line);
      if (to && rule === to) found = true;
      if (!from || rule !== from) return line;
      found = true;
      return to ? line.replace(from, () => to) : '';
    });
    if (to && !found) {
      const eol = text.match(/\r\n?|\n/)?.[0] || '\n';
      text += (text && !/[\r\n]$/.test(text) ? eol : '') + '- ' + to + eol;
    }
    raw(f, text);
  }
  function toggle(f, index, include) {
    const item = f.items[index];
    if (item.include === include) return;
    item.include = include;
    update(f, item.rule, include ? item.rule : '');
  }
  const oneLine = (text) => text.trim().replace(/\s*[\r\n]+\s*/g, ' ');
  function edit(f, index, text) {
    const rule = oneLine(text);
    if (!rule) return;
    const item = f.items[index];
    const previous = item.rule;
    item.rule = rule;
    item.include = true;
    update(f, previous, rule);
  }
  function add(f, text) {
    const rule = oneLine(text);
    if (!rule) return;
    f.items ??= [];
    if (!f.items.length && f.text) f.rawEdited = true;
    const existing = f.items.findIndex((item) => item.rule === rule);
    if (existing >= 0) return toggle(f, existing, true);
    f.items.push(custom(rule, true));
    update(f, '', rule);
  }
  function reset(f, version) {
    f.items = (f.items || []).filter((item) => item.kind !== 'user');
    for (const item of f.items) {
      item.rule = item.original;
      item.include = item.initial;
    }
    if (version === 'saved') {
      f.enabled = f.beforeEnabled;
      raw(f, f.before);
    } else {
      f.text = f.generated;
      f.rawEdited = false;
    }
  }
  return { merge, raw, toggle, edit, add, reset };
})();

if (typeof module !== 'undefined') module.exports = ruleState;
