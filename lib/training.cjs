'use strict';

const os = require('node:os');
const { randomInt, randomUUID } = require('node:crypto');
const { prepareAsync, select, hash, findMatch } = require('./training-data.cjs');
const { Adapters, sourceState, seal, stale } = require('./adapters.cjs');
const { invoke, preflight } = require('./training-process.cjs');
const { buildPrompt, cleanResponse, overlapWarning, detailWarning } = require('./voice.cjs');
const { editorialJob, applyReview, skipped } = require('./editorial.cjs');

const modelIds = ['qwen17', 'qwen4'];
const identity = (v) => hash(JSON.stringify(v.samples.map((s) => [s.id, s.text, s.enabled !== false])));
const clean = (row) => ({ brief: row.brief, text: row.text });
const stopped = 'Stopped. Your current writing setup is unchanged.';
const versionWarning =
  'A trained version could not be opened. Check your training folder or choose a base model.';
const unavailable = 'This trained version is unavailable. Select another model for this draft.';

class Training {
  constructor({ data, store, harness, notify, release, usual, getPack, probe = preflight, worker = invoke }) {
    Object.assign(this, { data, store, harness, notify, release, usual, probe, worker });
    this.pack = getPack || require('./pack.cjs').getPack;
    this.storage = new Adapters(data);
  }
  get busy() {
    return !!this.job;
  }
  voice(id) {
    const v = this.store.read()?.voices.find((x) => x.id === id);
    if (!v || v.unconfigured) throw Error('Save this voice in Voice setup first.');
    return v;
  }
  current(voice) {
    try {
      if (this.storage.unavailable) throw Error('Unavailable');
      return this.storage.current(voice);
    } catch {
      this.warning = versionWarning;
      return null;
    }
  }
  activeMap(state) {
    const out = Object.create(null);
    for (const v of state?.voices || []) {
      const item = this.current(v);
      if (item) out[v.id] = { id: item.id, name: item.name, modelId: item.modelId };
    }
    return out;
  }
  // The writer only needs picker labels and IDs. Keep source titles, paths,
  // fingerprints and training history out of the cross-voice list.
  versions(state) {
    const options = [];
    for (const voice of state?.voices || []) {
      if (voice.unconfigured) continue;
      try {
        if (this.storage.unavailable) throw Error(unavailable);
        const cache = new Map();
        const items = this.storage.index(voice).versions.map((item) => ({
          voiceId: voice.id,
          id: item.id,
          name: item.name,
          modelId: item.modelId,
          stale: stale(voice, item, cache),
        }));
        options.push(...items);
      } catch {
        // Damage in one optional index must not hide other collections.
        this.warning = versionWarning;
      }
    }
    return options;
  }
  route(input) {
    const state = this.store.read();
    if (input.draftId === undefined) {
      const owner = input.voice && state?.voices.find((v) => v.id === input.voiceId);
      if (owner?.trainingOnly) throw Error('Choose a saved instruction set.');
      const request = this.harness.input(input);
      if (input.preview) {
        // Keep both sides of an instruction comparison on the same base.
        const profile = owner || state?.voices.find((v) => v.id === state.voice);
        const modelId = input.previewModelId ?? profile?.modelId ?? state?.modelId ?? 'qwen4';
        if (!['small', 'qwen4'].includes(modelId)) throw Error('Select a supported writing model.');
        return { request, modelId };
      }
      const modelId = owner ? owner.modelId || 'qwen4' : state?.modelId;
      return { request, modelId, owner, item: owner && this.current(owner) };
    }
    const draft = state?.drafts.find((d) => d.id === input.draftId);
    if (
      !draft ||
      state.active !== draft.id ||
      state.project !== draft.projectId ||
      input.draft !== draft.text ||
      !!input.voice !== !!draft.voice ||
      (input.voiceId || '') !== (draft.voice || '')
    )
      throw Error('The active draft changed. Reopen it before writing.');
    const { action, selection, selectionStart } = input;
    if (
      selection &&
      (typeof selection !== 'string' ||
        !Number.isSafeInteger(selectionStart) ||
        selectionStart < 0 ||
        !draft.text.startsWith(selection, selectionStart))
    )
      throw Error('Select the passage again.');
    const profile = state.voices.find((v) => v.id === draft.voice);
    if (draft.voice && (!profile || profile.trainingOnly))
      throw Error('Choose a saved instruction set for this draft.');
    if (!['small', 'qwen4'].includes(draft.modelId)) throw Error('Choose a model for this draft.');
    // The instruction set owns the examples, even if a different collection
    // trained the selected model. A selection can change the action transiently.
    const request = this.harness.input({
      voice: !!profile,
      voiceId: profile?.id,
      samples: profile && profile.examples !== false ? profile.samples : [],
      craft: draft.craft !== false,
      editorial: draft.editorial !== false,
      creative: draft.creative || {},
      draft: draft.text,
      reference: draft.reference,
      brief: action === 'draft' ? draft.brief : draft.direction || '',
      action,
      selection,
      selectionStart,
    });
    if (!draft.adapterId && !draft.adapterVoiceId) return { request, modelId: draft.modelId };
    const owner = state.voices.find((v) => v.id === draft.adapterVoiceId);
    if (!owner || owner.unconfigured || !draft.adapterId || this.storage.unavailable) throw Error(unavailable);
    let item;
    try {
      item = this.storage.index(owner).versions.find((v) => v.id === draft.adapterId);
    } catch {
      throw Error(unavailable);
    }
    if (!item) throw Error(unavailable);
    // generate() checks source fingerprints, weight integrity and the exact
    // MLX pack revision before loading. Never substitute a different version.
    return { request, owner, item };
  }
  saved(state) {
    const keep = (id) => state.voices.some((v) => v.id === id) && !state.eraseBackup;
    if (this.job && !keep(this.job.voiceId)) this.stop();
    if (this.trial && !keep(this.trial.voiceId)) this.discard();
    this.storage.prune(state);
  }
  discard() {
    this.trial = null;
    this.storage.discard();
  }
  stop() {
    this.job?.controller.abort(Error(stopped));
  }
  close() {
    this.stop();
    this.discard();
  }
  async exclusive(voice, mode, fn) {
    if (this.busy) throw Error('Wait for the local model to finish.');
    const controller = new AbortController();
    const job = { controller, signal: controller.signal, voiceId: voice.id, mode, paused: false };
    this.job = job;
    try {
      return await fn(job);
    } catch (error) {
      if (job.signal.aborted) throw Error(stopped);
      throw error;
    } finally {
      this.job = null;
    }
  }
  report(progress, phase, pausable = false) {
    this.notify({ type: 'training', progress: Math.round(progress), phase, pausable });
  }
  async status(voice) {
    if (this.storage.unavailable)
      throw Error('Training unavailable. Restore the voice-adapters folder and restart Tern.');
    const problem = await this.probe(this.data);
    const models = await Promise.all(
      modelIds.map(async (id) => {
        try {
          await this.pack(this.data, id, false);
          return { id, ready: true, error: '' };
        } catch (e) {
          return {
            id,
            ready: false,
            error: e.code ? 'Run Prepare Training.command to install the pack.' : e.message,
          };
        }
      }),
    );
    return {
      ...this.storage.describe(voice),
      models,
      problem,
      supported:
        process.platform === 'darwin' &&
        process.arch === 'arm64' &&
        Number(os.release().split('.')[0]) >= 23 &&
        os.totalmem() >= 15.5 * 2 ** 30,
      memory: Math.round(os.totalmem() / 2 ** 30),
    };
  }
  async packFor(item) {
    const pack = await this.pack(this.data, item.modelId, true);
    if (!pack.revision || pack.revision !== item.revision)
      throw Error('This version needs the original training pack. Train again with the installed pack.');
    return pack;
  }
  trialFor(voice, id) {
    const t = this.trial;
    if (!t || t.id !== id || t.voiceId !== voice.id) throw Error('This trial is no longer available.');
    if (identity(voice) !== t.fingerprint)
      throw Error('Your writing has changed. Train again with the current examples.');
    return t;
  }
  async action(input) {
    const { op, voiceId, id } = input || {};
    if (op === 'versions') return this.versions(this.store.read());
    if (op === 'stop' || op === 'pause') {
      const job = this.job;
      if (!['train', 'everyday'].includes(job?.mode) || job.voiceId !== voiceId)
        throw Error('No active training run.');
      if (op === 'stop') return this.stop();
      if (
        !job.child ||
        !job.pausable ||
        typeof input.paused !== 'boolean' ||
        !job.child.kill(input.paused ? 'SIGSTOP' : 'SIGCONT')
      )
        throw Error('Wait for a training step before pausing.');
      job.paused = input.paused;
      return;
    }
    const voice = this.voice(voiceId);
    if (op === 'status') return this.status(voice);
    if (this.busy) throw Error('Wait for the local model to finish.');
    switch (op) {
      case 'works':
        return this.exclusive(voice, 'prepare', () => prepareAsync(voice.samples));
      case 'train':
        return this.exclusive(voice, 'train', (job) => this.train(job, voice, input));
      case 'everyday': {
        const t = this.trialFor(voice, input.trial);
        if (t.overlap || t.wins === undefined) throw Error('Finish the comparison first.');
        const brief = input.prompt;
        if (typeof brief !== 'string' || !brief.trim() || brief.length > 400)
          throw Error('Choose a short comparison prompt.');
        return this.exclusive(voice, 'everyday', async (job) => {
          const request = this.harness.input({
            brief,
            action: 'draft',
            voice: !voice.trainingOnly,
            voiceId: voice.id,
            craft: true,
            editorial: true,
            samples: voice.trainingOnly || voice.examples === false ? [] : voice.samples,
          });
          const current = await this.usual(job, voice, request);
          job.signal.throwIfAborted();
          const candidate = await this.generate(job, voice, t, request, true);
          job.signal.throwIfAborted();
          const overlap = findMatch(candidate.text, brief, t.rows);
          if (overlap) t.overlap = overlap;
          return { current: current.text, candidate: candidate.text, overlap };
        });
      }
      case 'use': {
        if (id === null) return this.storage.use(voice, null);
        const item = this.storage.index(voice).versions.find((v) => v.id === id);
        if (!item) throw Error('Select a saved version.');
        return this.exclusive(voice, 'activate', async (job) => {
          await this.storage.checked(voice, item);
          await this.packFor(item);
          job.signal.throwIfAborted();
          this.storage.use(this.voice(voiceId), id);
        });
      }
      case 'delete':
        return this.storage.remove(voice, id);
      case 'discard':
        if (this.trial?.voiceId === voiceId && this.trial.id === input.trial) this.discard();
        return;
      case 'reveal': {
        const t = this.trialFor(voice, input.trial);
        if (
          !Array.isArray(input.votes) ||
          input.votes.length !== 3 ||
          !input.votes.every((x) => ['a', 'b', 'tie', 'neither'].includes(x))
        )
          throw Error('Rate all three scenes before revealing the results.');
        if (t.wins === undefined) t.wins = t.tuned.filter((label, i) => label === input.votes[i]).length;
        return { tuned: t.tuned, wins: t.wins };
      }
      case 'save': {
        const t = this.trialFor(voice, input.trial);
        if (t.overlap || t.wins === undefined)
          throw Error('Finish the comparison and resolve any copying warnings first.');
        this.storage.save(voice, t, input.name, input.activate === true);
        this.trial = null;
        return;
      }
      default:
        throw Error('Unknown training action.');
    }
  }
  async train(job, voice, input) {
    const { modelId, prompts } = input;
    if (!modelIds.includes(modelId)) throw Error('Choose a supported training model.');
    const fingerprint = identity(voice);
    const { signal } = job;
    this.discard();
    try {
      this.report(1, 'Checking the selected passages');
      const set = select(await prepareAsync(voice.samples), input);
      const works = sourceState(voice, set.sources);
      signal.throwIfAborted();
      await this.release();
      const problem = await this.probe(this.data);
      if (problem) throw Error(problem);
      this.report(3, 'Verifying the local model pack');
      const pack = await this.pack(this.data, modelId, true);
      if (!pack.revision) throw Error('Install a verified training pack.');
      signal.throwIfAborted();
      const adapter = this.storage.stage();
      const batch = prompts.map((brief) => ({
        messages: buildPrompt(
          this.harness.input({
            brief: brief.trim(),
            action: 'draft',
            voice: !voice.trainingOnly,
            voiceId: voice.id,
            craft: true,
            samples: [],
            preview: true,
          }),
        ).messages,
        maxTokens: 320,
        temperature: 0.7,
        seed: randomInt(1, 2 ** 30),
      }));
      this.report(6, 'Opening the local model');
      const result = await this.worker(
        job,
        pack,
        'train',
        {
          adapter,
          comparison: batch,
          train: set.train.map(clean),
          valid: set.valid.map(clean),
          steps: 2 * set.train.length,
        },
        (pct, phase) => {
          job.pausable = true;
          this.report(6 + pct * 0.63, phase, true);
        },
      );
      job.pausable = false;
      signal.throwIfAborted();
      if (!result.done) throw Error('The local model did not finish training.');
      const digest = await seal(adapter);
      // Load each condition in a new process. No chat or KV cache is shared.
      const generate = async (dir) => {
        signal.throwIfAborted();
        const ready = await this.packFor({ modelId, revision: pack.revision });
        const reply = await this.worker(job, ready, 'generate', { adapter: dir, batch });
        signal.throwIfAborted();
        if (
          reply.texts?.length !== 3 ||
          !reply.texts.every((text) => typeof text === 'string' && cleanResponse(text))
        )
          throw Error('An empty scene came back. Try more specific comparison briefs.');
        return reply.texts.map(cleanResponse);
      };
      this.report(72, 'Writing the first three scenes');
      const before = await generate(null);
      this.report(85, 'Writing the other three scenes');
      const after = await generate(adapter);
      if (identity(this.voice(voice.id)) !== fingerprint)
        throw Error('The source collection changed during training. Review the examples again.');
      const tuned = prompts.map(() => (randomInt(2) ? 'a' : 'b'));
      const scenes = prompts.map((prompt, i) => ({
        prompt,
        a: tuned[i] === 'a' ? after[i] : before[i],
        b: tuned[i] === 'a' ? before[i] : after[i],
      }));
      const overlap = after.map((text, i) => findMatch(text, prompts[i], set.train)).find(Boolean) || null;
      const trial = randomUUID();
      this.trial = {
        id: trial,
        rows: set.train,
        fingerprint,
        voiceId: voice.id,
        tuned,
        works,
        modelId,
        count: set.train.length,
        overlap,
        digest,
        revision: pack.revision,
      };
      this.report(100, 'Ready to compare');
      return { trial, scenes, overlap };
    } catch (error) {
      this.discard();
      throw error;
    }
  }
  async write(voice, item, input) {
    return this.exclusive(voice, 'write', (job) => this.generate(job, voice, item, input));
  }
  async generate(job, voice, item, input, trial = false) {
    const { signal } = job;
    const { messages, sources } = buildPrompt(input);
    const stage = (title) => this.notify({ stage: title, sources });
    stage('Checking the trained voice…');
    await this.release();
    const adapter = await this.storage.checked(voice, item, trial);
    const generate = async (messages, maxTokens, temperature) => {
      signal.throwIfAborted();
      const pack = await this.packFor(item);
      signal.throwIfAborted();
      const response = await this.worker(job, pack, 'generate', {
        adapter,
        messages,
        maxTokens,
        temperature,
        seed: randomInt(1, 2 ** 30),
      });
      signal.throwIfAborted();
      return { text: cleanResponse(response.text), clipped: !!response.clipped };
    };
    stage(input.editorial ? 'Writing with your trained voice · 1 of 2…' : 'Writing with your trained voice…');
    const first = await generate(messages, input.preview ? 360 : 1000, 0.7);
    if (!first.text) throw Error('No writing came back. Try a more specific brief.');
    let output = { text: first.text };
    if (input.editorial) {
      stage('Editorial review · 2 of 2…');
      try {
        const review = editorialJob(messages, input, first.text);
        output = applyReview(first.text, await generate(review.messages, review.maxTokens, 0.18), input);
      } catch {
        signal.throwIfAborted();
        output = skipped(first.text);
      }
    }
    const allSources = voice.samples.filter((s) => item.works.some((w) => w.id === s.id));
    const warnings = new Set([first.clipped ? 'This suggestion reached the length limit.' : '']);
    for (const passage of new Set([first.text, output.text])) {
      warnings.add(
        overlapWarning(passage, allSources) ||
          overlapWarning(passage, input.samples) ||
          detailWarning(passage, sources, input),
      );
    }
    return { ...output, sources, warning: [...warnings].filter(Boolean).join(' ') };
  }
}
module.exports = { Training };
