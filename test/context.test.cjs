'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { checkContext } = require('../lib/context.cjs');
const { buildPrompt } = require('../lib/voice.cjs');

const socketPath = '/tmp/tern-fixture/writer.sock';
function prompt(bytes) {
  return [
    { role: 'system', content: 'Write.' },
    { role: 'user', content: 'x'.repeat(bytes - 6) },
  ];
}
function mock(t, replies) {
  const calls = [];
  t.mock.method(http, 'request', (options, response) => {
    const req = new EventEmitter();
    req.setTimeout = () => {};
    req.end = (data) => {
      calls.push({ options, data: JSON.parse(data) });
      const reply = replies.shift();
      const stream = Object.assign(new PassThrough(), { statusCode: reply?.status || 200 });
      response(stream);
      stream.end(reply?.raw ?? JSON.stringify(reply?.body ?? {}));
    };
    return req;
  });
  return calls;
}

test('small prompts have enough room for both pinned templates and use no extra requests', async (t) => {
  const calls = mock(t, []);
  await checkContext({ socketPath, messages: prompt(6800), maxTokens: 1000 });
  assert.equal(calls.length, 0);
});

test('over the byte fast path, checks actual template and reserves the entire reply on the private socket', async (t) => {
  const rendered = 'Rendered in the exact model format';
  const calls = mock(t, [{ body: { prompt: rendered } }, { body: { tokens: Array(7160).fill(1) } }]);
  const messages = prompt(6801);
  await checkContext({ socketPath, messages, maxTokens: 1000 });
  assert.deepEqual(
    calls.map((c) => c.options.path),
    ['/apply-template', '/tokenize'],
  );
  assert.deepEqual(calls[0].data, { model: 'tern', messages, add_generation_prompt: true });
  assert.deepEqual(calls[1].data, { content: rendered, add_special: true, parse_special: true });
  for (const { options } of calls) {
    assert.equal(options.socketPath, socketPath);
    assert.equal(options.method, 'POST');
    assert.equal(options.agent, false);
  }
});

test('even a shorter dense prompt can exceed the model limit and must not be sent', async (t) => {
  mock(t, [{ body: { prompt: 'Dense' } }, { body: { tokens: Array(7161).fill(1) } }]);
  await assert.rejects(
    checkContext({ socketPath, messages: prompt(8250), maxTokens: 1000 }),
    /too little room/,
  );
});

test('no TCP fallback or unchecked request if tokenization is unavailable, cancelled or malformed', async (t) => {
  const calls = mock(t, [
    { status: 404 },
    { raw: 'not-json' },
    { body: { prompt: 'ok' } },
    { body: { tokens: [null] } },
    { body: { prompt: 'ok' } },
    { body: { tokens: [] } },
  ]);
  const input = { socketPath, messages: prompt(15000), maxTokens: 520 };
  await assert.rejects(checkContext({ ...input, socketPath: undefined }), /could not check/);
  await assert.rejects(checkContext({ ...input, maxTokens: NaN }), /shorter reply/);
  await assert.rejects(checkContext({ ...input, signal: AbortSignal.abort() }), { name: 'AbortError' });
  assert.equal(calls.length, 0);
  for (let i = 0; i < 4; i++) await assert.rejects(checkContext(input), /could not check/);
  assert.equal(calls.length, 6);
});

test('a full 8,000-byte six-file voice and 4,200-byte passage are passed whole to the model', () => {
  const keys = ['style', 'tone', 'punctuation', 'structure', 'dialogue', 'editing'];
  const files = keys.map((key, i) => ({
    key,
    text: '- Show with details instead of telling the reader.\n'.repeat(30).slice(0, i === 5 ? 1350 : 1330),
    enabled: true,
    version: 1,
  }));
  const draft = 'Some words. '.repeat(350).trimEnd() + '!';
  const request = buildPrompt({ action: 'rewrite', draft, brief: 'Use your voice.', instructions: files });
  assert.equal(
    request.applied.reduce((sum, f) => sum + f.bytes, 0),
    8000,
  );
  assert(request.bytes > 12000 && request.bytes <= 16000);
  for (const f of files) assert(request.messages[0].content.includes('--- ' + f.key + '.md ---\n' + f.text));
  assert.equal(JSON.parse(request.messages[1].content.split('\n')[0]).passage, draft);
});
