'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const LOGIC = require(path.join(ROOT, 'js', 'logic.js'));
const CONTENT = require(path.join(ROOT, 'js', 'content.js'));
const SPRITES = require(path.join(ROOT, '..', 'shared', 'sprites.js'));

test('four personas are authored with distinct voices, roles, and new sprite ids', () => {
  assert.equal(CONTENT.personas.length, 4);
  const ids = new Set();
  const names = new Set();
  for (const persona of CONTENT.personas) {
    assert.ok(persona.id && !ids.has(persona.id), 'duplicate or missing persona id ' + persona.id);
    ids.add(persona.id);
    assert.ok(persona.name && !names.has(persona.name), 'duplicate or missing name ' + persona.name);
    names.add(persona.name);
    assert.ok(persona.sprite, 'missing sprite for ' + persona.id);
    assert.equal(SPRITES.isValidCharacter(persona.sprite), true, 'sprite must be a character in the new manifest: ' + persona.id);
    assert.ok(persona.role, 'missing role for ' + persona.id);
    assert.match(persona.system, /one .*sentence/i, persona.id + ' system prompt should cap to one sentence');
    assert.match(persona.system, /at most 20 words/i, persona.id + ' system prompt should cap words');
    assert.match(persona.system, /Never mention being an AI/i, persona.id + ' should forbid AI mentions');
    assert.equal(persona.fallbacks, undefined, 'fallbacks must be removed for ' + persona.id);
    assert.equal(persona.counsel, undefined, 'counsel must be removed for ' + persona.id);
    assert.equal(persona.frames, undefined, 'old frame paths must be removed for ' + persona.id);
  }
  assert.deepEqual([...ids].sort(), ['gandalf', 'gollum', 'sam', 'sauron']);
});

test('each persona prompt includes three short example replies for small models', () => {
  for (const persona of CONTENT.personas) {
    assert.match(persona.system, /\nExample replies:\n/, persona.id + ' should include example replies');
    const lines = persona.system.split('\n').filter((line) => line.startsWith('- '));
    assert.equal(lines.length, 3, persona.id + ' should include exactly three examples');
    for (const line of lines) {
      const text = line.slice(2);
      const words = text.replace(/[.,!?;:]/g, '').split(/\s+/).filter(Boolean);
      assert.ok(words.length <= 20, persona.id + ' example exceeds 20 words: ' + text);
      assert.equal(/["*]/.test(text), false, persona.id + ' example should stay plain text: ' + text);
    }
  }
});

test('each persona maps to the five new character sprites on disk', () => {
  const seen = new Set();
  for (const persona of CONTENT.personas) {
    for (const mode of SPRITES.modes) {
      const appPath = SPRITES.appPath(persona.sprite, mode);
      assert.ok(appPath.startsWith('../assets/characters/'), appPath);
      const diskPath = path.resolve(ROOT, appPath);
      assert.ok(fs.existsSync(diskPath), 'missing sprite ' + appPath);
      seen.add(appPath);
    }
  }
  assert.equal(seen.size, 20, 'four personas times five modes');
});

test('validateQuestion trims, rejects blanks, and caps length', () => {
  assert.deepEqual(LOGIC.validateQuestion('  Should   I stay? '), { ok: true, value: 'Should I stay?', error: '' });
  assert.equal(LOGIC.validateQuestion('').ok, false);
  assert.equal(LOGIC.validateQuestion(' ? ').ok, false);
  assert.equal(LOGIC.validateQuestion(null).ok, false);
  const long = 'why '.repeat(120);
  const capped = LOGIC.validateQuestion(long);
  assert.equal(capped.ok, true);
  assert.ok(capped.value.length <= LOGIC.MAX_QUESTION && capped.value.length >= LOGIC.MAX_QUESTION - 1);
});

test('persona prompt carries the persona name, the question, and stays plain text', () => {
  const sam = CONTENT.personas.find((p) => p.id === 'sam');
  const prompt = LOGIC.buildPersonaUser(sam, 'Should I quit my job?');
  assert.match(prompt, /Should I quit my job\?/);
  assert.match(prompt, /Samwise Gamgee/);
  assert.match(prompt, /in character/);
  assert.equal(/https?:\/\//.test(prompt), false);
});

test('cleanReply strips decoration and clips to the word limit', () => {
  assert.equal(LOGIC.cleanReply('  *Keep   it  close.*  '), 'Keep it close.');
  assert.equal(LOGIC.cleanReply('"Bow, mortal."'), 'Bow, mortal.');
  assert.equal(LOGIC.cleanReply(''), '');
  assert.equal(LOGIC.cleanReply(null), '');
  assert.equal(LOGIC.cleanReply('One two three four five six', 3), 'One two three\u2026');
  assert.equal(LOGIC.cleanReply('Short enough.', 20), 'Short enough.');
});

test('fallbackFor is removed from Fellowship logic', () => {
  assert.equal(LOGIC.fallbackFor, undefined);
  assert.equal(CONTENT.personas.some((p) => Object.prototype.hasOwnProperty.call(p, 'fallbacks')), false);
  assert.equal(CONTENT.personas.some((p) => Object.prototype.hasOwnProperty.call(p, 'counsel')), false);
});
