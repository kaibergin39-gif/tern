'use strict';
// Only the four documented per-draft fields can enter a model request.
// A blank value inherits the passage, voice and craft defaults.
const fields = { viewpoint: 180, tense: 80, tone: 240, goals: 900 };
function direction(value = {}) {
  const clean = {};
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw Error('Check the creative direction for this draft.');
  for (const [k, max] of Object.entries(fields)) {
    if (!Object.hasOwn(value, k)) continue;
    const v = value[k];
    if (typeof v !== 'string' || v.length > max || !v.isWellFormed() || v.includes('\0'))
      throw Error('Check the ' + k + ' in Creative direction.');
    if (v.trim()) clean[k] = v.trim();
  }
  if (Object.values(clean).reduce((n, v) => n + Buffer.byteLength(v), 0) > 1600)
    throw Error('Shorten Creative direction to 1,600 UTF-8 bytes for this draft.');
  return clean;
}
module.exports = { direction };
