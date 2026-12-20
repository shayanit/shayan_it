(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.LOTR_GEMMA_FALLBACK = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var GLOBAL = typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : {});
  var WEBLLM_VERSION = '0.2.89';
  var WEBLLM_CDN = 'https://cdn.jsdelivr.net/npm/@mlc-ai/web-llm@0.2.89/+esm';
  var MODEL_ID = 'gemma3-1b-it-q4f16_1-MLC';
  var CONTEXT_WINDOW = 1024;
  var LOAD_PROGRESS_MAX = 80;
  var WARMUP_PROGRESS_MAX = 99;
  var WARMUP_TICK_MS = 500;
  var WARMUP_TAIL_MS_PER_PERCENT = 80;

  var SCRIPT_SRC = '';
  try {
    if (typeof document !== 'undefined' && document.currentScript && document.currentScript.src) {
      SCRIPT_SRC = document.currentScript.src;
    }
  } catch (err) { /* ignore script source lookup errors */ }

  function isObj(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function errorMessage(err) { return err && err.message ? String(err.message) : String(err); }

  function buildAppConfig(prebuiltAppConfig) {
    var list = prebuiltAppConfig && Array.isArray(prebuiltAppConfig.model_list) ? prebuiltAppConfig.model_list : [];
    var found = null;
    for (var i = 0; i < list.length; i++) {
      if (list[i] && list[i].model_id === MODEL_ID) {
        found = list[i];
        break;
      }
    }
    if (!found) return null;
    var overrides = Object.assign({}, found.overrides || {}, { context_window_size: CONTEXT_WINDOW });
    return {
      cacheBackend: prebuiltAppConfig.cacheBackend || 'cache',
      model_list: [Object.assign({}, found, { overrides: overrides })]
    };
  }

  function mapProgress(report) {
    var has = report && isNum(report.progress);
    var percent = has ? Math.round(Math.max(0, Math.min(1, report.progress)) * LOAD_PROGRESS_MAX) : null;
    return { percent: percent, source: 'gemma', stage: 'loading' };
  }

  function buildWarmupRequest() {
    return {
      messages: [
        {
          role: 'system',
          content: 'You are a narrator for a small fantasy game. Reply in plain text, one short line, staying in character.\nExample replies:\n- Keep your feet moving, traveller.\n- The road is long, but the fire is warm.\n- A riddle waits in the dark, precious.'
        },
        { role: 'user', content: 'Greet a traveller in a few words.' }
      ],
      max_tokens: 4,
      temperature: 0,
      stream: false
    };
  }

  function createGemmaFallback(options) {
    options = options || {};
    var importWebLLM = typeof options.webllmImport === 'function'
      ? options.webllmImport
      : function () { return import(WEBLLM_CDN); };
    var workerUrl = options.workerUrl;
    if (!workerUrl) {
      try {
        workerUrl = SCRIPT_SRC ? new URL('gemma-worker.js', SCRIPT_SRC).toString() : 'gemma-worker.js';
      } catch (err) {
        workerUrl = 'gemma-worker.js';
      }
    }
    var warmupTickMs = isNum(options.warmupTickMs) && options.warmupTickMs > 0 ? options.warmupTickMs : WARMUP_TICK_MS;

    var loaded = false;
    var engine = null;
    var worker = null;
    var destroyed = false;
    var loadPromise = null;
    var loadAttempt = 0;
    var active = null;
    var runSeq = 0;
    var cancelPendingLoad = null;

    function resolveGpu() {
      if (Object.prototype.hasOwnProperty.call(options, 'gpu')) return options.gpu;
      var nav = GLOBAL && GLOBAL.navigator;
      return nav ? nav.gpu : null;
    }

    function resolveWorkerCtor() {
      if (options.WorkerCtor) return options.WorkerCtor;
      return GLOBAL && typeof GLOBAL.Worker === 'function' ? GLOBAL.Worker : null;
    }

    function resetTransport() {
      if (engine) {
        try {
          var maybe = typeof engine.unload === 'function' ? engine.unload() : null;
          if (maybe && typeof maybe.catch === 'function') maybe.catch(function () {});
        } catch (err) { /* ignore unload errors */ }
      }
      if (worker) {
        try { worker.terminate(); } catch (err) { /* ignore terminate errors */ }
      }
      engine = null;
      worker = null;
      loaded = false;
    }

    function failActive(error) {
      if (!active) return;
      var run = active;
      active = null;
      run.fail(error);
    }

    function cleanupFailure(attempt, error) {
      if (attempt === loadAttempt) loadAttempt++;
      failActive(error);
      resetTransport();
    }

    function load(onProgress) {
      if (destroyed) return Promise.resolve({ ok: false, reason: 'aborted', error: 'Gemma 3 1B fallback was destroyed.' });
      if (loaded && engine) return Promise.resolve({ ok: true });
      if (loadPromise) return loadPromise;
      if (!resolveGpu()) {
        return Promise.resolve({
          ok: false,
          reason: 'webgpu-unavailable',
          error: 'WebGPU is not available in this browser.'
        });
      }
      var WorkerCtor = resolveWorkerCtor();
      if (typeof WorkerCtor !== 'function') {
        return Promise.resolve({
          ok: false,
          reason: 'worker-unavailable',
          error: 'Web Workers are not available in this browser.'
        });
      }

      var myAttempt = ++loadAttempt;
      var progressCb = typeof onProgress === 'function' ? onProgress : null;

      var run = new Promise(function (resolve) {
        var settled = false;
        var localWorker = null;
        var localEngine = null;
        var warmupPercent = LOAD_PROGRESS_MAX;
        var warmupShown = LOAD_PROGRESS_MAX;
        var warmupTimer = null;
        var cancelWarmupFrame = null;

        function nowMs() {
          if (GLOBAL && GLOBAL.performance && typeof GLOBAL.performance.now === 'function') {
            return GLOBAL.performance.now();
          }
          return Date.now();
        }

        function hasAnimationFrame() {
          return !!(GLOBAL && typeof GLOBAL.requestAnimationFrame === 'function');
        }

        function scheduleAnimationFrame(cb) {
          var id = GLOBAL.requestAnimationFrame(cb);
          return function () {
            try {
              if (typeof GLOBAL.cancelAnimationFrame === 'function') GLOBAL.cancelAnimationFrame(id);
            } catch (err) { /* ignore cancel errors */ }
          };
        }

        function stopWarmupProgress() {
          if (warmupTimer !== null) {
            clearInterval(warmupTimer);
            warmupTimer = null;
          }
          if (cancelWarmupFrame) {
            var cancel = cancelWarmupFrame;
            cancelWarmupFrame = null;
            cancel();
          }
        }

        function emitProgress(percent, stage) {
          if (myAttempt !== loadAttempt || settled || destroyed || !progressCb) return;
          progressCb({ percent: percent, source: 'gemma', stage: stage || 'loading' });
        }

        function emitRoundedWarmupProgress() {
          var nextShown = Math.min(WARMUP_PROGRESS_MAX, Math.round(warmupPercent));
          if (nextShown <= warmupShown) return;
          warmupShown = nextShown;
          emitProgress(warmupShown, 'warming');
        }

        function startWarmupProgress() {
          stopWarmupProgress();
          warmupPercent = LOAD_PROGRESS_MAX;
          warmupShown = LOAD_PROGRESS_MAX;
          emitProgress(warmupShown, 'warming');
          if (!hasAnimationFrame()) {
            warmupTimer = setInterval(function () {
              if (myAttempt !== loadAttempt || settled || destroyed) {
                stopWarmupProgress();
                return;
              }
              if (warmupShown >= WARMUP_PROGRESS_MAX) return;
              warmupPercent += (WARMUP_PROGRESS_MAX - warmupPercent) * 0.05;
              emitRoundedWarmupProgress();
            }, warmupTickMs);
            return;
          }
          var lastFrame = nowMs();
          var frame = function () {
            cancelWarmupFrame = null;
            if (myAttempt !== loadAttempt || settled || destroyed) return;
            if (warmupShown >= WARMUP_PROGRESS_MAX) return;
            var now = nowMs();
            var elapsed = Math.max(0, Math.min(250, now - lastFrame));
            lastFrame = now;
            warmupPercent = WARMUP_PROGRESS_MAX -
              (WARMUP_PROGRESS_MAX - warmupPercent) * Math.pow(0.95, elapsed / warmupTickMs);
            emitRoundedWarmupProgress();
            cancelWarmupFrame = scheduleAnimationFrame(frame);
          };
          cancelWarmupFrame = scheduleAnimationFrame(frame);
        }

        function completeWarmupProgress() {
          return new Promise(function (resolveTail) {
            var tailDone = false;
            var cancelTail = null;
            var fallbackTimer = null;
            function finishTail() {
              if (tailDone) return;
              tailDone = true;
              if (cancelTail) {
                var cancel = cancelTail;
                cancelTail = null;
                cancel();
              }
              if (fallbackTimer !== null) {
                clearTimeout(fallbackTimer);
                fallbackTimer = null;
              }
              resolveTail();
            }
            if (warmupShown >= WARMUP_PROGRESS_MAX || !hasAnimationFrame() || !progressCb) {
              emitProgress(100, 'loading');
              finishTail();
              return;
            }
            var startShown = warmupShown;
            var remaining = WARMUP_PROGRESS_MAX - startShown;
            var duration = Math.max(200, remaining * WARMUP_TAIL_MS_PER_PERCENT);
            var startedAt = nowMs();
            var frame = function () {
              cancelTail = null;
              if (tailDone) return;
              if (myAttempt !== loadAttempt || destroyed || settled) {
                finishTail();
                return;
              }
              var ratio = Math.max(0, Math.min(1, (nowMs() - startedAt) / duration));
              var eased = 1 - Math.pow(1 - ratio, 2);
              var shown = Math.min(WARMUP_PROGRESS_MAX, Math.round(startShown + (WARMUP_PROGRESS_MAX - startShown) * eased));
              if (shown > warmupShown) {
                warmupShown = shown;
                emitProgress(warmupShown, 'warming');
              }
              if (ratio >= 1) {
                emitProgress(100, 'loading');
                finishTail();
                return;
              }
              cancelTail = scheduleAnimationFrame(frame);
            };
            fallbackTimer = setTimeout(function () {
              emitProgress(100, 'loading');
              finishTail();
            }, duration + 1000);
            cancelTail = scheduleAnimationFrame(frame);
          });
        }

        function finish(result) {
          if (settled) return;
          stopWarmupProgress();
          settled = true;
          cancelPendingLoad = null;
          resolve(result);
        }

        cancelPendingLoad = function () {
          finish({ ok: false, reason: 'aborted', error: 'Model load was canceled.' });
        };

        function handleWorkerError(event) {
          if (myAttempt !== loadAttempt) return;
          var detail = event && event.message ? event.message : 'The model worker crashed.';
          var error = new Error('Worker error: ' + detail);
          cleanupFailure(myAttempt, error);
          finish({ ok: false, reason: 'load-failed', error: errorMessage(error) });
        }

        Promise.resolve().then(function () {
          return importWebLLM();
        }).then(function (webllm) {
          if (myAttempt !== loadAttempt || destroyed || settled) {
            finish({ ok: false, reason: 'aborted', error: 'Model load was canceled.' });
            return null;
          }
          var appConfig = buildAppConfig(webllm && webllm.prebuiltAppConfig);
          if (!appConfig) {
            throw new Error('WebLLM ' + WEBLLM_VERSION + ' does not include ' + MODEL_ID + '.');
          }
          localWorker = new WorkerCtor(workerUrl, { type: 'module' });
          worker = localWorker;
          localWorker.onerror = handleWorkerError;
          return webllm.CreateWebWorkerMLCEngine(localWorker, MODEL_ID, {
            appConfig: appConfig,
            initProgressCallback: function (report) {
              if (myAttempt !== loadAttempt || settled || !progressCb) return;
              progressCb(mapProgress(report));
            }
          });
        }).then(function (createdEngine) {
          if (!createdEngine) return;
          if (myAttempt !== loadAttempt || destroyed || settled) {
            try {
              if (typeof createdEngine.unload === 'function') createdEngine.unload();
            } catch (err) { /* ignore stale engine cleanup errors */ }
            try {
              if (localWorker) localWorker.terminate();
            } catch (err) { /* ignore stale worker cleanup errors */ }
            finish({ ok: false, reason: 'aborted', error: 'Model load was canceled.' });
            return;
          }
          localEngine = createdEngine;
          engine = localEngine;
          startWarmupProgress();
          return Promise.resolve().then(function () {
            return localEngine.chat.completions.create(buildWarmupRequest());
          }).then(function () {
            if (myAttempt !== loadAttempt || destroyed || settled) {
              if (engine === localEngine) {
                try {
                  if (typeof localEngine.unload === 'function') localEngine.unload();
                } catch (err) { /* ignore stale engine cleanup errors */ }
                try {
                  if (localWorker) localWorker.terminate();
                } catch (err) { /* ignore stale worker cleanup errors */ }
              }
              finish({ ok: false, reason: 'aborted', error: 'Model load was canceled.' });
              return;
            }
            stopWarmupProgress();
            return completeWarmupProgress().then(function () {
              if (myAttempt !== loadAttempt || destroyed || settled) {
                if (engine === localEngine) {
                  try {
                    if (typeof localEngine.unload === 'function') localEngine.unload();
                  } catch (err) { /* ignore stale engine cleanup errors */ }
                  try {
                    if (localWorker) localWorker.terminate();
                  } catch (err) { /* ignore stale worker cleanup errors */ }
                }
                finish({ ok: false, reason: 'aborted', error: 'Model load was canceled.' });
                return;
              }
              loaded = true;
              finish({ ok: true });
            });
          }, function (err) {
            if (myAttempt === loadAttempt) cleanupFailure(myAttempt, err);
            finish({ ok: false, reason: 'load-failed', error: errorMessage(err) });
          });
        }).catch(function (err) {
          if (myAttempt === loadAttempt) cleanupFailure(myAttempt, err);
          finish({ ok: false, reason: 'load-failed', error: errorMessage(err) });
        });
      });

      loadPromise = run.then(function (res) {
        loadPromise = null;
        return res;
      });
      return loadPromise;
    }

    function generate(params, onChunk) {
      if (destroyed) {
        return Promise.resolve({ ok: false, reason: 'not-ready', error: 'Gemma 3 1B fallback was destroyed.' });
      }
      if (!loaded || !engine) {
        return Promise.resolve({ ok: false, reason: 'not-ready', error: 'Gemma 3 1B fallback is not loaded.' });
      }
      if (active) {
        return Promise.resolve({ ok: false, reason: 'busy', error: 'Gemma 3 1B is already generating.' });
      }
      params = params || {};
      var request = {
        messages: Array.isArray(params.messages) ? params.messages : [],
        max_tokens: isNum(params.max_tokens) ? Math.max(1, Math.round(params.max_tokens)) : 50,
        temperature: isNum(params.temperature) ? Math.max(0, Math.min(1, params.temperature)) : 0.7,
        stream: true,
        stream_options: { include_usage: true }
      };
      var runId = ++runSeq;
      var chunkCb = typeof onChunk === 'function' ? onChunk : null;
      var localEngine = engine;

      return new Promise(function (resolve) {
        var settled = false;
        var current = {
          id: runId,
          aborted: false,
          text: '',
          finish: function (result) { finish(result); },
          fail: function (error) {
            finish({ ok: false, reason: 'generation', error: errorMessage(error) });
          }
        };

        function finish(result) {
          if (settled) return;
          settled = true;
          if (active === current) active = null;
          resolve(result);
        }

        active = current;

        Promise.resolve().then(function () {
          return localEngine.chat.completions.create(request);
        }).then(function (stream) {
          if (current.aborted || destroyed || active !== current) {
            return { ok: false, reason: 'aborted', error: 'Gemma 3 1B generation was interrupted.', text: current.text };
          }
          if (!stream || typeof stream[Symbol.asyncIterator] !== 'function') {
            throw new Error('The model did not return a readable stream.');
          }
          return (async function () {
            var text = '';
            var usage = null;
            for await (var chunk of stream) {
              if (current.aborted || destroyed || active !== current) break;
              if (chunk && chunk.usage) usage = chunk.usage;
              var delta = '';
              if (chunk && Array.isArray(chunk.choices) && chunk.choices[0] && chunk.choices[0].delta && typeof chunk.choices[0].delta.content === 'string') {
                delta = chunk.choices[0].delta.content;
              }
              if (delta) {
                text += delta;
                current.text = text;
                if (chunkCb) {
                  try { chunkCb(text); } catch (err) { /* ignore chunk consumer errors */ }
                }
              }
            }
            if (current.aborted) {
              return { ok: false, reason: 'aborted', error: 'Gemma 3 1B generation was interrupted.', text: text };
            }
            return { ok: true, text: text, usage: usage };
          })();
        }).then(function (result) {
          finish(result);
        }).catch(function (err) {
          if (current.aborted) {
            finish({ ok: false, reason: 'aborted', error: 'Gemma 3 1B generation was interrupted.', text: current.text });
            return;
          }
          finish({ ok: false, reason: 'generation', error: errorMessage(err) });
        });
      });
    }

    function interrupt() {
      if (active) {
        var run = active;
        run.aborted = true;
        run.finish({
          ok: false,
          reason: 'aborted',
          error: 'Gemma 3 1B generation was interrupted.',
          text: run.text
        });
      }
      if (engine && typeof engine.interruptGenerate === 'function') {
        try {
          var maybe = engine.interruptGenerate();
          if (maybe && typeof maybe.catch === 'function') maybe.catch(function () {});
        } catch (err) { /* ignore interrupt errors */ }
      }
    }

    function destroy() {
      if (destroyed) return;
      destroyed = true;
      loadAttempt++;
      if (cancelPendingLoad) cancelPendingLoad();
      if (active) {
        var run = active;
        run.aborted = true;
        run.finish({
          ok: false,
          reason: 'aborted',
          error: 'Gemma 3 1B generation was interrupted.',
          text: run.text
        });
        active = null;
      }
      resetTransport();
    }

    return {
      load: load,
      generate: generate,
      interrupt: interrupt,
      destroy: destroy
    };
  }

  return {
    createGemmaFallback: createGemmaFallback,
    buildAppConfig: buildAppConfig,
    mapProgress: mapProgress,
    WEBLLM_VERSION: WEBLLM_VERSION,
    WEBLLM_CDN: WEBLLM_CDN,
    MODEL_ID: MODEL_ID,
    CONTEXT_WINDOW: CONTEXT_WINDOW,
    LOAD_PROGRESS_MAX: LOAD_PROGRESS_MAX,
    WARMUP_PROGRESS_MAX: WARMUP_PROGRESS_MAX,
    WARMUP_TICK_MS: WARMUP_TICK_MS
  };
});
