'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const LOGIC = require(path.join(__dirname, '..', 'logic.js'));
const PERSONAS = require(path.join(__dirname, '..', 'personas.js'));

function samplePrebuilt() {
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
        model: 'https://example.test/qwen',
        model_id: 'Qwen3-0.6B-q4f16_1-MLC',
        model_lib: 'https://example.test/qwen.wasm',
        vram_required_MB: 1403.34,
        low_resource_required: true,
        overrides: { context_window_size: 4096 }
      },
      {
        model: 'https://example.test/smollm',
        model_id: 'SmolLM2-360M-Instruct-q4f16_1-MLC',
        model_lib: 'https://example.test/smollm.wasm',
        vram_required_MB: 376.06,
        low_resource_required: true,
        required_features: ['shader-f16'],
        overrides: { context_window_size: 4096 }
      }
    ]
  };
}

test('model catalog is pinned and derives 1024-context records while preserving other overrides', () => {
  assert.equal(LOGIC.WEBLLM_VERSION, '0.2.89');
  assert.equal(LOGIC.TRANSFORMERS_VERSION, '4.3.2');
  assert.match(LOGIC.WEBLLM_CDN, /@mlc-ai\/web-llm@0\.2\.89/);
  assert.equal(LOGIC.TRANSFORMERS_CDN, 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2');
  assert.deepEqual(LOGIC.MODELS.map((m) => m.engineId), [
    'gemma3-1b-it-q4f16_1-MLC',
    'onnx-community/gemma-3-270m-it-ONNX',
    'Qwen3-0.6B-q4f16_1-MLC',
    'SmolLM2-360M-Instruct-q4f16_1-MLC'
  ]);

  const gemma270 = LOGIC.findModelDef(LOGIC.MODELS, 'gemma-3-270m');
  assert.equal(gemma270.runtime, 'transformers');
  assert.equal(gemma270.dtype, 'q4f16');
  assert.equal(gemma270.weightSizeMB, 273);
  assert.equal(gemma270.disableThinking, false);
  assert.equal(gemma270.requiresF16, true);

  const built = LOGIC.buildLabModelCatalog(samplePrebuilt());
  assert.deepEqual(built.missing, []);
  assert.equal(built.appConfig.cacheBackend, 'cache');
  assert.equal(built.appConfig.model_list.length, 3);
  assert.equal(built.appConfig.model_list.some((m) => m.model_id === gemma270.engineId), false);

  const gemma = built.appConfig.model_list[0];
  assert.equal(gemma.model_id, 'gemma3-1b-it-q4f16_1-MLC');
  assert.equal(gemma.overrides.context_window_size, 1024);
  assert.equal(gemma.overrides.sliding_window_size, -1);
  assert.equal(gemma.vram_required_MB, 711.07);
  assert.equal(gemma.model_lib, 'https://example.test/gemma.wasm');

  const qwen = built.appConfig.model_list[1];
  assert.equal(qwen.overrides.context_window_size, LOGIC.LAB_CONTEXT_WINDOW);

  const smol = built.appConfig.model_list[2];
  assert.equal(smol.model_id, 'SmolLM2-360M-Instruct-q4f16_1-MLC');
  assert.equal(smol.overrides.context_window_size, LOGIC.LAB_CONTEXT_WINDOW);
  assert.deepEqual(smol.required_features, ['shader-f16']);
  assert.equal(smol.vram_required_MB, 376.06);
  const smolDef = LOGIC.findModelDef(LOGIC.MODELS, 'smollm2-360m');
  assert.equal(smolDef.requiresF16, true);
  assert.equal(smolDef.disableThinking, false);

  const missing = LOGIC.buildLabModelCatalog({ model_list: [] });
  assert.deepEqual(missing.missing, [
    'gemma3-1b-it-q4f16_1-MLC',
    'Qwen3-0.6B-q4f16_1-MLC',
    'SmolLM2-360M-Instruct-q4f16_1-MLC'
  ]);
  assert.equal(missing.appConfig.model_list.length, 0);
});

test('worker and page use the same pinned WebLLM CDN module', () => {
  const cdnUrl = 'https://cdn.jsdelivr.net/npm/@mlc-ai/web-llm@0.2.89/+esm';
  assert.equal(LOGIC.WEBLLM_CDN, cdnUrl);
  const workerSource = fs.readFileSync(path.join(__dirname, '..', 'worker.js'), 'utf8');
  assert.ok(workerSource.includes(cdnUrl));
  assert.match(workerSource, /WebWorkerMLCEngineHandler/);
  const transformersSource = fs.readFileSync(path.join(__dirname, '..', 'transformers-worker.js'), 'utf8');
  assert.ok(transformersSource.includes(LOGIC.TRANSFORMERS_CDN));
  assert.match(transformersSource, /pipeline/);
  assert.match(transformersSource, /TextStreamer/);
  assert.match(transformersSource, /InterruptableStoppingCriteria/);
  assert.match(transformersSource, /device: 'webgpu'/);
  assert.match(transformersSource, /dtype: dtype/);
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  for (const id of ['labRoot', 'modelChoices', 'loadModelBtn', 'askBtn', 'stopBtn', 'historyList']) {
    assert.ok(html.includes('id="' + id + '"'), 'index.html is missing #' + id);
  }
});

test('each persona has three short example lines and a complete default system prompt', () => {
  assert.equal(PERSONAS.personas.length, 4);
  for (const persona of PERSONAS.personas) {
    assert.equal(persona.examples.length, 3, persona.id + ' must have 3 examples');
    assert.ok(persona.base.length > 40);
    assert.ok(Array.isArray(persona.questions) && persona.questions.length >= 2);
    for (const example of persona.examples) {
      const words = example.replace(/[.,!?;:]/g, '').split(/\s+/).filter(Boolean);
      assert.ok(words.length <= 20, persona.id + ' example is too long: ' + example);
    }
    const prompt = LOGIC.buildSystemPrompt(persona);
    assert.match(prompt, /Example replies:/);
    assert.equal((prompt.match(/^- /gm) || []).length, 3);
    for (const example of persona.examples) assert.ok(prompt.includes(example));
    assert.match(prompt, /Never mention being an AI/);
  }
  assert.equal(LOGIC.buildSystemPrompt(null), '');
  assert.equal(LOGIC.findPersona(PERSONAS.personas, 'gollum').shortName, 'Gollum');
  assert.equal(LOGIC.findPersona(PERSONAS.personas, 'nobody'), null);
});

test('request builder sets defaults, role messages, and Qwen thinking-off only', () => {
  const prompt = 'System rules.\nExample replies:\n- One.\n- Two.';
  const gemma = LOGIC.findModelDef(LOGIC.MODELS, 'gemma-3-1b');
  const gemma270 = LOGIC.findModelDef(LOGIC.MODELS, 'gemma-3-270m');
  const qwen = LOGIC.findModelDef(LOGIC.MODELS, 'qwen3-0.6b');
  const smol = LOGIC.findModelDef(LOGIC.MODELS, 'smollm2-360m');

  const base = LOGIC.buildRequest(gemma, prompt, '  What  should I do?  ', {});
  assert.deepEqual(base.messages, [
    { role: 'system', content: prompt },
    { role: 'user', content: 'What should I do?' }
  ]);
  assert.equal(base.max_tokens, 50);
  assert.equal(base.temperature, 0.7);
  assert.equal(base.stream, true);
  assert.deepEqual(base.stream_options, { include_usage: true });
  assert.equal(Object.prototype.hasOwnProperty.call(base, 'extra_body'), false);
  assert.equal(LOGIC.isThinkingDisabled(base), false);

  const qwenReq = LOGIC.buildRequest(qwen, prompt, 'Question?', { maxTokens: '40', temperature: '0.3' });
  assert.deepEqual(qwenReq.extra_body, { enable_thinking: false });
  assert.equal(Object.prototype.hasOwnProperty.call(qwenReq, 'enable_thinking'), false);
  assert.equal(LOGIC.isThinkingDisabled(qwenReq), true);
  assert.equal(qwenReq.max_tokens, 40);
  assert.equal(qwenReq.temperature, 0.3);

  const smolReq = LOGIC.buildRequest(smol, prompt, 'Question?', {});
  assert.equal(smolReq.max_tokens, 50);
  assert.equal(Object.prototype.hasOwnProperty.call(smolReq, 'extra_body'), false);
  assert.equal(LOGIC.isThinkingDisabled(smolReq), false);

  const gemma270Req = LOGIC.buildRequest(gemma270, prompt, 'Question?', { maxTokens: '30', temperature: '0.2' });
  assert.equal(gemma270Req.max_tokens, 30);
  assert.equal(gemma270Req.temperature, 0.2);
  assert.equal(Object.prototype.hasOwnProperty.call(gemma270Req, 'extra_body'), false);
  assert.equal(LOGIC.isThinkingDisabled(gemma270Req), false);

  assert.equal(LOGIC.normalizeMaxTokens('5'), 10);
  assert.equal(LOGIC.normalizeMaxTokens('500'), 100);
  assert.equal(LOGIC.normalizeMaxTokens('abc'), 50);
  assert.equal(LOGIC.normalizeTemperature('-2'), 0);
  assert.equal(LOGIC.normalizeTemperature('5'), 1);
  assert.equal(LOGIC.normalizeTemperature('abc'), 0.7);

  assert.deepEqual(LOGIC.buildMessages('', ''), []);
});

test('prompt and question validation matches app limits', () => {
  assert.equal(LOGIC.normalizeQuestion('a').ok, false);
  assert.equal(LOGIC.normalizeQuestion('   ').ok, false);
  assert.equal(LOGIC.normalizeQuestion('  Is it wise?  ').value, 'Is it wise?');
  assert.equal(LOGIC.normalizeQuestion('x'.repeat(250)).value.length, 200);

  assert.equal(LOGIC.normalizeSystemPrompt('   ').ok, false);
  const trimmed = LOGIC.normalizeSystemPrompt('  Line one\r\nLine two  ');
  assert.equal(trimmed.ok, true);
  assert.equal(trimmed.value, 'Line one\nLine two');
  assert.ok(LOGIC.normalizeSystemPrompt('x'.repeat(2000)).value.length <= 1200);
});

test('think-tag helpers detect and strip only derived text', () => {
  const raw = '<think>secret reasoning</think>\nYesss, precious.';
  assert.equal(LOGIC.hasThinkTags(raw), true);
  assert.equal(LOGIC.hasThinkingContent(raw), true);
  assert.equal(LOGIC.stripThinkTags(raw), 'Yesss, precious.');
  const rawBefore = raw;
  LOGIC.stripThinkTags(raw);
  assert.equal(raw, rawBefore, 'stripping must not mutate the raw string');

  assert.equal(LOGIC.stripThinkTags('A <think>cut off before the end'), 'A');
  assert.equal(LOGIC.hasThinkingContent('A <think>cut off before the end'), true);
  assert.equal(LOGIC.stripThinkTags('<think>only thinking</think>'), '');
  assert.equal(LOGIC.stripThinkTags('<think>\n\n</think>\n\nYesss, precious.'), 'Yesss, precious.');
  assert.equal(LOGIC.hasThinkTags('<think>\n\n</think>\n\nYesss, precious.'), true);
  assert.equal(LOGIC.hasThinkingContent('<think>\n\n</think>\n\nYesss, precious.'), false);
  assert.equal(LOGIC.hasThinkTags('A normal reply.'), false);
  assert.equal(LOGIC.hasThinkingContent('A normal reply.'), false);
  assert.equal(LOGIC.stripThinkTags('A normal reply.'), 'A normal reply.');
  assert.equal(LOGIC.stripThinkTags(null), '');
  assert.equal(LOGIC.hasThinkingContent(null), false);
});

test('metrics handle normal timing, missing usage, and zero elapsed time', () => {
  const normal = LOGIC.computeMetrics({
    startedAt: 1000,
    firstTokenAt: 1250,
    endedAt: 2250,
    usage: { prompt_tokens: 120, completion_tokens: 20 }
  });
  assert.deepEqual(normal, {
    firstTokenMs: 250,
    totalMs: 1250,
    completionTokens: 20,
    promptTokens: 120,
    tokensPerSecond: 20
  });

  const noUsage = LOGIC.computeMetrics({ startedAt: 100, firstTokenAt: 150, endedAt: 400 });
  assert.equal(noUsage.completionTokens, null);
  assert.equal(noUsage.promptTokens, null);
  assert.equal(noUsage.tokensPerSecond, null);
  assert.equal(noUsage.firstTokenMs, 50);
  assert.equal(noUsage.totalMs, 300);

  const zero = LOGIC.computeMetrics({ startedAt: 5, firstTokenAt: 5, endedAt: 5, usage: { completion_tokens: 3 } });
  assert.equal(zero.firstTokenMs, 0);
  assert.equal(zero.totalMs, 0);
  assert.equal(zero.tokensPerSecond, null);

  const empty = LOGIC.computeMetrics({});
  assert.deepEqual(empty, {
    firstTokenMs: null,
    totalMs: null,
    completionTokens: null,
    promptTokens: null,
    tokensPerSecond: null
  });
});

test('export document has stable shape and copies results', () => {
  const results = [{ id: 1, raw: 'Hello', modelId: 'gemma3-1b-it-q4f16_1-MLC' }];
  const doc = LOGIC.buildExportDocument(results, {
    now: Date.UTC(2026, 11, 20, 12, 0, 0),
    environment: { userAgent: 'test-agent', webgpu: true }
  });
  assert.equal(doc.lab, 'model-lab');
  assert.equal(doc.runtime, 'web-llm@0.2.89 + transformers.js@4.3.2');
  assert.equal(doc.exportedAt, '2026-12-20T12:00:00.000Z');
  assert.deepEqual(doc.environment, { userAgent: 'test-agent', webgpu: true });
  assert.equal(doc.results.length, 1);
  assert.notEqual(doc.results, results);
  assert.deepEqual(LOGIC.buildExportDocument([], {}).results, []);
});
