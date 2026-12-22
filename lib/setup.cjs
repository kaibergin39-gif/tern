'use strict';
// Setup has one dedicated preview path. Only an explicitly approved preview
// can publish its six files. All regular editor requests still use Harness.input.
const { createHash } = require('node:crypto');

const { analyze } = require('./voice.cjs');
const { validate } = require('./store.cjs');

function pendingVoice(state, id) {
  const voice = state?.voices.find((p) => p.id === id);
  if (!voice?.setup) throw Error('Open voice setup again.');
  return voice;
}
function materials(voice) {
  const s = voice.setup;
  if (!s.samples.some((x) => x.enabled && x.text.trim())) throw Error('Select writing in Add writing first.');
  if (s.regenerate) throw Error('Review instructions for the new selection first.');
  if (!s.files?.some((f) => f.enabled && f.text.trim())) throw Error('Enable at least one instruction file.');
  if (!s.brief.trim()) throw Error('Write a short test brief first.');
  return s;
}
function receipt(voice, text, craftFiles) {
  const { modelId, samples, examples, files, brief } = voice.setup;
  // Include all six files, even editing.md, which only applies to revision tasks.
  return createHash('sha256')
    .update(
      JSON.stringify([
        voice.id,
        craftFiles,
        modelId,
        examples,
        samples.map(({ id, text, enabled }) => [id, text, enabled]),
        files.map(({ key, text, enabled, token }) => [key, text, enabled, token]),
        brief,
        text,
      ]),
    )
    .digest('hex');
}
class VoiceSetup {
  constructor(store, harness) {
    this.store = store;
    this.harness = harness;
  }
  read(id) {
    return pendingVoice(this.store.read(), id);
  }
  base(id) {
    this.read(id);
    const base = this.harness.start(id).files;
    if (base.some((f) => f.pending))
      throw Error('Review the pending change in Instructions before generating a new set.');
    return {
      files: base.map(({ key, text, enabled, token, version }) => ({
        key,
        token,
        enabled,
        before: text,
        beforeEnabled: enabled,
        version,
      })),
    };
  }
  prepare(id) {
    const base = this.base(id);
    const samples = this.read(id).setup.samples;
    const { measureRules } = require('./evidence.cjs');
    return require('./findings.cjs').assemble(base, measureRules(samples), [], samples, { mode: 'quick' });
  }
  async preview(id, run) {
    const p = this.read(id);
    const s = materials(p);
    const instructions = this.harness.candidate(id, s.files);
    const craftFiles = this.harness.craft();
    const result = await run(s.modelId, {
      action: 'draft',
      voice: true,
      preview: true,
      craft: true,
      craftFiles,
      samples: s.examples ? s.samples : [],
      instructions,
      brief: s.brief,
    });
    if (!result?.text?.trim()) throw Error('No writing came back. Try a more specific brief.');
    return { text: result.text, warning: result.warning || '', receipt: receipt(p, result.text, craftFiles) };
  }
  finish(id) {
    const state = this.store.read();
    const p = pendingVoice(state, id);
    const s = materials(p);
    if (
      s.approved !== true ||
      !s.result?.text?.trim() ||
      s.result.receipt !== receipt(p, s.result.text, this.harness.craft())
    )
      throw Error('Generate and approve a sample with your latest settings first.');
    const notes = analyze(s.samples);
    p.notes = [...notes, ...p.notes.filter((n) => n.custom)];
    p.samples = s.samples;
    p.examples = s.examples;
    p.modelId = s.modelId;
    if (!state.projects?.length) state.modelId = s.modelId;
    state.voice = id;
    state.started = true;
    delete p.setup;
    delete p.unconfigured;
    validate(state);
    const published = this.harness.publish(id, s.files);
    try {
      this.store.write(state);
    } catch {
      throw Error(
        'The approved Markdown was saved. Free some disk space and reopen setup to finish saving the voice.',
      );
    }
    return { state, published };
  }
}
module.exports = { VoiceSetup };
