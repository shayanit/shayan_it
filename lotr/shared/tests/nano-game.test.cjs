'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const GAME = require(path.join(__dirname, '..', 'nano-game.js'));

test('validatePromptText trims, collapses whitespace, enforces min, and caps max', () => {
  assert.deepEqual(
    GAME.validatePromptText('  What   lies   ahead?  ', { minLength: 2, maxLength: 160 }),
    { ok: true, value: 'What lies ahead?', error: '' }
  );
  assert.deepEqual(
    GAME.validatePromptText('   ', { minLength: 2, tooShortMessage: 'Say something.' }),
    { ok: false, value: '', error: 'Say something.' }
  );
  assert.equal(GAME.validatePromptText(' a ', { minLength: 2 }).ok, false);
  assert.equal(GAME.validatePromptText(null, { minLength: 1 }).ok, false);
  assert.equal(GAME.validatePromptText('a', { minLength: 1 }).ok, true);
  const capped = GAME.validatePromptText('x'.repeat(30), { minLength: 1, maxLength: 10 });
  assert.equal(capped.ok, true);
  assert.equal(capped.value.length, 10);
});

test('control flags lock every control while locked or busy', () => {
  const locked = GAME.getControlFlags(GAME.STATE.LOCKED);
  assert.deepEqual(locked, { input: false, submit: false, cast: false, startOver: false });
  const busy = GAME.getControlFlags(GAME.STATE.BUSY);
  assert.deepEqual(busy, { input: false, submit: false, cast: false, startOver: false });
  const unknown = GAME.getControlFlags('something-else');
  assert.deepEqual(unknown, { input: false, submit: false, cast: false, startOver: false });
});

test('ready state enables every control and game-over only allows Start over', () => {
  assert.deepEqual(
    GAME.getControlFlags(GAME.STATE.READY),
    { input: true, submit: true, cast: true, startOver: true }
  );
  assert.deepEqual(
    GAME.getControlFlags(GAME.STATE.GAME_OVER),
    { input: false, submit: false, cast: false, startOver: true }
  );
});
