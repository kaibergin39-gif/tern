'use strict';

const { Worker } = require('node:worker_threads');
const path = require('node:path');
const dialects = new Set(['British', 'American', 'Canadian', 'Australian']);

// Keep the dictionary out of the editor process and load it only on request.
// One job at a time lets Cancel dispose of all in-flight text immediately.
class Proofreader {
  async check(text, dialect = 'British') {
    if (typeof text !== 'string' || text.length > 400000)
      throw Error('Check up to 400,000 characters at a time.');
    if (!dialects.has(dialect)) throw Error('Choose a supported English spelling.');
    if (this.pending) throw Error('A writing check is already running.');
    if (!text.trim()) return { issues: [], truncated: false };
    clearTimeout(this.idle);
    if (!this.worker) {
      const worker = new Worker(path.join(__dirname, 'proofreader.mjs'), { stdout: true, stderr: true });
      // Diagnostics from the language library can contain the text being checked.
      worker.stdout.resume();
      worker.stderr.resume();
      this.worker = worker;
      const fail = () => {
        if (worker === this.worker) this.stop('Could not check the text. Try a shorter passage.');
      };
      worker.on('error', fail);
      worker.on('exit', fail);
      worker.on('messageerror', fail);
      worker.on('message', (result) => {
        if (worker !== this.worker || !this.pending) return;
        if (!result || !Array.isArray(result.issues)) return fail();
        const { timer, resolve } = this.pending;
        clearTimeout(timer);
        this.pending = null;
        this.idle = setTimeout(() => this.cancel(), 45000);
        this.idle.unref();
        worker.unref();
        resolve(result);
      });
    }
    this.worker.ref();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => this.stop('The writing check timed out. Select a shorter passage and try again.'),
        90000,
      );
      this.pending = { timer, resolve, reject };
      this.worker.postMessage({ text, dialect });
    });
  }

  stop(reason) {
    clearTimeout(this.idle);
    const worker = this.worker;
    this.worker = null;
    if (this.pending) {
      clearTimeout(this.pending.timer);
      this.pending.reject(Error(reason));
      this.pending = null;
    }
    worker?.terminate().catch(() => {});
  }

  cancel() {
    this.stop('Proofreading cancelled.');
  }
}
module.exports = { Proofreader };
