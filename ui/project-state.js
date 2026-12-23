'use strict';

// Only pre-project libraries need defaults. In particular, changing a saved
// instruction set or training another version must never retarget old drafts.
const projectState = (() => {
  function migrate(db, trained = {}) {
    if (db.projects !== undefined) return false;
    const voices = new Map(db.voices.filter((v) => !v.trainingOnly).map((voice) => [voice.id, voice]));
    if (!voices.has(db.voice)) db.voice = voices.keys().next().value;
    db.projects = [];
    db.project = null;
    if (!db.started && !db.drafts.length) {
      db.active = null;
      return true;
    }

    const project = {
      id: crypto.randomUUID(),
      name: 'My writing',
      updated: Date.now(),
      active: null,
      files: [],
    };
    const ids = new Set();
    for (const draft of db.drafts) {
      // Older versions accepted duplicate IDs. Keep both drafts, with any
      // old selection pointing at the first one as it did before migration.
      if (ids.has(draft.id)) draft.id = crypto.randomUUID();
      ids.add(draft.id);
      const voice = voices.get(draft.voice);
      const version = voice && trained?.[voice.id];
      draft.projectId = project.id;
      draft.voice = voice?.id || '';
      draft.modelId = voice?.modelId || db.modelId || 'qwen4';
      draft.adapterVoiceId = version?.id ? voice.id : '';
      draft.adapterId = version?.id || '';
    }
    project.active = ids.has(db.active) ? db.active : (db.drafts[0]?.id ?? null);
    db.projects.push(project);
    db.project = project.id;
    db.active = project.active;
    db.started = true;
    return true;
  }
  // An attachment keeps its original snapshot, even after the working
  // draft moves away. Never follow a draft into another project.
  function unlink(project, draftId) {
    for (const file of project.files) if (file.draftId === draftId) delete file.draftId;
  }
  function sameAttachment(a, b) {
    return (
      a.word?.source === b.word?.source &&
      a.text === b.text &&
      a.type === b.type &&
      !!a.styledImport === !!b.styledImport &&
      JSON.stringify(a.formatting) === JSON.stringify(b.formatting)
    );
  }
  return { migrate, unlink, sameAttachment };
})();

if (typeof module !== 'undefined') module.exports = projectState;
