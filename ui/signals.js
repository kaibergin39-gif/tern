'use strict';
// Local suggestions only. Every returned instruction and explanation comes
// from this small vocabulary. Drafts and prompts never become rules verbatim.
(() => {
  const tips = {
    dash: ['punctuation', 'Avoid em dashes. Use commas or full stops for pauses.', 'You removed an em dash.'],
    serial: [
      'punctuation',
      'Use the Oxford comma in lists of three or more items.',
      'You added a comma before the final item in a list.',
    ],
    noSerial: [
      'punctuation',
      'Omit the Oxford comma unless it prevents ambiguity.',
      'You removed a comma before the final item in a list.',
    ],
    exclamation: ['punctuation', 'Use exclamation marks sparingly.', 'You removed an exclamation mark.'],
    semicolon: [
      'punctuation',
      'Use full stops instead of semicolons between complete thoughts.',
      'You replaced a semicolon with a full stop.',
    ],
    contract: [
      'tone',
      'Use natural contractions in everyday language.',
      'You changed a full phrase to a contraction.',
    ],
    expand: ['tone', 'Write out contractions in full.', 'You expanded a contraction.'],
    short: [
      'style',
      'Use shorter sentences. Give each thought room to stand on its own.',
      'You split a long sentence into shorter ones.',
    ],
    paragraph: [
      'structure',
      'Break up longer paragraphs when the thought shifts.',
      'You put a paragraph break between sentences.',
    ],
    tighten: [
      'editing',
      'Trim unnecessary intensifiers when revising.',
      'You removed an intensifier without changing the rest of the sentence.',
    ],
    noExclamation: ['punctuation', 'Avoid exclamation marks.'],
    warm: ['tone', 'Keep the tone warm.'],
    formal: ['tone', 'Use a formal tone.'],
    direct: ['tone', 'Keep the tone direct and matter-of-fact.'],
    conversational: ['tone', 'Use a conversational tone.'],
    concise: ['editing', 'Cut redundant wording while preserving meaning.'],
    dialogue: ['dialogue', 'Keep dialogue natural and easy to say aloud.'],
    speaker: ['dialogue', 'Start a new paragraph whenever the speaker changes.'],
    active: ['style', 'Prefer the active voice.'],
    spelling: ['editing', 'Keep the writer’s original spelling when editing.'],
  };
  function suggestion(id, requested = false) {
    if (!id) return null;
    const [key, rule, reason] = tips[id];
    return {
      key,
      rule,
      reason: requested ? 'Your direction describes a preference you could reuse.' : reason,
    };
  }

  // Require an entire, unambiguous direction. A substring in an anecdote,
  // quotation or project-specific instruction is not a lasting preference.
  const requests = [
    [/^(?:avoid|remove|skip|no|never use|do not use|don't use) (?:any |all )?em[ -]?dashes$/, 'dash'],
    [
      /^(?:avoid|remove|skip|no|never use|do not use|don't use) (?:the |any |all )?(?:oxford|serial) commas?$/,
      'noSerial',
    ],
    [/^(?:use|include|prefer|add) (?:the |an? )?(?:oxford|serial) commas?$/, 'serial'],
    [/^(?:avoid|remove|no|never use) (?:all )?exclamation (?:points|marks)$/, 'noExclamation'],
    [/^(?:use fewer|cut down on) exclamation (?:points|marks)$/, 'exclamation'],
    [/^(?:avoid|remove|no|never use|do not use|don't use) semicolons$/, 'semicolon'],
    [/^(?:use|prefer) (?:natural |more )?contractions$/, 'contract'],
    [/^(?:avoid|remove|expand|no|never use|do not use|don't use|write out) (?:all )?contractions$/, 'expand'],
    [/^(?:use|write|prefer) short(?:er)? sentences$|^keep (?:the )?sentences short$/, 'short'],
    [/^(?:use|write|prefer) short(?:er)? paragraphs$|^keep (?:the )?paragraphs short$/, 'paragraph'],
    [/^(?:trim|remove|avoid|cut) (?:unnecessary |redundant )?intensifiers$/, 'tighten'],
    [/^(?:use a warm(?:er)? tone|keep (?:the )?tone warm|make the tone warmer)$/, 'warm'],
    [/^(?:use a formal tone|keep (?:the )?tone formal|make the tone more formal)$/, 'formal'],
    [/^(?:use a direct tone|keep (?:the )?tone direct|make the tone more direct)$/, 'direct'],
    [
      /^(?:use a conversational tone|keep (?:the )?tone conversational|make the tone more conversational)$/,
      'conversational',
    ],
    [/^(?:remove|cut|trim) (?:redundant wording|unnecessary words|redundancy)$/, 'concise'],
    [
      /^(?:keep (?:the )?dialogue natural|use natural dialogue|make (?:the )?dialogue more natural)$/,
      'dialogue',
    ],
    [/^(?:start a )?new paragraph (?:for each (?:new )?speaker|when the speaker changes)$/, 'speaker'],
    [/^(?:use|prefer) (?:the )?active voice$/, 'active'],
    [/^(?:keep|preserve) (?:the |my )?original spelling$/, 'spelling'],
  ];
  function fromRequest(text) {
    if (typeof text !== 'string' || text.length > 180) return null;
    const line = text
      .trim()
      .toLowerCase()
      .replaceAll('’', "'")
      .replace(/[ \t]+/g, ' ')
      .replace(/^(?:please,? )?(?:always )?/, '')
      .replace(/[.!]$/, '');
    return suggestion(requests.find(([pattern]) => pattern.test(line))?.[1], true);
  }

  // Category picker for a user-initiated action. No instruction is created.
  function classify(text) {
    const direct = fromRequest(text);
    if (direct) return direct.key;
    const s = typeof text === 'string' ? text.toLowerCase().slice(0, 2000) : '';
    if (
      /\b(?:punctuation|commas?|dashes|dash|semicolons?|colons?|apostrophes?|ellips[ie]s|full stops?|periods?|quotation marks?|exclamation|question marks?)\b|[—–]/.test(
        s,
      )
    )
      return 'punctuation';
    if (/\b(?:dialog(?:ue)?|speakers?|speech|conversations?|spoken|characters? (?:say|speak)|said)\b/.test(s))
      return 'dialogue';
    if (
      /\b(?:tone|warm(?:er|th)?|friendl(?:y|ier)|formal|casual|conversational|direct|humou?r|contractions?|personable|playful|dry|voice|first person|second person|third person)\b/.test(
        s,
      )
    )
      return 'tone';
    if (
      /\b(?:structure|paragraphs?|sections?|headings?|chapters?|scenes?|openings?|closings?|endings?|transitions?|outline|line breaks?)\b/.test(
        s,
      )
    )
      return 'structure';
    if (
      /\b(?:edit(?:ing|s)?|revis(?:e|ing|ion)|proofread|tighten|shorten|trim|cut|remove|redundanc\w*|repetit\w*|grammar|spelling|typos?|adverbs?|preserve)\b/.test(
        s,
      )
    )
      return 'editing';
    return 'style';
  }

  const expansions = new Map([
    ["can't", 'cannot'],
    ["won't", 'will not'],
    ["shan't", 'shall not'],
    ["i'm", 'i am'],
    ["it's", 'it is'],
    ["that's", 'that is'],
    ["he's", 'he is'],
    ["she's", 'she is'],
  ]);
  for (const verb of [
    'do',
    'does',
    'did',
    'is',
    'was',
    'were',
    'are',
    'has',
    'have',
    'had',
    'could',
    'would',
    'should',
    'must',
  ])
    expansions.set(verb + "n't", verb + ' not');
  for (const subject of ['i', 'we', 'you', 'they', 'he', 'she', 'it']) {
    expansions.set(subject + "'ll", subject + ' will');
    if (['i', 'we', 'you', 'they'].includes(subject)) expansions.set(subject + "'ve", subject + ' have');
    if (['we', 'you', 'they'].includes(subject)) expansions.set(subject + "'re", subject + ' are');
  }
  function expand(s) {
    let count = 0;
    const full = s.replace(/\b[a-z]+'[a-z]+\b/g, (word) => {
      if (!expansions.has(word)) return word;
      count++;
      return expansions.get(word);
    });
    return { full, count };
  }
  function removedIntensifier(a, b) {
    const intensifier = /\b(?:very|really|extremely|incredibly|exceptionally|utterly) (?=[a-z])/g;
    for (const match of a.matchAll(intensifier)) {
      if (a.slice(0, match.index) + a.slice(match.index + match[0].length) === b) return true;
    }
    return false;
  }
  function normalize(s) {
    return s
      .toLowerCase()
      .replaceAll('’', "'")
      .replace(/\r\n?/g, '\n')
      .replace(/[^\S\n]+/g, ' ')
      .trim();
  }
  const word = /[\p{L}\p{M}\p{N}]+(?:'[\p{L}\p{M}]+)*/gu;
  function gaps(s, tokens) {
    return tokens.map((t, i) => {
      const gap = s.slice(t.index + t[0].length, tokens[i + 1]?.index);
      return gap.trim() + (/\n[ \t]*\n/.test(gap) ? '\n\n' : '');
    });
  }
  function list(tokens, spaces, i) {
    if (!['and', 'or', 'nor'].includes(tokens[i + 1]?.[0]) || !tokens[i + 2]) return false;
    const clause = /^(?:and|but|or|if|then|that|because|so|when|while|i|you|he|she|it|we|they)$/;
    if (clause.test(tokens[i + 2][0])) return false;
    for (let j = i; j > 0 && i - j < 4; j--) {
      if (clause.test(tokens[j][0])) return false;
      if (spaces[j - 1] === ',') return true;
      if (spaces[j - 1]) return false;
    }
    return false;
  }
  function longSentence(g, i) {
    let a = i,
      b = i;
    while (a > 0 && !/[.!?\n]/.test(g[a - 1])) a--;
    while (b < g.length - 1 && !/[.!?\n]/.test(g[b])) b++;
    return i - a >= 3 && b - i >= 4 && b - a + 1 >= 14;
  }
  function gapChange(tokens, g, i, replacement) {
    const old = g[i];
    if (old === '—' && ['', ',', '.'].includes(replacement) && i + 1 < tokens.length) return 'dash';
    if (old === ';' && replacement === '.' && i + 1 < tokens.length) return 'semicolon';
    if (
      /^!+["”']?$/.test(old) &&
      (replacement === old.replace(/^!+/, '.') || (!replacement && i === tokens.length - 1))
    )
      return 'exclamation';
    if (((old === ',' && !replacement) || (!old && replacement === ',')) && list(tokens, g, i))
      return old ? 'noSerial' : 'serial';
    if (/^[.!?]["”']?$/.test(old) && replacement === old + '\n\n' && i >= 2 && i + 3 < tokens.length)
      return 'paragraph';
    if ((old === ',' || !old) && replacement === '.' && longSentence(g, i)) return 'short';
    return null;
  }

  function fromEdit(before, after, request = '') {
    if (
      typeof before !== 'string' ||
      typeof after !== 'string' ||
      before === after ||
      !before.trim() ||
      !after.trim()
    )
      return null;
    const explicit = fromRequest(request);
    if (explicit) return explicit;
    // Keep comparisons local to the edit on long drafts. Never infer a
    // preference across multiple distant rewrites or arbitrary new prose.
    let start = 0,
      end = 0;
    while (start < before.length && start < after.length && before[start] === after[start]) start++;
    while (
      end < Math.min(before.length, after.length) - start &&
      before[before.length - 1 - end] === after[after.length - 1 - end]
    )
      end++;
    if (Math.max(before.length, after.length) - start - end > 1200) return null;
    const left = Math.max(0, start - 400),
      right = Math.max(0, end - 400);
    const a = normalize(before.slice(left, before.length - right));
    const b = normalize(after.slice(left, after.length - right));
    if (a === b || !a || !b) return null;
    const oldPhrases = expand(a),
      newPhrases = expand(b);
    if (oldPhrases.full === newPhrases.full && oldPhrases.count !== newPhrases.count)
      return suggestion(oldPhrases.count < newPhrases.count ? 'contract' : 'expand');
    if (removedIntensifier(a, b) && (b.match(word) || []).length >= 3) return suggestion('tighten');

    const x = [...a.matchAll(word)],
      y = [...b.matchAll(word)];
    if (
      x.length < 2 ||
      x.length !== y.length ||
      x.some((t, i) => t[0] !== y[i][0]) ||
      a.slice(0, x[0].index) !== b.slice(0, y[0].index)
    )
      return null;
    const prior = gaps(a, x),
      next = gaps(b, y);
    let id;
    for (let i = 0; i < prior.length; i++) {
      if (prior[i] === next[i]) continue;
      const change = gapChange(x, prior, i, next[i]);
      if (!change || (id && change !== id)) return null;
      id = change;
    }
    return suggestion(id);
  }

  const api = { fromEdit, fromRequest, classify };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.TernSignals = api;
})();
