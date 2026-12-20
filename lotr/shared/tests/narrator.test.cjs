'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const NARRATOR = require(path.join(__dirname, '..', 'narrator.js'));

function tick() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function makeSession(config) {
  config = config || {};
  const session = {
    destroyed: 0,
    promptCalls: [],
    streamingCalls: [],
    prompt: function (text, opts) {
      session.promptCalls.push({ text, opts });
      if (config.promptError) return Promise.reject(config.promptError);
      if (config.promptHandler) return config.promptHandler(text, opts);
      return Promise.resolve(config.reply !== undefined ? config.reply : 'Reply text.');
    },
    destroy: function () { session.destroyed++; }
  };
  if (config.streamChunks) {
    session.promptStreaming = function (text, opts) {
      session.streamingCalls.push({ text, opts });
      const chunks = typeof config.streamChunks === 'function' ? config.streamChunks(text) : config.streamChunks;
      return {
        [Symbol.asyncIterator]: async function* () {
          for (const chunk of chunks) yield chunk;
        }
      };
    };
  }
  return session;
}

function makeLanguageModel(opts) {
  opts = opts || {};
  const lm = {
    availabilityCalls: 0,
    createCalls: [],
    monitors: [],
    sessions: [],
    availability: function () {
      lm.availabilityCalls++;
      if (opts.availabilityError) return Promise.reject(opts.availabilityError);
      return Promise.resolve(opts.availability === undefined ? 'available' : opts.availability);
    },
    create: function (options) {
      lm.createCalls.push(options);
      lm.monitors.push(options && options.monitor);
      const index = lm.createCalls.length - 1;
      let result;
      if (opts.create) result = opts.create(index, options, lm);
      else result = makeSession(opts.session || {});
      return Promise.resolve(result).then(function (session) {
        if (session) lm.sessions.push(session);
        return session;
      });
    }
  };
  return lm;
}

test('prompt helpers clean replies, cap words, and map availability', () => {
  const prompt = NARRATOR.buildPromptText({ system: 'Speak as Gollum.', user: 'Answer me.', maxWords: 12 });
  assert.match(prompt, /Speak as Gollum\./);
  assert.match(prompt, /Answer me\./);
  assert.match(prompt, /at most 12 words/);

  assert.equal(NARRATOR.cleanReply('  "Hello, precious."  '), 'Hello, precious.');
  assert.equal(NARRATOR.cleanReply('**Bold** and `code`\nNext line'), 'Bold and code\nNext line');
  assert.equal(NARRATOR.clipWords('one two three four five', 3), 'one two three\u2026');
  assert.equal(NARRATOR.countWords('  one   two  '), 2);
  assert.equal(NARRATOR.mapAvailability('readily'), 'available');
  assert.equal(NARRATOR.mapAvailability('after-download'), 'downloadable');
  assert.equal(NARRATOR.mapAvailability({ available: 'no' }), 'unavailable');
});

test('warm checks availability and creates one monitored session per unique key; say never creates', async () => {
  const lm = makeLanguageModel({ availability: 'downloadable', session: { reply: '  "Yesss, precious."  ' } });
  const narrator = NARRATOR.createNarrator({ languageModel: lm, timeoutMs: 1000, idleTimeoutMs: 500 });
  const progress = [];
  const res = await narrator.warm(['gollum', 'gollum', 'gandalf', ''], (p) => progress.push(p.percent));
  assert.equal(res.ok, true);
  assert.equal(lm.availabilityCalls, 1);
  assert.equal(lm.createCalls.length, 2, 'duplicate keys and blank keys must be skipped');
  for (const call of lm.createCalls) {
    assert.deepEqual(Object.keys(call), ['monitor']);
    assert.equal(typeof call.monitor, 'function');
  }
  assert.ok(progress.length > 0);
  assert.equal(progress[progress.length - 1], 100);

  const said = await narrator.say({ persona: 'gollum', system: 'S', user: 'U', maxWords: 8 });
  assert.equal(said.ok, true);
  assert.equal(said.text, 'Yesss, precious.');
  assert.equal(lm.createCalls.length, 2, 'say must never create a session');
  assert.equal(lm.availabilityCalls, 1, 'say must not re-probe availability');
  assert.equal(lm.sessions[0].promptCalls.length, 1);
  assert.match(lm.sessions[0].promptCalls[0].text, /Speak|S/);
});

test('warm rejects unsupported and unavailable environments before creating anything', async () => {
  const noApi = NARRATOR.createNarrator();
  const unsupported = await noApi.warm(['gollum']);
  assert.equal(unsupported.ok, false);
  assert.equal(unsupported.reason, 'unsupported');

  const noLm = makeLanguageModel({ availability: 'no' });
  const narrator = NARRATOR.createNarrator({ languageModel: noLm });
  const unavailable = await narrator.warm(['gollum']);
  assert.equal(unavailable.ok, false);
  assert.equal(unavailable.reason, 'unavailable');
  assert.equal(noLm.createCalls.length, 0);

  const brokenLm = makeLanguageModel({ availabilityError: new Error('probe failed') });
  const broken = NARRATOR.createNarrator({ languageModel: brokenLm });
  const failedProbe = await broken.warm(['gollum']);
  assert.equal(failedProbe.ok, false);
  assert.equal(failedProbe.reason, 'unavailable');
  assert.equal(brokenLm.createCalls.length, 0);
});

test('warm reports monotonic progress with null when totals are unknown', async () => {
  const deferreds = [];
  const lm = {
    availability: async () => 'downloadable',
    create: function (options) {
      let resolve;
      let reject;
      const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
      const item = { options, promise, resolve, reject };
      deferreds.push(item);
      return promise;
    }
  };
  const narrator = NARRATOR.createNarrator({ languageModel: lm, timeoutMs: 500, idleTimeoutMs: 500 });
  const progress = [];
  const warmPromise = narrator.warm(['alpha', 'beta'], (p) => progress.push(p.percent));
  await tick();
  assert.equal(deferreds.length, 1);

  let handler = null;
  deferreds[0].options.monitor({ addEventListener: function (type, cb) { assert.equal(type, 'downloadprogress'); handler = cb; } });
  handler({ loaded: 10, total: 0 });
  assert.equal(progress[0], null, 'unknown totals report null');
  handler({ loaded: 1, total: 4 });
  handler({ loaded: 1, total: 10 });
  const numericSoFar = progress.filter((v) => v !== null);
  assert.ok(numericSoFar.length >= 1);
  for (let i = 1; i < numericSoFar.length; i++) {
    assert.ok(numericSoFar[i] >= numericSoFar[i - 1], 'progress must not move backwards');
  }
  deferreds[0].resolve(makeSession({ reply: 'one' }));
  await tick();
  assert.equal(deferreds.length, 2);

  let handler2 = null;
  deferreds[1].options.monitor({ addEventListener: function (type, cb) { handler2 = cb; } });
  handler2({ loaded: 2, total: 4 });
  deferreds[1].resolve(makeSession({ reply: 'two' }));
  const result = await warmPromise;
  assert.equal(result.ok, true);
  const numbers = progress.filter((v) => typeof v === 'number');
  assert.ok(numbers.length > 0);
  for (let i = 1; i < numbers.length; i++) {
    assert.ok(numbers[i] >= numbers[i - 1], 'numeric progress must be monotonic');
  }
  assert.equal(numbers[numbers.length - 1], 100);
});

test('warm is atomic, destroys old sessions first, and leaves no usable session after a failed attempt', async () => {
  let call = 0;
  const createdSessions = [];
  const lm = makeLanguageModel({
    availability: 'available',
    create: function (index) {
      call++;
      if (call === 1) {
        const first = makeSession({ reply: 'old session' });
        createdSessions.push(first);
        return Promise.resolve(first);
      }
      if (call === 2) {
        const partial = makeSession({ reply: 'new partial' });
        createdSessions.push(partial);
        return Promise.resolve(partial);
      }
      if (call === 3) return Promise.reject(new Error('create failed'));
      const fresh = makeSession({ reply: 'new partial' });
      createdSessions.push(fresh);
      return Promise.resolve(fresh);
    }
  });
  const narrator = NARRATOR.createNarrator({ languageModel: lm, timeoutMs: 500, idleTimeoutMs: 500 });

  const first = await narrator.warm(['gollum']);
  assert.equal(first.ok, true);
  const oldSession = createdSessions[0];
  const before = await narrator.say({ persona: 'gollum', user: 'hi' });
  assert.equal(before.ok, true);

  const failed = await narrator.warm(['gollum', 'gandalf']);
  assert.equal(failed.ok, false);
  assert.equal(failed.reason, 'failed');
  assert.equal(oldSession.destroyed, 1, 'old sessions are destroyed before re-warming');
  assert.equal(createdSessions[1].destroyed, 1, 'partially created sessions are destroyed on failure');

  const createsBefore = lm.createCalls.length;
  const afterFailure = await narrator.say({ persona: 'gollum', user: 'are you there?' });
  assert.equal(afterFailure.ok, false);
  assert.equal(afterFailure.text, '');
  assert.equal(afterFailure.reason, 'not-ready');
  assert.equal(lm.createCalls.length, createsBefore, 'say never recreates a failed session');

  const rewarmed = await narrator.warm(['gollum']);
  assert.equal(rewarmed.ok, true);
  const fresh = createdSessions[createdSessions.length - 1];
  assert.equal(fresh.destroyed, 0);
  const after = await narrator.say({ persona: 'gollum', user: 'hello again' });
  assert.equal(after.ok, true);
  assert.equal(after.text, 'new partial');
  assert.equal(fresh.promptCalls.length, 1);
});

test('successful re-warm destroys the previous sessions and replaces them', async () => {
  const sessions = [];
  const lm = makeLanguageModel({
    availability: 'available',
    create: function (index) {
      const session = makeSession({ reply: 'session ' + (index + 1) });
      sessions.push(session);
      return Promise.resolve(session);
    }
  });
  const narrator = NARRATOR.createNarrator({ languageModel: lm, timeoutMs: 500, idleTimeoutMs: 500 });
  assert.equal((await narrator.warm(['gollum'])).ok, true);
  const firstSession = sessions[0];
  assert.equal((await narrator.say({ persona: 'gollum', user: 'one' })).text, 'session 1');
  assert.equal(firstSession.destroyed, 0);

  assert.equal((await narrator.warm(['gollum'])).ok, true);
  assert.equal(firstSession.destroyed, 1, 'old session is destroyed when re-enabling');
  assert.equal(sessions.length, 2);
  assert.equal(lm.createCalls.length, 2);
  const result = await narrator.say({ persona: 'gollum', user: 'two' });
  assert.equal(result.ok, true);
  assert.equal(result.text, 'session 2');
  assert.equal(firstSession.promptCalls.length, 1, 'old session is not used again');
  assert.equal(sessions[1].promptCalls.length, 1);
});

test('say without warm returns not-ready without creating a session, even without a persona key', async () => {
  const lm = makeLanguageModel();
  const narrator = NARRATOR.createNarrator({ languageModel: lm });
  const res = await narrator.say({ persona: 'gollum', user: 'hello' });
  assert.equal(res.ok, false);
  assert.equal(res.text, '');
  assert.equal(res.reason, 'not-ready');
  assert.equal(lm.createCalls.length, 0);

  const noKey = await narrator.say({ user: 'hello' });
  assert.equal(noKey.ok, false);
  assert.equal(noKey.reason, 'not-ready');
  assert.equal(lm.createCalls.length, 0);
});

test('say drops the session on timeout, empty reply, and generation failure', async () => {
  const timeoutLm = makeLanguageModel({
    session: { promptHandler: function () { return new Promise(function () {}); } }
  });
  const timeoutNarrator = NARRATOR.createNarrator({ languageModel: timeoutLm, timeoutMs: 25, idleTimeoutMs: 25 });
  assert.equal((await timeoutNarrator.warm(['gollum'])).ok, true);
  const timedOut = await timeoutNarrator.say({ persona: 'gollum', user: 'wait' });
  assert.equal(timedOut.ok, false);
  assert.equal(timedOut.text, '');
  assert.equal(timedOut.reason, 'timeout');
  assert.equal(timeoutLm.sessions[0].destroyed, 1);
  const afterTimeout = await timeoutNarrator.say({ persona: 'gollum', user: 'again' });
  assert.equal(afterTimeout.reason, 'not-ready');
  assert.equal(timeoutLm.createCalls.length, 1);

  const emptyLm = makeLanguageModel({ session: { reply: '   ' } });
  const emptyNarrator = NARRATOR.createNarrator({ languageModel: emptyLm });
  assert.equal((await emptyNarrator.warm(['gollum'])).ok, true);
  const empty = await emptyNarrator.say({ persona: 'gollum', user: 'speak' });
  assert.equal(empty.ok, false);
  assert.equal(empty.text, '');
  assert.equal(empty.reason, 'empty');
  assert.equal(emptyLm.sessions[0].destroyed, 1);
  assert.equal((await emptyNarrator.say({ persona: 'gollum', user: 'again' })).reason, 'not-ready');

  const errorLm = makeLanguageModel({ session: { promptError: new Error('model broke') } });
  const errorNarrator = NARRATOR.createNarrator({ languageModel: errorLm });
  assert.equal((await errorNarrator.warm(['gollum'])).ok, true);
  const failed = await errorNarrator.say({ persona: 'gollum', user: 'speak' });
  assert.equal(failed.ok, false);
  assert.equal(failed.text, '');
  assert.equal(failed.reason, 'generation');
  assert.equal(errorLm.sessions[0].destroyed, 1);
  const afterError = await errorNarrator.say({ persona: 'gollum', user: 'again' });
  assert.equal(afterError.reason, 'not-ready');
  assert.equal(errorLm.createCalls.length, 1);
});

test('say streams chunks through onChunk, clips words, and keeps the session on success', async () => {
  const lm = makeLanguageModel({
    session: {
      streamChunks: ['One ', 'One two ', 'One two three ', 'One two three four']
    }
  });
  const narrator = NARRATOR.createNarrator({ languageModel: lm });
  assert.equal((await narrator.warm(['gollum'])).ok, true);
  const chunks = [];
  const res = await narrator.say({ persona: 'gollum', system: 'S', user: 'U', maxWords: 3 }, (text) => chunks.push(text));
  assert.equal(res.ok, true);
  assert.equal(res.text, 'One two three\u2026');
  assert.ok(chunks.length >= 1);
  assert.equal(chunks[chunks.length - 1], 'One two three four');
  assert.equal(lm.sessions[0].destroyed, 0);
  const second = await narrator.say({ persona: 'gollum', user: 'again', maxWords: 3 });
  assert.equal(second.ok, true);
  assert.equal(lm.createCalls.length, 1);
  assert.equal(lm.sessions[0].streamingCalls.length, 1);
  assert.equal(lm.sessions[0].promptCalls.length, 1, 'second call without onChunk uses prompt()');
});

test('destroy tears down warmed sessions', async () => {
  const lm = makeLanguageModel({ session: { reply: 'ok' } });
  const narrator = NARRATOR.createNarrator({ languageModel: lm });
  assert.equal((await narrator.warm(['gollum', 'gandalf'])).ok, true);
  narrator.destroy();
  assert.equal(lm.sessions.length, 2);
  for (const session of lm.sessions) assert.equal(session.destroyed, 1);
  const after = await narrator.say({ persona: 'gollum', user: 'hello' });
  assert.equal(after.ok, false);
  assert.equal(after.reason, 'not-ready');
});

function makeGemmaFallback(config) {
  config = config || {};
  const fallback = {
    loadCalls: [],
    generateCalls: [],
    interruptCalls: 0,
    destroyCalls: 0,
    load: function (onProgress) {
      fallback.loadCalls.push(onProgress);
      if (config.loadError) return Promise.reject(config.loadError);
      if (config.loadResult) return Promise.resolve(config.loadResult);
      if (Array.isArray(config.loadProgress)) {
        for (const p of config.loadProgress) {
          if (typeof onProgress === 'function') onProgress(p);
        }
      }
      return Promise.resolve({ ok: true });
    },
    generate: function (params, onChunk) {
      fallback.generateCalls.push(params);
      if (config.generate) return config.generate(params, onChunk, fallback);
      const chunks = Array.isArray(config.chunks) ? config.chunks : ['Yesss, ', 'Yesss, precious.'];
      for (const chunk of chunks) {
        if (typeof onChunk === 'function') onChunk(chunk);
      }
      return Promise.resolve({ ok: true, text: config.reply !== undefined ? config.reply : chunks[chunks.length - 1] });
    },
    interrupt: function () { fallback.interruptCalls++; },
    destroy: function () { fallback.destroyCalls++; }
  };
  return fallback;
}

test('prompt builders keep the same examples and final rule for both engines', () => {
  const system = 'You are Sam.\nExample replies:\n- One.\n- Two.\n- Three.';
  const req = { system: system, user: 'The traveller asks: "Why?"', maxWords: 20 };
  const prompt = NARRATOR.buildPromptText(req);
  const messages = NARRATOR.buildChatMessages(req);
  assert.equal(prompt, system + '\n\nThe traveller asks: "Why?"\n\n' + NARRATOR.buildFinalRule(req, 20));
  assert.equal(messages.length, 2);
  assert.deepEqual(messages[0], { role: 'system', content: system });
  assert.equal(messages[1].role, 'user');
  assert.equal(messages[1].content, 'The traveller asks: "Why?"\n\n' + NARRATOR.buildFinalRule(req, 20));
  assert.match(NARRATOR.buildFinalRule({}, 1), /at most 1 word\./);
  assert.equal(NARRATOR.maxTokensForWords(1), 12);
  assert.equal(NARRATOR.maxTokensForWords(14), 35);
  assert.equal(NARRATOR.maxTokensForWords(16), 40);
  assert.equal(NARRATOR.maxTokensForWords(20), 50);
  assert.equal(NARRATOR.maxTokensForWords(24), 60);
  assert.equal(NARRATOR.maxTokensForWords(100), 64);

  const custom = { system: 'S', user: 'U', maxWords: 1, finalRule: 'Reply with exactly one word: HINT or GUESS. Plain text only.' };
  assert.match(NARRATOR.buildPromptText(custom), /Reply with exactly one word: HINT or GUESS\. Plain text only\.$/);
  assert.ok(NARRATOR.buildChatMessages(custom)[1].content.endsWith('Reply with exactly one word: HINT or GUESS. Plain text only.'));
});

test('warm falls back to Gemma when Gemini is unavailable and resets progress by source', async () => {
  const lm = makeLanguageModel({ availability: 'no' });
  const gemma = makeGemmaFallback({
    loadProgress: [
      { percent: 10, source: 'gemma', stage: 'loading' },
      { percent: 55, source: 'gemma', stage: 'loading' },
      { percent: 100, source: 'gemma', stage: 'loading' }
    ]
  });
  const narrator = NARRATOR.createNarrator({ languageModel: lm, gemma: gemma });
  const events = [];
  const res = await narrator.warm(['gollum'], (p) => events.push(p));
  assert.equal(res.ok, true);
  assert.equal(res.runtime, 'gemma');
  assert.equal(res.fallbackFrom, 'unavailable');
  assert.equal(gemma.loadCalls.length, 1);
  assert.ok(events.length >= 3);
  for (const event of events) {
    assert.equal(event.source, 'gemma');
  }
  assert.equal(events[events.length - 1].percent, 100);
  assert.equal(events[events.length - 1].stage, 'ready');

  const chunks = [];
  const said = await narrator.say({
    persona: 'gollum',
    system: 'System.\nExample replies:\n- A.\n- B.\n- C.',
    user: 'Answer me.',
    maxWords: 3
  }, (text) => chunks.push(text));
  assert.equal(said.ok, true);
  assert.equal(said.text, 'Yesss, precious.');
  assert.equal(chunks[chunks.length - 1], 'Yesss, precious.');
  const params = gemma.generateCalls[0];
  assert.equal(params.messages[0].role, 'system');
  assert.equal(params.messages[0].content, 'System.\nExample replies:\n- A.\n- B.\n- C.');
  assert.equal(params.messages[1].role, 'user');
  assert.match(params.messages[1].content, /^Answer me\.\n\nReply with at most 3 words\. Plain text only, one line\. Stay in character\.$/);
  assert.equal(params.max_tokens, 12);
  assert.equal(params.temperature, 0.7);
});

test('Gemma fallback handles session-creation failure, clips output, and preserves Gemini success behavior', async () => {
  const failingLm = makeLanguageModel({
    availability: 'available',
    create: function () { return Promise.reject(new Error('create failed')); }
  });
  const gemma = makeGemmaFallback({
    chunks: ['One ', 'One two ', 'One two three ', 'One two three four'],
    reply: 'One two three four'
  });
  gemma.load = function (onProgress) {
    gemma.loadCalls.push(onProgress);
    if (typeof onProgress === 'function') onProgress({ percent: 40, source: 'gemma', stage: 'loading' });
    return Promise.resolve({ ok: true });
  };
  const narrator = NARRATOR.createNarrator({ languageModel: failingLm, gemma: gemma });
  const res = await narrator.warm(['gollum']);
  assert.equal(res.ok, true);
  assert.equal(res.runtime, 'gemma');
  assert.equal(res.fallbackFrom, 'failed');
  const chunks = [];
  const said = await narrator.say({ persona: 'gollum', system: 'S', user: 'U', maxWords: 3 }, (t) => chunks.push(t));
  assert.equal(said.ok, true);
  assert.equal(said.text, 'One two three\u2026');
  assert.equal(chunks[chunks.length - 1], 'One two three four');

  const okLm = makeLanguageModel({ session: { reply: 'Gemini answer.' } });
  const unusedGemma = makeGemmaFallback({});
  const okNarrator = NARRATOR.createNarrator({ languageModel: okLm, gemma: unusedGemma });
  const okWarm = await okNarrator.warm(['gollum']);
  assert.equal(okWarm.ok, true);
  assert.equal(okWarm.runtime, 'gemini');
  assert.equal(unusedGemma.loadCalls.length, 0);
  const okSay = await okNarrator.say({ persona: 'gollum', user: 'Hello' });
  assert.equal(okSay.ok, true);
  assert.equal(okSay.text, 'Gemini answer.');
  assert.equal(unusedGemma.generateCalls.length, 0);
});

test('both engines failing returns combined guidance and leaves narrator not-ready', async () => {
  const lm = makeLanguageModel({ availability: 'no' });
  const gemma = makeGemmaFallback({
    loadResult: { ok: false, reason: 'webgpu-unavailable', error: 'WebGPU is not available in this browser.' }
  });
  const narrator = NARRATOR.createNarrator({ languageModel: lm, gemma: gemma });
  const res = await narrator.warm(['gollum']);
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'webgpu-unavailable');
  assert.match(res.guidance, /Gemma 3 1B fallback requires WebGPU/i);
  assert.equal(res.gemini.reason, 'unavailable');
  assert.equal(res.fallback.reason, 'webgpu-unavailable');
  assert.equal(gemma.destroyCalls, 1);
  const after = await narrator.say({ persona: 'gollum', user: 'hello' });
  assert.equal(after.ok, false);
  assert.equal(after.reason, 'not-ready');

  const throwingGemma = makeGemmaFallback({ loadError: new Error('network down') });
  const brokenNarrator = NARRATOR.createNarrator({ languageModel: lm, gemma: throwingGemma });
  const broken = await brokenNarrator.warm(['gollum']);
  assert.equal(broken.ok, false);
  assert.equal(broken.reason, 'load-failed');
  assert.match(broken.guidance, /fallback failed to load/i);
});

test('fallback timeouts interrupt Gemma and re-warm reuses a loaded fallback before Gemini recovery', async () => {
  const lm = makeLanguageModel({ availability: 'no' });
  const gemma = makeGemmaFallback({
    generate: function (params, onChunk, fallback) {
      fallback.generateCalls.push(params);
      return new Promise(function () {});
    }
  });
  const narrator = NARRATOR.createNarrator({
    languageModel: lm,
    gemma: gemma,
    fallbackTimeoutMs: 30,
    fallbackIdleTimeoutMs: 20
  });
  assert.equal((await narrator.warm(['gollum'])).runtime, 'gemma');
  const timedOut = await narrator.say({ persona: 'gollum', system: 'S', user: 'U' });
  assert.equal(timedOut.ok, false);
  assert.equal(timedOut.reason, 'timeout');
  assert.ok(gemma.interruptCalls >= 1);
  assert.equal((await narrator.say({ persona: 'gollum', user: 'again' })).reason, 'not-ready');

  const rewarmed = await narrator.warm(['gollum']);
  assert.equal(rewarmed.runtime, 'gemma');
  assert.equal(gemma.loadCalls.length, 2);

  lm.availability = function () { return Promise.resolve('available'); };
  const recoveredGemma = makeGemmaFallback({});
  const recoverNarrator = NARRATOR.createNarrator({ languageModel: lm, gemma: recoveredGemma });
  assert.equal((await recoverNarrator.warm(['gollum'])).runtime, 'gemini');
  const geminiSession = lm.sessions[lm.sessions.length - 1];
  assert.ok(geminiSession);
});

test('Gemma recovery tears down a fallback and destroy unloads fallback', async () => {
  let availability = 'no';
  const lm = makeLanguageModel({ availability: 'no' });
  lm.availability = function () { return Promise.resolve(availability); };
  const gemma = makeGemmaFallback({});
  const narrator = NARRATOR.createNarrator({ languageModel: lm, gemma: gemma });
  assert.equal((await narrator.warm(['gollum'])).runtime, 'gemma');
  assert.equal(gemma.destroyCalls, 0);
  assert.equal((await narrator.warm(['gollum'])).runtime, 'gemma');
  availability = 'available';
  const recovered = await narrator.warm(['gollum']);
  assert.equal(recovered.runtime, 'gemini');
  assert.equal(gemma.destroyCalls, 1);

  availability = 'no';
  lm.availability = function () { return Promise.resolve(availability); };
  const narrator2 = NARRATOR.createNarrator({ languageModel: lm, gemma: makeGemmaFallback({}) });
  assert.equal((await narrator2.warm(['gollum'])).runtime, 'gemma');
  narrator2.destroy();
  const after = await narrator2.say({ persona: 'gollum', user: 'hello' });
  assert.equal(after.ok, false);
  assert.equal(after.reason, 'not-ready');
});
