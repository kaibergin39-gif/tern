'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Appearance, choices } = require('../lib/appearance.cjs');

function profile(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tern-appearance-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('Appearance follows the system by default and persists separately from a writing library', (t) => {
  const dir = profile(t);
  const preference = new Appearance(dir);
  const library = path.join(dir, 'studio.json');
  fs.writeFileSync(library, 'Existing library');
  assert.equal(preference.read(), 'system');
  assert(!fs.existsSync(preference.file));
  for (const value of ['dark', 'light', 'system']) {
    preference.write(value);
    assert.equal(new Appearance(dir).read(), value);
    assert.deepEqual(JSON.parse(fs.readFileSync(preference.file)), { appearance: value });
    assert.equal(fs.statSync(preference.file).mode & 0o777, 0o600);
  }
  assert.equal(fs.readFileSync(library, 'utf8'), 'Existing library');
  assert.deepEqual(fs.readdirSync(dir).sort(), ['appearance.json', 'studio.json']);
});

test('Corrupt preferences and unexpected input never block launch or change the prior selection', (t) => {
  const pref = new Appearance(profile(t));
  assert.deepEqual(choices, ['system', 'light', 'dark']);
  for (const body of ['', 'not json', 'null', '"dark"', '{"appearance":"blue"}', ' '.repeat(512)]) {
    fs.writeFileSync(pref.file, body);
    assert.equal(pref.read(), 'system');
  }
  pref.write('dark');
  for (const value of [false, null, {}, 'default', 'Dark', '../studio.json']) {
    assert.throws(() => pref.write(value), /System, Light or Dark/);
    assert.equal(pref.read(), 'dark');
  }
});

test('Appearance files never read or write through symbolic links', (t) => {
  const dir = profile(t);
  const target = path.join(dir, 'original.json');
  const pref = new Appearance(dir);
  fs.writeFileSync(target, '{"appearance":"dark"}');
  fs.symlinkSync(target, pref.file);
  assert.equal(pref.read(), 'system');
  pref.write('light');
  assert.equal(pref.read(), 'light');
  assert.equal(fs.readFileSync(target, 'utf8'), '{"appearance":"dark"}');
});
