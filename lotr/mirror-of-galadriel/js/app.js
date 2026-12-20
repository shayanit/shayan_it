(function () {
  'use strict';

  var CONTENT = window.LOTR_MIRROR_CONTENT;
  var LOGIC = window.LOTR_MIRROR_LOGIC;
  var SHELL = window.LOTR_NANO_GAME;

  function boot() {
    var mountEl = document.getElementById('gameRoot');
    if (!CONTENT || !LOGIC || !SHELL) {
      if (mountEl) mountEl.textContent = 'One or more scripts failed to load.';
      return;
    }

    function scenario(ctx) {
      var status = 'The water is still.';
      if (ctx.state === 'busy') status = 'The water stirs\u2026';
      else if (ctx.state === 'locked') status = 'Enable the narrator and look into the water.';
      return {
        eyebrow: 'The Mirror of Galadriel',
        title: 'Look into the water',
        body: 'Speak a name or a question, and the water will show you a vision.',
        status: status
      };
    }

    function buildTurn(ctx) {
      return {
        request: {
          persona: 'mirror',
          system: CONTENT.system,
          user: LOGIC.buildUserPrompt(ctx.text),
          maxWords: LOGIC.MAX_WORDS
        }
      };
    }

    SHELL.mountGame(mountEl, {
      cast: [{ id: 'galadriel', name: 'Galadriel', role: 'Lady of Lothl\u00f3rien' }],
      initialCharacter: 'galadriel',
      personaKeys: ['mirror'],
      scenario: scenario,
      input: {
        minLength: 2,
        maxLength: LOGIC.MAX_INPUT,
        tooShortMessage: 'Speak a name, a place, or a question.',
        label: 'Speak to the Mirror',
        placeholder: 'Speak a name or ask a question\u2026',
        submitLabel: 'Gaze'
      },
      copy: {
        emptyTranscript: 'No visions yet. Ask the Mirror a question.',
        startOverLabel: 'Start over'
      },
      buildTurn: buildTurn
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
