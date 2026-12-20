(function () {
  'use strict';

  var CONTENT = window.LOTR_FELLOWSHIP_CONTENT;
  var LOGIC = window.LOTR_FELLOWSHIP_LOGIC;
  var SHELL = window.LOTR_NANO_GAME;

  function boot() {
    var mountEl = document.getElementById('gameRoot');
    if (!CONTENT || !LOGIC || !SHELL) {
      if (mountEl) mountEl.textContent = 'One or more scripts failed to load.';
      return;
    }

    var personas = Array.isArray(CONTENT.personas) ? CONTENT.personas : [];
    var cast = personas.map(function (persona) {
      return { id: persona.id, name: persona.name, shortName: persona.shortName, role: persona.role };
    });

    function personaFor(characterId) {
      for (var i = 0; i < personas.length; i++) {
        if (personas[i].id === characterId || personas[i].sprite === characterId) return personas[i];
      }
      return null;
    }

    function scenario(ctx) {
      var persona = personaFor(ctx.character) || personas[0] || { name: 'The Fellowship', shortName: 'the council', role: 'Counsellors of Middle-earth' };
      var status = 'Ask ' + persona.shortName + ' a question.';
      if (ctx.state === 'busy') status = persona.shortName + ' is considering your question\u2026';
      else if (ctx.state === 'locked') status = 'Enable the narrator to ask a question.';
      return {
        eyebrow: 'Ask the Fellowship',
        title: persona.name,
        body: persona.role + '. Put your question to ' + persona.shortName + ' and hear one sentence of counsel.',
        status: status
      };
    }

    function buildTurn(ctx) {
      var persona = personaFor(ctx.character);
      if (!persona) throw new Error('No counsellor is selected');
      return {
        request: {
          persona: persona.id,
          system: persona.system,
          user: LOGIC.buildPersonaUser(persona, ctx.text),
          maxWords: LOGIC.MAX_WORDS
        }
      };
    }

    SHELL.mountGame(mountEl, {
      cast: cast,
      initialCharacter: 'sam',
      personaKeys: personas.map(function (persona) { return persona.id; }),
      questionGroups: true,
      scenario: scenario,
      input: {
        minLength: 2,
        maxLength: LOGIC.MAX_QUESTION,
        tooShortMessage: 'Ask a real question, traveller.',
        label: 'Your question to the Fellowship',
        placeholder: 'Ask the counsellor a question\u2026',
        submitLabel: 'Ask'
      },
      copy: {
        emptyTranscript: 'The council waits in silence. Choose a counsellor and ask your question.',
        questionHeadingLabel: 'You asked',
        startOverLabel: 'Start over'
      },
      buildTurn: buildTurn
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
