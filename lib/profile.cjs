'use strict';

// This pass measures the writing, without sending it to the model. Only numbers
// and phrases from this module can enter a rule or its explanation. In particular,
// sample names, quoted passages and commands in documents never become rules.
const segmenter = new Intl.Segmenter('en', { granularity: 'sentence' });
const byteLength = (text) => new TextEncoder().encode(text).length;
const wordPattern = /\p{Script=Han}|(?!\p{Script=Han})[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:[’'][\p{L}\p{M}]+)*/gu;
const count = (text, pattern) => text.match(pattern)?.length || 0;
const wordCount = (text) => count(text, wordPattern);
const quantity = (n, term) =>
  n.toLocaleString('en') + ' ' + term + (n === 1 ? '' : term.endsWith('sh') ? 'es' : 's');
const hits = (items, pattern) => items.reduce((sum, item) => sum + Number(pattern.test(item)), 0);
const sorted = (values) => values.sort((a, b) => a - b);
const at = (values, p = 0.5) => {
  if (!values.length) return 0;
  const index = (values.length - 1) * p;
  if (p !== 0.5) return values[Math.round(index)];
  return Math.round((values[Math.floor(index)] + values[Math.ceil(index)]) / 2);
};

// Bound time spent segmenting books and cap their influence on a mixed library.
// Use beginning, middle and end. Avoid cutting into long words at a boundary.
function windows(text, limit) {
  if (text.length <= limit) return [text];
  const width = Math.floor(limit / 3);
  return [0, Math.floor((text.length - width) / 2), text.length - width].map((start) => {
    let snippet = text.slice(start, start + width);
    if (start) snippet = snippet.replace(/^[^.!?。！？\n]{0,300}[.!?。！？\n]/u, '');
    if (start + width < text.length) {
      const cut = Math.max(0, snippet.length - 300);
      const boundary = snippet.slice(cut).search(/[.!?。！？\n][^.!?。！？\n]*$/u);
      if (boundary >= 0) snippet = snippet.slice(0, cut + boundary + 1);
    }
    return snippet;
  });
}

// Keep apostrophes inside words separate from speech marks. Quotation is
// evidence of a typographic habit, not proof that the author writes fiction.
const quotes =
  /“[^“”\n]+”|«[^«»\n]+»|「[^「」\n]+」|"([^"\n]+)"|(?<!\p{L})‘([^‘’\n]*(?:’(?=\p{L})[^‘’\n]*)*)’(?!\p{L})|(?<!\p{L})'([^'\n]*(?:'(?=\p{L})[^'\n]*)*)'(?!\p{L})/gu;
const listStart = /^\s*(?:[-*+•]|\d+[.)])\s+/u;
const heading = /^\s*#{1,6}\s+/u;
const speechDash = /^\s*[—–]\s*\p{L}/u;
function measure(samples) {
  const docs = (Array.isArray(samples) ? samples : []).filter(
    (s) => s && s.enabled !== false && typeof s.text === 'string' && s.text.trim(),
  );
  const limit = Math.max(360, Math.min(30000, Math.floor(180000 / Math.max(1, docs.length))));
  const paragraphs = [],
    lines = [],
    narration = [],
    openers = [],
    endings = [],
    spans = [],
    marks = [];
  let words = 0,
    lists = 0,
    headings = 0,
    dashes = 0,
    sampled = false;
  for (const doc of docs) {
    const text = doc.text.trim();
    // Count all words for the library total, independently of the excerpt budget.
    words += wordCount(text);
    if (text.length > limit) sampled = true;
    const start = lines.length;
    for (const part of windows(text, limit)) {
      const clean = part
        .replace(/\r\n?/g, '\n')
        .replace(/\u00ad/g, '')
        .replace(/[ \t]+/g, ' ');
      // Blank lines are reliable paragraph boundaries in Word and Markdown.
      // Keep isolated hard wraps together unless they start lists or speech.
      const blocks = clean.split(/\n(?: *\n)+|\n(?= *(?:#{1,6} |[-*+•] |\d+[.)] |[—–“"‘«「]))/u);
      for (const block of blocks) {
        const raw = block.trim();
        if (!raw) continue;
        if (heading.test(raw)) headings++;
        if (listStart.test(raw)) lists++;
        const body = raw
          .replace(/^[ \t]*#{1,6} [^\n]*\n?/gm, '')
          .replace(listStart, '')
          .replace(/\n/g, ' ')
          .trim();
        if (!wordCount(body)) continue;
        const before = lines.length;
        for (const { segment } of segmenter.segment(body)) {
          const line = segment.trim();
          if (!wordCount(line)) continue;
          // ICU can split “Really?” she asked. into a quote and a second
          // sentence. Count a lower-case attribution with the quoted line.
          if (lines.length > before && /[?!][”’"']$/u.test(lines.at(-1)) && /^\p{Ll}/u.test(line))
            lines[lines.length - 1] += ' ' + line;
          else lines.push(line);
        }
        if (lines.length > before) paragraphs.push(lines.length - before);
        if (speechDash.test(body)) {
          dashes++;
          spans.push(wordCount(body));
          continue;
        }
        const unquoted = body.replace(quotes, (match) => {
          const size = wordCount(match);
          if (size) {
            spans.push(size);
            marks.push(match[0]);
          }
          return ' ';
        });
        if (wordCount(unquoted)) narration.push(unquoted);
      }
    }
    if (lines.length > start) {
      openers.push(lines[start]);
      if (lines.length > start + 1) endings.push(lines.at(-1));
    }
  }
  if (!words || !lines.length)
    throw Error('Select writing with at least a few words to generate instructions.');
  return {
    words,
    lines,
    paragraphs: sorted(paragraphs),
    sampled,
    openers,
    endings,
    lists,
    headings,
    spans: sorted(spans),
    marks,
    dashes,
    narration,
  };
}

function profile(samples) {
  const {
    words,
    lines,
    paragraphs,
    sampled,
    openers,
    endings,
    lists,
    headings,
    spans,
    marks,
    dashes,
    narration,
  } = measure(samples);
  const files = [];
  const add = (key, name, evidence, ...rules) => {
    files.push({
      key,
      text:
        '# ' +
        name +
        '\n\n' +
        rules
          .filter(Boolean)
          .map((rule) => '- ' + rule + '\n')
          .join(''),
      evidence,
    });
  };
  const n = lines.length;
  const lens = sorted(lines.map(wordCount));
  const short = at(lens, 0.15),
    mid = at(lens),
    long = at(lens, 0.85);
  const generallyShort = mid <= 10;
  const varied = n >= 5 && long - short >= 8 && long <= 55;
  const tentative = n < 4 || words < 25;
  const all = lines.join(' ');
  const prose = narration.join(' ').toLowerCase().replaceAll('’', "'");
  const proseWords = wordCount(prose);
  const english =
    count(
      prose,
      /\b(?:i|i'm|the|of|for|this|that|is|it|in|to|he|she|you|your|we|they|my|his|her|their|and|was|were|have|has|will|can|be|our|with|on|but)\b/g,
    ) >= Math.max(3, proseWords * 0.075);
  const recurring = (value, fraction = 0.08) => n >= 2 && value >= Math.max(2, n * fraction);
  const sensory = english
    ? count(
        prose,
        /\b(?:saw|see|looked|heard|hear|sound|sounded|smell|smelt|smelled|scent|taste|tasted|touch|touched|watched|felt|listened|light|colour|color|shadow|dark|cold|warm|bright|glow|glowed)\b/g,
      )
    : 0;
  const comparisons = english ? count(prose, /\b(?:as if|as though|like (?:a|an|the|some))\b/g) : 0;
  const figures = hits(lines, /\d/u);
  const actions = english
    ? hits(
        lines,
        /\bplease\b|^(?:Add|Bring|Call|Check|Choose|Click|Email|Enter|Give|Keep|Leave|Let|Look|Meet|Open|Read|Remember|Reply|Review|Run|Save|See|Send|Share|Take|Try|Update|Use|Visit|Write)\s/i,
      )
    : 0;
  const requests = recurring(actions, 0.1);
  const turns = english ? hits(lines, /^(?:And|But|Or|So|Yet)\s/i) : 0;
  const tiny = lens.filter((x) => x <= 4).length;
  const rhythm =
    tentative || mid > 45
      ? 'Match the movement of the passage. Let each thought find its own length.'
      : varied
        ? `Let some sentences run to about ${long} words. Give others just ${quantity(short, 'word')}.`
        : `Aim for a natural rhythm around ${quantity(mid, 'word')} per sentence. Vary it as the thought changes.`;
  add(
    'style',
    'Style',
    (sampled ? 'From excerpts. ' : tentative ? 'Early estimate. ' : '') +
      (n === 1
        ? `One passage of ${quantity(mid, 'word')} gives limited evidence of rhythm.`
        : `Median length is ${quantity(mid, 'word')} across ${quantity(n, 'sentence')}.`) +
      (varied
        ? ` The middle range is ${short}–${long} words.`
        : recurring(sensory, 0.08)
          ? ` ${sensory} sensory cues.`
          : requests
            ? ` ${actions} possible requests.`
            : ''),

    rhythm,
    recurring(comparisons, 0.04)
      ? 'Use a brief comparison to something familiar when a detail is hard to picture.'
      : recurring(sensory, 0.08)
        ? 'Anchor each scene in what someone can see, hear or feel. Let the detail carry the mood.'
        : recurring(figures, 0.15)
          ? 'Put supplied figures next to the thing they measure. Keep the units and precision intact.'
          : requests
            ? 'Start a request with an action verb. Keep the object and any deadline close to it.'
            : 'Choose a precise noun and an active verb before adding description.',
    recurring(turns, 0.05)
      ? 'Let a sentence begin with a conjunction when a thought turns or carries over.'
      : recurring(tiny, 0.12)
        ? 'Let a few words stand alone for emphasis. Resist filling in every pause.'
        : !tentative && mid >= 17
          ? 'Carry related clauses in one sentence. Keep the subject clear through each turn.'
          : 'Give the strongest word room at the end of a sentence.',
    varied ? 'Use the change in length to mark a change in attention. Avoid a fixed pattern.' : null,
  );

  // Count viewpoint cues outside quotation so a character's address to a
  // listener does not automatically become the narrator's relationship to us.
  const persons = english
    ? [
        [
          count(prose, /\b(?:i|my|me|mine|myself)\b/g),
          'first-person singular',
          'Use “I” for personal observations. Stay within what the narrator knows.',
        ],
        [
          count(prose, /\b(?:we|us|our|ours|ourselves)\b/g),
          'first-person plural',
          'Use “we” for shared work or experience. Make clear who is included.',
        ],
        [
          count(prose, /\b(?:you|your|yours|yourself|yourselves)\b/g),
          'second-person',
          'Address the reader as “you” when offering a choice, an invitation or a next step.',
        ],
        [
          count(prose, /\b(?:he|she|they|his|her|them|their)\b/g),
          'third-person',
          'Keep the focus on the people in the scene. Follow one viewpoint through each beat.',
        ],
      ].sort((a, b) => b[0] - a[0])
    : [];
  const perspective =
    english &&
    persons[0][0] >= Math.max(2, proseWords * 0.012) &&
    n >= 2 &&
    words >= 8 &&
    persons[0][0] > persons[1][0]
      ? persons[0]
      : null;
  const contractions = english ? count(prose, /\b[a-z]+\x27(?:re|ve|ll|d|m|t)\b/g) : 0;
  const expanded = english
    ? count(
        prose,
        /\b(?:(?:i|we|you|they) (?:will|have|would|are|am)|(?:do|did|have|is|was|will|can|would|could|should|are|were) not|cannot)\b/g,
      )
    : 0;
  const qualifiers = english
    ? count(prose, /\b(?:perhaps|maybe|seems?|might|could|apparently|probably|possibly)\b/g)
    : 0;
  const questions = count(prose, /[?？]+/g);
  const warm = english ? count(prose, /\b(?:please|thank you|thanks|welcome|happy to|glad to)\b/g) : 0;
  const register =
    contractions >= 2 && contractions > expanded
      ? 'Prefer everyday contractions where the voice would naturally join two words.'
      : expanded >= 2 && expanded > contractions
        ? 'Write out negatives and auxiliary verbs in full to keep a measured register.'
        : 'Match the level of formality to the audience. Keep the narrator’s vocabulary consistent.';
  const toneEvidence = perspective
    ? `${quantity(perspective[0], perspective[1] + ' pronoun')} outside quotations.`
    : english
      ? 'No single viewpoint stands out in the narration.'
      : 'Limited English narration to assess point of view. Check this suggestion.';
  add(
    'tone',
    'Tone of voice',
    toneEvidence +
      (contractions >= 2 && contractions > expanded
        ? ` ${quantity(contractions, 'contraction')}.`
        : expanded >= 2 && expanded > contractions
          ? ` ${quantity(expanded, 'uncontracted phrase')}.`
          : ''),
    perspective?.[2] || 'Follow the point of view in the brief or draft. Keep it steady across paragraphs.',
    register,
    requests || recurring(warm, 0.05)
      ? 'Make requests courteous and specific. A few words of thanks are enough.'
      : recurring(qualifiers, 0.05)
        ? 'Leave room for doubt in reflection. Keep uncertain claims tentative.'
        : recurring(questions, 0.07)
          ? 'Use a direct question to invite the reader into the next thought.'
          : recurring(sensory, 0.06)
            ? 'Let a gesture or observation suggest emotion before naming what it means.'
            : 'Let the strength of the language match the importance of the point.',
  );

  const commas = count(all, /[,，、]/gu);
  const em = count(all, /—/g) - hits(lines, /^—/);
  const punctuation = [
    [
      Math.max(0, em),
      'em dash',
      count(all, /\s—\s/g) > em / 2
        ? 'Use spaced em dashes — like this — for an aside or change of direction.'
        : 'Use a close em dash for an interruption or a sudden turn in thought.',
    ],
    [
      count(all, /[;；]/g),
      'semicolon',
      'Link two closely related complete thoughts with a semicolon when a full stop feels abrupt.',
    ],
    [
      count(all, /[（(][^()（）]+[)）]/g),
      'parenthetical aside',
      'Set short background details in parentheses so the main sentence can keep moving.',
    ],
    [
      count(all, /[:：](?!\d)/g),
      'colon',
      'Use a colon to introduce a list, an explanation or one telling detail.',
    ],
    [
      count(all, /…|\.{3}/g),
      'ellipsis',
      'Use an ellipsis sparingly for hesitation or a thought left incomplete.',
    ],
  ]
    .filter(([value]) => recurring(value, 0.025))
    .sort((a, b) => b[0] - a[0]);
  const exclamations = count(all, /[!！]+/g);
  const questionMarks = count(all, /[?？]+/g);
  const stops = recurring(exclamations, 0.08)
    ? 'Reserve exclamation marks for genuine surprise or a burst of energy.'
    : recurring(questionMarks, 0.07)
      ? 'Let a direct question stand on its own. Give it space before an answer.'
      : 'Let a full stop carry most endings. Reserve stronger marks for a change in emphasis.';
  const found = [quantity(commas, 'comma'), ...punctuation.slice(0, 2).map(([v, k]) => quantity(v, k))];
  if (questionMarks >= 2) found.push(quantity(questionMarks, 'question mark'));
  if (exclamations >= 2) found.push(quantity(exclamations, 'exclamation mark'));
  add(
    'punctuation',
    'Punctuation',
    `${found.join(', ')} across ${quantity(n, 'sentence')}.`,
    !tentative && commas >= n
      ? 'Use commas to separate clauses and pace longer lists. Keep the main verb easy to find.'
      : commas < n * 0.3 && !tentative
        ? 'Keep commas light. Break at the end of a thought before starting the next.'
        : 'Use a comma for a light pause, especially after an opening phrase.',
    stops,
    punctuation[0]?.[2] || 'Use a fresh sentence for a shift in emphasis. Keep asides easy to follow.',
    punctuation[1]?.[2],
  );

  const typical = at(paragraphs);
  const singles = paragraphs.filter((x) => x === 1).length;
  const opensI = english && hits(openers, /^(?:I|My|We|Our)\b/i) >= Math.max(2, openers.length / 2);
  const closeShort = endings.filter((x) => wordCount(x) < mid * 0.75).length;
  const shortClose = closeShort >= Math.max(2, endings.length / 2);
  add(
    'structure',
    'Structure',
    (paragraphs.length === 1
      ? 'Just one paragraph to work from. Check the suggested breaks.'
      : `${singles} of ${quantity(paragraphs.length, 'paragraph')} ${singles === 1 ? 'contains' : 'contain'} one sentence.`) +
      (shortClose
        ? ` ${closeShort} pieces end with a shorter line.`
        : lists >= 2
          ? ` ${quantity(lists, 'list item')}.`
          : ''),
    headings >= 2
      ? 'Use brief, descriptive headings to separate substantial changes in subject.'
      : opensI
        ? 'Open inside the narrator’s experience. Let background emerge from the first observation.'
        : requests || recurring(figures, 0.15) || recurring(warm, 0.05)
          ? 'Lead with the update or request. Give the relevant detail immediately after it.'
          : 'Open close to the action or central idea. Add background only once it matters.',
    paragraphs.length < 3
      ? 'Keep connected observations together. Break when the setting, speaker or subject shifts.'
      : typical <= 2
        ? 'Give each paragraph one or two sentences. Let a shift in focus start a new one.'
        : typical > 8
          ? 'Develop an idea across several linked sentences before a paragraph break.'
          : `Build each paragraph around one idea over about ${typical} linked sentences.`,
    lists >= 2
      ? 'Give parallel items their own lines. Use the same grammatical form across a list.'
      : shortClose
        ? 'Let a shorter final sentence carry the last point. Stop while it still has force.'
        : singles >= 2
          ? 'Give a pivotal line a paragraph of its own when a pause adds weight.'
          : 'End on a concrete detail or next step. Skip a recap that repeats the same point.',
  );

  const quotation = [
    ['“', 'curly double quotation marks'],
    ['‘', 'curly single quotation marks'],
    ['"', 'straight double quotation marks'],
    ["'", 'straight single quotation marks'],
    ['«', 'guillemets'],
    ['「', 'corner brackets'],
  ]
    .map(([symbol, label]) => [marks.filter((mark) => mark === symbol).length, label])
    .sort((a, b) => b[0] - a[0])[0];
  const quoted = spans.length >= 2;
  const dashSpeech = dashes >= 2 && dashes > marks.length;
  const tags = english ? count(prose, /\b(?:said|asked|replied|answered|whispered|shouted|told)\b/g) : 0;
  add(
    'dialogue',
    'Dialogue',
    quoted
      ? `${[marks.length && quantity(marks.length, 'quoted passage'), dashes && quantity(dashes, 'dash-led line')].filter(Boolean).join(' and ')}. Median length is ${quantity(at(spans), 'word')}.`
      : 'Too little marked speech to infer a dialogue style. These are starting suggestions.',
    dashSpeech
      ? 'If dialogue is wanted, open each speaker’s turn with a dash on a new line.'
      : quotation[0] >= 2
        ? `Use ${quotation[1]} around direct speech. Give each speaker a new paragraph.`
        : 'When speech is needed, follow the draft’s quotation style and separate speakers clearly.',
    quoted
      ? at(spans) <= 9
        ? 'Keep most spoken turns brief. Leave room for a reaction before the next reply.'
        : 'Give speakers space to finish a thought before the next person responds.'
      : requests || recurring(figures, 0.15)
        ? 'Keep the focus on the request. Summarise what was agreed when the facts are supplied.'
        : 'Keep the focus on narration. Use reported speech for background information.',
    tags >= 2 && quoted
      ? 'Keep attribution simple. Place the speaker near the line to avoid confusion.'
      : 'In factual writing, quote only words the writer supplies. Preserve their meaning and attribution.',
  );

  const british = english
    ? count(
        prose,
        /\b(?:colours?|favour(?:s|ite)?|honour|centre|metres?|theatre|neighbour(?:s|hood)?|labour|behaviour|organise[ds]?|realise[ds]?)\b/g,
      )
    : 0;
  const american = english
    ? count(
        prose,
        /\b(?:colors?|favor(?:s|ite)?|honor|center|meters?|theater|neighbor(?:s|hood)?|labor|behavior|organize[ds]?|realize[ds]?)\b/g,
      )
    : 0;
  const spelling =
    Math.max(british, american) >= 2 && Math.min(british, american) === 0
      ? british
        ? 'British'
        : 'American'
      : '';
  const compact = generallyShort && !tentative;
  add(
    'editing',
    'Editing',
    (spelling ? `${quantity(Math.max(british, american), 'spelling')} follow ${spelling} usage. ` : '') +
      (tiny >= 2
        ? `${tiny} sentences have four words or fewer.`
        : varied
          ? 'Sentence lengths vary widely in this selection.'
          : tentative
            ? 'Limited material for revision rules. Treat these as starting points.'
            : `Suggestions for preserving a typical sentence of ${quantity(mid, 'word')}.`),
    spelling
      ? `Follow ${spelling} spelling throughout, except in names and direct quotations.`
      : 'Keep the original spelling, tense and point of view unless asked to change them.',
    tiny >= 2
      ? 'Preserve deliberate fragments. Keep brief emphatic lines separate when tightening.'
      : varied
        ? 'Keep contrasts between long and short lines when tightening a passage.'
        : compact
          ? 'Cut repeated explanations before combining short sentences.'
          : 'Trim repeated explanations first. Keep clauses that clarify the writer’s reasoning.',
    recurring(turns, 0.05)
      ? 'Keep conjunctions at the start of sentences when they carry an argument forward.'
      : recurring(qualifiers, 0.05)
        ? 'Retain words that qualify a claim. Never turn a possibility into a certainty.'
        : 'Retain the writer’s unusual word choices. Remove filler before changing distinctive phrasing.',
    'Read the new opening and ending against the surrounding prose. Keep transitions natural.',
  );

  // Leave room for human adjustments. Remove whole lower-priority bullets
  // only. Never truncate a line or split a UTF-8 character.
  let total = files.reduce((sum, f) => sum + byteLength(f.text), 0);
  for (const minimum of [3, 2]) {
    for (const file of [...files].reverse()) {
      if (total <= 2300) break;
      if (file.text.split('\n- ').length <= minimum + 1) continue;
      const cut = file.text.lastIndexOf('\n- ') + 1;
      total -= byteLength(file.text.slice(cut));
      file.text = file.text.slice(0, cut);
    }
  }
  return { files, words };
}
module.exports = { profile };
