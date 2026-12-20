(function () {
  'use strict';

  var CONTENT = window.LOTR_RIDDLE_CONTENT;
  var LOGIC = window.LOTR_RIDDLE_LOGIC;
  var SHELL = window.LOTR_NANO_GAME;

  function boot() {
    var mountEl = document.getElementById('gameRoot');
    if (!CONTENT || !LOGIC || !SHELL) {
      if (mountEl) mountEl.textContent = 'One or more scripts failed to load.';
      return;
    }

    var game = LOGIC.createGame({ riddles: CONTENT.riddles, riddleCount: 7, strikes: 3 });

    function isGameOver() {
      return game.snapshot().phase !== 'asking';
    }

    function scenario() {
      var snap = game.snapshot();
      var eyebrow = 'Riddles in the Dark';
      if (snap.phase === 'won') {
        return {
          eyebrow: eyebrow,
          title: 'You win',
          body: 'Every riddle is answered. Gollum has no tricks left in the dark.',
          status: 'You win. Start over to play again.'
        };
      }
      if (snap.phase === 'lost') {
        return {
          eyebrow: eyebrow,
          title: 'You lose',
          body: 'The dark keeps its riddles. Gollum slips away with his precious, for now.',
          status: 'You lose. Start over to try again.'
        };
      }
      return {
        eyebrow: eyebrow,
        title: 'Riddle ' + (snap.riddleIndex + 1) + ' of ' + snap.riddleCount,
        body: '',
        status: 'Chances left: ' + snap.strikesLeft + ' of ' + snap.maxStrikes
      };
    }

    function opening() {
      var snap = game.snapshot();
      if (snap.phase !== 'asking' || !snap.riddle) return null;
      return { character: 'gollum', speaker: 'Gollum', text: snap.riddle.text };
    }

    async function buildTurn(ctx) {
      var current = game.current();
      if (!current) throw new Error('No riddle is active');

      var intentRes = await ctx.narrator.say({
        persona: 'riddle-intent',
        system: CONTENT.intentSystem,
        user: LOGIC.buildIntentUser(current, ctx.text),
        maxWords: 16,
        finalRule: 'Reply with exactly one word: HINT or GUESS. Plain text only.',
        timeoutMs: 4000
      });
      if (!intentRes || !intentRes.ok) throw new Error('Intent check failed');
      var intent = LOGIC.parseIntentReply(intentRes.text);
      if (!intent) throw new Error('Intent reply was invalid');

      if (intent === 'hint') {
        return {
          request: {
            persona: 'gollum-hint',
            system: CONTENT.hintSystem,
            user: LOGIC.buildHintUser(current, ctx.text),
            maxWords: 14
          },
          meta: { intent: 'hint' }
        };
      }

      var result = game.guess(ctx.text);
      if (!result.ok) throw new Error('Guess could not be judged');
      if (typeof ctx.refreshScenario === 'function') ctx.refreshScenario();
      return {
        request: {
          persona: 'gollum-rival',
          system: CONTENT.system,
          user: LOGIC.buildReactionUser(result.riddle, ctx.text, result),
          maxWords: 16
        },
        meta: { intent: 'guess', outcome: result.outcome, phase: result.phase }
      };
    }

    function completeTurn(info) {
      var snap = game.snapshot();
      var outcome = { gameOver: snap.phase !== 'asking' };
      if (snap.phase === 'asking' && info && info.meta && info.meta.outcome === 'correct' && snap.riddle) {
        outcome.message = { character: 'gollum', speaker: 'Gollum', text: snap.riddle.text };
      }
      return outcome;
    }

    function reset() {
      game.reset();
    }

    SHELL.mountGame(mountEl, {
      cast: [{ id: 'gollum', name: 'Gollum', role: 'Riddler in the dark' }],
      initialCharacter: 'gollum',
      personaKeys: ['riddle-intent', 'gollum-hint', 'gollum-rival'],
      scenario: scenario,
      opening: opening,
      input: {
        minLength: 1,
        maxLength: 240,
        tooShortMessage: 'Gollum waits, hissing, for a guess\u2026',
        label: 'Your guess or hint request',
        placeholder: 'A guess, or ask for a hint\u2026',
        submitLabel: 'Speak'
      },
      copy: {
        emptyTranscript: 'The dark is quiet. Guess a riddle, or ask Gollum for a hint.',
        startOverLabel: 'Start over'
      },
      buildTurn: buildTurn,
      completeTurn: completeTurn,
      isGameOver: isGameOver,
      reset: reset
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
