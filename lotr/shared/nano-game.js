(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.LOTR_NANO_GAME = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var GLOBAL = typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : {});

  var STATE = {
    LOCKED: 'locked',
    READY: 'ready-idle',
    BUSY: 'busy',
    GAME_OVER: 'game-over'
  };

  function isNum(v) { return typeof v === 'number' && isFinite(v); }

  function getControlFlags(state) {
    if (state === STATE.READY) {
      return { input: true, submit: true, cast: true, startOver: true };
    }
    if (state === STATE.GAME_OVER) {
      return { input: false, submit: false, cast: false, startOver: true };
    }
    return { input: false, submit: false, cast: false, startOver: false };
  }

  function validatePromptText(raw, opts) {
    opts = opts || {};
    var min = isNum(opts.minLength) && opts.minLength > 0 ? Math.floor(opts.minLength) : 1;
    var max = isNum(opts.maxLength) && opts.maxLength > 0 ? Math.floor(opts.maxLength) : 500;
    var value = String(raw === undefined || raw === null ? '' : raw).replace(/\s+/g, ' ').trim();
    if (value.length < min) {
      return { ok: false, value: '', error: opts.tooShortMessage || 'Enter at least ' + min + ' characters.' };
    }
    if (value.length > max) value = value.slice(0, max).trim();
    return { ok: true, value: value, error: '' };
  }

  function mountGame(mountEl, config) {
    config = config || {};
    var doc = typeof document !== 'undefined' ? document : null;
    if (!mountEl || !doc) return null;

    var NARRATOR = GLOBAL.LOTR_NARRATOR;
    var NANO_UI = GLOBAL.LOTR_NANO_UI;
    var SPRITES = GLOBAL.LOTR_SPRITES;
    var STREAM = GLOBAL.LOTR_NANO_STREAM;
    if (!NARRATOR || !NANO_UI || !SPRITES || !STREAM) {
      mountEl.textContent = 'One or more scripts failed to load.';
      return null;
    }

    var cast = Array.isArray(config.cast) ? config.cast.filter(function (item) {
      return item && SPRITES.isValidCharacter(item.id);
    }) : [];
    if (!cast.length) {
      mountEl.textContent = 'This tale has no cast to show.';
      return null;
    }
    var castById = {};
    for (var c = 0; c < cast.length; c++) castById[cast[c].id] = cast[c];
    var initialCharacter = SPRITES.isValidCharacter(config.initialCharacter) ? config.initialCharacter : cast[0].id;

    var rawInput = config.input || {};
    var inputConfig = {
      minLength: isNum(rawInput.minLength) && rawInput.minLength > 0 ? Math.floor(rawInput.minLength) : 1,
      maxLength: isNum(rawInput.maxLength) && rawInput.maxLength > 0 ? Math.floor(rawInput.maxLength) : 500,
      tooShortMessage: rawInput.tooShortMessage || 'Enter a little more.',
      label: rawInput.label || 'Your message',
      placeholder: rawInput.placeholder || '',
      submitLabel: rawInput.submitLabel || 'Send'
    };
    var copy = config.copy || {};
    var groupQuestions = !!config.questionGroups;
    var timing = {
      idleMs: isNum(config.idleMs) && config.idleMs >= 0 ? config.idleMs : 150,
      thinkMs: isNum(config.thinkMs) && config.thinkMs >= 0 ? config.thinkMs : 200,
      respondMs: isNum(config.respondMs) && config.respondMs >= 0 ? config.respondMs : 500
    };

    function make(tag, className, text) {
      var node = doc.createElement(tag);
      if (className) node.className = className;
      if (text !== undefined && text !== null) node.textContent = text;
      return node;
    }

    function speakerFor(id) {
      return castById[id] && castById[id].name ? castById[id].name : id;
    }

    function setAvatarMode(img, charId, mode) {
      if (!img) return;
      var resolved = SPRITES.isValidCharacter(charId) ? charId : characterId;
      var path = SPRITES.appPath(resolved, SPRITES.isValidMode(mode) ? mode : 'idle');
      if (path) img.src = path;
      img.dataset.character = resolved;
      img.dataset.mode = SPRITES.isValidMode(mode) ? mode : 'idle';
    }

    mountEl.innerHTML = '';
    mountEl.classList.add('game-shell');

    var gateSlot = make('div', 'nano-gate-slot');
    var main = make('main', 'game-main');

    var scenarioCard = make('section', 'card scenario-card');
    var scenarioHeading = make('div', 'scenario-heading');
    var scenarioEyebrow = make('p', 'eyebrow');
    var scenarioTitle = make('h1', 'scenario-title');
    var scenarioStatus = make('p', 'scenario-status');
    scenarioHeading.appendChild(scenarioEyebrow);
    scenarioHeading.appendChild(scenarioTitle);
    scenarioHeading.appendChild(scenarioStatus);

    var scenarioBody = make('p', 'scenario-body');
    var castRow = make('div', 'cast-row');
    castRow.setAttribute('role', 'group');
    castRow.setAttribute('aria-label', 'Cast');
    var castButtons = {};
    for (var i = 0; i < cast.length; i++) {
      (function (member) {
        var btn = make('button', 'cast-btn', member.shortName || member.name);
        btn.type = 'button';
        btn.dataset.character = member.id;
        btn.setAttribute('aria-label', member.name);
        btn.title = member.name;
        btn.setAttribute('aria-pressed', 'false');
        btn.addEventListener('click', function () { onCastClick(member.id); });
        castRow.appendChild(btn);
        castButtons[member.id] = btn;
      })(cast[i]);
    }

    scenarioCard.appendChild(scenarioHeading);
    scenarioCard.appendChild(scenarioBody);
    scenarioCard.appendChild(castRow);

    var transcriptPanel = make('section', 'card transcript-panel');
    transcriptPanel.setAttribute('aria-label', 'Transcript');
    var transcript = make('div', 'transcript');
    transcript.setAttribute('role', 'log');
    transcript.setAttribute('aria-live', 'polite');
    transcript.setAttribute('aria-relevant', 'additions text');
    var emptyState = make('div', 'empty-state');
    var emptyAvatar = make('img', 'turn-avatar empty-avatar');
    emptyAvatar.alt = '';
    emptyAvatar.setAttribute('aria-hidden', 'true');
    emptyAvatar.draggable = false;
    var transcriptEmpty = make('p', 'transcript-empty', copy.emptyTranscript || '');
    emptyState.appendChild(emptyAvatar);
    emptyState.appendChild(transcriptEmpty);
    transcriptPanel.appendChild(transcript);
    transcriptPanel.appendChild(emptyState);

    var form = make('form', 'prompt-form');
    form.noValidate = true;
    form.setAttribute('autocomplete', 'off');
    var inputLabel = make('label', 'sr-only', inputConfig.label);
    inputLabel.htmlFor = 'game-prompt-input';
    var input = make('input', 'input');
    input.id = 'game-prompt-input';
    input.type = 'text';
    input.name = 'prompt';
    input.autocomplete = 'off';
    input.setAttribute('maxlength', String(inputConfig.maxLength));
    input.placeholder = inputConfig.placeholder;
    var submitBtn = make('button', 'btn', inputConfig.submitLabel);
    submitBtn.type = 'submit';
    form.appendChild(inputLabel);
    form.appendChild(input);
    form.appendChild(submitBtn);

    var promptError = make('p', 'prompt-error');
    promptError.setAttribute('role', 'alert');
    promptError.setAttribute('aria-live', 'polite');

    var actions = make('div', 'game-actions');
    var startOverBtn = make('button', 'btn btn-ghost', copy.startOverLabel || 'Start over');
    startOverBtn.type = 'button';
    actions.appendChild(startOverBtn);

    main.appendChild(scenarioCard);
    main.appendChild(transcriptPanel);
    main.appendChild(form);
    main.appendChild(promptError);
    main.appendChild(actions);

    mountEl.appendChild(gateSlot);
    mountEl.appendChild(main);

    var state = STATE.LOCKED;
    var characterId = initialCharacter;
    var gameOver = false;
    var turnToken = 0;
    var activeTurn = null;
    var messageRevealers = [];
    var preloadedSprites = [];
    var lastQuestion = '';
    var currentGroup = null;

    var spriteState = SPRITES.createSpriteState({
      character: characterId,
      rng: typeof config.rng === 'function' ? config.rng : Math.random
    });

    var narrator = NARRATOR.createNarrator({
      timeoutMs: 9000,
      idleTimeoutMs: 6000,
      fallbackTimeoutMs: 90000,
      fallbackIdleTimeoutMs: 30000
    });
    var gate = NANO_UI.mountNanoGate(gateSlot, narrator, {
      personaKeys: config.personaKeys,
      onChange: onGateChange
    });

    function applySprite() {
      if (activeTurn && activeTurn.avatarEl) {
        setAvatarMode(activeTurn.avatarEl, activeTurn.character, spriteState.getMode());
      }
    }

    function updateEmptyAvatar() {
      setAvatarMode(emptyAvatar, characterId, 'idle');
    }

    function setSpriteIdle() {
      if (spriteState.getCharacter() !== characterId) spriteState.setCharacter(characterId);
      spriteState.reset();
      applySprite();
      updateEmptyAvatar();
    }

    function setPromptError(message) {
      promptError.textContent = message || '';
      if (message) input.setAttribute('aria-invalid', 'true');
      else input.removeAttribute('aria-invalid');
    }

    function updateEmptyState() {
      var hasTurns = transcript.children.length > 0;
      transcriptEmpty.hidden = hasTurns;
      emptyState.hidden = hasTurns;
    }

    function scrollTranscript() {
      try { transcript.scrollTop = transcript.scrollHeight; } catch (err) { /* ignore */ }
    }

    function createTurnItem(role, speaker, text, opts) {
      opts = opts || {};
      var item = make('article', 'turn ' + (role === 'you' ? 'turn-you' : 'turn-character'));
      item.dataset.role = role;
      if (opts.character) item.dataset.character = opts.character;
      var content = make('div', 'turn-content');
      if (role !== 'you') {
        var charId = opts.character || characterId;
        var avatar = make('img', 'turn-avatar');
        avatar.alt = '';
        avatar.setAttribute('aria-hidden', 'true');
        avatar.draggable = false;
        setAvatarMode(avatar, charId, 'idle');
        item.appendChild(avatar);
      }
      var speakerEl = make('span', 'turn-speaker', speaker);
      var textEl = make('p', 'turn-text', text);
      content.appendChild(speakerEl);
      content.appendChild(textEl);
      item.appendChild(content);
      if (opts.pending) {
        item.classList.add('is-pending');
        item.setAttribute('aria-busy', 'true');
      }
      return item;
    }

    function appendTurn(role, speaker, text, opts) {
      opts = opts || {};
      var item = createTurnItem(role, speaker, text, opts);
      var parent = opts.parent || transcript;
      parent.appendChild(item);
      updateEmptyState();
      scrollTranscript();
      return item;
    }

    function syncAskChips() {
      var flags = getControlFlags(state);
      var chips = transcript.querySelectorAll('.ask-chip');
      for (var i = 0; i < chips.length; i++) {
        chips[i].disabled = !flags.cast;
      }
    }

    function renderGroupChips(group) {
      if (!group || !group.chips) return;
      group.chips.innerHTML = '';
      if (!group.answered.length) return;
      group.chips.setAttribute('aria-label', 'Ask this question to another character');
      for (var i = 0; i < cast.length; i++) {
        var member = cast[i];
        if (group.answered.indexOf(member.id) !== -1) continue;
        (function (target) {
          var label = 'Ask ' + (target.shortName || target.name) + ' too';
          var btn = make('button', 'cast-btn ask-chip', label);
          btn.type = 'button';
          btn.dataset.character = target.id;
          btn.setAttribute('aria-label', 'Ask ' + target.name + ' too');
          btn.addEventListener('click', function () { onAskOtherClick(group, target.id); });
          group.chips.appendChild(btn);
        })(member);
      }
      syncAskChips();
    }

    function createQuestionGroup(question) {
      var root = make('section', 'question-group');
      root.setAttribute('aria-label', 'Question: ' + question);
      var heading = make('div', 'turn turn-you question-heading');
      var content = make('div', 'turn-content');
      var speakerEl = make('span', 'turn-speaker', copy.questionHeadingLabel || 'You asked');
      var textEl = make('p', 'turn-text', question);
      content.appendChild(speakerEl);
      content.appendChild(textEl);
      heading.appendChild(content);
      var answers = make('div', 'question-answers');
      var chips = make('div', 'ask-chips');
      chips.setAttribute('role', 'group');
      root.appendChild(heading);
      root.appendChild(answers);
      root.appendChild(chips);
      transcript.appendChild(root);
      updateEmptyState();
      scrollTranscript();
      return { question: question, answered: [], root: root, answers: answers, chips: chips };
    }

    function removeMessageRevealer(revealer) {
      var index = messageRevealers.indexOf(revealer);
      if (index !== -1) messageRevealers.splice(index, 1);
    }

    function cancelMessageRevealers() {
      for (var r = 0; r < messageRevealers.length; r++) {
        try { messageRevealers[r].cancel(); } catch (err) { /* ignore */ }
      }
      messageRevealers = [];
    }

    function appendStreamingCharacterMessage(speaker, text, opts) {
      opts = opts || {};
      var charId = SPRITES.isValidCharacter(opts.character) ? opts.character : characterId;
      var item = appendTurn('character', speaker, '', { character: charId, parent: opts.parent });
      var textEl = item.querySelector('.turn-text');
      item.classList.add('is-streaming');
      var revealer = STREAM.createRevealer(function (shown) {
        if (!item.parentNode) return;
        textEl.textContent = shown;
        scrollTranscript();
      }, {
        onDone: function () {
          item.classList.remove('is-streaming');
          removeMessageRevealer(revealer);
        }
      });
      messageRevealers.push(revealer);
      revealer.finish(text || '');
      return item;
    }

    function updateTurnText(item, text) {
      if (!item) return;
      var textEl = item.querySelector('.turn-text');
      if (textEl) textEl.textContent = text;
      scrollTranscript();
    }

    function setTurnPending(item, pending) {
      if (!item) return;
      if (pending) {
        item.classList.add('is-pending');
        item.setAttribute('aria-busy', 'true');
      } else {
        item.classList.remove('is-pending');
        item.removeAttribute('aria-busy');
      }
    }

    function syncCastButtons() {
      var flags = getControlFlags(state);
      for (var k = 0; k < cast.length; k++) {
        var id = cast[k].id;
        var btn = castButtons[id];
        if (!btn) continue;
        btn.disabled = !flags.cast;
        btn.setAttribute('aria-pressed', id === characterId ? 'true' : 'false');
      }
    }

    function syncControls() {
      var flags = getControlFlags(state);
      input.disabled = !flags.input;
      submitBtn.disabled = !flags.submit;
      startOverBtn.disabled = !flags.startOver;
      var locked = state === STATE.LOCKED;
      mountEl.classList.toggle('is-locked', locked);
      if (doc.body) doc.body.classList.toggle('game-locked', locked);
      syncCastButtons();
      syncAskChips();
    }

    function renderScenario() {
      var view = {};
      if (typeof config.scenario === 'function') {
        try {
          view = config.scenario({
            character: characterId,
            state: state,
            gameOver: state === STATE.GAME_OVER,
            gateReady: !!(gate && gate.isReady()),
            runtime: gate && typeof gate.getRuntime === 'function' ? gate.getRuntime() : null
          }) || {};
        } catch (err) { view = {}; }
      }
      scenarioEyebrow.textContent = view.eyebrow || '';
      scenarioTitle.textContent = view.title || '';
      scenarioBody.textContent = view.body || '';
      scenarioStatus.textContent = view.status || '';
    }

    function clearTurnTimers(turn) {
      if (!turn) return;
      if (turn.idleTimer) {
        clearTimeout(turn.idleTimer);
        turn.idleTimer = null;
      }
      if (turn.thinkTimer) {
        clearTimeout(turn.thinkTimer);
        turn.thinkTimer = null;
      }
      if (turn.respondTimer) {
        clearTimeout(turn.respondTimer);
        turn.respondTimer = null;
      }
    }

    function cancelPendingWork() {
      turnToken++;
      if (activeTurn) {
        clearTurnTimers(activeTurn);
        if (activeTurn.revealer) {
          try { activeTurn.revealer.cancel(); } catch (err) { /* ignore */ }
        }
        if (activeTurn.pendingEl && activeTurn.pendingEl.parentNode) {
          activeTurn.pendingEl.parentNode.removeChild(activeTurn.pendingEl);
        }
      }
      activeTurn = null;
      updateEmptyState();
    }

    function getOpeningMessage() {
      if (typeof config.opening !== 'function') return null;
      try {
        var message = config.opening({
          character: characterId,
          state: state,
          gameOver: state === STATE.GAME_OVER,
          gateReady: !!(gate && gate.isReady()),
          runtime: gate && typeof gate.getRuntime === 'function' ? gate.getRuntime() : null
        });
        if (message && typeof message.text === 'string' && message.text) return message;
      } catch (err) { /* ignore */ }
      return null;
    }

    function appendOpeningMessage() {
      var message = getOpeningMessage();
      if (!message) return null;
      var charId = SPRITES.isValidCharacter(message.character) ? message.character : characterId;
      return appendStreamingCharacterMessage(message.speaker || speakerFor(charId), message.text, { character: charId });
    }

    function failTurn(token) {
      if (token !== turnToken) return;
      cancelPendingWork();
      setSpriteIdle();
      if (gate && typeof gate.markInterrupted === 'function') gate.markInterrupted();
      if (state !== STATE.LOCKED) {
        state = STATE.LOCKED;
        syncControls();
        renderScenario();
      }
    }

    function finishTurn(turn, finalText, token) {
      if (token !== turnToken) return;
      if (turn.pendingEl) {
        setTurnPending(turn.pendingEl, false);
        updateTurnText(turn.pendingEl, finalText);
      }
      if (turn.avatarEl) setAvatarMode(turn.avatarEl, turn.character, 'idle');
      var outcome = null;
      if (typeof config.completeTurn === 'function') {
        try {
          outcome = config.completeTurn({
            character: turn.character,
            text: turn.text,
            reply: finalText,
            meta: turn.prepared ? turn.prepared.meta : null
          }) || null;
        } catch (err) { outcome = null; }
      }
      gameOver = !!(outcome && outcome.gameOver) || (typeof config.isGameOver === 'function' && !!config.isGameOver());
      clearTurnTimers(turn);
      if (turn.group) {
        if (turn.group.answered.indexOf(turn.character) === -1) turn.group.answered.push(turn.character);
        renderGroupChips(turn.group);
      }
      activeTurn = null;
      setSpriteIdle();
      var followUp = outcome && outcome.message ? outcome.message : null;
      if (followUp && typeof followUp.text === 'string' && followUp.text) {
        var followCharacter = SPRITES.isValidCharacter(followUp.character) ? followUp.character : characterId;
        var followOpts = { character: followCharacter };
        if (turn.group) followOpts.parent = turn.group.answers;
        appendStreamingCharacterMessage(followUp.speaker || speakerFor(followCharacter), followUp.text, followOpts);
      }
      state = gameOver ? STATE.GAME_OVER : STATE.READY;
      syncControls();
      renderScenario();
      updateEmptyState();
      if (state === STATE.READY) {
        try { input.focus(); } catch (err) { /* ignore */ }
      }
    }

    function cleanForDisplay(text, maxWords) {
      var raw = String(text || '');
      var cleaned = typeof NARRATOR.cleanReply === 'function' ? NARRATOR.cleanReply(raw) : raw.replace(/\s+/g, ' ').trim();
      var limit = isNum(maxWords) && maxWords > 0 ? Math.floor(maxWords) : 20;
      if (typeof NARRATOR.clipWords === 'function') cleaned = NARRATOR.clipWords(cleaned, limit);
      return cleaned;
    }

    function updateActiveAvatar(turn) {
      if (!turn || !turn.avatarEl) return;
      setAvatarMode(turn.avatarEl, turn.character, spriteState.getMode());
    }

    function maybeBeginResponding(turn, token) {
      if (token !== turnToken) return;
      if (!turn.responseReady) return;
      if (turn.phase === 'responding' || turn.phase === 'streaming') return;
      if (turn.phase !== 'thinking') return;
      var elapsed = Date.now() - (turn.thinkStartedAt || 0);
      var wait = Math.max(0, timing.thinkMs - elapsed);
      if (turn.thinkTimer) {
        clearTimeout(turn.thinkTimer);
        turn.thinkTimer = null;
      }
      if (wait <= 0) {
        beginResponding(turn, token);
        return;
      }
      turn.thinkTimer = setTimeout(function () {
        if (token !== turnToken) return;
        turn.thinkTimer = null;
        beginResponding(turn, token);
      }, wait);
    }

    function beginResponding(turn, token) {
      if (token !== turnToken) return;
      if (turn.phase === 'responding' || turn.phase === 'streaming') return;
      if (turn.phase !== 'thinking') return;
      turn.phase = 'responding';
      spriteState.startResponding();
      updateActiveAvatar(turn);
      if (turn.respondTimer) {
        clearTimeout(turn.respondTimer);
        turn.respondTimer = null;
      }
      turn.respondTimer = setTimeout(function () {
        if (token !== turnToken) return;
        turn.respondTimer = null;
        startStreaming(turn, token);
      }, timing.respondMs);
    }

    function startStreaming(turn, token) {
      if (token !== turnToken) return;
      if (turn.phase !== 'responding') return;
      turn.phase = 'streaming';
      var revealer = STREAM.createRevealer(function (shown) {
        if (token !== turnToken) return;
        if (!shown) return;
        if (turn.pendingEl) {
          if (turn.pendingEl.classList.contains('is-pending')) setTurnPending(turn.pendingEl, false);
          updateTurnText(turn.pendingEl, shown);
        }
      }, {
        onDone: function (finalText) {
          if (token !== turnToken) return;
          finishTurn(turn, finalText, token);
        }
      });
      turn.revealer = revealer;
      if (turn.bufferText) revealer.push(turn.bufferText);
      if (turn.finalized) revealer.finish(turn.finalText);
    }

    function startPreparedTurn(turn, token) {
      var ctx = {
        character: turn.character,
        text: turn.text,
        narrator: narrator,
        refreshScenario: renderScenario,
        isReady: function () { return !!(gate && gate.isReady()); }
      };
      Promise.resolve().then(function () {
        if (typeof config.buildTurn !== 'function') throw new Error('No turn builder');
        return config.buildTurn(ctx);
      }).then(function (prepared) {
        if (token !== turnToken) return;
        if (!prepared || !prepared.request) throw new Error('No prompt request');
        turn.prepared = prepared;
        var request = prepared.request;
        var maxWords = isNum(request.maxWords) && request.maxWords > 0 ? Math.floor(request.maxWords) : 20;
        return Promise.resolve().then(function () {
          return narrator.say(request, function (streamed) {
            if (token !== turnToken) return;
            var clean = cleanForDisplay(streamed, maxWords);
            if (!clean) return;
            turn.bufferText = clean;
            if (turn.phase === 'streaming' && turn.revealer) {
              turn.revealer.push(clean);
            } else if (!turn.responseReady) {
              turn.responseReady = true;
              maybeBeginResponding(turn, token);
            }
          });
        }).then(function (res) {
          if (token !== turnToken) return;
          if (res && res.ok && res.text) {
            turn.finalized = true;
            turn.finalText = res.text;
            if (!turn.bufferText) turn.bufferText = cleanForDisplay(res.text, maxWords);
            if (turn.phase === 'streaming' && turn.revealer) {
              turn.revealer.finish(res.text);
            } else if (!turn.responseReady) {
              turn.responseReady = true;
              maybeBeginResponding(turn, token);
            }
          } else {
            failTurn(token);
          }
        }).catch(function () {
          if (token !== turnToken) return;
          failTurn(token);
        });
      }).catch(function () {
        if (token !== turnToken) return;
        failTurn(token);
      });
    }

    function startTurn(text, turnCharacter, group) {
      var token = ++turnToken;
      var pendingOpts = { pending: true, character: turnCharacter };
      if (group) pendingOpts.parent = group.answers;
      var pending = appendTurn('character', speakerFor(turnCharacter), '\u2026', pendingOpts);
      var turn = {
        token: token,
        character: turnCharacter,
        group: group || null,
        text: text,
        revealer: null,
        pendingEl: pending,
        avatarEl: pending.querySelector('.turn-avatar'),
        prepared: null,
        phase: 'idle',
        idleTimer: null,
        thinkTimer: null,
        respondTimer: null,
        thinkStartedAt: 0,
        responseReady: false,
        bufferText: '',
        finalText: '',
        finalized: false
      };
      activeTurn = turn;
      spriteState.reset();
      setAvatarMode(turn.avatarEl, turnCharacter, 'idle');
      state = STATE.BUSY;
      syncControls();
      renderScenario();
      turn.idleTimer = setTimeout(function () {
        if (token !== turnToken) return;
        turn.idleTimer = null;
        if (turn.phase !== 'idle') return;
        turn.phase = 'thinking';
        turn.thinkStartedAt = Date.now();
        spriteState.startThinking();
        updateActiveAvatar(turn);
        maybeBeginResponding(turn, token);
      }, timing.idleMs);
      startPreparedTurn(turn, token);
    }

    function onSubmit(event) {
      if (event && typeof event.preventDefault === 'function') event.preventDefault();
      if (state !== STATE.READY) return;
      var validated = validatePromptText(input.value, inputConfig);
      if (!validated.ok) {
        setPromptError(validated.error);
        try { input.focus(); } catch (err) { /* ignore */ }
        return;
      }
      setPromptError('');
      var text = validated.value;
      input.value = '';
      var group = null;
      if (groupQuestions) {
        if (currentGroup && currentGroup.question === text && currentGroup.answered.indexOf(characterId) === -1) {
          group = currentGroup;
        } else {
          group = createQuestionGroup(text);
          currentGroup = group;
        }
        lastQuestion = text;
      } else {
        appendTurn('you', 'You', text);
      }
      startTurn(text, characterId, group);
    }

    function selectCharacter(id, opts) {
      opts = opts || {};
      characterId = id;
      spriteState.setCharacter(id);
      applySprite();
      updateEmptyAvatar();
      syncCastButtons();
      renderScenario();
      if (typeof config.onCharacterChange === 'function') {
        try { config.onCharacterChange(id); } catch (err) { /* ignore */ }
      }
      if (opts.prefill && groupQuestions && lastQuestion && state === STATE.READY) {
        var current = input.value.replace(/\s+/g, ' ').trim();
        if (!current) {
          input.value = lastQuestion;
          setPromptError('');
        }
      }
    }

    function onCastClick(id) {
      if (state !== STATE.READY) return;
      if (!castById[id]) return;
      selectCharacter(id, { prefill: true });
    }

    function onAskOtherClick(group, id) {
      if (state !== STATE.READY) return;
      if (!group || !castById[id]) return;
      if (group.answered.indexOf(id) !== -1) return;
      if (activeTurn && activeTurn.group === group) return;
      selectCharacter(id, { prefill: false });
      if (input.value.replace(/\s+/g, ' ').trim() === group.question) input.value = '';
      setPromptError('');
      lastQuestion = group.question;
      currentGroup = group;
      startTurn(group.question, id, group);
    }

    function onStartOver() {
      if (state !== STATE.READY && state !== STATE.GAME_OVER) return;
      if (!gate || !gate.isReady()) return;
      cancelPendingWork();
      cancelMessageRevealers();
      transcript.innerHTML = '';
      lastQuestion = '';
      currentGroup = null;
      setPromptError('');
      input.value = '';
      if (typeof config.reset === 'function') {
        try { config.reset(); } catch (err) { /* ignore */ }
      }
      gameOver = false;
      characterId = initialCharacter;
      if (typeof config.onCharacterChange === 'function') {
        try { config.onCharacterChange(characterId); } catch (err) { /* ignore */ }
      }
      setSpriteIdle();
      state = STATE.READY;
      syncControls();
      renderScenario();
      appendOpeningMessage();
      updateEmptyState();
      try { input.focus(); } catch (err) { /* ignore */ }
    }

    function onGateChange(ready) {
      if (ready) {
        if (state === STATE.BUSY) return;
        var over = typeof config.isGameOver === 'function' ? !!config.isGameOver() : gameOver;
        gameOver = over;
        setSpriteIdle();
        state = over ? STATE.GAME_OVER : STATE.READY;
        syncControls();
        renderScenario();
      } else {
        cancelPendingWork();
        setSpriteIdle();
        state = STATE.LOCKED;
        syncControls();
        renderScenario();
      }
    }

    function onInput() {
      if (promptError.textContent) setPromptError('');
    }

    form.addEventListener('submit', onSubmit);
    input.addEventListener('input', onInput);
    startOverBtn.addEventListener('click', onStartOver);

    if (typeof GLOBAL.Image === 'function') {
      var paths = SPRITES.allPaths();
      for (var p = 0; p < paths.length; p++) {
        var preload = new GLOBAL.Image();
        preload.src = paths[p];
        preloadedSprites.push(preload);
      }
    }

    applySprite();
    updateEmptyAvatar();
    syncControls();
    renderScenario();
    appendOpeningMessage();
    updateEmptyState();

    function destroy() {
      cancelPendingWork();
      cancelMessageRevealers();
      if (doc.body) doc.body.classList.remove('game-locked');
      form.removeEventListener('submit', onSubmit);
      input.removeEventListener('input', onInput);
      startOverBtn.removeEventListener('click', onStartOver);
      if (gate) gate.destroy();
      if (narrator) narrator.destroy();
      preloadedSprites = [];
      mountEl.innerHTML = '';
    }

    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('beforeunload', destroy);
    }

    return {
      destroy: destroy,
      getState: function () { return state; },
      getCharacter: function () { return characterId; },
      getSprite: function () { return spriteState.snapshot(); },
      gate: gate,
      narrator: narrator
    };
  }

  return {
    STATE: STATE,
    mountGame: mountGame,
    validatePromptText: validatePromptText,
    getControlFlags: getControlFlags
  };
});
