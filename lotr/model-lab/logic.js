(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.LOTR_MODEL_LAB_LOGIC = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var WEBLLM_VERSION = '0.2.89';
  var WEBLLM_CDN = 'https://cdn.jsdelivr.net/npm/@mlc-ai/web-llm@' + WEBLLM_VERSION + '/+esm';
  var TRANSFORMERS_VERSION = '4.3.2';
  var TRANSFORMERS_CDN = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@' + TRANSFORMERS_VERSION;
  var LAB_CONTEXT_WINDOW = 1024;
  var MAX_TOKENS_DEFAULT = 50;
  var MAX_TOKENS_MIN = 10;
  var MAX_TOKENS_MAX = 100;
  var TEMPERATURE_DEFAULT = 0.7;
  var QUESTION_MIN = 2;
  var QUESTION_MAX = 200;
  var SYSTEM_MAX = 1200;
  var REPLY_MAX_WORDS = 20;

  var MODELS = [
    {
      id: 'gemma-3-1b',
      runtime: 'webllm',
      engineId: 'gemma3-1b-it-q4f16_1-MLC',
      label: 'Gemma 3 1B',
      shortLabel: 'Gemma 3 1B',
      quant: 'q4f16',
      catalogVramMB: 711.07,
      contextWindow: LAB_CONTEXT_WINDOW,
      disableThinking: false,
      note: 'Closest ready-to-run WebGPU build. This is WebLLM\'s q4f16 Gemma 3 1B, not the exact QAT GGUF checkpoint.'
    },
    {
      id: 'gemma-3-270m',
      runtime: 'transformers',
      engineId: 'onnx-community/gemma-3-270m-it-ONNX',
      dtype: 'q4f16',
      label: 'Gemma 3 270M',
      shortLabel: 'Gemma 3 270M',
      quant: 'q4f16 ONNX',
      weightSizeMB: 273,
      contextWindow: LAB_CONTEXT_WINDOW,
      disableThinking: false,
      requiresF16: true,
      note: 'Tiny Gemma 3 via Transformers.js because WebLLM has no prebuilt 270M build. Requires shader-f16. Only ~273 MB of weights; expect less consistent voice and more misses than 1B.'
    },
    {
      id: 'qwen3-0.6b',
      runtime: 'webllm',
      engineId: 'Qwen3-0.6B-q4f16_1-MLC',
      label: 'Qwen3 0.6B',
      shortLabel: 'Qwen3 0.6B',
      quant: 'q4f16',
      catalogVramMB: 1403.34,
      contextWindow: LAB_CONTEXT_WINDOW,
      disableThinking: true,
      note: 'Lighter fallback. Thinking mode is disabled for every request in this lab.'
    },
    {
      id: 'smollm2-360m',
      runtime: 'webllm',
      engineId: 'SmolLM2-360M-Instruct-q4f16_1-MLC',
      label: 'SmolLM2 360M',
      shortLabel: 'SmolLM2 360M',
      quant: 'q4f16',
      catalogVramMB: 376.06,
      contextWindow: LAB_CONTEXT_WINDOW,
      disableThinking: false,
      requiresF16: true,
      note: 'Ultra-light last-resort test. Requires shader-f16 and is expected to have weaker voice consistency, more echoing, and occasional broken lines.'
    }
  ];

  function isObj(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function isStr(v) { return typeof v === 'string'; }

  function roundTo(value, decimals) {
    if (!isNum(value)) return null;
    var factor = Math.pow(10, decimals || 0);
    return Math.round(value * factor) / factor;
  }

  function clampInt(value, min, max, fallback) {
    var n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
    if (!isNum(n)) return fallback;
    n = Math.round(n);
    if (n < min) return min;
    if (n > max) return max;
    return n;
  }

  function normalizeMaxTokens(value) {
    return clampInt(value, MAX_TOKENS_MIN, MAX_TOKENS_MAX, MAX_TOKENS_DEFAULT);
  }

  function normalizeTemperature(value) {
    var n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
    if (!isNum(n)) return TEMPERATURE_DEFAULT;
    if (n < 0) return 0;
    if (n > 1) return 1;
    return roundTo(n, 2);
  }

  function findModelDef(models, id) {
    var list = Array.isArray(models) ? models : MODELS;
    for (var i = 0; i < list.length; i++) {
      if (list[i] && (list[i].id === id || list[i].engineId === id)) return list[i];
    }
    return null;
  }

  function findPersona(personas, id) {
    var list = Array.isArray(personas) ? personas : [];
    for (var i = 0; i < list.length; i++) {
      if (list[i] && list[i].id === id) return list[i];
    }
    return null;
  }

  function buildSystemPrompt(persona) {
    if (!persona) return '';
    var examples = Array.isArray(persona.examples) ? persona.examples : [];
    var lines = [String(persona.base || '').trim(), 'Example replies:'];
    for (var i = 0; i < examples.length; i++) {
      var example = String(examples[i] === undefined || examples[i] === null ? '' : examples[i]).replace(/\s+/g, ' ').trim();
      if (example) lines.push('- ' + example);
    }
    return lines.join('\n').trim();
  }

  function normalizeQuestion(raw) {
    var value = String(raw === undefined || raw === null ? '' : raw).replace(/\s+/g, ' ').trim();
    if (value.length < QUESTION_MIN) {
      return { ok: false, value: '', error: 'Ask a real question, traveller.' };
    }
    if (value.length > QUESTION_MAX) value = value.slice(0, QUESTION_MAX).trim();
    return { ok: true, value: value, error: '' };
  }

  function normalizeSystemPrompt(raw) {
    var value = String(raw === undefined || raw === null ? '' : raw).replace(/\r\n/g, '\n').trim();
    if (!value) return { ok: false, value: '', error: 'Add a system prompt.' };
    if (value.length > SYSTEM_MAX) value = value.slice(0, SYSTEM_MAX).trim();
    return { ok: true, value: value, error: '' };
  }

  function buildMessages(systemPrompt, question) {
    var messages = [];
    var system = String(systemPrompt === undefined || systemPrompt === null ? '' : systemPrompt).trim();
    var user = String(question === undefined || question === null ? '' : question).replace(/\s+/g, ' ').trim();
    if (system) messages.push({ role: 'system', content: system });
    if (user) messages.push({ role: 'user', content: user });
    return messages;
  }

  function buildRequest(model, systemPrompt, question, options) {
    options = options || {};
    var messages = buildMessages(systemPrompt, question);
    var request = {
      messages: messages,
      max_tokens: normalizeMaxTokens(options.maxTokens),
      temperature: normalizeTemperature(options.temperature),
      stream: true,
      stream_options: { include_usage: true }
    };
    if (model && model.disableThinking) request.extra_body = { enable_thinking: false };
    return request;
  }

  function isThinkingDisabled(request) {
    return !!(request && request.extra_body && request.extra_body.enable_thinking === false);
  }

  function buildLabModelCatalog(prebuiltAppConfig, models) {
    var sourceList = prebuiltAppConfig && Array.isArray(prebuiltAppConfig.model_list)
      ? prebuiltAppConfig.model_list
      : [];
    var defs = Array.isArray(models) ? models : MODELS;
    var records = [];
    var missing = [];
    for (var i = 0; i < defs.length; i++) {
      var def = defs[i];
      if (def.runtime && def.runtime !== 'webllm') continue;
      var found = null;
      for (var j = 0; j < sourceList.length; j++) {
        if (sourceList[j] && sourceList[j].model_id === def.engineId) {
          found = sourceList[j];
          break;
        }
      }
      if (!found) {
        missing.push(def.engineId);
        continue;
      }
      var overrides = Object.assign({}, found.overrides || {}, {
        context_window_size: LAB_CONTEXT_WINDOW
      });
      records.push(Object.assign({}, found, { overrides: overrides }));
    }
    return {
      appConfig: {
        cacheBackend: (prebuiltAppConfig && prebuiltAppConfig.cacheBackend) || 'cache',
        model_list: records
      },
      missing: missing
    };
  }

  function hasThinkTags(text) {
    return isStr(text) && /<\/?think\b/i.test(text);
  }

  function hasThinkingContent(text) {
    if (!isStr(text)) return false;
    var complete = /<think\b[^>]*>([\s\S]*?)<\/think>/gi;
    var match;
    while ((match = complete.exec(text)) !== null) {
      if (match[1].trim()) return true;
    }
    var withoutComplete = text.replace(/<think\b[^>]*>[\s\S]*?<\/think>/gi, ' ');
    var open = /<think\b[^>]*>([\s\S]*)$/i.exec(withoutComplete);
    return !!(open && open[1].trim());
  }

  function stripThinkTags(text) {
    if (!isStr(text)) return '';
    var out = text.replace(/<think>[\s\S]*?<\/think>/gi, ' ');
    out = out.replace(/<think>[\s\S]*$/i, ' ');
    out = out.replace(/<\/?think\b[^>]*>/gi, ' ');
    return out.replace(/[ \t]+\n/g, '\n').replace(/\n{2,}/g, '\n').trim();
  }

  function computeMetrics(input) {
    input = input || {};
    var startedAt = isNum(input.startedAt) ? input.startedAt : null;
    var firstTokenAt = isNum(input.firstTokenAt) ? input.firstTokenAt : null;
    var endedAt = isNum(input.endedAt) ? input.endedAt : null;
    var usage = isObj(input.usage) ? input.usage : null;
    var completionTokens = usage && isNum(usage.completion_tokens) ? usage.completion_tokens : null;
    var promptTokens = usage && isNum(usage.prompt_tokens) ? usage.prompt_tokens : null;
    var totalMs = startedAt !== null && endedAt !== null && endedAt >= startedAt ? endedAt - startedAt : null;
    var firstTokenMs = startedAt !== null && firstTokenAt !== null && firstTokenAt >= startedAt ? firstTokenAt - startedAt : null;
    var generationMs = firstTokenAt !== null && endedAt !== null && endedAt > firstTokenAt
      ? endedAt - firstTokenAt
      : totalMs;
    var tokensPerSecond = completionTokens !== null && completionTokens > 0 && generationMs !== null && generationMs > 0
      ? roundTo((completionTokens / generationMs) * 1000, 1)
      : null;
    return {
      firstTokenMs: roundTo(firstTokenMs, 0),
      totalMs: roundTo(totalMs, 0),
      completionTokens: completionTokens,
      promptTokens: promptTokens,
      tokensPerSecond: tokensPerSecond
    };
  }

  function buildExportDocument(results, meta) {
    meta = meta || {};
    var now = meta.now !== undefined ? meta.now : Date.now();
    var date = new Date(now);
    return {
      exportedAt: date.toISOString(),
      lab: 'model-lab',
      runtime: 'web-llm@' + WEBLLM_VERSION + ' + transformers.js@' + TRANSFORMERS_VERSION,
      environment: isObj(meta.environment) ? meta.environment : {},
      results: Array.isArray(results) ? results.slice() : []
    };
  }

  return {
    WEBLLM_VERSION: WEBLLM_VERSION,
    WEBLLM_CDN: WEBLLM_CDN,
    TRANSFORMERS_VERSION: TRANSFORMERS_VERSION,
    TRANSFORMERS_CDN: TRANSFORMERS_CDN,
    LAB_CONTEXT_WINDOW: LAB_CONTEXT_WINDOW,
    MAX_TOKENS_DEFAULT: MAX_TOKENS_DEFAULT,
    MAX_TOKENS_MIN: MAX_TOKENS_MIN,
    MAX_TOKENS_MAX: MAX_TOKENS_MAX,
    TEMPERATURE_DEFAULT: TEMPERATURE_DEFAULT,
    QUESTION_MIN: QUESTION_MIN,
    QUESTION_MAX: QUESTION_MAX,
    SYSTEM_MAX: SYSTEM_MAX,
    REPLY_MAX_WORDS: REPLY_MAX_WORDS,
    MODELS: MODELS,
    normalizeMaxTokens: normalizeMaxTokens,
    normalizeTemperature: normalizeTemperature,
    findModelDef: findModelDef,
    findPersona: findPersona,
    buildSystemPrompt: buildSystemPrompt,
    normalizeQuestion: normalizeQuestion,
    normalizeSystemPrompt: normalizeSystemPrompt,
    buildMessages: buildMessages,
    buildRequest: buildRequest,
    isThinkingDisabled: isThinkingDisabled,
    buildLabModelCatalog: buildLabModelCatalog,
    hasThinkTags: hasThinkTags,
    hasThinkingContent: hasThinkingContent,
    stripThinkTags: stripThinkTags,
    computeMetrics: computeMetrics,
    buildExportDocument: buildExportDocument
  };
});
