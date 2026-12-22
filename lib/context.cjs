'use strict';

const http = require('node:http');
const { isAbsolute } = require('node:path');
const windowTokens = 8192; // Must match Writer.start's --ctx-size.
const margin = 32;
const unavailable =
  'Tern could not check the length of this request on your Mac. Try a shorter passage or restart Tern.';

// Only contact the private llama.cpp socket. Never fall back to a localhost
// TCP port, including when a cancelled or failed start left no socket.
function post(socketPath, signal, path, body) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        socketPath,
        path,
        signal,
        method: 'POST',
        agent: false,
        headers: { 'Content-Type': 'application/json' },
      },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          return reject(new Error(unavailable));
        }
        let text = '';
        res.setEncoding('utf8');
        res.on('error', () => reject(new Error(unavailable)));
        res.on('data', (chunk) => {
          text += chunk;
          if (text.length > 256 * 1024) req.destroy(new Error(unavailable));
        });
        res.on('end', () => {
          try {
            resolve(JSON.parse(text));
          } catch {
            reject(new Error(unavailable));
          }
        });
      },
    );
    req.on('error', () => reject(signal?.aborted ? signal.reason : new Error(unavailable)));
    req.setTimeout(30000, () => req.destroy(new Error(unavailable)));
    req.end(JSON.stringify(body));
  });
}

// With both pinned Qwen byte-level tokenizers, short two-message prompts
// always fit. For longer prompts ask the actual model for its template and
// token count, leaving the full reply allowance intact. Never clip a rule.
async function checkContext({ socketPath, messages, maxTokens, signal }) {
  signal?.throwIfAborted();
  if (!Number.isSafeInteger(maxTokens) || maxTokens < 1 || maxTokens >= windowTokens - margin)
    throw Error('Choose a shorter reply.');
  const bytes = messages.reduce((sum, msg) => sum + Buffer.byteLength(msg.content, 'utf8'), 0);
  if (messages.length === 2 && bytes <= 6800 && maxTokens <= 1000) return;
  if (typeof socketPath !== 'string' || !isAbsolute(socketPath)) throw Error(unavailable);
  const template = await post(socketPath, signal, '/apply-template', {
    model: 'tern',
    messages,
    add_generation_prompt: true,
  });
  if (typeof template?.prompt !== 'string' || !template.prompt) throw Error(unavailable);
  signal?.throwIfAborted();
  // Message text is escaped upstream. The special tokens here are the
  // model's own chat delimiters, including the generation prefix.
  const data = await post(socketPath, signal, '/tokenize', {
    content: template.prompt,
    add_special: true,
    parse_special: true,
  });
  const tokens = data?.tokens;
  if (!Array.isArray(tokens) || !tokens.length || !tokens.every(Number.isSafeInteger))
    throw Error(unavailable);
  if (tokens.length + maxTokens + margin > windowTokens)
    throw Error(
      'This request leaves too little room for a reply. Shorten the passage or use fewer instructions or examples, then try again.',
    );
}
module.exports = { checkContext };
