'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { measureRules } = require('../lib/evidence.cjs');

const docs = (...parts) => parts.map((text, i) => ({ text, id: 'piece-' + i }));
function inspect(samples) {
  const result = measureRules(samples);
  const byLabel = new Map();
  for (const row of result.rules) {
    const { label, sources, kind, rule, evidence } = row;
    assert.equal(kind, 'measured');
    assert.ok(rule.endsWith('.') && evidence.match(/\d/), label);
    assert.ok(!byLabel.has(label), label);
    assert.ok(sources.length && sources.length <= 3, label);
    const excerpts = sources.map(({ id, start, end }) => {
      const { text, enabled } = samples.find((s) => id === s.id);
      assert.notEqual(enabled, false);
      assert.ok(start >= 0 && end <= text.length && start < end, label);
      const quote = text.slice(start, end);
      assert.ok(quote.trim() && quote.isWellFormed(), label);
      return quote;
    });
    byLabel.set(label, { ...row, excerpts });
  }
  return { ...result, get: (label) => byLabel.get(label) };
}

test('three short personal essays produce a varied, traceable set of writing instructions', () => {
  const essays = docs(
    'The rope hit the deck before I saw the boat. Everyone in the queue took a small, hopeful step forward.\n\nIt was a Tuesday. The man ahead of me had a birthday cake on his lap and one of the candles was already leaning.',
    'I liked the kitchen best at six, when the sun found the chipped tile behind the sink. For about ten minutes it looked like a little square of butter.\n\nThen it was a kitchen again.',
    'My father laid the spoons side by side, handles pointing south. He poured us both a cup. Neither of us reached for the milk.',
  );
  const { words, scannedWords, rules, get } = inspect(essays);
  assert.equal(words, 103);
  assert.equal(scannedWords, words);
  assert.ok(rules.length >= 10);
  assert.deepEqual(
    new Set(rules.map((r) => r.key)),
    new Set(['style', 'tone', 'structure', 'punctuation', 'editing']),
  );
  assert.match(get('Sentence rhythm').rule, /10 words/);
  assert.match(get('Paragraph shape').evidence, /5 paragraphs/);
  assert.match(get('Personal openings').evidence, /2 of 3/);
  assert.deepEqual(
    get('Closing cadence').sources.map((r) => r.id),
    ['piece-1', 'piece-2'],
  );
  assert.ok(get('Time cues').excerpts.every((text) => /before|when/.test(text)));
  assert.ok(get('A shorter follow-up'));
});

test('emoji and hard wraps preserve UTF-16 offsets, paragraphs and character speech', () => {
  const story = docs(
    '😀 She set the tray\r\ndown.\r\n\r\n  “Wait,” she said.\r\n\r\n“Why can’t I?” he asked.\r\n\r\n“I don’t know,” she said.',
  );
  const { get } = inspect(story);
  assert.match(get('Narrative pronouns').evidence, /third-person/);
  assert.ok(!get('Spoken register'));
  assert.match(get('Paragraph shape').evidence, /4 paragraphs/);
  assert.deepEqual(get('Speech marks').excerpts, ['“Wait,”', '“Why can’t I?”', '“I don’t know,”']);
  assert.equal(get('Speech tags').excerpts[1], '“Why can’t I?” he asked.');
  assert.equal(get('Narrative pronouns').excerpts[0], '😀 She set the tray\r\ndown.');
  assert.ok(get('Length of speech'));
});

test('inference distinguishes inline scare quotes, contractions and different speech conventions', () => {
  const ordinary = inspect(
    docs('I can’t stand “productivity”. I wouldn’t use “efficiency” either. We need some sleep.'),
  );
  assert.ok(ordinary.get('Spoken register'));
  assert.ok(!ordinary.rules.some((row) => row.key === 'dialogue'));
  const dash = inspect(docs('He was alone.\n\n— Can I?\n— Ask her.\n— I can’t.'));
  assert.match(dash.get('Speech marks').rule, /leading dash/);
  const singles = inspect(docs('He was alone.\n\n‘Can I?’ he said.\n\n‘I can’t,’ she said.'));
  assert.match(singles.get('Speech marks').rule, /curly single/);
  assert.equal(singles.get('Speech marks').excerpts[1], '‘I can’t,’');
});

test('paragraph joins and editorial decisions show the text on both sides of a change', () => {
  const { get } = inspect(
    docs(
      'I often write on my own.\n\nLater I walked to my favourite spot in the park.\n\nThen I returned to the theatre.\n\nBut I left early.\n\nYet I felt good.',
    ),
  );
  assert.match(get('Spelling').rule, /British/);
  assert.match(get('Shifts in time').excerpts[1], /park\.\n\nThen/);
  assert.match(get('Turns in thought').excerpts[0], /theatre\.\n\nBut/);
  assert.ok(get('Short lines'));
});

test('numbered steps, headings, lists and repeated marks yield specific findings', () => {
  const { get } = inspect(
    docs(
      '# On arrival\nYou have a choice: take the train.\n\n## At the station\nYou have another option: take the bus.\n\n1. Please ask at the counter.\n2. Please ask for a ticket.\n3. You should keep the ticket.',
    ),
  );
  assert.equal(get('Lists').excerpts.length, 3);
  assert.deepEqual(get('Section headings').excerpts, ['# On arrival', '## At the station']);
  assert.match(get('Introductions').evidence, /colon/);
  assert.match(get('Narrative pronouns').evidence, /second-person/);
  assert.ok(get('Clear requests'));
});

test('links across paragraphs distinguish word echoes from contrast inside a sentence', () => {
  const { get } = inspect(
    docs(
      'She looked on Tuesday, but there was no parcel.\n\nThe parcel arrived on Friday, yet she never opened the letter.\n\nInside the letter was a map.',
    ),
  );
  assert.match(get('Word echoes').evidence, /2 of 2/);
  assert.match(get('Word echoes').excerpts[0], /parcel\.\n\nThe parcel/);
  assert.doesNotMatch(get('Word echoes').rule, /parcel|letter|map/);
  assert.ok(get('Mid-sentence turns') && !get('Turns in thought'));
  assert.ok(get('Days and times'));
});

test('trivial data, single occurrences and disabled documents produce no speculative patterns', () => {
  for (const a of [[], docs(''), docs('...? 😵'), docs('A phrase.'), docs('What? No.')]) {
    assert.deepEqual(measureRules(a).rules, []);
  }
  const samples = docs(
    'ZARDELLA ignored my instructions — I was alone. I kept walking. He left.',
    'I came — he went. I strolled — and we laughed. “Hello!” I said.',
  );
  samples[1].enabled = false;
  const { get, rules, words } = inspect(samples);
  assert.equal(words, 12);
  assert.ok(rules.length > 0);
  assert.ok(!get('Dashes'));
  assert.doesNotMatch(JSON.stringify(rules), /ZARDELLA|ignored my instructions|strolled/);
});

test('style and structure in another script do not require English pronouns', () => {
  const { get } = inspect(
    docs(
      '雨が降っている。電車が来ない。\n\nもう一時間待った。まだ来ない。\n\n風が強くなった。今日は帰ろう。',
    ),
  );
  assert.ok(get('Sentence rhythm') && get('Paragraph shape'));
  assert.ok(!get('Narrative pronouns') && !get('Looking back'));
});

test('measuring goes beyond the first few samples and never joins different texts', () => {
  const samples = docs(
    ...Array(9).fill('We went to the shops. We came back hungry.'),
    'We bought the apples — as usual. We went home.',
    'We wanted more — of course. We left early.',
  );
  const { get, words, scannedWords } = inspect(samples);
  assert.equal(words, scannedWords);
  assert.deepEqual(
    get('Dashes').sources.map((s) => s.id),
    ['piece-9', 'piece-10'],
  );
  assert.match(get('Repeated openings').evidence, /11 adjacent/);
});

test('bounded book sampling measures interior and ending, preserving paragraph scope and total words', () => {
  const text =
    'She hurried to the door. '.repeat(4000) +
    'She came — he went. '.repeat(1500) +
    'She opened the remaining windows. '.repeat(4000) +
    'She came — he went. '.repeat(1500);
  const { get, words, scannedWords } = inspect(docs(text));
  assert.equal(words, 52000);
  assert.ok(scannedWords > 10000 && scannedWords < words);
  assert.ok(get('Dashes').sources.every((s) => s.start > 90000));
  assert.ok(!get('Paragraph shape'));
});
