'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const LOGIC = require(path.join(ROOT, 'js', 'logic.js'));
const CONTENT = require(path.join(ROOT, 'js', 'content.js'));

function fixedRng() {
  let i = 0;
  const values = [0.1, 0.7, 0.4, 0.9, 0.25, 0.6];
  return () => values[i++ % values.length];
}

test('riddle bank is authored with unique ids, answers, close words, and no hint/fallback fields', () => {
  assert.ok(CONTENT.riddles.length >= 7, 'need at least 7 riddles');
  const ids = new Set();
  for (const riddle of CONTENT.riddles) {
    assert.ok(riddle.id && !ids.has(riddle.id), 'duplicate or missing id ' + riddle.id);
    ids.add(riddle.id);
    assert.ok(riddle.text.length > 20, 'riddle text too short: ' + riddle.id);
    assert.ok(Array.isArray(riddle.answers) && riddle.answers.length > 0, 'missing answers: ' + riddle.id);
    assert.ok(Array.isArray(riddle.close), 'missing close list: ' + riddle.id);
    assert.ok(riddle.topic, 'missing topic: ' + riddle.id);
    assert.equal(Object.prototype.hasOwnProperty.call(riddle, 'hint'), false, 'authored hint field must be removed: ' + riddle.id);
  }
  assert.ok(CONTENT.system.length > 20);
  assert.match(CONTENT.system, /Gollum/);
  assert.ok(CONTENT.hintSystem.length > 20);
  assert.ok(CONTENT.intentSystem.length > 20);
  assert.match(CONTENT.intentSystem, /HINT/);
  assert.equal(CONTENT.fallbackLines, undefined, 'fallback lines must be removed');
});

test('judging normalizes text and separates correct, close, and wrong guesses', () => {
  const teeth = CONTENT.riddles.find((r) => r.id === 'teeth');
  const egg = CONTENT.riddles.find((r) => r.id === 'egg');
  const wind = CONTENT.riddles.find((r) => r.id === 'wind');

  assert.equal(LOGIC.judgeGuess('Teeth!', teeth), 'correct');
  assert.equal(LOGIC.judgeGuess('  the TOOTH  ', teeth), 'correct');
  assert.equal(LOGIC.judgeGuess('my teeth', teeth), 'correct');
  assert.equal(LOGIC.judgeGuess('mouth', teeth), 'close');
  assert.equal(LOGIC.judgeGuess('lips', teeth), 'close');
  assert.equal(LOGIC.judgeGuess('horses', teeth), 'wrong');
  assert.equal(LOGIC.judgeGuess('', teeth), 'empty');
  assert.equal(LOGIC.judgeGuess('   ...   ', teeth), 'empty');

  assert.equal(LOGIC.judgeGuess('an egg', egg), 'correct');
  assert.equal(LOGIC.judgeGuess('eggs', egg), 'correct');
  assert.equal(LOGIC.judgeGuess('bird nest', egg), 'wrong');
  assert.equal(LOGIC.judgeGuess('treasure', egg), 'close');

  assert.equal(LOGIC.judgeGuess('Wind.', wind), 'correct');
  assert.equal(LOGIC.judgeGuess('the wind', wind), 'correct');
  assert.equal(LOGIC.judgeGuess('breeze', wind), 'close');
  assert.equal(LOGIC.judgeGuess('win', wind), 'wrong', 'partial word must not count');
});

test('correct guesses advance riddles and a full clear wins', () => {
  const riddles = CONTENT.riddles.slice(0, 3);
  const game = LOGIC.createGame({ riddles, riddleCount: 3, strikes: 3, rng: fixedRng });
  assert.equal(game.snapshot().riddleIndex, 0);

  let result = game.guess('wrong answer');
  assert.equal(result.outcome, 'wrong');
  assert.equal(result.strikesLeft, 2);
  assert.equal(result.phase, 'asking');

  for (let i = 0; i < 3; i++) {
    const current = game.current();
    result = game.guess(current.answers[0]);
    assert.equal(result.outcome, 'correct');
  }
  assert.equal(result.phase, 'won');
  assert.equal(result.solvedAll, true);
  assert.equal(game.current(), null);
  const after = game.guess('anything');
  assert.equal(after.ok, false);
  assert.equal(after.reason, 'not-asking');
});

test('close guesses do not cost a strike and three wrong guesses lose', () => {
  const riddles = [CONTENT.riddles.find((r) => r.id === 'teeth')];
  const game = LOGIC.createGame({ riddles, riddleCount: 1, strikes: 3, rng: fixedRng });

  let result = game.guess('mouth');
  assert.equal(result.outcome, 'close');
  assert.equal(result.strikesLeft, 3);
  assert.equal(result.phase, 'asking');

  result = game.guess('nope one');
  assert.equal(result.strikesLeft, 2);
  result = game.guess('nope two');
  assert.equal(result.strikesLeft, 1);
  assert.equal(result.phase, 'asking');
  result = game.guess('nope three');
  assert.equal(result.strikesLeft, 0);
  assert.equal(result.phase, 'lost');
  assert.equal(game.snapshot().phase, 'lost');
});

test('reset restores strikes, phase, and riddle progress without an authored hint method', () => {
  const game = LOGIC.createGame({ riddles: CONTENT.riddles.slice(0, 4), riddleCount: 4, strikes: 3, rng: fixedRng });
  game.guess('bad');
  game.guess('bad again');
  assert.equal(game.snapshot().strikesLeft, 1);
  game.reset();
  const snap = game.snapshot();
  assert.equal(snap.strikesLeft, 3);
  assert.equal(snap.phase, 'asking');
  assert.equal(snap.riddleIndex, 0);
  assert.ok(game.current());
  assert.equal(game.hint, undefined);
});

test('prompt builders carry riddle context for classification, hints, and reactions', () => {
  const teeth = CONTENT.riddles.find((r) => r.id === 'teeth');

  const intent = LOGIC.buildIntentUser(teeth, 'can I have a hint?');
  assert.match(intent, /Thirty white horses/);
  assert.match(intent, /can I have a hint\?/);
  assert.match(intent, /HINT/);
  assert.match(intent, /GUESS/);

  const hint = LOGIC.buildHintUser(teeth, 'help me');
  assert.match(hint, /teeth/);
  assert.match(hint, /Thirty white horses/);
  assert.match(hint, /help me/);
  assert.match(hint, /cryptic hint/);

  const won = LOGIC.buildReactionUser(teeth, 'teeth', { outcome: 'correct', strikesLeft: 3, phase: 'won' });
  assert.match(won, /teeth/);
  assert.match(won, /correct/);
  assert.match(won, /Chances left: 3/);
  assert.match(won, /solved every riddle/);

  const lost = LOGIC.buildReactionUser(teeth, 'horses', { outcome: 'wrong', strikesLeft: 0, phase: 'lost' });
  assert.match(lost, /wrong/);
  assert.match(lost, /out of chances/);

  const close = LOGIC.buildReactionUser(teeth, 'mouth', { outcome: 'close', strikesLeft: 3, phase: 'asking' });
  assert.match(close, /close, but not the answer/);
  assert.match(close, /never giving the answer outright/);
});

test('Gemini intent replies parse to hint, guess, or unknown and heuristics are removed', () => {
  assert.equal(LOGIC.parseIntentReply('HINT'), 'hint');
  assert.equal(LOGIC.parseIntentReply('  hint. '), 'hint');
  assert.equal(LOGIC.parseIntentReply('GUESS'), 'guess');
  assert.equal(LOGIC.parseIntentReply('guess!'), 'guess');
  assert.equal(LOGIC.parseIntentReply('HINT or GUESS'), '');
  assert.equal(LOGIC.parseIntentReply(''), '');
  assert.equal(LOGIC.parseIntentReply(null), '');
  assert.equal(LOGIC.looksLikeHintRequest, undefined);
});

test('createGame requires a non-empty riddle bank', () => {
  assert.throws(() => LOGIC.createGame({ riddles: [] }), /at least one riddle/);
});
