'use strict';
// llama.cpp only ever receives a private filesystem socket, never a TCP port.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { setTimeout: wait } = require('node:timers/promises');
const { editorialJob, applyReview, skipped } = require('./editorial.cjs');
const { buildPrompt, cleanResponse, overlapWarning, detailWarning } = require('./voice.cjs');

function request(socketPath, route, signal, data, onToken) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        socketPath,
        path: route,
        agent: false,
        signal,
        method: data ? 'POST' : 'GET',
        headers: { 'Content-Type': 'application/json' },
      },
      (res) => {
        res.setEncoding('utf8');
        let text = '',
          rest = '',
          finished = false,
          clipped = false;
        res.on('data', (chunk) => {
          if (!data || res.statusCode !== 200) {
            res.resume();
            return;
          }
          rest += chunk;
          const lines = rest.split('\n');
          rest = lines.pop();
          try {
            for (const line of lines) {
              if (!line.startsWith('data:')) continue;
              const item = line.slice(5).trim();
              if (item === '[DONE]') {
                finished = true;
                continue;
              }
              const part = JSON.parse(item);
              if (part.error) throw Error();
              const choice = part.choices?.[0];
              if (choice?.finish_reason === 'length') clipped = true;
              const delta = choice?.delta?.content;
              if (delta) {
                text += delta;
                onToken?.(text);
              }
            }
          } catch {
            req.destroy(new Error('Tern could not read the local response. Try again.'));
          }
        });
        res.on('error', reject);
        res.on('end', () => {
          if (!data) return resolve(res.statusCode === 200);
          if (res.statusCode !== 200 || !finished)
            return reject(new Error('The local response was interrupted. Try a shorter request.'));
          resolve({ text, clipped });
        });
      },
    );
    req.on('error', reject);
    req.setTimeout(180000, () => req.destroy(new Error('The writing engine stopped responding. Try again.')));
    req.end(data && JSON.stringify(data));
  });
}

class Writer {
  constructor(binary) {
    this.binary = binary;
  }
  stop() {
    clearTimeout(this.idle);
    const child = this.child;
    if (child) {
      this.child = null;
      this.closed = new Promise((resolve) => {
        if (child.exitCode !== null || child.signalCode) resolve();
        else child.once('close', resolve);
      });
      child.kill('SIGTERM');
      setTimeout(() => {
        if (child.exitCode === null && !child.signalCode) child.kill('SIGKILL');
      }, 1800).unref();
    }
  }
  async release() {
    this.stop();
    await this.closed;
  }
  cancel() {
    this.pending?.abort();
    this.stop();
  }
  async start(model, signal, notify) {
    if (this.child && this.loaded === model) return;
    this.stop();
    notify({ stage: 'Opening the writing model…' });
    const dir = fs.mkdtempSync('/tmp/tern-');
    fs.chmodSync(dir, 0o700);
    const socket = path.join(dir, 'writer.sock');
    const metal = process.platform === 'darwin';
    const args = [
      '--host',
      socket,
      '--model',
      model,
      '--alias',
      'tern',
      '--offline',
      '--no-ui',
      '--no-slots',
      '--no-mmproj',
      '--no-agent',
      '--no-chat-input-special',
      '--parallel',
      '1',
      '--ctx-size',
      '8192',
      '--gpu-layers',
      metal ? '99' : '0',
      '--cache-ram',
      '0',
      '--reasoning',
      'off',
      '--no-warmup',
      '--threads',
      '4',
      '--threads-batch',
      '4',
      '--log-disable',
    ];
    const env = { PATH: '/usr/bin:/bin', HOME: process.env.HOME, TMPDIR: dir, LANG: 'en_US.UTF-8' };
    const child = spawn(this.binary, args, { env, cwd: path.dirname(this.binary), stdio: 'ignore' });
    this.child = child;
    this.socket = socket;
    const cleanup = () => {
      if (this.child === child) this.child = null;
      fs.rmSync(dir, { recursive: true, force: true });
    };
    child.once('error', cleanup);
    child.once('exit', cleanup);
    for (let i = 0; i < 600; i++) {
      signal.throwIfAborted();
      if (this.child !== child) break;
      try {
        if (await request(socket, '/health', signal)) {
          this.loaded = model;
          return;
        }
      } catch {
        /* startup can take several seconds */
      }
      await wait(180, undefined, { signal });
    }
    this.stop();
    throw new Error(
      'The local engine could not open. Close memory-heavy apps, check your installation and try again.',
    );
  }
  async readStyle(model, job, progress, notify = () => {}) {
    return this.complete(
      model,
      { messages: job.messages, sources: [] },
      { maxTokens: job.maxTokens, progress, title: job.title },
      notify,
      true,
      job.format,
    );
  }
  async generate(model, input, notify = () => {}) {
    return this.complete(model, buildPrompt(input), input, notify, false);
  }
  async reviewPass(job, signal) {
    const { checkContext } = require('./context.cjs');
    await checkContext({
      socketPath: this.socket,
      messages: job.messages,
      maxTokens: job.maxTokens,
      signal,
    });
    signal.throwIfAborted();
    return request(this.socket, '/v1/chat/completions', signal, {
      model: 'tern',
      messages: job.messages,
      stream: true,
      temperature: 0.18,
      response_format: job.format,
      top_p: 0.8,
      top_k: 20,
      min_p: 0,
      max_tokens: job.maxTokens,
      repeat_penalty: 1,
    });
  }
  async complete(model, { messages, sources }, input, notify, reading, response_format) {
    if (this.pending) throw new Error('Finish the current suggestion first.');
    clearTimeout(this.idle);
    this.pending = new AbortController();
    const { signal } = this.pending;
    try {
      await this.start(model, signal, notify);
      signal.throwIfAborted();
      const maxTokens = reading ? input.maxTokens : input.preview ? 360 : 1000;
      const { checkContext } = require('./context.cjs');
      await checkContext({ socketPath: this.socket, messages, maxTokens, signal });
      signal.throwIfAborted();
      const review = !reading && !input.preview && input.editorial === true;
      let previous = 0;
      notify({
        stage: reading ? input.title : review ? 'Writing · 1 of 2…' : 'Writing on this Mac…',
        sources,
      });
      const { text, clipped } = await request(
        this.socket,
        '/v1/chat/completions',
        signal,
        {
          model: 'tern',
          messages,
          stream: true,
          temperature: reading ? 0.25 : 0.7,
          response_format,
          top_p: 0.8,
          top_k: 20,
          min_p: 0,
          max_tokens: maxTokens,
          repeat_penalty: 1.04,
        },
        reading
          ? (partial) => {
              if (Date.now() - previous > 300) {
                previous = Date.now();
                input.progress?.(partial.length);
              }
            }
          : (partial) => notify({ text: cleanResponse(partial) }),
      );
      signal.throwIfAborted();
      const result = cleanResponse(text);
      if (reading) return result;
      if (!result) throw new Error('No writing came back. Try a more specific brief.');
      // Keep the writer busy and cancellable across both passes. The second
      // request shares the loaded model and never streams its JSON to the UI.
      let output = { text: result };
      if (review) {
        notify({ stage: 'Editorial review · 2 of 2…', sources });
        signal.throwIfAborted();
        try {
          const job = editorialJob(messages, input, result);
          const reply = await this.reviewPass(job, signal);
          output = applyReview(result, reply, input);
        } catch (error) {
          signal.throwIfAborted();
          output = skipped(
            result,
            /too little room/.test(error.message)
              ? 'The editorial request was too long for this model. Showing the first pass.'
              : undefined,
          );
        }
        signal.throwIfAborted();
      }
      const check = (part) =>
        input.voice ? overlapWarning(part, input.samples) || detailWarning(part, sources, input) : '';
      const warnings = [
        clipped ? 'This suggestion reached the length limit. You can continue it in the editor.' : '',
        check(result),
        output.text !== result ? check(output.text) : '',
      ];
      return { ...output, sources, warning: [...new Set(warnings.filter(Boolean))].join(' ') };
    } catch (error) {
      this.stop();
      if (signal.aborted) throw new Error('Writing stopped. Your draft is unchanged.');
      if (error.code) throw new Error('The local engine stopped. Try again with more memory available.');
      throw error;
    } finally {
      this.pending = null;
      this.idle = setTimeout(() => this.stop(), 5 * 60 * 1000);
      this.idle.unref();
    }
  }
}

module.exports = { Writer };
