(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.LOTR_RIDDLE_LOGIC = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function normalize(text) {
    var s = String(text === undefined || text === null ? '' : text).toLowerCase();
    if (typeof s.normalize === 'function') {
      s = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    }
    s = s.replace(/['\u2019`]/g, '');
    s = s.replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (s.indexOf('the ') === 0) s = s.slice(4);
    if (s.indexOf('a ') === 0) s = s.slice(2);
    if (s.indexOf('an ') === 0) s = s.slice(3);
    return s.trim();
  }

  function phraseMatches(guessNorm, answerNorm) {
    if (!guessNorm || !answerNorm) return false;
    if (guessNorm === answerNorm) return true;
    var g = ' ' + guessNorm + ' ';
    var a = ' ' + answerNorm + ' ';
    if (g.indexOf(a) !== -1) return true;
    if (guessNorm.length >= 3 && a.indexOf(g) !== -1) return true;
    return false;
  }

  function judgeGuess(text, riddle) {
    var guessNorm = normalize(text);
    if (!guessNorm) return 'empty';
    var answers = (riddle && Array.isArray(riddle.answers)) ? riddle.answers : [];
    for (var i = 0; i < answers.length; i++) {
      if (phraseMatches(guessNorm, normalize(answers[i]))) return 'correct';
    }
    var close = (riddle && Array.isArray(riddle.close)) ? riddle.close : [];
    for (var j = 0; j < close.length; j++) {
      if (phraseMatches(guessNorm, normalize(close[j]))) return 'close';
    }
    return 'wrong';
  }

  function parseIntentReply(text) {
    var raw = String(text === undefined || text === null ? '' : text);
    raw = raw.replace(/<think>[\s\S]*?<\/think>/gi, ' ').replace(/<think>[\s\S]*$/i, ' ').trim();
    if (!raw) return '';
    var upper = raw.toUpperCase();

    var explicitPattern = /(?:ANSWER|LABEL|CLASSIFICATION|CLASS|INTENT|OUTPUT|RESULT|CATEGORY)\s*(?:IS|:|=|->|-|>)?\s*(HINT|GUESS)\b/g;
    var explicitMatches = upper.match(explicitPattern);
    if (explicitMatches && explicitMatches.length) {
      var lastExplicit = explicitMatches[explicitMatches.length - 1];
      var label = /(HINT|GUESS)\s*$/.exec(lastExplicit);
      if (label) return label[1] === 'HINT' ? 'hint' : 'guess';
    }

    var cleaned = upper
      .replace(/\bHINT\s*(?:\/|OR|,)?\s*GUESS\b/g, ' ')
      .replace(/\bGUESS\s*(?:\/|OR|,)?\s*HINT\b/g, ' ')
      .replace(/\b(?:NOT|NO|ISNT|IS NOT|WITHOUT|RATHER THAN|INSTEAD OF)\s+(?:A\s+|AN\s+|THE\s+)?(?:HINT|HINTS|GUESS|GUESSES|GUESSING)\b/g, ' ');
    cleaned = cleaned.replace(/[^A-Z]+/g, ' ').trim();
    if (!cleaned) return '';
    var tokens = cleaned.split(' ').filter(Boolean);
    var hintTokens = ['HINT', 'HINTS', 'CLUE', 'CLUES', 'HELP'];
    var guessTokens = ['GUESS', 'GUESSES', 'GUESSING'];
    var hasHint = false;
    var hasGuess = false;
    for (var i = 0; i < tokens.length; i++) {
      if (hintTokens.indexOf(tokens[i]) !== -1) hasHint = true;
      if (guessTokens.indexOf(tokens[i]) !== -1) hasGuess = true;
    }
    if (hasHint && hasGuess) return '';
    if (hasHint) return 'hint';
    if (hasGuess) return 'guess';
    return '';
  }

  function buildIntentUser(riddle, text) {
    return 'Player wrote: "' + String(text || '').trim() + '".';
  }

  function buildHintUser(riddle, text) {
    var topic = riddle && riddle.topic ? riddle.topic : 'a mystery';
    var riddleText = riddle && typeof riddle.text === 'string' ? riddle.text : '';
    return 'The riddle is about ' + topic + '. Riddle: "' + riddleText +
      '". The player asked: "' + String(text || '').trim() +
      '". Whisper one cryptic hint without saying the answer.';
  }

  function buildReactionUser(riddle, guess, result) {
    result = result || {};
    var topic = riddle && riddle.topic ? riddle.topic : 'a mystery';
    var riddleText = riddle && typeof riddle.text === 'string' ? riddle.text : '';
    var outcome = result.outcome === 'correct'
      ? 'correct'
      : (result.outcome === 'close' ? 'close, but not the answer' : 'wrong');
    var chances = typeof result.strikesLeft === 'number' ? result.strikesLeft : 0;
    var user = 'The riddle was about ' + topic + '. The riddle was: "' + riddleText +
      '". The player guessed "' + String(guess || '').trim() + '". The guess was ' + outcome +
      '. Chances left: ' + chances + '. ';
    if (result.phase === 'won') {
      user += 'The player has solved every riddle and beaten you. Wail one line of defeat as Gollum.';
    } else if (result.phase === 'lost') {
      user += 'The player is out of chances and has lost. Gloat in one line as Gollum.';
    } else {
      user += 'React to the player in one line as Gollum, never giving the answer outright.';
    }
    return user;
  }

  function shuffle(list, rng) {
    var arr = list.slice();
    for (var i = arr.length - 1; i > 0; i--) {
      var j = Math.floor(rng() * (i + 1));
      if (j < 0) j = 0;
      if (j > i) j = i;
      var tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  }

  function createGame(options) {
    options = options || {};
    var bank = Array.isArray(options.riddles) ? options.riddles.filter(Boolean) : [];
    if (!bank.length) throw new Error('createGame needs at least one riddle');
    var riddleCount = typeof options.riddleCount === 'number' && options.riddleCount > 0
      ? Math.min(Math.floor(options.riddleCount), bank.length)
      : bank.length;
    var maxStrikes = typeof options.strikes === 'number' && options.strikes > 0
      ? Math.floor(options.strikes)
      : 3;
    var rngSource = typeof options.rng === 'function' ? options.rng : null;

    function makeRng() {
      if (!rngSource) return Math.random;
      var first = rngSource();
      if (typeof first === 'function') return first;
      var used = false;
      return function () {
        if (!used) { used = true; return first; }
        return rngSource();
      };
    }

    var riddles = [];
    var riddleIndex = 0;
    var strikesLeft = maxStrikes;
    var phase = 'asking';
    var lastOutcome = null;

    function reset() {
      riddles = shuffle(bank, makeRng()).slice(0, riddleCount);
      riddleIndex = 0;
      strikesLeft = maxStrikes;
      phase = 'asking';
      lastOutcome = null;
    }

    function current() {
      if (phase !== 'asking') return null;
      return riddles[riddleIndex] || null;
    }

    function snapshot() {
      return {
        phase: phase,
        riddleIndex: riddleIndex,
        riddleCount: riddleCount,
        strikesLeft: strikesLeft,
        maxStrikes: maxStrikes,
        lastOutcome: lastOutcome,
        riddle: current()
      };
    }

    function guess(text) {
      if (phase !== 'asking') {
        return { ok: false, reason: 'not-asking', outcome: null, phase: phase, riddle: null, strikesLeft: strikesLeft, solvedAll: false };
      }
      var riddle = current();
      if (!riddle) {
        return { ok: false, reason: 'no-riddle', outcome: null, phase: phase, riddle: null, strikesLeft: strikesLeft, solvedAll: false };
      }
      var outcome = judgeGuess(text, riddle);
      if (outcome === 'empty') {
        return { ok: false, reason: 'empty', outcome: 'empty', phase: phase, riddle: riddle, strikesLeft: strikesLeft, solvedAll: false };
      }
      lastOutcome = outcome;
      var solvedAll = false;
      if (outcome === 'correct') {
        riddleIndex++;
        if (riddleIndex >= riddles.length) {
          phase = 'won';
          solvedAll = true;
        }
      } else if (outcome === 'wrong') {
        strikesLeft = Math.max(0, strikesLeft - 1);
        if (strikesLeft <= 0) {
          phase = 'lost';
        }
      }
      return {
        ok: true,
        reason: '',
        outcome: outcome,
        phase: phase,
        riddle: riddle,
        strikesLeft: strikesLeft,
        solvedAll: solvedAll,
        riddleIndex: riddleIndex,
        riddleCount: riddleCount
      };
    }

    reset();

    return {
      guess: guess,
      current: current,
      snapshot: snapshot,
      reset: reset,
      riddleCount: riddleCount,
      strikes: maxStrikes
    };
  }

  return {
    createGame: createGame,
    judgeGuess: judgeGuess,
    normalize: normalize,
    phraseMatches: phraseMatches,
    parseIntentReply: parseIntentReply,
    buildIntentUser: buildIntentUser,
    buildHintUser: buildHintUser,
    buildReactionUser: buildReactionUser
  };
});
