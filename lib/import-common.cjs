'use strict';

const MAX_CHARS = 400000;
const LIMIT = 'Choose a shorter excerpt. Tern accepts up to 400,000 characters per document.';
const AGAIN = 'Try a smaller file, or paste the passages you want to use.';
class ImportError extends Error {}

function decode(bytes) {
  let charset = 'utf-8';
  if (bytes[0] === 255 && bytes[1] === 254) charset = 'utf-16le';
  if (bytes[0] === 254 && bytes[1] === 255) charset = 'utf-16be';
  return new TextDecoder(charset, { fatal: true }).decode(bytes);
}

module.exports = { ImportError, LIMIT, MAX_CHARS, AGAIN, decode };
