import { pipeline, TextStreamer, InterruptableStoppingCriteria } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2';

let generator = null;
let loadedKey = '';
let activeCriteria = null;
let generating = false;

function errorMessage(err) {
  if (err === undefined || err === null) return 'Unknown error';
  if (typeof err === 'string') return err;
  if (err.message) return String(err.message);
  return String(err);
}

function progressSummary(info) {
  if (!info || typeof info !== 'object') return null;
  if (info.status === 'progress_total' && typeof info.progress === 'number' && isFinite(info.progress)) {
    const pct = Math.max(0, Math.min(100, info.progress));
    return { progress: pct / 100, text: 'Downloading model files \u2014 ' + Math.round(pct) + '%' };
  }
  if (info.status === 'initiate' && info.file) {
    return { progress: null, text: 'Preparing ' + info.file };
  }
  if (info.status === 'download' && info.file) {
    return { progress: null, text: 'Downloading ' + info.file };
  }
  if (info.status === 'progress' && typeof info.progress === 'number' && isFinite(info.progress) && info.file) {
    return { progress: null, text: 'Downloading ' + info.file + ' \u2014 ' + Math.round(info.progress) + '%' };
  }
  if (info.status === 'done' && info.file) {
    return { progress: null, text: 'Loaded ' + info.file };
  }
  if (info.status === 'ready') {
    return { progress: 1, text: 'Model ready' };
  }
  return null;
}

function extractReply(output, fallbackText) {
  try {
    const first = Array.isArray(output) ? output[0] : output;
    const generated = first && first.generated_text;
    if (Array.isArray(generated) && generated.length) {
      const last = generated[generated.length - 1];
      if (last && typeof last.content === 'string') return last.content;
      if (last && Array.isArray(last.content)) {
        const text = last.content
          .map((item) => (item && item.type === 'text' && typeof item.text === 'string' ? item.text : ''))
          .join('');
        if (text) return text;
      }
    }
    if (typeof generated === 'string') return generated;
  } catch (err) {}
  return fallbackText;
}

async function handleLoad(msg) {
  const dtype = msg.dtype || 'q4f16';
  const key = msg.modelId + '|' + dtype;
  if (generator && loadedKey === key) {
    self.postMessage({ type: 'ready', modelId: msg.modelId });
    return;
  }
  try {
    if (generator) {
      try {
        if (typeof generator.dispose === 'function') await generator.dispose();
      } catch (err) {}
      generator = null;
      loadedKey = '';
    }
    const loaded = await pipeline('text-generation', msg.modelId, {
      dtype: dtype,
      device: 'webgpu',
      progress_callback: (info) => {
        const summary = progressSummary(info);
        if (summary) self.postMessage({ type: 'progress', progress: summary.progress, text: summary.text });
      }
    });
    generator = loaded;
    loadedKey = key;
    self.postMessage({ type: 'ready', modelId: msg.modelId });
  } catch (err) {
    generator = null;
    loadedKey = '';
    self.postMessage({ type: 'load-error', message: errorMessage(err) });
  }
}

async function handleGenerate(msg) {
  if (!generator) {
    self.postMessage({ type: 'error', id: msg.id, message: 'Model is not loaded.' });
    return;
  }
  if (generating) {
    self.postMessage({ type: 'error', id: msg.id, message: 'Another generation is already running.' });
    return;
  }
  generating = true;
  const criteria = new InterruptableStoppingCriteria();
  activeCriteria = criteria;
  let streamed = '';
  let tokenCount = 0;

  const streamer = new TextStreamer(generator.tokenizer, {
    skip_prompt: true,
    skip_special_tokens: true,
    callback_function: (text) => {
      if (typeof text !== 'string' || !text) return;
      streamed += text;
      self.postMessage({ type: 'token', id: msg.id, text: text });
    },
    token_callback_function: (tokens) => {
      if (Array.isArray(tokens)) tokenCount += tokens.length;
      else if (tokens !== undefined && tokens !== null) tokenCount += 1;
    }
  });

  try {
    const messages = Array.isArray(msg.messages) ? msg.messages : [];
    const maxNew = typeof msg.max_new_tokens === 'number' && isFinite(msg.max_new_tokens)
      ? Math.max(1, Math.round(msg.max_new_tokens))
      : 50;
    const temperature = typeof msg.temperature === 'number' && isFinite(msg.temperature)
      ? Math.max(0, Math.min(2, msg.temperature))
      : 0.7;
    const options = {
      max_new_tokens: maxNew,
      do_sample: temperature > 0,
      streamer: streamer,
      stopping_criteria: criteria
    };
    if (temperature > 0) {
      options.temperature = temperature;
      options.top_p = 0.95;
    }

    const output = await generator(messages, options);
    const reply = extractReply(output, streamed);
    const usage = { prompt_tokens: null, completion_tokens: tokenCount > 0 ? tokenCount : null };
    self.postMessage({ type: 'done', id: msg.id, text: reply, usage: usage, interrupted: !!criteria.interrupted });
  } catch (err) {
    if (criteria.interrupted) {
      const usage = { prompt_tokens: null, completion_tokens: tokenCount > 0 ? tokenCount : null };
      self.postMessage({ type: 'done', id: msg.id, text: streamed, usage: usage, interrupted: true });
    } else {
      self.postMessage({ type: 'error', id: msg.id, message: errorMessage(err) });
    }
  } finally {
    if (activeCriteria === criteria) activeCriteria = null;
    generating = false;
  }
}

function handleUnload() {
  if (activeCriteria) activeCriteria.interrupt();
  if (generator) {
    try {
      if (typeof generator.dispose === 'function') {
        const maybe = generator.dispose();
        if (maybe && typeof maybe.catch === 'function') maybe.catch(() => {});
      }
    } catch (err) {}
  }
  generator = null;
  loadedKey = '';
}

self.onmessage = (event) => {
  const msg = event && event.data ? event.data : {};
  if (msg.type === 'load') {
    handleLoad(msg);
  } else if (msg.type === 'generate') {
    handleGenerate(msg);
  } else if (msg.type === 'interrupt') {
    if (activeCriteria) activeCriteria.interrupt();
  } else if (msg.type === 'unload') {
    handleUnload();
  }
};
