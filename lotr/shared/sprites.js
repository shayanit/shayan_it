(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.LOTR_SPRITES = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var CHARACTERS = ['gandalf', 'sam', 'sauron', 'gollum', 'galadriel'];
  var MODES = ['idle', 'thinking', 'explaining', 'unsure', 'choice'];
  var RESPONDING_MODES = ['explaining', 'unsure', 'choice'];
  var APP_BASE = '../assets/characters/';
  var MAIN_BASE = 'assets/characters/';

  function isValidCharacter(character) {
    return typeof character === 'string' && CHARACTERS.indexOf(character) !== -1;
  }

  function isValidMode(mode) {
    return typeof mode === 'string' && MODES.indexOf(mode) !== -1;
  }

  function appPath(character, mode) {
    if (!isValidCharacter(character) || !isValidMode(mode)) return '';
    return APP_BASE + character + '/' + mode + '.png';
  }

  function mainFile(character, mode) {
    if (!isValidCharacter(character) || !isValidMode(mode)) return '';
    return MAIN_BASE + character + '/' + mode + '.png';
  }

  function allPaths() {
    var paths = [];
    for (var i = 0; i < CHARACTERS.length; i++) {
      for (var j = 0; j < MODES.length; j++) {
        paths.push(appPath(CHARACTERS[i], MODES[j]));
      }
    }
    return paths;
  }

  function pickRespondingMode(rng) {
    var source = typeof rng === 'function' ? rng : Math.random;
    var raw = Number(source());
    if (!isFinite(raw) || raw < 0) raw = 0;
    if (raw >= 1) raw = 0.999999;
    return RESPONDING_MODES[Math.floor(raw * RESPONDING_MODES.length)];
  }

  function createSpriteState(options) {
    options = options || {};
    var rng = typeof options.rng === 'function' ? options.rng : Math.random;
    var character = isValidCharacter(options.character) ? options.character : CHARACTERS[0];
    var mode = 'idle';
    var respondingMode = null;

    function setCharacter(next) {
      if (!isValidCharacter(next)) return false;
      character = next;
      mode = 'idle';
      respondingMode = null;
      return true;
    }

    function startThinking() {
      mode = 'thinking';
      respondingMode = null;
      return mode;
    }

    function startResponding() {
      respondingMode = pickRespondingMode(rng);
      mode = respondingMode;
      return mode;
    }

    function reset() {
      mode = 'idle';
      respondingMode = null;
      return mode;
    }

    function snapshot() {
      return { character: character, mode: mode, respondingMode: respondingMode };
    }

    return {
      setCharacter: setCharacter,
      startThinking: startThinking,
      startResponding: startResponding,
      reset: reset,
      toIdle: reset,
      snapshot: snapshot,
      getCharacter: function () { return character; },
      getMode: function () { return mode; },
      getRespondingMode: function () { return respondingMode; }
    };
  }

  return {
    characters: CHARACTERS,
    modes: MODES,
    respondingModes: RESPONDING_MODES,
    CHARACTERS: CHARACTERS,
    MODES: MODES,
    RESPONDING_MODES: RESPONDING_MODES,
    isValidCharacter: isValidCharacter,
    isValidMode: isValidMode,
    appPath: appPath,
    mainFile: mainFile,
    mainPath: mainFile,
    allPaths: allPaths,
    pickRespondingMode: pickRespondingMode,
    createSpriteState: createSpriteState
  };
});
