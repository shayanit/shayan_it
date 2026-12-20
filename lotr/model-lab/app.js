(function () {
  'use strict';

  var NARRATOR = window.LOTR_NARRATOR;
  var LOGIC = window.LOTR_MODEL_LAB_LOGIC;
  var PERSONA_SOURCE = window.LOTR_MODEL_LAB_PERSONAS;
  var PERSONAS = PERSONA_SOURCE && Array.isArray(PERSONA_SOURCE.personas) ? PERSONA_SOURCE.personas : [];

  var dom = {};
  var state = 'idle';
  var gpuSupported = false;
  var gpuChecking = true;
  var selectedModelId = '';
  var selectedPersonaId = '';
  var questionTouched = false;
  var worker = null;
  var engine = null;
  var loadedModelDef = null;
  var loadAttempt = 0;
  var activeRunSeq = 0;
  var currentRun = null;
  var loadPercent = 0;
  var history = [];
  var runCounter = 0;
  var webllmPromise = null;
  var personaButtons = {};
  var questionSampleButtons = [];
  var environmentInfo = {};

  function errorMessage(err) {
    if (err === undefined || err === null) return 'Unknown error';
    if (typeof err === 'string') return err;
    if (err.message) return String(err.message);
    return String(err);
  }

  function setNotice(el, message) {
    if (!el) return;
    el.textContent = message || '';
    el.hidden = !message;
  }

  function setMetric(id, text) {
    if (dom[id]) dom[id].textContent = text;
  }

  function formatMs(value) {
    if (typeof value !== 'number' || !isFinite(value)) return '\u2014';
    if (value < 1000) return Math.round(value) + ' ms';
    return (value / 1000).toFixed(2) + ' s';
  }

  function formatTokenCount(value) {
    if (typeof value !== 'number' || !isFinite(value)) return '\u2014';
    return String(value);
  }

  function formatRate(value) {
    if (typeof value !== 'number' || !isFinite(value)) return '\u2014';
    return value.toFixed(1) + ' tok/s';
  }

  function formatTime(iso) {
    var date = new Date(iso);
    if (!iso || isNaN(date.getTime())) return '';
    try {
      return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    } catch (err) {
      return date.toISOString().slice(11, 19);
    }
  }

  function showFatal(message) {
    var root = document.getElementById('labRoot');
    if (!root) {
      document.body.textContent = message;
      return;
    }
    root.innerHTML = '';
    var notice = document.createElement('p');
    notice.className = 'notice notice-bad';
    notice.textContent = message;
    root.appendChild(notice);
  }

  function cacheDom() {
    var ids = [
      'labRoot', 'engineStateBadge', 'gpuStatus', 'adapterStatus', 'secureStatus',
      'deviceMemoryStatus', 'gpuGuidance', 'modelChoices', 'loadModelBtn', 'unloadModelBtn',
      'loadProgressWrap', 'loadProgressLabel', 'loadProgressPercent', 'loadProgressTrack',
      'loadProgressFill', 'loadError', 'personaTabs', 'systemPrompt', 'promptError',
      'promptMeta', 'resetPromptBtn', 'questionSamples', 'questionInput', 'questionError',
      'maxTokensInput', 'temperatureInput', 'thinkingTag', 'askBtn', 'stopBtn',
      'generateError', 'resultMeta', 'emptyResult', 'resultBody', 'rawReply',
      'cleanedReply', 'warningChips', 'metricFirstToken', 'metricTotalTime',
      'metricCompletionTokens', 'metricTokensPerSecond', 'metricPromptTokens',
      'exportBtn', 'clearHistoryBtn', 'historyList', 'historyEmpty'
    ];
    for (var i = 0; i < ids.length; i++) dom[ids[i]] = document.getElementById(ids[i]);
  }

  function initEnvironment() {
    var deviceMemory = typeof navigator.deviceMemory === 'number' ? navigator.deviceMemory : null;
    var cores = typeof navigator.hardwareConcurrency === 'number' ? navigator.hardwareConcurrency : null;
    environmentInfo = {
      userAgent: navigator.userAgent || '',
      platform: navigator.platform || '',
      hardwareConcurrency: cores,
      deviceMemoryGB: deviceMemory,
      secureContext: window.isSecureContext === true,
      protocol: window.location.protocol,
      origin: window.location.protocol === 'file:' ? 'file:' : window.location.origin,
      webgpu: false,
      adapter: null,
      shaderF16: null
    };
    if (dom.deviceMemoryStatus) {
      dom.deviceMemoryStatus.textContent = deviceMemory === null
        ? 'Not reported by browser'
        : '~' + deviceMemory + ' GB (browser estimate)';
    }
  }

  function probeWebGPU() {
    var guidance = [];
    var isFile = window.location.protocol === 'file:';
    var secure = window.isSecureContext === true;
    dom.secureStatus.textContent = isFile
      ? 'No \u2014 open over http://localhost or HTTPS'
      : (secure ? 'Yes \u2014 ' + window.location.protocol.replace(':', '') : 'No \u2014 use HTTPS or localhost');

    if (isFile || !secure) {
      dom.gpuStatus.textContent = navigator.gpu ? 'Blocked on this origin' : 'Not available';
      dom.adapterStatus.textContent = '\u2014';
      if (isFile) guidance.push('This page is open from a file. Serve the project root over http://localhost (for example, python -m http.server 8000) and open /model-lab/.');
      else guidance.push('WebGPU requires a secure context. Open the page over https:// or http://localhost.');
      setNotice(dom.gpuGuidance, guidance.join(' '));
      gpuSupported = false;
      gpuChecking = false;
      renderControls();
      return;
    }

    if (!navigator.gpu) {
      dom.gpuStatus.textContent = 'Not available';
      dom.adapterStatus.textContent = '\u2014';
      guidance.push('WebGPU is not exposed in this browser. Use a current WebGPU-capable browser (Chrome or Edge on desktop is the safest first test) over localhost or HTTPS.');
      setNotice(dom.gpuGuidance, guidance.join(' '));
      gpuSupported = false;
      gpuChecking = false;
      renderControls();
      return;
    }

    dom.gpuStatus.textContent = 'Checking...';
    dom.adapterStatus.textContent = 'Requesting adapter...';
    navigator.gpu.requestAdapter().then(function (adapter) {
      if (!adapter) {
        dom.gpuStatus.textContent = 'Unavailable';
        dom.adapterStatus.textContent = 'No adapter returned';
        guidance.push('WebGPU is present, but no graphics adapter could be acquired. Close other GPU-heavy tabs, update your browser or drivers, and reload.');
        setNotice(dom.gpuGuidance, guidance.join(' '));
        gpuSupported = false;
        gpuChecking = false;
        renderControls();
        return;
      }
      var info = adapter.info || {};
      var parts = [];
      if (info.vendor) parts.push(String(info.vendor));
      if (info.architecture) parts.push(String(info.architecture));
      if (info.device) parts.push(String(info.device));
      if (info.description) parts.push(String(info.description));
      var adapterName = parts.join(' / ') || 'Adapter available (details hidden by browser)';
      var hasF16 = !!(adapter.features && typeof adapter.features.has === 'function' && adapter.features.has('shader-f16'));
      gpuSupported = true;
      environmentInfo.webgpu = true;
      environmentInfo.adapter = adapterName;
      environmentInfo.shaderF16 = hasF16;
      dom.gpuStatus.textContent = 'Available';
      dom.adapterStatus.textContent = adapterName + ' \u00b7 shader-f16: ' + (hasF16 ? 'yes' : 'no');
      if (!hasF16) guidance.push('WebGPU is available, but shader-f16 is not advertised. SmolLM2 360M requires it; other models may also fail to load or run slowly.');
      setNotice(dom.gpuGuidance, guidance.join(' '));
      gpuChecking = false;
      renderControls();
    }).catch(function (err) {
      dom.gpuStatus.textContent = 'Unavailable';
      dom.adapterStatus.textContent = errorMessage(err);
      guidance.push('WebGPU adapter check failed: ' + errorMessage(err));
      setNotice(dom.gpuGuidance, guidance.join(' '));
      gpuSupported = false;
      gpuChecking = false;
      renderControls();
    });
  }

  function renderModelChoices() {
    dom.modelChoices.innerHTML = '';
    for (var i = 0; i < LOGIC.MODELS.length; i++) {
      (function (model) {
        var label = document.createElement('label');
        label.className = 'model-option';

        var input = document.createElement('input');
        input.type = 'radio';
        input.name = 'labModel';
        input.value = model.id;
        input.checked = model.id === selectedModelId;
        input.addEventListener('change', handleModelChange);

        var body = document.createElement('span');
        body.className = 'model-option-body';

        var head = document.createElement('span');
        head.className = 'model-option-head';
        var name = document.createElement('span');
        name.className = 'model-option-name';
        name.textContent = model.label;
        var quant = document.createElement('span');
        quant.className = 'model-quant';
        quant.textContent = model.requiresF16 ? model.quant + ' \u00b7 needs shader-f16' : model.quant;
        head.appendChild(name);
        head.appendChild(quant);

        var note = document.createElement('span');
        note.className = 'model-note';
        note.textContent = model.note;

        var meta = document.createElement('span');
        meta.className = 'model-meta';
        if (model.runtime === 'transformers') {
          meta.textContent = 'Transformers.js ONNX q4f16 weights: ~' + model.weightSizeMB + ' MB download \u00b7 lab prompts stay within the 1K budget';
        } else {
          meta.textContent = 'WebLLM list estimate: ' + Math.round(model.catalogVramMB) + ' MB VRAM at default 4K context \u00b7 lab caps context to ' + model.contextWindow + ' tokens';
        }

        var engineId = document.createElement('code');
        engineId.className = 'model-id';
        engineId.textContent = model.engineId;

        body.appendChild(head);
        body.appendChild(note);
        body.appendChild(meta);
        body.appendChild(engineId);
        label.appendChild(input);
        label.appendChild(body);
        dom.modelChoices.appendChild(label);
      })(LOGIC.MODELS[i]);
    }
  }

  function renderPersonaTabs() {
    dom.personaTabs.innerHTML = '';
    personaButtons = {};
    for (var i = 0; i < PERSONAS.length; i++) {
      (function (persona) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'persona-tab';
        btn.textContent = persona.shortName || persona.name;
        btn.title = persona.name;
        btn.setAttribute('aria-pressed', 'false');
        btn.addEventListener('click', function () { selectPersona(persona.id, true); });
        dom.personaTabs.appendChild(btn);
        personaButtons[persona.id] = btn;
      })(PERSONAS[i]);
    }
  }

  function renderQuestionSamples(persona) {
    dom.questionSamples.innerHTML = '';
    questionSampleButtons = [];
    var questions = persona && Array.isArray(persona.questions) ? persona.questions : [];
    for (var i = 0; i < questions.length; i++) {
      (function (question) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'sample-chip';
        btn.textContent = question;
        btn.addEventListener('click', function () {
          dom.questionInput.value = question;
          questionTouched = true;
          updateComposerHints();
          renderControls();
        });
        dom.questionSamples.appendChild(btn);
        questionSampleButtons.push(btn);
      })(questions[i]);
    }
  }

  function selectPersona(personaId, setQuestion) {
    var persona = LOGIC.findPersona(PERSONAS, personaId);
    if (!persona) return;
    selectedPersonaId = personaId;
    dom.systemPrompt.value = LOGIC.buildSystemPrompt(persona);
    if (setQuestion) dom.questionInput.value = Array.isArray(persona.questions) && persona.questions.length ? persona.questions[0] : '';
    questionTouched = false;
    renderQuestionSamples(persona);
    updateComposerHints();
    renderControls();
  }

  function updateComposerHints() {
    var promptRaw = dom.systemPrompt.value || '';
    var examples = (promptRaw.match(/^\s*-\s+\S/gm) || []).length;
    dom.promptMeta.textContent = promptRaw.length + ' / ' + LOGIC.SYSTEM_MAX + ' chars \u00b7 ' + examples + ' example line' + (examples === 1 ? '' : 's');
    setNotice(dom.promptError, promptRaw.trim() ? '' : 'Add a system prompt.');

    var questionTrim = (dom.questionInput.value || '').replace(/\s+/g, ' ').trim();
    var questionMessage = '';
    if (questionTrim.length > 0 && questionTrim.length < LOGIC.QUESTION_MIN) {
      questionMessage = 'Ask a real question, traveller.';
    } else if (questionTrim.length === 0 && questionTouched) {
      questionMessage = 'Enter a question.';
    }
    setNotice(dom.questionError, questionMessage);
  }

  function composerValid() {
    var prompt = LOGIC.normalizeSystemPrompt(dom.systemPrompt.value);
    var question = LOGIC.normalizeQuestion(dom.questionInput.value);
    return prompt.ok && question.ok;
  }

  function usableGpu() {
    return gpuSupported && environmentInfo.secureContext === true && environmentInfo.protocol !== 'file:';
  }

  function renderControls() {
    var loading = state === 'loading';
    var generating = state === 'generating';
    var ready = state === 'ready';
    var errored = state === 'error';
    var usable = usableGpu();

    dom.loadModelBtn.disabled = !usable || loading || generating || ready;
    dom.loadModelBtn.textContent = loading
      ? 'Loading...'
      : (errored ? 'Retry load' : (ready ? 'Model loaded' : 'Load model'));

    dom.unloadModelBtn.hidden = !(loading || ready || generating);
    dom.unloadModelBtn.disabled = generating;
    dom.unloadModelBtn.textContent = loading ? 'Cancel load' : 'Unload';
    dom.loadProgressWrap.hidden = !loading;

    var radios = dom.modelChoices.querySelectorAll('input[name="labModel"]');
    for (var i = 0; i < radios.length; i++) radios[i].disabled = loading || generating;

    for (var id in personaButtons) {
      if (!Object.prototype.hasOwnProperty.call(personaButtons, id)) continue;
      personaButtons[id].disabled = generating;
      personaButtons[id].setAttribute('aria-pressed', id === selectedPersonaId ? 'true' : 'false');
    }

    dom.systemPrompt.disabled = generating;
    dom.resetPromptBtn.disabled = generating;
    dom.questionInput.disabled = generating;
    dom.maxTokensInput.disabled = generating;
    dom.temperatureInput.disabled = generating;
    for (var s = 0; s < questionSampleButtons.length; s++) questionSampleButtons[s].disabled = generating;

    dom.askBtn.disabled = !(usable && ready && loadedModelDef && composerValid());
    var stopping = !!(currentRun && currentRun.stopRequested);
    dom.stopBtn.disabled = !generating || stopping;
    dom.stopBtn.textContent = stopping ? 'Stopping...' : 'Stop';
    dom.exportBtn.disabled = history.length === 0 || generating;
    dom.clearHistoryBtn.disabled = history.length === 0 || generating;

    var modelDef = LOGIC.findModelDef(LOGIC.MODELS, selectedModelId);
    dom.thinkingTag.hidden = !(modelDef && modelDef.disableThinking);
    if (modelDef && modelDef.disableThinking) dom.thinkingTag.textContent = 'Thinking mode: off (forced)';

    if (gpuChecking) {
      dom.engineStateBadge.textContent = 'Checking WebGPU\u2026';
      dom.engineStateBadge.setAttribute('data-state', 'loading');
    } else if (!usable) {
      dom.engineStateBadge.textContent = 'Unavailable here';
      dom.engineStateBadge.setAttribute('data-state', 'error');
    } else if (state === 'loading') {
      dom.engineStateBadge.textContent = 'Loading\u2026';
      dom.engineStateBadge.setAttribute('data-state', 'loading');
    } else if (state === 'ready') {
      dom.engineStateBadge.textContent = 'Ready';
      dom.engineStateBadge.setAttribute('data-state', 'ready');
    } else if (state === 'generating') {
      dom.engineStateBadge.textContent = 'Generating\u2026';
      dom.engineStateBadge.setAttribute('data-state', 'loading');
    } else if (state === 'error') {
      dom.engineStateBadge.textContent = 'Load failed';
      dom.engineStateBadge.setAttribute('data-state', 'error');
    } else {
      dom.engineStateBadge.textContent = 'Idle';
      dom.engineStateBadge.setAttribute('data-state', 'idle');
    }
  }

  function resetLoadProgress(label) {
    loadPercent = 0;
    dom.loadProgressLabel.textContent = label || 'Preparing model...';
    dom.loadProgressPercent.textContent = '0%';
    dom.loadProgressFill.style.width = '0%';
    dom.loadProgressTrack.setAttribute('aria-valuenow', '0');
  }

  function updateLoadProgress(report) {
    var p = report && typeof report.progress === 'number' && isFinite(report.progress) ? report.progress : null;
    if (p !== null) {
      var pct = Math.round(Math.max(0, Math.min(1, p)) * 100);
      if (pct < loadPercent) pct = loadPercent;
      else loadPercent = pct;
      dom.loadProgressTrack.setAttribute('aria-valuenow', String(pct));
      dom.loadProgressFill.style.width = pct + '%';
      dom.loadProgressPercent.textContent = pct + '%';
    } else {
      dom.loadProgressFill.style.width = loadPercent + '%';
      dom.loadProgressPercent.textContent = loadPercent > 0 ? loadPercent + '%' : '';
    }
    var text = report && typeof report.text === 'string' && report.text.trim() ? report.text.trim() : 'Preparing model...';
    dom.loadProgressLabel.textContent = text;
  }

  function getWebLLM() {
    if (!webllmPromise) {
      webllmPromise = import(LOGIC.WEBLLM_CDN).catch(function (err) {
        webllmPromise = null;
        throw err;
      });
    }
    return webllmPromise;
  }

  function createTransformersClient(targetWorker, options) {
    options = options || {};
    var nextId = 0;
    var pendingLoad = null;
    var activeRun = null;
    var disposed = false;

    function rejectPending(error) {
      if (pendingLoad) {
        var load = pendingLoad;
        pendingLoad = null;
        load.reject(error);
      }
      if (activeRun) {
        var run = activeRun;
        activeRun = null;
        run.reject(error);
      }
    }

    targetWorker.onmessage = function (event) {
      var msg = event && event.data ? event.data : {};
      if (msg.type === 'progress') {
        if (options.onProgress) options.onProgress(msg);
        return;
      }
      if (msg.type === 'ready') {
        if (pendingLoad) {
          var load = pendingLoad;
          pendingLoad = null;
          load.resolve(msg);
        }
        return;
      }
      if (msg.type === 'load-error') {
        if (pendingLoad) {
          var failedLoad = pendingLoad;
          pendingLoad = null;
          failedLoad.reject(new Error(msg.message || 'Model load failed.'));
        }
        return;
      }
      if (msg.type === 'token') {
        if (activeRun && activeRun.id === msg.id && typeof msg.text === 'string' && msg.text) activeRun.onToken(msg.text);
        return;
      }
      if (msg.type === 'done') {
        if (activeRun && activeRun.id === msg.id) {
          var run = activeRun;
          activeRun = null;
          run.resolve({
            text: typeof msg.text === 'string' ? msg.text : '',
            usage: msg.usage || null,
            interrupted: !!msg.interrupted
          });
        }
        return;
      }
      if (msg.type === 'error') {
        if (activeRun && (msg.id === undefined || activeRun.id === msg.id)) {
          var failedRun = activeRun;
          activeRun = null;
          failedRun.reject(new Error(msg.message || 'Generation failed.'));
        }
      }
    };

    return {
      load: function (modelId, dtype) {
        return new Promise(function (resolve, reject) {
          if (disposed) {
            reject(new Error('Model unloaded.'));
            return;
          }
          pendingLoad = { resolve: resolve, reject: reject };
          targetWorker.postMessage({ type: 'load', modelId: modelId, dtype: dtype });
        });
      },
      generate: function (payload, onToken) {
        return new Promise(function (resolve, reject) {
          if (disposed) {
            reject(new Error('Model unloaded.'));
            return;
          }
          var id = ++nextId;
          activeRun = { id: id, onToken: onToken, resolve: resolve, reject: reject };
          targetWorker.postMessage({
            type: 'generate',
            id: id,
            messages: payload.messages,
            max_new_tokens: payload.max_new_tokens,
            temperature: payload.temperature
          });
        });
      },
      interrupt: function () {
        if (disposed) return;
        try { targetWorker.postMessage({ type: 'interrupt' }); } catch (err) {}
      },
      dispose: function () {
        if (disposed) return;
        disposed = true;
        targetWorker.onmessage = null;
        rejectPending(new Error('Model unloaded.'));
      }
    };
  }

  function stopWorker() {
    loadAttempt++;
    activeRunSeq++;
    currentRun = null;
    if (engine) {
      try {
        var maybe = engine.unload();
        if (maybe && typeof maybe.catch === 'function') maybe.catch(function () {});
      } catch (err) {}
    }
    if (worker) {
      try { worker.terminate(); } catch (err) {}
    }
    engine = null;
    worker = null;
    loadedModelDef = null;
  }

  function friendlyLoadError(err) {
    var message = errorMessage(err) || 'Model load failed.';
    if (/webgpu|adapter|device|gpu/i.test(message)) {
      return message + ' Check that your browser and device expose WebGPU, close other GPU-heavy tabs, and retry.';
    }
    if (/fetch|network|import|module|dynamically imported|failed to load/i.test(message)) {
      return message + ' Check your connection to the CDN and Hugging Face, then retry.';
    }
    if (/shader-f16|f16|required feature/i.test(message)) {
      return message + ' This device or browser does not expose a feature the model requires. Try Gemma 3 1B or Qwen3 0.6B instead.';
    }
    if (/memory|out of memory|buffer|allocation/i.test(message)) {
      return message + ' Try unloading, closing other tabs, or using a smaller model such as SmolLM2 360M.';
    }
    return message + ' Try unloading and loading again; if it persists, try the other model.';
  }

  function wireWorkerError(localWorker, myAttempt) {
    localWorker.onerror = function (event) {
      if (myAttempt !== loadAttempt) return;
      var detail = event && event.message ? event.message : 'The model worker crashed.';
      stopWorker();
      state = 'error';
      setNotice(dom.loadError, friendlyLoadError(new Error('Worker error: ' + detail)));
      renderControls();
    };
  }

  async function loadWebLLMModel(modelDef, myAttempt) {
    var webllm = await getWebLLM();
    if (myAttempt !== loadAttempt || state !== 'loading') return;

    var catalog = LOGIC.buildLabModelCatalog(webllm.prebuiltAppConfig, LOGIC.MODELS);
    if (catalog.missing.indexOf(modelDef.engineId) !== -1) {
      throw new Error('WebLLM ' + LOGIC.WEBLLM_VERSION + ' does not include ' + modelDef.engineId + '.');
    }

    var localWorker = new Worker(new URL('worker.js', window.location.href), { type: 'module' });
    worker = localWorker;
    wireWorkerError(localWorker, myAttempt);

    var localEngine = await webllm.CreateWebWorkerMLCEngine(localWorker, modelDef.engineId, {
      appConfig: catalog.appConfig,
      initProgressCallback: function (report) {
        if (myAttempt !== loadAttempt) return;
        updateLoadProgress(report);
      }
    });

    if (myAttempt !== loadAttempt) {
      try {
        if (localEngine && typeof localEngine.unload === 'function') localEngine.unload();
      } catch (err) {}
      try { localWorker.terminate(); } catch (err) {}
      return;
    }

    engine = localEngine;
    loadedModelDef = modelDef;
    state = 'ready';
    renderControls();
  }

  async function loadTransformersModel(modelDef, myAttempt) {
    var localWorker = new Worker(new URL('transformers-worker.js', window.location.href), { type: 'module' });
    worker = localWorker;
    var client = createTransformersClient(localWorker, {
      onProgress: function (msg) {
        if (myAttempt !== loadAttempt) return;
        updateLoadProgress({
          progress: typeof msg.progress === 'number' ? msg.progress : null,
          text: msg.text
        });
      }
    });
    wireWorkerError(localWorker, myAttempt);

    engine = {
      generate: function (payload, onToken) { return client.generate(payload, onToken); },
      interruptGenerate: function () { client.interrupt(); },
      unload: function () { client.dispose(); }
    };

    try {
      await client.load(modelDef.engineId, modelDef.dtype || 'q4f16');
    } catch (err) {
      if (myAttempt !== loadAttempt) return;
      throw err;
    }
    if (myAttempt !== loadAttempt || state !== 'loading') return;

    loadedModelDef = modelDef;
    state = 'ready';
    renderControls();
  }

  async function handleLoad() {
    if (!usableGpu() || (state !== 'idle' && state !== 'error')) return;
    var modelDef = LOGIC.findModelDef(LOGIC.MODELS, selectedModelId);
    if (!modelDef) return;
    if (modelDef.requiresF16 && environmentInfo.shaderF16 === false) {
      setNotice(dom.loadError, modelDef.label + ' requires the WebGPU shader-f16 feature, which this adapter does not advertise.');
      renderControls();
      return;
    }

    stopWorker();
    var myAttempt = loadAttempt;
    state = 'loading';
    setNotice(dom.loadError, '');
    setNotice(dom.generateError, '');
    resetLoadProgress(modelDef.runtime === 'transformers' ? 'Starting Transformers.js...' : 'Starting WebLLM...');
    renderControls();

    try {
      if (modelDef.runtime === 'transformers') await loadTransformersModel(modelDef, myAttempt);
      else await loadWebLLMModel(modelDef, myAttempt);
    } catch (err) {
      if (myAttempt !== loadAttempt) return;
      stopWorker();
      state = 'error';
      setNotice(dom.loadError, friendlyLoadError(err));
      renderControls();
    }
  }

  function handleUnload() {
    if (state === 'generating') return;
    stopWorker();
    state = 'idle';
    setNotice(dom.loadError, '');
    setNotice(dom.generateError, '');
    renderControls();
  }

  function handleModelChange(event) {
    if (!event.target || !event.target.checked) return;
    selectedModelId = event.target.value;
    if (state === 'ready') {
      stopWorker();
      state = 'idle';
      setNotice(dom.loadError, '');
      setNotice(dom.generateError, '');
    } else if (state === 'error') {
      state = 'idle';
    }
    setNotice(dom.loadError, '');
    renderControls();
  }

  function handleResetPrompt() {
    var persona = LOGIC.findPersona(PERSONAS, selectedPersonaId);
    if (!persona) return;
    dom.systemPrompt.value = LOGIC.buildSystemPrompt(persona);
    updateComposerHints();
    renderControls();
  }

  function handlePromptInput() {
    updateComposerHints();
    renderControls();
  }

  function handleQuestionInput() {
    questionTouched = true;
    updateComposerHints();
    renderControls();
  }

  function handleQuestionBlur() {
    questionTouched = true;
    updateComposerHints();
    renderControls();
  }

  function handleStop() {
    if (state !== 'generating' || !currentRun || currentRun.stopRequested) return;
    if (!engine || typeof engine.interruptGenerate !== 'function') {
      setNotice(dom.generateError, 'This engine build cannot interrupt a running generation.');
      return;
    }
    currentRun.stopRequested = true;
    renderControls();
    try {
      var maybe = engine.interruptGenerate();
      if (maybe && typeof maybe.catch === 'function') maybe.catch(function () {});
    } catch (err) {
      currentRun.stopRequested = false;
      setNotice(dom.generateError, 'Could not stop generation: ' + errorMessage(err));
      renderControls();
    }
  }

  function hasFormatIssues(stripped, cleanedFull) {
    var trimmed = stripped.trim();
    if (!trimmed) return false;
    if (trimmed !== cleanedFull) return true;
    return /[*`]|_{2,}|^\s*["'\u201c\u201d]|["'\u201c\u201d]\s*$/m.test(trimmed);
  }

  function buildRunEntry(info) {
    var raw = info.rawText || '';
    var stripped = LOGIC.stripThinkTags(raw);
    var thinkTagsStripped = LOGIC.hasThinkTags(raw);
    var thinkLeaked = LOGIC.hasThinkingContent(raw);
    var cleanedFull = NARRATOR.cleanReply(stripped);
    var clipped = false;
    var cleaned = NARRATOR.clipWords(cleanedFull, LOGIC.REPLY_MAX_WORDS);
    if (cleaned !== cleanedFull) clipped = true;

    var warnings = [];
    if (info.status === 'interrupted') warnings.push('Stopped early: partial reply');
    if (info.status === 'error') warnings.push('Generation error: ' + (info.errorMessage || 'unknown error'));
    if (thinkLeaked) warnings.push('Thinking text leaked (stripped from cleaned line)');
    if (!raw.trim()) warnings.push('Empty raw reply');
    else if (!cleaned) warnings.push('No visible text after cleaning');
    if (clipped) warnings.push('Clipped to ' + LOGIC.REPLY_MAX_WORDS + ' words');
    if (hasFormatIssues(stripped, cleanedFull)) warnings.push('Formatting cleaned (quotes, markdown, or line breaks)');

    var persona = LOGIC.findPersona(PERSONAS, info.personaId);
    var metrics = LOGIC.computeMetrics(info.metricsInput);
    return {
      id: 'run-' + (++runCounter),
      timestamp: new Date().toISOString(),
      modelId: info.modelDef.engineId,
      model: {
        id: info.modelDef.id,
        runtime: info.modelDef.runtime || 'webllm',
        label: info.modelDef.label,
        quant: info.modelDef.quant
      },
      persona: {
        id: info.personaId,
        name: persona ? persona.name : info.personaId
      },
      systemPrompt: info.systemPrompt,
      question: info.question,
      request: {
        max_tokens: info.request.max_tokens,
        temperature: info.request.temperature,
        enable_thinking: LOGIC.isThinkingDisabled(info.request) ? false : null
      },
      raw: raw,
      cleaned: cleaned,
      thinkTagsStripped: thinkTagsStripped,
      thinkingLeaked: thinkLeaked,
      clipped: clipped,
      status: info.status,
      error: info.errorMessage || null,
      warnings: warnings,
      metrics: metrics
    };
  }

  function finalizeRun(info) {
    var entry = buildRunEntry(info);
    history.unshift(entry);
    state = 'ready';
    setNotice(dom.generateError, info.status === 'error' ? (info.errorMessage || 'Generation failed.') : '');
    renderResult(entry);
    renderHistory();
    currentRun = null;
    renderControls();
  }

  async function handleAsk() {
    if (state !== 'ready' || !engine || !loadedModelDef) return;
    var activeEngine = engine;
    var activeModelDef = loadedModelDef;
    var personaId = selectedPersonaId;
    var promptInfo = LOGIC.normalizeSystemPrompt(dom.systemPrompt.value);
    var questionInfo = LOGIC.normalizeQuestion(dom.questionInput.value);
    if (!promptInfo.ok || !questionInfo.ok) {
      questionTouched = true;
      updateComposerHints();
      renderControls();
      return;
    }

    var maxTokens = LOGIC.normalizeMaxTokens(dom.maxTokensInput.value);
    var temperature = LOGIC.normalizeTemperature(dom.temperatureInput.value);
    dom.maxTokensInput.value = String(maxTokens);
    dom.temperatureInput.value = String(temperature);

    var request = LOGIC.buildRequest(activeModelDef, promptInfo.value, questionInfo.value, {
      maxTokens: maxTokens,
      temperature: temperature
    });

    var myRun = ++activeRunSeq;
    currentRun = { id: myRun, stopRequested: false };
    state = 'generating';
    setNotice(dom.generateError, '');
    dom.emptyResult.hidden = true;
    dom.resultBody.hidden = false;
    dom.rawReply.textContent = '';
    dom.cleanedReply.textContent = 'Waiting for the reply to finish...';
    dom.warningChips.innerHTML = '';
    setMetric('metricFirstToken', '\u2026');
    setMetric('metricTotalTime', '\u2026');
    setMetric('metricCompletionTokens', '\u2026');
    setMetric('metricTokensPerSecond', '\u2026');
    setMetric('metricPromptTokens', '\u2026');
    dom.resultMeta.textContent = 'Generating with ' + activeModelDef.label + '\u2026';
    renderControls();

    var startedAt = performance.now();
    var firstTokenAt = null;
    var endedAt = null;
    var rawText = '';
    var usage = null;

    function finish(status, errorText) {
      endedAt = performance.now();
      finalizeRun({
        status: status,
        errorMessage: errorText || '',
        modelDef: activeModelDef,
        personaId: personaId,
        systemPrompt: promptInfo.value,
        question: questionInfo.value,
        request: request,
        rawText: rawText,
        metricsInput: { startedAt: startedAt, firstTokenAt: firstTokenAt, endedAt: endedAt, usage: usage }
      });
    }

    try {
      if (activeModelDef.runtime === 'transformers') {
        var result = await activeEngine.generate({
          messages: request.messages,
          max_new_tokens: request.max_tokens,
          temperature: request.temperature
        }, function (textDelta) {
          if (myRun !== activeRunSeq) return;
          if (typeof textDelta !== 'string' || !textDelta) return;
          if (firstTokenAt === null) firstTokenAt = performance.now();
          rawText += textDelta;
          dom.rawReply.textContent = rawText;
        });
        if (myRun !== activeRunSeq) return;
        if (result && result.usage) usage = result.usage;
        if (result && typeof result.text === 'string' && result.text && result.text !== rawText) {
          rawText = result.text;
          if (firstTokenAt === null) firstTokenAt = performance.now();
          dom.rawReply.textContent = rawText;
        }
        var wasStoppedTransformers = !!(currentRun && currentRun.stopRequested) || !!(result && result.interrupted);
        finish(wasStoppedTransformers ? 'interrupted' : 'ok', '');
      } else {
        var stream = await activeEngine.chat.completions.create(request);
        if (myRun !== activeRunSeq) return;
        for await (var chunk of stream) {
          if (myRun !== activeRunSeq) return;
          if (chunk && chunk.usage) usage = chunk.usage;
          var delta = '';
          if (chunk && Array.isArray(chunk.choices) && chunk.choices[0] && chunk.choices[0].delta && typeof chunk.choices[0].delta.content === 'string') {
            delta = chunk.choices[0].delta.content;
          }
          if (delta) {
            if (firstTokenAt === null) firstTokenAt = performance.now();
            rawText += delta;
            dom.rawReply.textContent = rawText;
          }
        }
        if (myRun !== activeRunSeq) return;
        var wasStopped = !!(currentRun && currentRun.stopRequested);
        finish(wasStopped ? 'interrupted' : 'ok', '');
      }
    } catch (err) {
      if (myRun !== activeRunSeq) return;
      var stoppedOnError = !!(currentRun && currentRun.stopRequested);
      finish(stoppedOnError ? 'interrupted' : 'error', stoppedOnError ? '' : errorMessage(err));
    } finally {
      if (myRun === activeRunSeq) currentRun = null;
    }
  }

  function renderResult(entry) {
    dom.emptyResult.hidden = true;
    dom.resultBody.hidden = false;
    dom.rawReply.textContent = entry.raw || '';
    dom.rawReply.classList.toggle('is-empty', !entry.raw);
    if (entry.cleaned) {
      dom.cleanedReply.textContent = entry.cleaned;
      dom.cleanedReply.classList.remove('is-empty');
    } else {
      dom.cleanedReply.textContent = '(no visible reply after cleaning)';
      dom.cleanedReply.classList.add('is-empty');
    }

    dom.warningChips.innerHTML = '';
    var warnings = Array.isArray(entry.warnings) ? entry.warnings : [];
    for (var i = 0; i < warnings.length; i++) {
      var chip = document.createElement('span');
      chip.className = 'chip chip-warn';
      chip.textContent = warnings[i];
      dom.warningChips.appendChild(chip);
    }

    setMetric('metricFirstToken', formatMs(entry.metrics.firstTokenMs));
    setMetric('metricTotalTime', formatMs(entry.metrics.totalMs));
    setMetric('metricCompletionTokens', formatTokenCount(entry.metrics.completionTokens));
    setMetric('metricTokensPerSecond', formatRate(entry.metrics.tokensPerSecond));
    setMetric('metricPromptTokens', formatTokenCount(entry.metrics.promptTokens));
    dom.resultMeta.textContent = entry.model.label + ' \u00b7 ' + entry.persona.name + ' \u00b7 ' + formatTime(entry.timestamp);
  }

  function timingSummary(metrics) {
    var parts = [];
    if (metrics && typeof metrics.totalMs === 'number') parts.push(formatMs(metrics.totalMs));
    if (metrics && typeof metrics.tokensPerSecond === 'number') parts.push(formatRate(metrics.tokensPerSecond));
    return parts.join(' \u00b7 ');
  }

  function renderHistory() {
    dom.historyList.innerHTML = '';
    var hasRuns = history.length > 0;
    dom.historyEmpty.hidden = hasRuns;
    dom.exportBtn.disabled = !hasRuns;
    dom.clearHistoryBtn.disabled = !hasRuns;

    for (var i = 0; i < history.length; i++) {
      (function (entry) {
        var li = document.createElement('li');
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'history-item';
        btn.setAttribute('data-status', entry.status);

        var head = document.createElement('span');
        head.className = 'history-head';
        var who = document.createElement('span');
        who.className = 'history-who';
        who.textContent = entry.model.label + ' \u00b7 ' + entry.persona.name;
        var side = document.createElement('span');
        side.className = 'history-side';
        var statusPrefix = entry.status === 'interrupted' ? 'partial \u00b7 ' : (entry.status === 'error' ? 'error \u00b7 ' : '');
        side.textContent = statusPrefix + formatTime(entry.timestamp);
        head.appendChild(who);
        head.appendChild(side);

        var question = document.createElement('span');
        question.className = 'history-question';
        question.textContent = 'Q: ' + entry.question;

        var reply = document.createElement('span');
        reply.className = 'history-reply';
        reply.textContent = entry.cleaned || entry.raw || entry.error || '(empty reply)';

        var timing = document.createElement('span');
        timing.className = 'history-timing';
        timing.textContent = timingSummary(entry.metrics);

        btn.appendChild(head);
        btn.appendChild(question);
        btn.appendChild(reply);
        btn.appendChild(timing);
        btn.addEventListener('click', function () { renderResult(entry); });
        li.appendChild(btn);
        dom.historyList.appendChild(li);
      })(history[i]);
    }
  }

  function handleExport() {
    if (!history.length) return;
    var doc = LOGIC.buildExportDocument(history, { environment: environmentInfo });
    var json = JSON.stringify(doc, null, 2);
    var blob = new Blob([json], { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var stamp = new Date().toISOString().replace(/[:.]/g, '-');
    var link = document.createElement('a');
    link.href = url;
    link.download = 'model-lab-results-' + stamp + '.json';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  function handleClearHistory() {
    if (state === 'generating') return;
    history = [];
    renderHistory();
    dom.resultBody.hidden = true;
    dom.emptyResult.hidden = false;
    dom.resultMeta.textContent = 'No run yet';
  }

  function bindEvents() {
    dom.loadModelBtn.addEventListener('click', handleLoad);
    dom.unloadModelBtn.addEventListener('click', handleUnload);
    dom.resetPromptBtn.addEventListener('click', handleResetPrompt);
    dom.systemPrompt.addEventListener('input', handlePromptInput);
    dom.questionInput.addEventListener('input', handleQuestionInput);
    dom.questionInput.addEventListener('blur', handleQuestionBlur);
    dom.askBtn.addEventListener('click', handleAsk);
    dom.stopBtn.addEventListener('click', handleStop);
    dom.exportBtn.addEventListener('click', handleExport);
    dom.clearHistoryBtn.addEventListener('click', handleClearHistory);
    dom.maxTokensInput.addEventListener('change', function () {
      dom.maxTokensInput.value = String(LOGIC.normalizeMaxTokens(dom.maxTokensInput.value));
    });
    dom.temperatureInput.addEventListener('change', function () {
      dom.temperatureInput.value = String(LOGIC.normalizeTemperature(dom.temperatureInput.value));
    });
    window.addEventListener('pagehide', stopWorker);
  }

  function init() {
    cacheDom();
    if (!dom.labRoot) return;
    if (!NARRATOR || typeof NARRATOR.cleanReply !== 'function' || typeof NARRATOR.clipWords !== 'function' || !LOGIC || !PERSONAS.length) {
      showFatal('One or more scripts failed to load.');
      return;
    }
    selectedModelId = LOGIC.MODELS[0].id;
    selectedPersonaId = PERSONAS[0].id;
    initEnvironment();
    renderModelChoices();
    renderPersonaTabs();
    selectPersona(selectedPersonaId, true);
    bindEvents();
    renderHistory();
    renderControls();
    probeWebGPU();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
