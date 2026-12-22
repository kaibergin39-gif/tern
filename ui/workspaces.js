'use strict';

// Installing or testing a model is independent of writing rules and training.
let modelChoice;
function openModels() {
  const draft = page === 'editor' && doc();
  modelChoice = { id: draft ? draft.modelId : defaultModel(), draftId: draft?.id };
  retryMessage = '';
  go('models');
}
function modelPage() {
  const { body } = chooseModel();
  const draft = !!modelChoice.draftId;
  const action = model.ready
    ? primary('applyModel', draft ? 'Use for this draft' : 'Set as default')
    : model.available
      ? primary('verify', 'Check model')
      : btn(
          'download',
          model.partial ? 'Resume download' : 'Download · ' + sizeLabel(model),
          'Download',
          'primary',
        );
  return space(
    'Writing models',
    '<div class="wizard journey w0"><h1>Local writing models</h1>' +
      muted(
        draft
          ? 'Select a base model for this draft. Your instructions stay the same.'
          : 'Choose the default for new projects. This leaves existing drafts unchanged.',
      ) +
      body +
      (busy
        ? ''
        : '<div class="foots">' +
          backBtn('leaveModels', draft ? 'Back to draft' : 'Settings') +
          action +
          '</div>') +
      '</div>',
  );
}
async function installModel(method) {
  busy = method;
  retryMessage = '';
  render();
  try {
    rememberModel(await api.setup({ id: modelChoice.id, method }));
  } catch (e) {
    retryMessage = e.message;
    rememberModel(await api.model(modelChoice.id));
  } finally {
    busy = '';
    render();
  }
}
const modelActions = {
  pickModel(id) {
    modelChoice.id = id;
    retryMessage = '';
    render();
  },
  verify: () => installModel('verify'),
  download: () => installModel('download'),
  file: () => installModel('file'),
  leaveModels() {
    go(modelChoice.draftId ? 'editor' : 'settings');
  },
  applyModel() {
    if (!model.ready) return;
    if (modelChoice.draftId) {
      if (doc()?.id !== modelChoice.draftId) return;
      doc().modelId = model.id;
      doc().adapterVoiceId = doc().adapterId = '';
    } else db.modelId = model.id;
    changed();
    modelActions.leaveModels();
  },
};

const versionFor = (d) => device.versions.find((x) => x.id === d.adapterId && x.voiceId === d.adapterVoiceId);
function draftModels(d) {
  const selected = versionFor(d);
  const missing = d.adapterId && (!selected || selected.stale);
  const label = selected ? selected.name : model.name;
  const base = device.models
    .map(
      (m) =>
        '<option value="' +
        m.id +
        '" ' +
        (!d.adapterId && d.modelId === m.id ? 'selected' : '') +
        '>' +
        (m.id === 'qwen4' ? 'Qwen3 · 4B' : esc(m.name)) +
        (m.available || (!d.adapterId && d.modelId === m.id) ? '' : ' · Get model') +
        '</option>',
    )
    .join('');
  const versions = device.versions
    .filter((x) => !x.stale)
    .map(
      (x) =>
        '<option value="' +
        x.voiceId +
        ':' +
        x.id +
        '" ' +
        (x === selected ? 'selected' : '') +
        '>' +
        esc(x.name) +
        ' · ' +
        esc(voiceName(x.voiceId)) +
        ' · ' +
        (x.modelId === 'qwen17' ? '1.7B' : '4B') +
        '</option>',
    )
    .join('');
  return (
    '<div class="layerRow modelRow">' +
    ico('HardDrive', 18) +
    '<div class="layerVoice"><label for="writingModel">Writing model</label><div class="pick"><select id="writingModel" title="' +
    esc(label) +
    '">' +
    (missing ? '<option selected disabled value="">Version unavailable</option>' : '') +
    '<optgroup label="Base models">' +
    base +
    '</optgroup>' +
    (versions ? '<optgroup label="Fine-tuned versions">' + versions + '</optgroup>' : '') +
    '</select>' +
    ico('ChevronDown', 15) +
    '</div></div>' +
    (!d.adapterId && !model.available ? btn('configureModels', 'Set up', '', 'link small') : '') +
    '</div>' +
    (missing
      ? '<p class="missingVersion">A source or version changed. Choose another model to continue.</p>'
      : '')
  );
}
function selectWritingModel(key) {
  const d = doc();
  if (!d) return;
  const [owner, id] = key.split(':');
  if (id) {
    const option = device.versions.find((x) => x.voiceId === owner && x.id === id && !x.stale);
    if (!option) return;
    d.adapterVoiceId = owner;
    d.adapterId = id;
  } else {
    if (!byId(device.models, key)) return;
    d.modelId = key;
    d.adapterVoiceId = d.adapterId = '';
  }
  changed();
  render();
  $('#writingModel')?.focus({ preventScroll: true });
}

function trainingFiles() {
  return inner(
    'Fine-tuning / Documents',
    'Training collection',
    'Training documents',
    'Only this collection uses these files. Each training run starts with a separate review of the passages.',
    samplePanel() +
      '<div class="foots">' +
      btn('ft-dropCollection', 'Delete collection', 'Trash2', 'quiet') +
      primary('training', 'Back to fine-tuning') +
      '</div>',
  );
}
