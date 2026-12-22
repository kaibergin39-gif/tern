'use strict';

const { spawn, execFile } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { promisify } = require('node:util');
const exec = promisify(execFile);
const worker = path.resolve(__dirname, '..', 'training', 'worker.py');

async function preflight(data) {
  if (process.platform !== 'darwin' || process.arch !== 'arm64' || Number(os.release().split('.')[0]) < 23)
    return 'Training needs an Apple silicon Mac with macOS 14 or newer.';
  if (os.totalmem() < 15.5 * 2 ** 30) return 'Use a Mac with at least 16 GB of unified memory.';
  const space = await fs.promises.statfs(data);
  if (space.bavail * space.bsize < 2 * 2 ** 30) return 'Free at least 2 GB of disk space before training.';
  // On a portable Mac, avoid starting a long run while on battery.
  const check = async (bin, args) =>
    (await exec(bin, args, { timeout: 3500, maxBuffer: 16384, env: { LC_ALL: 'C' } })).stdout;
  const power = await check('/usr/bin/pmset', ['-g', 'batt']).catch(() => '');
  if (/drawing from 'Battery Power'/i.test(power)) return 'Connect the charger and check again.';
  const pressure = await check('/usr/bin/memory_pressure', ['-Q']).catch(() => '');
  const percent = pressure.match(/free percentage:\s*(\d+)%/i);
  if (percent && Number(percent[1]) < 20) return 'Memory is low. Close other apps and check again.';
  return '';
}

function invoke(job, pack, mode, body, report = () => {}) {
  job.signal.throwIfAborted();
  const timeout = mode === 'train' ? 4 * 60 * 60 * 1000 : 20 * 60 * 1000;
  const input = JSON.stringify({ ...body, model: pack.model });
  if (input.length > 2_000_000) throw Error('Use fewer examples in this run.');
  return new Promise((resolve, reject) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tern-mlx-'));
    const env = {
      PATH: '/usr/bin:/bin',
      HOME: dir,
      TMPDIR: dir,
      HF_HOME: dir,
      HF_HUB_OFFLINE: '1',
      TRANSFORMERS_OFFLINE: '1',
      HF_HUB_DISABLE_TELEMETRY: '1',
      TOKENIZERS_PARALLELISM: 'false',
      LANG: 'en_US.UTF-8',
      OMP_NUM_THREADS: '2',
    };
    let child;
    try {
      child = spawn(pack.python, ['-I', '-B', worker, mode], {
        cwd: dir,
        env,
        stdio: ['pipe', 'pipe', 'ignore'],
      });
    } catch {
      fs.rmSync(dir, { recursive: true, force: true });
      reject(Error('Could not launch the training runtime. Run Prepare Training.command again.'));
      return;
    }
    job.child = child;
    let pending = '',
      received = 0,
      result,
      failure;
    const kill = () => {
      if (child.exitCode === null && !child.signalCode) child.kill('SIGKILL');
    };
    const fail = (message) => {
      failure ??= Error(message);
      kill();
    };
    const alarm = setTimeout(() => fail('The local worker timed out. Try a smaller set.'), timeout);
    const cancel = () => fail('Stopped. Your current writing setup is unchanged.');
    job.signal.addEventListener('abort', cancel, { once: true });
    child.once('error', () => fail('The MLX runtime could not open. Run Prepare Training.command again.'));
    child.stdin.on('error', () => {}); // Early worker exit also closes the input pipe.
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      received += chunk.length;
      if (received > 1024 * 1024) return fail('Unexpected response size from the local model.');
      const lines = (pending + chunk).split('\n');
      pending = lines.pop();
      try {
        for (const line of lines) {
          if (!line.trim()) continue;
          const item = JSON.parse(line);
          if (item.error) return fail(String(item.error).slice(0, 320));
          if (Number.isFinite(item.progress)) {
            report(Math.max(0, Math.min(100, item.progress)), String(item.phase || 'Training').slice(0, 100));
          }
          if (item.done || typeof item.text === 'string' || Array.isArray(item.texts)) result = item;
        }
      } catch {
        fail('Could not read the local worker response. Check your installation.');
      }
    });
    child.once('close', (code) => {
      clearTimeout(alarm);
      job.signal.removeEventListener('abort', cancel);
      job.child = null;
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {}
      if (failure) return reject(failure);
      if (code !== 0 || !result || pending.trim())
        return reject(
          Error('The MLX worker stopped early. Check memory and run Prepare Training.command again.'),
        );
      resolve(result);
    });
    child.stdin.end(input);
  });
}
module.exports = { invoke, preflight };
