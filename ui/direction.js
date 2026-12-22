'use strict';
// Direction stays with a draft when the author changes or disables a voice.
// It is committed only on Save, never while the dialog is being filled out.
const directionFields = [
  ['viewpoint', 'Point of view', 'Close third person through Sal, the usher', 180],
  ['tense', 'Tense', 'Past tense', 80],
  ['tone', 'Tone for this piece', 'A little wry at first, then increasingly tender', 240],
  [
    'goals',
    'Scene goals and boundaries',
    'Sal needs to catch the last bus. End inside the cinema, before we see what the customer does.',
    900,
  ],
];
function readDirection() {
  const values = {};
  for (const [k] of directionFields) {
    const field = $('#cd-' + k);
    if (field.value.trim()) values[k] = field.value.trim();
  }
  return values;
}
function measureDirection() {
  const values = readDirection();
  const used = Object.values(values).reduce((n, v) => n + utfSize(v), 0);
  const el = $('#directionSize');
  const over = used > 1600;
  el.textContent = over ? 'Shorten by ' + format(used - 1600) + ' bytes' : format(used) + ' / 1,600 bytes';
  el.classList.toggle('over', over);
  $('[data-a="saveDirection"]').disabled = over;
  $('[data-a="clearDirection"]').disabled = used === 0;
  return !over;
}
function editDirection(d) {
  const fields = directionFields.map(([key, title, placeholder, max]) => {
    const value = esc(d.creative?.[key] || '');
    const attributes = ' id="cd-' + key + '" maxlength="' + max + '" placeholder="' + placeholder + '"';
    const control =
      key === 'goals'
        ? '<textarea rows="3"' + attributes + '>' + value + '</textarea>'
        : '<input' + attributes + ' value="' + value + '">';
    return '<label class="cd-' + key + '">' + title + control + '</label>';
  });
  modal(
    'Creative direction',
    '<p class="muted">These choices stay with <b>' +
      esc(d.title || 'this draft') +
      '</b> across writing and edits. Leave any field blank to follow the passage and your voice.</p>' +
      '<div class="cdForm">' +
      fields.join('') +
      '</div>' +
      '<div class="cdMeta"><span>' +
      ico('LockKeyhole', 14) +
      ' Only this draft</span><span id="directionSize"></span></div>' +
      '<div class="cdActions">' +
      btn('clearDirection', 'Clear fields', '', 'quiet small') +
      btn('saveDirection', 'Save direction', 'Check', 'primary') +
      '</div>',
  );
  dlg.className = 'directionDialog';
  $('.cdForm').addEventListener('input', measureDirection);
  measureDirection();
  $('#cd-viewpoint').focus();
}
const directionActions = {
  creativeDirection() {
    editDirection(doc());
  },
  clearDirection() {
    for (const [k] of directionFields) $('#cd-' + k).value = '';
    measureDirection();
    $('#cd-viewpoint').focus();
  },
  saveDirection() {
    if (!measureDirection()) return;
    const d = doc();
    const previous = d.creative;
    d.creative = readDirection();
    dirty = true;
    if (!save()) {
      d.creative = previous;
      return fail(new Error($('#saveError').textContent));
    }
    close();
    refreshInspector();
    $('[data-a="creativeDirection"]')?.focus({ preventScroll: true });
    say(
      Object.keys(d.creative).length
        ? 'Direction saved for this draft.'
        : 'Direction cleared for this draft.',
    );
  },
};
