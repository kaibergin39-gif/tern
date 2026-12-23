'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const choices = Object.freeze(['system', 'light', 'dark']);

// Stored separately from the writing library so the first painted frame and
// native window chrome can match the saved appearance before opening a project.
class Appearance {
  constructor(folder) {
    this.file = path.join(folder, 'appearance.json');
  }
  read() {
    try {
      const file = fs.lstatSync(this.file);
      if (!file.isFile() || file.size > 256) return 'system';
      const { appearance } = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      return choices.includes(appearance) ? appearance : 'system';
    } catch {
      return 'system';
    }
  }
  write(appearance) {
    if (!choices.includes(appearance)) throw Error('Choose System, Light or Dark.');
    const temp = this.file + '.' + randomUUID() + '.tmp';
    try {
      fs.writeFileSync(temp, JSON.stringify({ appearance }), { flag: 'wx', mode: 0o600, flush: true });
      fs.renameSync(temp, this.file);
    } finally {
      fs.rmSync(temp, { force: true });
    }
  }
}

module.exports = { choices, Appearance };
