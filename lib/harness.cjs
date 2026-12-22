'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { InstructionStore, CRAFT } = require('./instructions.cjs');
const keys = ['style', 'tone', 'punctuation', 'structure', 'dialogue', 'editing'];
const starters = Object.fromEntries(
  keys.map((key) => [key, fs.readFileSync(path.join(__dirname, 'defaults', key + '.md'), 'utf8')]),
);
const craftStarters = Object.fromEntries(
  keys.map((key) => [key, fs.readFileSync(path.join(__dirname, 'craft', key + '.md'), 'utf8')]),
);
const approved = (files) => files.map(({ key, text, enabled, version }) => ({ key, text, enabled, version }));
// Translate only instructions V2 already had switched on. Keep the notes in
// studio.json as evidence. They are no longer a second input to the model.
function legacy(profile) {
  const values = Object.fromEntries(keys.map((key) => [key, '']));
  for (const n of profile.notes || []) {
    if (n.enabled === false || !n.text.trim()) continue;
    const key =
      {
        __proto__: null,
        person: 'tone',
        contractions: 'tone',
        punctuation: 'punctuation',
        paragraphs: 'structure',
        openings: 'structure',
      }[n.id] || 'style';
    values[key] += '- ' + n.text.trim() + '\n';
  }
  return values;
}
class Harness {
  constructor(folder) {
    this.instructions = new InstructionStore(folder);
    this.ids = new Set();
    this.removed = new Set();
    this.unconfigured = new Set();
  }
  load(state) {
    this.ids = new Set((state?.voices || []).map((v) => v.id));
    this.unconfigured = new Set((state?.voices || []).filter((v) => v.unconfigured).map((v) => v.id));
    if (state && !state.harnessVersion) {
      // Materialise the migration exactly once before changing V2 notes.
      for (const voice of state.voices) {
        const { ledger } = this.instructions.paths(voice.id);
        if (!fs.existsSync(ledger)) this.instructions.get(voice.id, legacy(voice));
      }
    }
  }
  saved(state) {
    const keep = new Set(state.voices.map((v) => v.id));
    for (const id of this.ids) if (!keep.has(id)) this.removed.add(id);
    this.ids = keep;
    this.unconfigured = new Set(state.voices.filter((v) => v.unconfigured).map((v) => v.id));
    if (state.eraseBackup) {
      this.instructions.eraseAll();
      this.removed.clear();
    } else {
      for (const id of this.removed) {
        if (!keep.has(id)) this.instructions.erase(id);
        this.removed.delete(id);
      }
    }
  }
  requireVoice(id) {
    if (!this.ids.has(id)) throw Error('Save this voice before opening its instructions.');
  }
  craft() {
    return approved(this.get(CRAFT).files);
  }
  get(id) {
    if (id === CRAFT) return this.instructions.get(CRAFT, craftStarters);
    this.requireVoice(id);
    // A new author's writing preferences start empty. The shared layer
    // supplies the foundation, even when the author never imports samples.
    return this.instructions.get(id, this.unconfigured.has(id) ? {} : starters);
  }
  // Call on first access from setup. Existing voices retain their approved
  // instructions. New ones have no active text until the voice is accepted.
  start(id) {
    this.requireVoice(id);
    return this.instructions.get(id, {});
  }
  candidate(id, files) {
    this.requireVoice(id);
    return this.instructions.reviewSet(id, files);
  }
  publish(id, files) {
    this.requireVoice(id);
    return this.instructions.reviewSet(id, files, true);
  }
  update(id, change) {
    this.get(id);
    return this.instructions.change(id, change);
  }
  // Production requests cannot supply file contents, even accidentally.
  input(input) {
    const { instructions, craftFiles, craft, notes, voiceId, voice, editorial, ...fields } = input;
    if (voice) this.requireVoice(voiceId);
    const files = voice ? this.get(voiceId).files : [];
    // The editor always supplies the craft switch. An older No voice caller
    // without that field still gets its original bare comparison request.
    const useCraft = craft === undefined ? !!voice : craft === true;
    return {
      ...fields,
      voice: !!voice,
      instructions: approved(files),
      craft: useCraft,
      craftFiles: useCraft ? this.craft() : [],
      editorial: editorial === true && !fields.preview,
    };
  }
}
module.exports = { Harness, starters, craftStarters, legacy };
