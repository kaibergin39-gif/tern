'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { markdown } = require('../lib/findings.cjs');
const state = require('../ui/rule-state.js');

function finding(label, rule, { kind = 'model', id = 'a', include = true } = {}) {
  return {
    label, kind, rule, original: rule, initial: include, include,
    sources: [{ id, start: 5, end: 22 }], evidence: 'Observed in ' + id,
  };
}
function reading(items, key = 'style') {
  return {
    key, enabled: true, token: 'new', items, text: markdown(key, items),
    before: '## Previously approved\n\n- Start close.\n- Be spare.', beforeEnabled: false,
  };
}
const opening = () => finding('Opening', 'Start close.');
const ending = () => finding('Closing', 'End on an image.', { include: false });

test('rule actions produce exactly the Markdown the compiler emits in every section', () => {
  for (const key of ['style', 'tone', 'structure', 'dialogue', 'editing', 'punctuation']) {
    const source = reading([opening(), ending()], key);
    const file = state.merge(source);
    assert.equal(file.generated, source.text);
    assert.equal(file.rawEdited, false);
    state.toggle(file, 0, false);
    assert.equal(file.text, '');
    state.edit(file, 1, '  End with a\nconcrete image.  ');
    assert.equal(file.items[1].include, true);
    assert.equal(file.items[1].rule, 'End with a concrete image.');
    assert.equal(file.items[1].original, ending().rule);
    assert.equal(file.text, markdown(key, file.items));
    state.toggle(file, 0, true);
    state.add(file, 'Stay in first person.');
    assert.equal(file.text, markdown(key, file.items));
    assert.equal(file.items[2].kind, 'user');
    assert.deepEqual(file.items[2].sources, []);
    assert.deepEqual(source, reading([opening(), ending()], key));
    state.reset(file, 'generated');
    assert.equal(file.text, source.text);
    assert.deepEqual(file.items, source.items);
  }
});

test('reading new documents refreshes evidence and carries decisions without stale sources', () => {
  const prior = state.merge(reading([
    opening(), ending(), finding('Rhythm', 'Use fragments.', { kind: 'measured' }),
    finding('Asides', 'Avoid asides.'), finding('Dialogue', 'Use quotes.'),
  ]));
  prior.enabled = false;
  state.edit(prior, 0, 'Open on a gesture.');
  state.toggle(prior, 1, true);
  state.toggle(prior, 2, false);
  state.edit(prior, 3, 'Keep asides brief.');
  state.add(prior, 'Use British spelling.');
  state.toggle(prior, 5, false);
  const source = reading([
    finding('Opening', 'Lead with a date.', { id: 'b' }),
    finding('Closing', 'Echo the opening.', { id: 'b', include: false }),
    finding('Rhythm', 'Avoid fragments.', { id: 'b' }),
    finding('Rhythm', 'Aim for longer clauses.', { kind: 'measured', id: 'b' }),
  ]);
  const file = state.merge(source, prior);
  assert.equal(file.enabled, false);
  assert.equal(file.generated, source.text);
  assert.deepEqual(file.items.map((item) => [item.kind, item.rule, item.include]), [
    ['model', 'Open on a gesture.', true],
    ['model', 'Echo the opening.', true],
    ['model', 'Avoid fragments.', true],
    ['measured', 'Aim for longer clauses.', false],
    ['user', 'Keep asides brief.', true],
    ['user', 'Use British spelling.', false],
  ]);
  assert.equal(file.text, markdown(file.key, file.items));
  for (const item of file.items) {
    assert.equal(item.evidence, item.kind === 'user' ? '' : 'Observed in b');
    assert.deepEqual(item.sources.map((s) => s.id), item.kind === 'user' ? [] : ['b']);
  }
  const reopened = JSON.parse(JSON.stringify(file));
  state.reset(reopened, 'generated');
  assert.deepEqual(reopened.items, source.items);
  assert.equal(reopened.text, source.text);
});

test('reordered alternatives do not steal each other’s edits', () => {
  const prior = state.merge(reading([
    opening(), finding('Opening', 'Begin in motion.', { include: false }),
  ]));
  state.edit(prior, 0, 'Start with a sound.');
  const file = state.merge(reading([finding('Opening', 'Set the scene.'), opening()]), prior);
  assert.equal(file.items[0].include, false);
  assert.equal(file.items[0].rule, 'Set the scene.');
  assert.equal(file.items[1].rule, 'Start with a sound.');
});

test('raw Markdown survives refinement, removal and addition without changing unrelated lines', () => {
  const file = state.merge(reading([opening(), ending()]));
  const prefix = '## My notes\r\n\r\nI often say Start close. here.\r\n';
  const suffix = '<!-- retain this -->\r\n- Start close. Then widen the view.';
  state.raw(file, prefix + '  * Start close.  \r\n' + suffix);
  assert.equal(file.rawEdited, true);
  assert.equal(file.items[0].include, true);
  state.edit(file, 0, 'Begin with $&.');
  assert.equal(file.text, prefix + '  * Begin with $&.  \r\n' + suffix);
  state.toggle(file, 0, false);
  assert.equal(file.text, prefix + suffix);
  state.toggle(file, 1, true);
  state.add(file, 'Use concrete nouns.');
  assert.equal(file.text, prefix + suffix + '\r\n- End on an image.\r\n- Use concrete nouns.\r\n');
  state.raw(file, 'Start close. Tomorrow.\n1. Begin with $&.\n');
  assert.deepEqual(file.items.map((item) => item.include), [true, false, false]);
  state.edit(file, 1, 'End on a sound.');
  assert.equal(file.text, 'Start close. Tomorrow.\n1. Begin with $&.\n- End on a sound.\n');
});

test('manual Markdown remains authoritative across regeneration and restoring a saved file', () => {
  const prior = state.merge(reading([opening(), ending()]));
  state.raw(prior, '## My brief\n\nThis paragraph stays.\n- End on an image.');
  const source = reading([opening(), ending(), finding('POV', 'Use first person.')]);
  const file = state.merge(source, prior);
  assert.equal(file.text, prior.text);
  assert.deepEqual(file.items.map((item) => item.include), [false, true, false]);
  state.edit(file, 0, 'Start later.');
  state.add(file, 'Extra rule.');
  state.reset(file, 'saved');
  assert.equal(file.enabled, false);
  assert.equal(file.text, source.before);
  assert.deepEqual(file.items.map((item) => item.include), [true, false, false]);
  state.toggle(file, 0, false);
  assert.equal(file.text, '## Previously approved\n\n- Be spare.');
  state.reset(file, 'generated');
  assert.equal(file.rawEdited, false);
  assert.equal(file.text, source.text);
});

test('legacy Markdown without rule metadata survives migration, including an explicit blank file', () => {
  const legacy = { key: 'style', text: 'My old instructions', generated: 'Old default', enabled: false };
  const source = reading([opening()]);
  const file = state.merge(source, legacy);
  assert.equal(file.rawEdited, true);
  assert.equal(file.enabled, false);
  assert.equal(file.text, legacy.text);
  assert.equal(file.items[0].include, false);
  assert.equal(state.merge(source, { ...legacy, text: '' }).text, '');
  assert.equal(state.merge(source, { ...legacy, text: legacy.generated }).text, source.text);
  state.raw(legacy, 'Edited by hand');
  assert.deepEqual(legacy.items, []);
  state.add(legacy, 'Keep it brief.');
  assert.equal(legacy.text, 'Edited by hand\n- Keep it brief.\n');
  const empty = state.merge(reading([], 'dialogue'));
  state.add(empty, 'Put each speaker on a new line.');
  assert.equal(empty.text, '# Dialogue\n\n- Put each speaker on a new line.\n');
  state.reset(empty, 'generated');
  assert.deepEqual(empty.items, []);
  assert.equal(empty.text, '');
});
