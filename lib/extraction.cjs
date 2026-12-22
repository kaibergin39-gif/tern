'use strict';
const { assemble } = require('./findings.cjs');
const { measureRules } = require('./evidence.cjs');
const { planReading, parseReading } = require('./deep.cjs');
const { planCritique, parseCritique } = require('./critique.cjs');
const cancelled = 'Writing stopped. Your draft is unchanged.';
async function extract(base, setup, run, emit = () => {}, isCancelled = () => false) {
  const { samples, modelId, closeRead } = setup;
  let learned = [];
  const full = closeRead !== false && setup.depth !== 'sampled';
  const validate = () => {
    if (isCancelled()) throw Error(cancelled);
  };
  emit({
    analysis: { phase: 'measure', index: 0, total: 0, found: 0 },
    stage: 'Measuring patterns in your documents…',
  });
  const metrics = measureRules(samples);
  validate();
  if (!metrics.words) throw Error('Select writing with at least a few words to analyse.');
  const jobs = closeRead === false ? [] : planReading(samples, { full });
  let failed = 0,
    completed = 0;
  const seen = new Set();
  const unique = new Set();
  let chars = 0;
  for (const [index, job] of jobs.entries()) {
    validate();
    const update = (tokens = 0) =>
      emit({
        analysis: {
          phase: 'read',
          overview: job.overview,
          index: index + 1,
          total: jobs.length,
          group: job.group,
          groups: job.groups,
          found: metrics.rules.length + learned.length,
          title: job.title,
          tokens,
        },
        stage: job.title,
      });
    update();
    let raw;
    try {
      raw = await run(modelId, job, update);
    } catch (error) {
      if (isCancelled() || error.message === cancelled || /paused/i.test(error.message))
        throw Error(cancelled);
      // A genuine model/transport failure should not keep retrying every batch.
      if (!completed)
        throw Error(error.message + ' You can also use Quick scan to review measured patterns.');
      failed += jobs.length - index;
      break;
    }
    validate();
    completed++;
    const rows = parseReading(job, raw);
    if (!rows.length) failed++;
    learned.push(...rows);
    for (const p of job.passages) {
      seen.add(p.id);
      const ref = p.id + '/' + p.start + '/' + p.end;
      if (!unique.has(ref)) {
        unique.add(ref);
        chars += p.end - p.start;
      }
    }
  }
  validate();
  let checks = 0,
    checked = 0;
  const candidates = learned.length;
  if (full && learned.length) {
    const editorial = planCritique(learned, samples);
    checks = editorial.length;
    const final = [];
    for (const [index, job] of editorial.entries()) {
      validate();
      const update = (tokens = 0) =>
        emit({
          analysis: {
            phase: 'review',
            index: index + 1,
            total: checks,
            found: candidates + metrics.rules.length,
            title: job.title,
            tokens,
          },
          stage: job.title,
        });
      update();
      let raw;
      try {
        raw = await run(modelId, job, update);
      } catch (error) {
        if (isCancelled() || error.message === cancelled || /paused/i.test(error.message))
          throw Error(cancelled);
        break;
      }
      validate();
      const rows = parseCritique(job, raw);
      if (rows) {
        checked++;
        final.push(...rows);
      }
    }
    // A malformed or interrupted check must not promote the provisional rules.
    learned = final;
  }
  validate();
  return assemble(base, metrics, learned, samples, {
    full,
    candidates,
    checks,
    checked,
    mode: closeRead === false ? 'quick' : 'deep',
    modelId,
    jobs: jobs.length,
    completed,
    failed,
    read: seen.size,
    passages: unique.size,
    characters: chars,
  });
}
module.exports = { extract };
