(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.LOTR_FELLOWSHIP_LOGIC = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var MAX_QUESTION = 200;
  var MAX_WORDS = 20;

  function validateQuestion(text) {
    var value = String(text === undefined || text === null ? '' : text).replace(/\s+/g, ' ').trim();
    if (value.length < 2) {
      return { ok: false, value: '', error: 'Ask a real question, traveller.' };
    }
    if (value.length > MAX_QUESTION) value = value.slice(0, MAX_QUESTION).trim();
    return { ok: true, value: value, error: '' };
  }

  function buildPersonaUser(persona, question) {
    var name = persona && persona.name ? persona.name : 'a counsellor';
    return 'The traveller asks: "' + question + '". Answer in character as ' + name + '.';
  }

  function cleanReply(text, maxWords) {
    var s = typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : '';
    s = s.replace(/\*+|`+/g, '');
    s = s.replace(/^["'\u201c\u201d]+/, '').replace(/["'\u201c\u201d]+$/, '');
    s = s.replace(/\s+/g, ' ').trim();
    if (!s) return '';
    var limit = typeof maxWords === 'number' && maxWords > 0 ? Math.floor(maxWords) : MAX_WORDS;
    var words = s.split(' ');
    if (words.length <= limit) return s;
    return words.slice(0, limit).join(' ').replace(/[.,;:!?]+$/, '') + '\u2026';
  }

  return {
    MAX_QUESTION: MAX_QUESTION,
    MAX_WORDS: MAX_WORDS,
    validateQuestion: validateQuestion,
    buildPersonaUser: buildPersonaUser,
    cleanReply: cleanReply
  };
});
