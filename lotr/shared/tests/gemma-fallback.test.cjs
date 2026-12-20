'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const GEMMA = require(path.join(__dirname, '..', 'gemma-fallback.js'));

function prebuiltConfig() {
  return {
    cacheBackend: 'cache',
    model_list: [
      {
        model: 'https://example.test/gemma',
        model_id: 'gemma3-1b-it-q4f16_1-MLC',
        model_lib: 'https://example.test/gemma.wasm',
        vram_required_MB: 711.07,
        low_resource_required: true,
        overrides: { context_window_size: 4096, sliding_window_size: -1 }
      },
      {
        model: 'https://example.test/other',
        model_id: 'Other-Model',
        model_lib: 'https://example.test/other.wasm',
        overrides: { context_window_size: 4096 }
      }
    ]
  };
}

function tick(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function createHarness(config) {
  config = config || {};
  const state = {
    workers: [],
    engineArgs: [],
    requests: [],
    progress: [],
    unloaded: 0,
    interrupted: 0,
    abort: false,
    pieces: Array.isArray(config.pieces) ? config.pieces : ['Keep ', 'your ', 'feet.'],
    phaseMs: typeof config.phaseMs === 'number' ? config.phaseMs : 0,
    engineError: config.engineError || null,
    streamError: config.streamError || null,
    warmupError: config.warmupError || null,
    warmupGate: config.warmupGate || null,
    failCreate: !!config.failCreate,
    missingModel: !!config.missingModel,
    hang: !!config.hang
  };

  class FakeWorker {
    constructor(url, options) {
      this.url = url;
      this.options = options;
      this.terminated = false;
      state.workers.push(this);
    }
    terminate() {
      this.terminated = true;
    }
  }

  const engine = {
    chat: {
      completions: {
        create: async function (request) {
          state.requests.push(request);
          if (state.warmupError && request.stream === false) throw state.warmupError;
          if (state.warmupGate && request.stream === false) return state.warmupGate;
          if (state.streamError && request.stream) throw state.streamError;
          if (state.hang && request.stream) return new Promise(function () {});
          return (async function* () {
            for (let i = 0; i < state.pieces.length; i++) {
              if (state.phaseMs > 0) await tick(state.phaseMs);
              if (state.abort) return;
              yield { choices: [{ delta: { content: state.pieces[i] } }] };
            }
            yield { choices: [], usage: { prompt_tokens: 12, completion_tokens: state.pieces.length } };
          })();
        }
      }
    },
    interruptGenerate: function () {
      state.interrupted++;
      state.abort = true;
    },
    unload: function () {
      state.unloaded++;
      return Promise.resolve();
    }
  };

  const webllm = {
    prebuiltAppConfig: config.missingModel ? { cacheBackend: 'cache', model_list: [] } : prebuiltConfig(),
    CreateWebWorkerMLCEngine: async function (worker, modelId, engineConfig) {
      state.engineArgs.push({ worker: worker, modelId: modelId, engineConfig: engineConfig });
      if (engineConfig && typeof engineConfig.initProgressCallback === 'function') {
        engineConfig.initProgressCallback({ progress: 0.25 });
        engineConfig.initProgressCallback({ progress: 0.5 });
      }
      if (state.failCreate) throw new Error('create failed');
      return engine;
    }
  };

  return {
    state: state,
    engine: engine,
    makeFallback: function (extra) {
      return GEMMA.createGemmaFallback(Object.assign({
        gpu: {},
        WorkerCtor: FakeWorker,
        workerUrl: 'https://example.test/shared/gemma-worker.js',
        webllmImport: async function () { return webllm; }
      }, extra || {}));
    }
  };
}

test('fallback constants and app-config derivation pin the 1K-context Gemma model', () => {
  assert.equal(GEMMA.WEBLLM_VERSION, '0.2.89');
  assert.equal(GEMMA.WEBLLM_CDN, 'https://cdn.jsdelivr.net/npm/@mlc-ai/web-llm@0.2.89/+esm');
  assert.equal(GEMMA.MODEL_ID, 'gemma3-1b-it-q4f16_1-MLC');
  assert.equal(GEMMA.CONTEXT_WINDOW, 1024);
  assert.equal(GEMMA.LOAD_PROGRESS_MAX, 80);
  assert.equal(GEMMA.WARMUP_PROGRESS_MAX, 99);

  const appConfig = GEMMA.buildAppConfig(prebuiltConfig());
  assert.equal(appConfig.cacheBackend, 'cache');
  assert.equal(appConfig.model_list.length, 1);
  const record = appConfig.model_list[0];
  assert.equal(record.model_id, 'gemma3-1b-it-q4f16_1-MLC');
  assert.equal(record.overrides.context_window_size, 1024);
  assert.equal(record.overrides.sliding_window_size, -1);
  assert.equal(record.vram_required_MB, 711.07);
  assert.equal(GEMMA.buildAppConfig({ model_list: [] }), null);

  assert.deepEqual(GEMMA.mapProgress({ progress: 0.42 }), { percent: 34, source: 'gemma', stage: 'loading' });
  assert.deepEqual(GEMMA.mapProgress({ progress: 2 }), { percent: 80, source: 'gemma', stage: 'loading' });
  assert.deepEqual(GEMMA.mapProgress({}), { percent: null, source: 'gemma', stage: 'loading' });
});

test('fallback rejects loading when WebGPU is unavailable', async () => {
  const fallback = GEMMA.createGemmaFallback({
    gpu: null,
    WorkerCtor: function () {},
    webllmImport: async function () { throw new Error('should not import'); }
  });
  const res = await fallback.load();
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'webgpu-unavailable');
  assert.match(res.error, /WebGPU/);
  const after = await fallback.generate({ messages: [], max_tokens: 10 });
  assert.equal(after.ok, false);
  assert.equal(after.reason, 'not-ready');
});

test('fallback loads through WebLLM with progress and streams cumulative chunks', async () => {
  const harness = createHarness({ pieces: ['Keep ', 'your ', 'feet, ', 'precious.'] });
  const fallback = harness.makeFallback();
  const progress = [];
  const loaded = await fallback.load((p) => progress.push(p));
  assert.equal(loaded.ok, true);
  assert.deepEqual(progress, [
    { percent: 20, source: 'gemma', stage: 'loading' },
    { percent: 40, source: 'gemma', stage: 'loading' },
    { percent: 80, source: 'gemma', stage: 'warming' },
    { percent: 100, source: 'gemma', stage: 'loading' }
  ]);

  assert.equal(harness.state.workers.length, 1);
  assert.equal(harness.state.workers[0].url, 'https://example.test/shared/gemma-worker.js');
  assert.equal(harness.state.workers[0].options.type, 'module');
  assert.equal(harness.state.engineArgs.length, 1);
  assert.equal(harness.state.engineArgs[0].modelId, 'gemma3-1b-it-q4f16_1-MLC');
  assert.equal(harness.state.engineArgs[0].engineConfig.appConfig.model_list[0].overrides.context_window_size, 1024);

  const again = await fallback.load();
  assert.equal(again.ok, true);
  assert.equal(harness.state.workers.length, 1, 'already loaded fallback reuses the worker');

  const messages = [
    { role: 'system', content: 'You are Sam.\nExample replies:\n- One.\n- Two.\n- Three.' },
    { role: 'user', content: 'Answer me.\n\nReply with at most 20 words. Plain text only, one line. Stay in character.' }
  ];
  const chunks = [];
  const said = await fallback.generate({ messages: messages, max_tokens: 50, temperature: 0.7 }, (text) => chunks.push(text));
  assert.equal(said.ok, true);
  assert.equal(said.text, 'Keep your feet, precious.');
  assert.deepEqual(chunks, ['Keep ', 'Keep your ', 'Keep your feet, ', 'Keep your feet, precious.']);

  assert.equal(harness.state.requests.length, 2, 'load runs one warmup generation before the user request');
  const warmupReq = harness.state.requests[0];
  assert.equal(warmupReq.stream, false);
  assert.equal(warmupReq.temperature, 0);
  assert.equal(warmupReq.max_tokens, 4);
  assert.ok(Array.isArray(warmupReq.messages) && warmupReq.messages.length === 2);
  assert.equal(warmupReq.messages[0].role, 'system');
  assert.equal(warmupReq.messages[1].role, 'user');

  const req = harness.state.requests[1];
  assert.deepEqual(req, {
    messages: messages,
    max_tokens: 50,
    temperature: 0.7,
    stream: true,
    stream_options: { include_usage: true }
  });
  assert.equal(Object.prototype.hasOwnProperty.call(req, 'enable_thinking'), false);

  fallback.destroy();
  assert.equal(harness.state.unloaded, 1);
  assert.equal(harness.state.workers[0].terminated, true);
  const afterDestroy = await fallback.load();
  assert.equal(afterDestroy.ok, false);
});

test('fallback warmup failure fails the load cleanly and leaves the fallback not ready', async () => {
  const harness = createHarness({ warmupError: new Error('warmup broke') });
  const fallback = harness.makeFallback();
  const res = await fallback.load();
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'load-failed');
  assert.match(res.error, /warmup broke/);
  assert.equal(harness.state.unloaded, 1);
  assert.equal(harness.state.workers[0].terminated, true);
  const after = await fallback.generate({ messages: [{ role: 'user', content: 'Hi' }], max_tokens: 10, temperature: 0.7 });
  assert.equal(after.ok, false);
  assert.equal(after.reason, 'not-ready');
});

test('fallback shows slow fake progress during warmup before reaching 100', async () => {
  let releaseWarmup;
  const gate = new Promise(function (resolve) { releaseWarmup = resolve; });
  const harness = createHarness({ warmupGate: gate });
  const fallback = harness.makeFallback({ warmupTickMs: 5 });
  const events = [];
  const loading = fallback.load((p) => events.push(p));
  await tick(45);
  const progress = events.map((p) => p.percent);
  assert.ok(progress.length > 0);
  assert.ok(progress.includes(80), 'model load progress caps at LOAD_PROGRESS_MAX');
  const duringWarmup = progress.filter((value) => value > 80 && value < 100);
  assert.ok(duringWarmup.length >= 2, 'warmup should report incremental fake progress');
  assert.ok(events.some((p) => p.stage === 'warming'), 'warmup progress uses the warming stage');
  for (let i = 1; i < progress.length; i++) {
    assert.ok(progress[i] >= progress[i - 1], 'progress must stay monotonic');
  }
  releaseWarmup();
  const res = await loading;
  assert.equal(res.ok, true);
  assert.equal(events[events.length - 1].percent, 100);
  fallback.destroy();
});

test('fallback interrupt stops a running generation and clears active state', async () => {
  const harness = createHarness({ pieces: ['One ', 'two ', 'three ', 'four'], phaseMs: 20 });
  const fallback = harness.makeFallback();
  assert.equal((await fallback.load()).ok, true);
  const chunks = [];
  const pending = fallback.generate({ messages: [{ role: 'user', content: 'Go.' }], max_tokens: 20, temperature: 0.7 }, (text) => chunks.push(text));
  await tick(30);
  fallback.interrupt();
  const res = await pending;
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'aborted');
  assert.ok(harness.state.interrupted >= 1);
  assert.ok(chunks.length >= 1);
  assert.ok(chunks[chunks.length - 1].length < 'One two three four'.length);

  harness.state.abort = false;
  harness.state.phaseMs = 0;
  const next = await fallback.generate({ messages: [{ role: 'user', content: 'Again.' }], max_tokens: 20, temperature: 0.7 });
  assert.equal(next.ok, true);
  assert.equal(next.text, 'One two three four');
  fallback.destroy();
});

test('fallback interrupt frees a wedged generation so the next generate is not busy', async () => {
  const harness = createHarness({ hang: true });
  const fallback = harness.makeFallback();
  assert.equal((await fallback.load()).ok, true);
  const pending = fallback.generate({ messages: [{ role: 'user', content: 'Go.' }], max_tokens: 20, temperature: 0.7 });
  await tick(5);
  fallback.interrupt();
  const aborted = await pending;
  assert.equal(aborted.ok, false);
  assert.equal(aborted.reason, 'aborted');
  assert.equal(harness.state.interrupted >= 1, true);

  harness.state.hang = false;
  harness.state.abort = false;
  const next = await fallback.generate({ messages: [{ role: 'user', content: 'Again.' }], max_tokens: 20, temperature: 0.7 });
  assert.equal(next.ok, true);
  assert.equal(next.text, 'Keep your feet.');
  fallback.destroy();
});

test('fallback handles missing model, creation failure, stream failure, and worker errors', async () => {
  const missing = createHarness({ missingModel: true }).makeFallback();
  const missingRes = await missing.load();
  assert.equal(missingRes.ok, false);
  assert.equal(missingRes.reason, 'load-failed');
  assert.match(missingRes.error, /gemma3-1b-it-q4f16_1-MLC/);

  const failing = createHarness({ failCreate: true });
  const failingFallback = failing.makeFallback();
  const failed = await failingFallback.load();
  assert.equal(failed.ok, false);
  assert.equal(failed.reason, 'load-failed');
  assert.equal(failing.state.workers[0].terminated, true);

  const streamBreak = createHarness({ streamError: new Error('stream broke') });
  const streamFallback = streamBreak.makeFallback();
  assert.equal((await streamFallback.load()).ok, true);
  const streamRes = await streamFallback.generate({ messages: [{ role: 'user', content: 'Hi' }], max_tokens: 20, temperature: 0.7 });
  assert.equal(streamRes.ok, false);
  assert.equal(streamRes.reason, 'generation');
  assert.match(streamRes.error, /stream broke/);

  const workerBreak = createHarness();
  const workerFallback = workerBreak.makeFallback();
  assert.equal((await workerFallback.load()).ok, true);
  workerBreak.state.workers[0].onerror({ message: 'worker died' });
  const afterCrash = await workerFallback.generate({ messages: [{ role: 'user', content: 'Hi' }], max_tokens: 20, temperature: 0.7 });
  assert.equal(afterCrash.ok, false);
  assert.equal(afterCrash.reason, 'not-ready');
  assert.equal(workerBreak.state.unloaded, 1);
  assert.equal(workerBreak.state.workers[0].terminated, true);
});
