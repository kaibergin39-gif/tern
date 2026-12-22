'use strict';

// Statistical evidence for an instruction. Ranges always refer to the unmodified
// imported text (JavaScript UTF-16 offsets). Words from that text are never
// interpolated into a rule, its title or its explanation.
const sentences = new Intl.Segmenter('en', { granularity: 'sentence' });
const tokens = /[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:[’'][\p{L}\p{M}]+)*/gu;
const wordSegments = new Intl.Segmenter('en', { granularity: 'word' });
function wordsIn(s) {
  // Use dictionary boundaries where a run of letters may be many words.
  if (
    !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u.test(
      s,
    )
  )
    return (s.match(tokens) || []).length;
  let count = 0;
  for (const entry of wordSegments.segment(s)) if (entry.isWordLike) count++;
  return count;
}
const quoting =
  /“[^“”]+”|«[^«»]+»|「[^「」]+」|"[^"]+"|(?<!\p{L})‘[^‘’]*(?:’(?=\p{L})[^‘’]*)*’(?!\p{L})|(?<!\p{L})'[^']*(?:'(?=\p{L})[^']*)*'(?!\p{L})/gu;
const speechDash = /^[—–]\s*\p{L}/u;
const itemPattern = /^(?:[-*+•]|\d+[.)])\s+/;
const endWithStop = /[.。][’”"')»」]*$/u;
const endWithQuestion = /[?？][’”"')»」]*$/u;
const quantity = (n, singular) => n.toLocaleString('en') + ' ' + singular + (n === 1 ? '' : 's');
const sort = (numbers) => numbers.sort((a, b) => a - b);
const median = (a) => Math.round((a[(a.length - 1) >> 1] + a[a.length >> 1]) / 2);
const norm = (raw) => raw.toLowerCase().replaceAll('’', "'");
const range = (a, b) => ({ id: a.id, start: a.start, end: b.end });
const pair = (a, b) => ({ ...range(a, b), a, b });

// Keep a repeated word as evidence in the source passage only. A long word
// that survives this filter can be a useful bridge even in a change of topic.
const connective = new Set(
  (
    'their there where these which about after those could would should might still again thing things because ' +
    "other being going while through never really before every wouldn't don't didn't until without something " +
    'nothing another always first second third around between little everything maybe sometimes often under ' +
    'right behind enough though however finally later already yesterday tomorrow today'
  ).split(' '),
);
function carriesWord(p) {
  const words = p.a.voice.match(tokens)?.filter((s) => /^[a-z]{5,}$/.test(s) && !connective.has(s));
  if (!words?.length) return false;
  const old = new Set(words);
  return p.b.voice.match(tokens)?.some((s) => old.has(s));
}

// Every selected document contributes. For books, take the actual opening and
// ending plus spaced interior windows. Never join sentences across a cut.
function windows(text, limit) {
  if (text.length <= limit) return [[0, text.length]];
  const pieces = limit >= 16000 ? 5 : 3;
  const width = Math.floor(limit / pieces);
  return Array.from({ length: pieces }, (_, i) => {
    let start = Math.round(((text.length - width) * i) / (pieces - 1));
    let end = start + width;
    const seam = /[.!?。！？][”"’'»」)]*(?:\s+|$)|\n\s*\n|\s/g;
    const nearby = text.slice(start, Math.min(end, start + Math.floor(width / 3)));
    if (start) {
      const cut = nearby.match(/[.!?。！？][”"’'»」)]*\s+|\n\s*\n/) || nearby.match(/\s+/);
      if (cut) start += cut.index + cut[0].length;
      else if (/[\uDC00-\uDFFF]/.test(text[start])) start++;
    }
    if (end < text.length) {
      const area = text.slice(end - Math.floor(width / 3), end);
      let stop = 0,
        last = 0;
      for (const match of area.matchAll(seam)) {
        last = match.index + match[0].length;
        if (match[0].trim() || match[0].includes('\n\n')) stop = last;
      }
      if (stop || last) end -= area.length - (stop || last);
      else if (/[\uDC00-\uDFFF]/.test(text[end])) end--;
    }
    return [start, end];
  });
}
function speechIn(body, offset, id, speech) {
  function quote(text, at, mark) {
    const n = wordsIn(text);
    if (!n) return;
    const start = offset + at,
      end = start + text.length;
    const before = body.slice(Math.max(0, at - 45), at),
      after = body.slice(at + text.length, at + text.length + 45);
    const tag =
      /(?:\b(?:said|asked|replied|answered|whispered|shouted|muttered|called)\s*(?:\p{L}+)?\s*[,:]\s*$)/iu.test(
        before,
      ) ||
      /^\s*[,—-]?\s*(?:\p{L}+\s+)?(?:said|asked|replied|answered|whispered|shouted|muttered|called)\b/iu.test(
        after,
      );
    const direct =
      mark === 'dash' ||
      tag ||
      (!at && (/[.!?,…。！？][’”"'»」]$/u.test(text) || text.length === body.length));
    speech.push({
      id,
      start,
      end,
      n,
      mark,
      tag,
      direct,
      paragraph: { id, start: offset, end: offset + body.length },
    });
  }
  if (speechDash.test(body)) {
    quote(body, 0, 'dash');
    return ' '.repeat(body.length);
  }
  return body.replace(quoting, (text, ...rest) => {
    quote(text, rest.at(-2), text[0]);
    return ' '.repeat(text.length);
  });
}

function collect(samples) {
  const documents = (Array.isArray(samples) ? samples : []).filter(
    (s) => s && s.enabled !== false && typeof s.text === 'string' && s.text.trim(),
  );
  const limit = Math.max(300, Math.min(90000, Math.floor(480000 / Math.max(1, documents.length))));
  const lines = [],
    paragraphs = [],
    headings = [],
    lists = [],
    speech = [],
    openings = [],
    endings = [],
    inside = [],
    breaks = [];
  let words = 0,
    scannedWords = 0;
  for (const { text, id } of documents) {
    const total = wordsIn(text);
    words += total;
    let scanned = 0;
    for (const [a, b] of windows(text, limit)) {
      const sample = text.slice(a, b);
      scanned += wordsIn(sample);
      const first = lines.length;
      let previous = null;
      // Preserve source lengths even when replacing CRLF and hard wraps. In
      // particular, ordinary PDF line wraps must not create spurious paragraphs.
      const flat = sample.replace(/\r(?=\n)/g, ' ').replace(/\r/g, '\n');
      const blocks = flat.split(/\n(?:[ \t]*\n)+|\n(?=[ \t]*(?:#{1,6}\s|[-*+•]\s|\d+[.)]\s|[—–“"‘«「]))/u);
      let pos = 0;
      for (const raw of blocks) {
        const local = flat.indexOf(raw, pos);
        pos = local + raw.length;
        let offset = a + local + raw.length - raw.trimStart().length;
        let body = raw.trim();
        if (!body) continue;
        if (/^#{1,6}\s/.test(body)) {
          const title = body.split('\n')[0];
          headings.push({ id, start: offset, end: offset + title.length });
          const rest = body.slice(title.length).trimStart();
          offset += body.length - rest.length;
          body = rest;
          previous = null;
          if (!body) continue;
        }
        const bullet = body.match(itemPattern)?.[0];
        if (bullet) {
          lists.push({ id, start: offset, end: offset + body.length });
          offset += bullet.length;
          body = body.slice(bullet.length);
        }
        body = body.replace(/\n/g, ' ');
        const narration = speechIn(body, offset, id, speech);
        const units = [];
        for (const { index, segment } of sentences.segment(body)) {
          const clean = segment.trim();
          if (!/[\p{L}\p{N}]/u.test(clean)) continue;
          const start = index + segment.length - segment.trimStart().length;
          const end = start + clean.length;
          const last = units.at(-1);
          // ICU often splits a closing question from a lower-case attribution.
          if (last && /[?!][”"’'»]$/.test(body.slice(last.start, last.end)) && /^\p{Ll}/u.test(clean))
            last.end = end;
          else units.push({ start, end });
        }
        const rows = units.map(({ start, end }) => {
          const raw = body.slice(start, end),
            voice = norm(narration.slice(start, end).trim());
          return {
            id,
            start: offset + start,
            end: offset + end,
            raw,
            voice,
            n: wordsIn(raw),
            first: voice.match(tokens)?.[0] || '',
          };
        });
        if (!rows.length) continue;
        for (const row of rows) lines.push(row);
        const para = {
          ...range(rows[0], rows.at(-1)),
          count: rows.length,
          first: rows[0],
          last: rows.at(-1),
        };
        const complete = (a === 0 || local > 0) && (b === text.length || pos < sample.length);
        if (complete && !bullet) paragraphs.push(para);
        for (let i = 1; i < rows.length; i++) inside.push(pair(rows[i - 1], rows[i]));
        if (previous && !bullet) breaks.push(pair(previous, rows[0]));
        previous = bullet ? null : rows.at(-1);
      }
      if (lines.length > first) {
        if (!a) openings.push(lines[first]);
        if (b === text.length && lines.length > first + 1) endings.push(pair(lines.at(-2), lines.at(-1)));
      }
    }
    scannedWords += Math.min(total, scanned);
  }
  return {
    words,
    scannedWords,
    lines,
    paragraphs,
    headings,
    lists,
    speech,
    openings,
    endings,
    inside,
    breaks,
  };
}

// Prefer an independent second source over three hits from the same essay.
// Show adjacent sentences together whenever it is the relationship that matters.
function examples(rows) {
  const chosen = [];
  function append(r) {
    if (
      !r ||
      chosen.length === 3 ||
      chosen.some((s) => s.id === r.id && s.start === r.start && s.end === r.end)
    )
      return;
    chosen.push({ id: r.id, start: r.start, end: r.end });
  }
  for (const r of rows) {
    if (!chosen.some((s) => s.id === r.id)) append(r);
    if (chosen.length === 3) return chosen;
  }
  for (const r of rows) {
    append(r);
    if (chosen.length === 3) break;
  }
  return chosen;
}
function measureRules(samples) {
  const {
    words,
    scannedWords,
    lines,
    paragraphs,
    headings,
    lists,
    speech,
    openings,
    endings,
    inside,
    breaks,
  } = collect(samples);
  const rules = [],
    n = lines.length;
  const result = { words, scannedWords, rules };
  if (n < 2 || scannedWords < 8) return result;
  const add = (key, label, rule, evidence, rows) => {
    if (!rows.length) return;
    rules.push({ key, label, rule, evidence, sources: examples(rows), kind: 'measured' });
  };
  const recurring = (rows, base = n, frac = 0.1) => rows.length >= Math.max(2, Math.ceil(base * frac));
  const dist = sort(lines.map((r) => r.n)),
    mid = median(dist);
  const low = dist[Math.floor(n * 0.15)],
    high = dist[Math.ceil(n * 0.85) - 1];
  const plain = lines.filter((r) => r.voice && r.first);
  const english =
    plain.filter((r) =>
      /\b(?:the|they|he|she|we|you|i|in|my|a|an|were|was|have|with|for|to|had|can|of|would|but|by|on|when|from|is|it|at|as|and|that|there|will|his|her)\b/.test(
        r.voice,
      ),
    ).length >= Math.max(2, plain.length * 0.35);
  const narr = english ? plain : [];
  const hit = (re) => narr.filter((r) => re.test(r.voice));
  const adjacent = inside.concat(breaks);
  const wide = n >= 5 && high >= low + 7 && high >= low * 1.6 && high <= 60;
  if (n >= 3 && mid <= 50 && scannedWords >= 14) {
    const close = lines.filter((r) => r.n === mid);
    const typical = close.length
      ? close
      : lines.filter((r) => r.n === dist[(n - 1) >> 1] || r.n === dist[n >> 1]);
    const contrast = wide ? [lines.find((r) => r.n === low), lines.find((r) => r.n === high)] : [];
    const rhythm = wide
      ? 'Vary the beat around ' +
        quantity(mid, 'word') +
        '. Give some thoughts just ' +
        quantity(low, 'word') +
        ' and let others unfold over roughly ' +
        high +
        '.'
      : mid <= 9
        ? 'Keep each sentence close to a single beat, often around ' +
          quantity(mid, 'word') +
          '. Start fresh with the next thought.'
        : mid >= 21
          ? 'Let connected details develop inside the same sentence, often over ' +
            quantity(mid, 'word') +
            '. Save the full stop for a change in direction.'
          : 'Set a steady pace around ' +
            quantity(mid, 'word') +
            ' a sentence. Let each change in thought decide the next break.';
    add(
      'style',
      'Sentence rhythm',
      rhythm,
      'Across ' +
        quantity(n, 'sentence') +
        ', the median length is ' +
        quantity(mid, 'word') +
        '.' +
        (wide
          ? ' Shorter sentences run to about ' + quantity(low, 'word') + ' and longer ones to ' + high + '.'
          : ''),
      [...contrast, ...typical],
    );
  }
  const shortAfter = adjacent.filter((p) => p.a.n >= 10 && p.b.n <= p.a.n * 0.6);
  const longAfter = adjacent.filter((p) => p.b.n >= 10 && p.a.n <= p.b.n * 0.6);
  if (recurring(shortAfter, adjacent.length, 0.17) && shortAfter.length >= longAfter.length) {
    add(
      'style',
      'A shorter follow-up',
      'After a sentence that develops a detail, land the next thought in about half as many words.',
      'Across ' +
        quantity(adjacent.length, 'sentence pair') +
        ', ' +
        shortAfter.length +
        ' shorten by at least 40% after a line of ten words or more.',
      shortAfter,
    );
  } else if (recurring(longAfter, adjacent.length, 0.17)) {
    add(
      'style',
      'A longer follow-up',
      'State a thought briefly, then let the next sentence expand it with a longer observation.',
      'Across ' +
        quantity(adjacent.length, 'sentence pair') +
        ', ' +
        longAfter.length +
        ' move from a short line to one at least two thirds longer.',
      longAfter,
    );
  }
  const timeClauses = hit(/\b(?:while|when|before|until|after|as soon as|by the time)\b/);
  const conditional = hit(/\b(?:if|unless|provided that|as long as)\b/);
  const cause = hit(/\b(?:because|so that|as a result|therefore|which means)\b/);
  const sub = [
    [
      timeClauses,
      'Time cues',
      'Link events with a small cue about timing. Let the reader see what happened first without listing each step.',
      'words or phrases that place events in time',
    ],
    [
      conditional,
      'Conditions',
      'Keep the condition and its consequence together so the reader knows when the action applies.',
      'conditional phrasing',
    ],
    [
      cause,
      'Cause and effect',
      'Make the connection between a choice and its consequence explicit before moving on.',
      'an explicit cue for a cause or consequence',
    ],
  ].sort((a, b) => b[0].length - a[0].length)[0];
  if (recurring(sub[0], narr.length, 0.12))
    add(
      'style',
      sub[1],
      sub[2],
      sub[0].length +
        ' of ' +
        quantity(narr.length, 'sentence') +
        ' outside direct quotations contain ' +
        sub[3] +
        '.',
      sub[0],
    );
  const sensory = hit(
    /\b(?:saw|see|watch(?:ed)?|look(?:ed|ing)?|hear|heard|listen(?:ed)?|sounded|sound|touch(?:ed)?|felt|taste(?:d)?|smell(?:ed)?|smelt|scent|bright|glow(?:ed)?|shadow|dark|warm|cold|rough|soft|colour|color)\b/,
  );
  if (recurring(sensory, narr.length, 0.075))
    add(
      'style',
      'Sensory detail',
      'Give the reader a particular sight, sound or physical sensation before explaining its significance.',
      quantity(sensory.length, 'sentence') + ' contain a possible sensory cue in the narration.',
      sensory,
    );
  const comparisons = hit(/\b(?:as if|as though|like (?:a|an|the|some|two|one))\b/);
  if (recurring(comparisons, narr.length, 0.03))
    add(
      'style',
      'Comparisons',
      'When a detail needs sharpening, give it a brief comparison and then return to the subject.',
      quantity(comparisons.length, 'sentence') + ' contain a possible comparison outside quoted passages.',
      comparisons,
    );
  const pairStarts = english
    ? adjacent.filter((p) => p.a.first && p.a.first === p.b.first && p.a.voice !== p.b.voice)
    : [];
  if (recurring(pairStarts, adjacent.length, 0.07))
    add(
      'style',
      'Repeated openings',
      'Reuse an opening word across neighbouring sentences when building a sequence. Let the endings carry the differences.',
      quantity(pairStarts.length, 'adjacent pair') + ' share a first word outside quotes.',
      pairStarts,
    );
  else if (narr.length >= 8) {
    const variety = new Set(narr.map((r) => r.first)).size;
    if (variety / narr.length >= 0.8)
      add(
        'style',
        'Varied openings',
        'Vary the first word of neighbouring sentences. Move a detail, a person or a time cue into the opening position.',
        quantity(narr.length, 'sentence') +
          ' in the narration begin with ' +
          quantity(variety, 'different word') +
          '.',
        inside.filter((p) => p.a.first && p.b.first && p.a.first !== p.b.first),
      );
  }
  // Viewpoint evidence uses the narrator's own language rather than speech.
  const persons = [
    [
      'first-person singular',
      /\b(?:i|me|my|mine|myself)\b/,
      'Let “I” or “my” locate personal observations. Keep the account within the narrator’s own experience.',
    ],
    [
      'first-person plural',
      /\b(?:we|us|our|ours|ourselves)\b/,
      'Use “we” to frame shared experiences or decisions. Make the group clear early.',
    ],
    [
      'second-person',
      /\b(?:you|yours?|yourself|yourselves)\b/,
      'Bring the reader into the piece with “you”, especially when describing their choices.',
    ],
    [
      'third-person',
      /\b(?:he|she|they|them|their|him|her|his|hers)\b/,
      'Keep the narration close to the people in the scene. Describe their actions in the third person.',
    ],
  ]
    .map(([label, re, rule]) => ({ label, rule, rows: hit(re) }))
    .sort((a, b) => b.rows.length - a.rows.length);
  const leader = persons[0],
    second = persons[1];
  if (recurring(leader.rows, narr.length, 0.17) && leader.rows.length > second.rows.length) {
    add(
      'tone',
      'Narrative pronouns',
      leader.rule,
      'Outside quotes, ' +
        leader.label +
        ' pronouns appear in ' +
        leader.rows.length +
        ' of ' +
        quantity(narr.length, 'sentence') +
        ', more than any other group.',
      leader.rows,
    );
  }
  const past = hit(
    /\b(?:was|were|had|did|went|saw|came|took|held|knew|made|gave|thought|left|said|wrote|felt|told|stood|found|heard|lay|sat|[a-z]{3,}(?:ted|ked|ped|wed|ned|ved|sed|led|red|ged|hed))\b/,
  );
  const present = hit(
    /\b(?:is|are|am|has|does|goes|sees|comes|takes|stands|finds|feels|holds|knows|makes|looks|waits|writes)\b/,
  );
  if (past.length >= Math.max(3, narr.length * 0.45, present.length * 2))
    add(
      'tone',
      'Looking back',
      'When recounting events, use past tense as the baseline. Signal a move into the present clearly.',
      past.length +
        ' of ' +
        quantity(narr.length, 'sentence') +
        ' in the narration contain likely past-tense forms.',
      past,
    );
  else if (present.length >= Math.max(3, narr.length * 0.5, past.length * 2))
    add(
      'tone',
      'Present tense',
      'Use the present tense to describe the current situation. Mark a change in time before shifting tense.',
      present.length +
        ' of ' +
        quantity(narr.length, 'sentence') +
        ' in the narration contain likely present-tense forms.',
      present,
    );
  const contracted = hit(/\b(?:[a-z]+'(?:re|ve|ll|d|m|t)|(?:it|he|she|that|there|what|here|who|let)'s)\b/);
  const expanded = hit(
    /\b(?:(?:i|we|you|they) (?:will|have|would|are|am)|(?:do|did|have|is|was|will|can|would|could|should|are|were) not|cannot)\b/,
  );
  if (recurring(contracted, narr.length, 0.08) && contracted.length >= 2 * expanded.length)
    add(
      'tone',
      'Spoken register',
      'Use contractions for everyday verbs and negatives, even outside dialogue.',
      quantity(contracted.length, 'sentence') +
        ' contain contractions outside speech. Common expanded forms appear in ' +
        quantity(expanded.length, 'sentence') +
        '.',
      contracted,
    );
  else if (recurring(expanded, narr.length, 0.08) && expanded.length >= 2 * contracted.length)
    add(
      'tone',
      'Measured register',
      'Write auxiliary verbs and negatives in full in the narration. Keep conversational contractions for speech.',
      quantity(expanded.length, 'sentence') +
        ' use common expanded forms outside speech. Contractions appear in ' +
        quantity(contracted.length, 'sentence') +
        '.',
      expanded,
    );
  const requests = hit(
    /^(?:please |ask |keep |call |bring |add |check |choose |leave |look |send |take |make |share |reply |give |read |let |use |email |write |put |start |open |review |try )|\bplease\b/,
  );
  if (recurring(requests, narr.length, 0.12))
    add(
      'tone',
      'Clear requests',
      'Make a request with an action verb. Keep the object and any deadline close to it.',
      quantity(requests.length, 'sentence') + ' begin with a possible request or contain “please”.',
      requests,
    );
  const qualifiers = hit(/\b(?:perhaps|possibly|probably|could|might|maybe|seems?|apparently|likely)\b/);
  if (recurring(qualifiers, narr.length, 0.08))
    add(
      'editing',
      'Degrees of certainty',
      'Keep qualifiers when they mark doubt. Recheck that shortening a line has left the strength of the claim intact.',
      quantity(qualifiers.length, 'sentence') + ' include a word that can temper a claim.',
      qualifiers,
    );
  const calendar = hit(
    /\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|\d{1,2}:\d{2}\s*(?:am|pm)?|\d{1,2}\s*(?:am|pm))\b/,
  );
  if (recurring(calendar, narr.length, 0.08))
    add(
      'editing',
      'Days and times',
      'Keep a named day or exact time beside the action it belongs to. Retain the timing supplied in the brief.',
      quantity(calendar.length, 'sentence') + ' name a day of the week or give a clock time.',
      calendar,
    );

  const withComma = lines.filter((r) => /[,，、]/u.test(r.raw));
  const manyCommas = withComma.filter((r) => (r.raw.match(/[,，、]/gu) || []).length >= 2);
  const sparse = withComma.length <= n * 0.18;
  if (n >= 5 && mid <= 60) {
    const multi = manyCommas.length >= Math.max(2, n * 0.25);
    add(
      'punctuation',
      'Comma rhythm',
      multi
        ? 'Use several light comma pauses to hold related details inside a longer sentence.'
        : sparse
          ? 'Keep most sentences free of commas. Give each new thought a clean start.'
          : 'Give a sentence one natural pause with a comma. Keep simpler statements uninterrupted.',
      withComma.length
        ? 'A comma appears in ' +
            withComma.length +
            ' of ' +
            quantity(n, 'sentence') +
            '. ' +
            (manyCommas.length
              ? 'Multiple commas appear in ' + quantity(manyCommas.length, 'sentence') + '.'
              : 'None have more than one.')
        : 'No commas appear across ' + quantity(n, 'sentence') + '.',
      multi ? manyCommas : sparse ? lines.filter((r) => !/[,，、]/u.test(r.raw)) : withComma,
    );
  }
  const questions = lines.filter((r) => endWithQuestion.test(r.raw));
  const answers = adjacent.filter((p) => endWithQuestion.test(p.a.raw) && endWithStop.test(p.b.raw));
  const exclamations = lines.filter((r) => /[!！][’”"')»」]*$/u.test(r.raw));
  const full = lines.filter((r) => endWithStop.test(r.raw));
  if (recurring(answers, questions.length, 0.5) && questions.length >= n * 0.12)
    add(
      'structure',
      'Question and answer',
      'Use a question to open a turn in the piece. Follow immediately with a statement that takes it further.',
      quantity(answers.length, 'question') + ' lead directly into a statement.',
      answers,
    );
  else if (recurring(questions, n, 0.1))
    add(
      'punctuation',
      'Questions',
      'Let an occasional question stand as a sentence of its own to shift the reader’s attention.',
      questions.length + ' of ' + quantity(n, 'sentence') + ' end in a question mark.',
      questions,
    );
  if (recurring(exclamations, n, 0.1))
    add(
      'punctuation',
      'Emphasis',
      'Use an exclamation mark to give selected moments a stronger lift than the surrounding sentences.',
      exclamations.length + ' of ' + quantity(n, 'sentence') + ' end in an exclamation mark.',
      exclamations,
    );
  if (n >= 7 && full.length >= n * 0.9 && !questions.length && !exclamations.length)
    add(
      'punctuation',
      'Full stops',
      'Let statements finish quietly with full stops. Use the wording itself to carry emphasis.',
      full.length +
        ' of ' +
        quantity(n, 'sentence') +
        ' end with a full stop. No question or exclamation endings were found.',
      full,
    );
  const marks = [
    [
      'Dashes',
      /\S\s*—\s*\S/u,
      'Use an em dash where a sentence changes direction or breaks off into an aside.',
      'an internal em dash',
    ],
    [
      'Linked clauses',
      /[;；]/u,
      'Join two closely related thoughts with a semicolon when the second develops the first.',
      'a semicolon',
    ],
    [
      'Introductions',
      /[:：](?!\d)/u,
      'Set up a detail, explanation or list with a colon after a complete thought.',
      'a colon outside a clock time',
    ],
    [
      'Asides',
      /[（(][^()（）]+[)）]/u,
      'Tuck a qualification or side observation into parentheses, then pick up the main thread.',
      'parentheses',
    ],
    [
      'Suspended thoughts',
      /…|\.{3}/u,
      'Let a pause or an unfinished thought trail into an ellipsis.',
      'an ellipsis',
    ],
  ];
  for (const [label, re, rule, desc] of marks) {
    const instances = lines.filter((r) => re.test(r.raw));
    if (!recurring(instances, n, 0.02)) continue;
    const spaced = label === 'Dashes' ? instances.filter((r) => /\s—\s/.test(r.raw)) : [];
    const spacing = spaced.length >= instances.length * 0.8;
    add(
      'punctuation',
      label,
      spacing ? 'Leave a space on both sides of an em dash when a sentence turns into an aside.' : rule,
      quantity(instances.length, 'sentence') +
        ' contain ' +
        desc +
        '.' +
        (spacing ? ' ' + spaced.length + ' use spaces on both sides.' : ''),
      spacing ? spaced : instances,
    );
  }

  const intro = english ? openings.filter((r) => /^(?:i|my|we|our)\b/.test(r.voice)) : [];
  const introQuestions = openings.filter((r) => endWithQuestion.test(r.raw));
  const orient = english
    ? openings.filter((r) =>
        /^(?:in|on|at|before|after|when|by|during|while|that (?:night|day|morning)|yesterday|last (?:week|month|year)|this (?:morning|week|month|year))\b/.test(
          r.voice,
        ),
      )
    : [];
  if (recurring(introQuestions, openings.length, 0.6))
    add(
      'structure',
      'Opening question',
      'Open with a question that sets the problem the piece will explore.',
      introQuestions.length + ' of ' + quantity(openings.length, 'piece') + ' open with a question.',
      introQuestions,
    );
  else if (recurring(intro, openings.length, 0.6))
    add(
      'structure',
      'Personal openings',
      'Start inside a personal observation. Let the narrator’s relation to the subject appear in the opening line.',
      intro.length +
        ' of ' +
        quantity(openings.length, 'piece') +
        ' open with a first-person pronoun or possessive.',
      intro,
    );
  else if (recurring(orient, openings.length, 0.5))
    add(
      'structure',
      'Orientation',
      'Open with a short cue about place, time or circumstance before introducing the main action.',
      orient.length +
        ' of ' +
        quantity(openings.length, 'piece') +
        ' start with a possible setting or timing cue.',
      orient,
    );
  const leads = openings.filter((r) => r.n >= 10);
  if (recurring(leads, openings.length, 0.75) && mid <= 9)
    add(
      'structure',
      'Opening pace',
      'Give the first sentence more room to establish the subject. Settle into a quicker rhythm afterwards.',
      leads.length +
        ' of ' +
        quantity(openings.length, 'piece') +
        ' open with ten or more words. The overall median is ' +
        quantity(mid, 'word') +
        '.',
      leads,
    );
  if (paragraphs.length >= 3) {
    const counts = sort(paragraphs.map((p) => p.count));
    const typical = median(counts);
    const singles = paragraphs.filter((p) => p.count === 1);
    const near = paragraphs.filter((p) => p.count === typical);
    const refs = near.length ? near : paragraphs.filter((p) => p.count === counts[(counts.length - 1) >> 1]);
    add(
      'structure',
      'Paragraph shape',
      typical === 1
        ? 'Give a single thought its own paragraph. Use the space between lines to separate changes of focus.'
        : typical <= 5
          ? 'Build a paragraph around roughly ' +
            quantity(typical, 'sentence') +
            '. Develop one thought before breaking for the next.'
          : 'Let an idea develop over several linked sentences before a paragraph break. Keep related details together.',
      'The median length is ' +
        quantity(typical, 'sentence') +
        ' across ' +
        quantity(paragraphs.length, 'paragraph') +
        '. ' +
        (singles.length > 0
          ? quantity(singles.length, 'paragraph') +
            (singles.length === 1 ? ' stands' : ' stand') +
            ' as a single sentence.'
          : 'All contain multiple sentences.'),
      refs,
    );
    if (typical > 1 && recurring(singles, paragraphs.length, 0.17))
      add(
        'structure',
        'Isolated lines',
        'Set a pivotal sentence apart as a paragraph of its own between fuller passages.',
        singles.length + ' of ' + quantity(paragraphs.length, 'paragraph') + ' contain just one sentence.',
        singles,
      );
  }
  const shifts = english
    ? breaks.filter((p) =>
        /^(?:later|then|now|after|before|suddenly|meanwhile|next|finally|by (?:then|the time|morning|night)|the (?:next|following) (?:day|morning|week|night|year))\b/.test(
          p.b.voice,
        ),
      )
    : [];
  const pivots = english
    ? adjacent.filter((p) =>
        /^(?:but|yet|still|however|instead|except|although|nevertheless|on the other hand|even so|rather)\b/.test(
          p.b.voice,
        ),
      )
    : [];
  const within = hit(/[,;—]\s*(?:but|yet|however|although|except|even though|instead|rather than|whereas)\b/);
  const links = english ? adjacent.filter((p) => /^(?:so|and|or|then)\b/.test(p.b.voice)) : [];
  const bridges = english ? breaks.filter(carriesWord) : [];
  if (recurring(bridges, breaks.length, 0.15))
    add(
      'structure',
      'Word echoes',
      'Open a paragraph by reusing a word from the previous closing line, then develop the idea further.',
      bridges.length +
        ' of ' +
        quantity(breaks.length, 'paragraph break') +
        ' repeat a word of at least five letters across the break, excluding common linking words.',
      bridges,
    );
  if (recurring(shifts, breaks.length, 0.2))
    add(
      'structure',
      'Shifts in time',
      'Mark a shift in time at the beginning of a new paragraph. Resume the action directly after the time cue.',
      shifts.length +
        ' of ' +
        quantity(breaks.length, 'paragraph break') +
        ' lead into a possible sequence or time marker.',
      shifts,
    );
  if (recurring(within, narr.length, 0.07) && within.length > pivots.length)
    add(
      'style',
      'Mid-sentence turns',
      'Keep a claim and its qualification together. Let a brief pause signal the turn into a contrasting clause.',
      quantity(within.length, 'sentence') +
        ' contain a contrast marker just after a comma, semicolon or dash.',
      within,
    );
  else if (recurring(pivots, adjacent.length, 0.07))
    add(
      'structure',
      'Turns in thought',
      'State the first side plainly, then open a fresh sentence with a word of contrast to qualify or overturn it.',
      quantity(pivots.length, 'sentence') + ' begin with a possible contrast marker after a prior sentence.',
      pivots,
    );
  if (recurring(links, adjacent.length, 0.1) && !recurring(shifts, breaks.length, 0.2))
    add(
      'structure',
      'Linked sentences',
      'Let a sentence begin with a short linking word to carry the previous thought across a full stop.',
      quantity(links.length, 'sentence') + ' start with “and”, “or”, “then” or “so” after an earlier line.',
      links,
    );
  const curtailed = endings.filter((p) => p.b.n < mid * 0.8);
  const expandedEnd = endings.filter((p) => p.b.n >= mid * 1.5 && p.b.n >= p.a.n + 5);
  if (recurring(curtailed, endings.length, 0.6))
    add(
      'structure',
      'Closing cadence',
      'Let the last sentence run shorter than the usual beat. Stop on that line without explaining it again.',
      curtailed.length +
        ' of ' +
        quantity(endings.length, 'multi-sentence piece') +
        ' finish with fewer than ' +
        quantity(Math.ceil(mid * 0.8), 'word') +
        '. The overall median is ' +
        mid +
        '.',
      curtailed,
    );
  else if (recurring(expandedEnd, endings.length, 0.6))
    add(
      'structure',
      'Closing cadence',
      'Open up the final sentence. Bring the closing details into one longer line after a shorter lead-in.',
      expandedEnd.length +
        ' of ' +
        quantity(endings.length, 'multi-sentence piece') +
        ' close with at least 1.5 times the median sentence length and a shorter preceding sentence.',
      expandedEnd,
    );
  if (headings.length >= 2)
    add(
      'structure',
      'Section headings',
      'Use short headings to signal a change of topic before the next passage begins.',
      quantity(headings.length, 'Markdown heading') + ' mark sections in the selected writing.',
      headings,
    );
  if (lists.length >= 3)
    add(
      'structure',
      'Lists',
      'Put parallel items on separate lines when giving a sequence or a group of options.',
      quantity(lists.length, 'line') + ' start with bullets or numbering.',
      lists,
    );

  const direct = speech.filter((q) => q.direct);
  if (direct.length >= 2) {
    const typical = median(sort(direct.map((q) => q.n)));
    const ref = direct.filter((q) => q.n === typical);
    add(
      'dialogue',
      'Length of speech',
      typical <= 9
        ? 'Keep most spoken turns short, often around ' +
            quantity(typical, 'word') +
            '. Leave room for a reaction before the reply.'
        : 'Give a speaker room to develop a thought before the next reply, often around ' +
            quantity(typical, 'word') +
            ' at a time.',
      'Across ' +
        quantity(direct.length, 'possible speech span') +
        ', the median is ' +
        quantity(typical, 'word') +
        '.',
      ref.length ? ref : direct,
    );
    const forms = [
      ['“', 'curly double quotation marks'],
      ['‘', 'curly single quotation marks'],
      ['"', 'straight double quotation marks'],
      ["'", 'straight single quotation marks'],
      ['«', 'guillemets'],
      ['「', 'corner brackets'],
      ['dash', 'a leading dash'],
    ];
    for (const [mark, label] of forms) {
      const same = direct.filter((q) => q.mark === mark);
      if (recurring(same, direct.length, 0.65))
        add(
          'dialogue',
          'Speech marks',
          mark === 'dash'
            ? 'Give each new speaker a fresh line with a leading dash.'
            : 'Use ' + label + ' for direct speech.',
          same.length + ' of ' + quantity(direct.length, 'possible speech span') + ' use ' + label + '.',
          same,
        );
    }
    const tags = direct.filter((q) => q.tag);
    if (recurring(tags, direct.length, 0.3))
      add(
        'dialogue',
        'Speech tags',
        'Keep the attribution beside the line it identifies. Favour a plain speech verb when the speaker needs naming.',
        tags.length +
          ' of ' +
          quantity(direct.length, 'possible speech span') +
          ' sit beside a common speech verb.',
        tags.map((q) => q.paragraph),
      );
  }
  const tiny = lines.filter((r) => r.n <= 4);
  if (recurring(tiny, n, 0.13))
    add(
      'editing',
      'Short lines',
      'Preserve deliberate lines of four words or fewer when tightening the passage. Avoid folding them into longer sentences.',
      tiny.length + ' of ' + quantity(n, 'sentence') + ' have four words or fewer.',
      tiny,
    );
  else if (wide && shortAfter.length + longAfter.length >= 2)
    add(
      'editing',
      'Preserve contrast',
      'When cutting, keep the contrast between brief statements and longer lines. Trim inside the longer sentence first.',
      quantity(shortAfter.length + longAfter.length, 'adjacent sentence pair') +
        ' differ by at least 40% of the longer sentence’s length.',
      [...shortAfter, ...longAfter],
    );
  const uk = hit(
    /\b(?:colours?|favour(?:s|ite)?|honour|centre|metres?|theatre|neighbour(?:s|hood)?|labour|behaviour|organise[ds]?|realise[ds]?)\b/,
  );
  const us = hit(
    /\b(?:colors?|favor(?:s|ite)?|honor|center|meters?|theater|neighbor(?:s|hood)?|labor|behavior|organize[ds]?|realize[ds]?)\b/,
  );
  if ((uk.length >= 2 && !us.length) || (us.length >= 2 && !uk.length)) {
    const label = uk.length ? 'British' : 'American',
      rows = uk.length ? uk : us;
    add(
      'editing',
      'Spelling',
      'Preserve ' + label + ' spelling in the prose. Leave supplied quotations and proper names intact.',
      quantity(rows.length, 'sentence') + ' show common ' + label + ' spelling cues outside quotations.',
      rows,
    );
  }
  return result;
}
module.exports = { measureRules };
