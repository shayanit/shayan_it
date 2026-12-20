'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const LOGIC = require(path.join(ROOT, 'js', 'logic.js'));
const CONTENT = require(path.join(ROOT, 'js', 'content.js'));

test('mirror content keeps only the bounded system prompt and no fallback or seed content', () => {
  assert.deepEqual(Object.keys(CONTENT), ['system']);
  assert.match(CONTENT.system, /Mirror of Galadriel/);
  assert.match(CONTENT.system, /at most 24 words/);
  assert.equal(CONTENT.seeds, undefined, 'seed chips content must be removed');
  assert.equal(CONTENT.fallbackVisions, undefined, 'fallback visions must be removed');
});

test('validateInput trims, rejects blanks, and caps length', () => {
  assert.deepEqual(LOGIC.validateInput('  What   lies   ahead?  '), { ok: true, value: 'What lies ahead?', error: '' });
  assert.equal(LOGIC.validateInput('').ok, false);
  assert.equal(LOGIC.validateInput(' a ').ok, false);
  assert.equal(LOGIC.validateInput(null).ok, false);
  const long = 'x'.repeat(300);
  const capped = LOGIC.validateInput(long);
  assert.equal(capped.ok, true);
  assert.equal(capped.value.length, LOGIC.MAX_INPUT);
  assert.equal(LOGIC.MAX_WORDS, 24);
});

test('prompt builder carries the seeker words into one vision request', () => {
  const prompt = LOGIC.buildUserPrompt('What lies ahead?');
  assert.match(prompt, /What lies ahead\?/);
  assert.match(prompt, /Show one vision\./);
});

test('gallery storage and fallback vision code are removed from Mirror logic', () => {
  assert.equal(LOGIC.fallbackVision, undefined);
  assert.equal(LOGIC.createVisionStore, undefined);
  assert.equal(LOGIC.normalizeRecord, undefined);
  assert.equal(LOGIC.STORAGE_KEY, undefined);
});
