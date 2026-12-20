(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.LOTR_MIRROR_LOGIC = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var MAX_INPUT = 160;
  var MAX_WORDS = 24;

  function validateInput(text) {
    var value = String(text === undefined || text === null ? '' : text).replace(/\s+/g, ' ').trim();
    if (value.length < 2) {
      return { ok: false, value: '', error: 'Speak a name, a place, or a question.' };
    }
    if (value.length > MAX_INPUT) value = value.slice(0, MAX_INPUT).trim();
    return { ok: true, value: value, error: '' };
  }

  function buildUserPrompt(input) {
    return 'The seeker gazes into the Mirror and says: "' + input + '". Show one vision.';
  }

  return {
    MAX_INPUT: MAX_INPUT,
    MAX_WORDS: MAX_WORDS,
    validateInput: validateInput,
    buildUserPrompt: buildUserPrompt
  };
});
