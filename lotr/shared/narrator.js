(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.LOTR_NARRATOR = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var root = typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : null);

  function isObj(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function isStr(v) { return typeof v === 'string'; }
  function errorMessage(err) { return err && err.message ? String(err.message) : String(err); }

  function normalizeSpace(text) {
    return isStr(text) ? text.replace(/\s+/g, ' ').trim() : '';
  }

  function countWords(text) {
    var t = normalizeSpace(text);
    return t ? t.split(' ').length : 0;
  }

  function cleanLine(line) {
    var s = String(line === undefined || line === null ? '' : line).replace(/\s+/g, ' ').trim();
    s = s.replace(/\*+|`+|_{2,}/g, '');
    s = s.replace(/^["'\u2018\u2019\u201c\u201d]+/, '').replace(/["'\u2018\u2019\u201c\u201d]+$/, '');
    return s.replace(/\s+/g, ' ').trim();
  }

  function cleanReply(text) {
    if (!isStr(text)) return '';
    var lines = text.replace(/\r/g, '').split('\n');
    var out = [];
    for (var i = 0; i < lines.length; i++) {
      var s = cleanLine(lines[i]);
      if (s) out.push(s);
    }
    return out.join('\n');
  }

  function clipWords(text, maxWords) {
    var raw = isStr(text) ? text.replace(/\r/g, '').trim() : '';
    if (!raw) return '';
    if (!isNum(maxWords) || maxWords <= 0) return raw;
    var limit = Math.floor(maxWords);
    var lines = raw.split('\n');
    var out = [];
    var remaining = limit;
    for (var i = 0; i < lines.length; i++) {
      var t = normalizeSpace(lines[i]);
      if (!t) continue;
      if (remaining <= 0) break;
      var words = t.split(' ');
      if (words.length <= remaining) {
        out.push(t);
        remaining -= words.length;
      } else {
        var kept = words.slice(0, remaining).join(' ').replace(/[.,;:!?]+$/, '');
        out.push(kept + '\u2026');
        remaining = 0;
        break;
      }
    }
    return out.join('\n');
  }

  function mapAvailability(value) {
    var v = value;
    if (isObj(v)) v = v.available || v.availability || v.status;
    if (typeof v !== 'string') return 'unavailable';
    v = v.toLowerCase();
    if (v === 'available' || v === 'readily') return 'available';
    if (v === 'downloadable' || v === 'after-download') return 'downloadable';
    if (v === 'downloading') return 'downloading';
    if (v === 'unavailable' || v === 'no') return 'unavailable';
    return 'unavailable';
  }

  function buildPromptText(req) {
    req = req || {};
    var maxWords = isNum(req.maxWords) && req.maxWords > 0 ? Math.floor(req.maxWords) : 20;
    var lines = [];
    if (isStr(req.system) && req.system.trim()) {
      lines.push(req.system.trim());
      lines.push('');
    }
    if (isStr(req.user) && req.user.trim()) {
      lines.push(req.user.trim());
      lines.push('');
    }
    lines.push('Reply with at most ' + maxWords + ' words. Plain text only, one line. Stay in character.');
    return lines.join('\n');
  }

  function normalizeKeys(keys) {
    var list = [];
    var input = Array.isArray(keys) ? keys : (isStr(keys) ? [keys] : []);
    for (var i = 0; i < input.length; i++) {
      if (!isStr(input[i])) continue;
      var key = input[i].trim();
      if (!key || list.indexOf(key) !== -1) continue;
      list.push(key);
    }
    return list;
  }

  function createProgressReporter(onProgress) {
    var callback = typeof onProgress === 'function' ? onProgress : null;
    var lastPercent = null;
    return function (percent) {
      var value;
      if (percent === null || typeof percent !== 'number' || !isFinite(percent)) {
        value = lastPercent;
      } else {
        value = Math.round(Math.max(0, Math.min(100, percent)));
        if (lastPercent !== null && value < lastPercent) value = lastPercent;
        lastPercent = value;
      }
      if (!callback) return;
      try { callback({ percent: value }); } catch (err) { /* ignore progress consumer errors */ }
    };
  }

  function createNarrator(options) {
    options = options || {};
    var timeoutMs = isNum(options.timeoutMs) && options.timeoutMs > 0 ? options.timeoutMs : 9000;
    var idleTimeoutMs = isNum(options.idleTimeoutMs) && options.idleTimeoutMs > 0 ? options.idleTimeoutMs : 6000;
    var sessions = {};
    var destroyed = false;

    function destroySession(session) {
      if (!session) return;
      try {
        if (typeof session.destroy === 'function') session.destroy();
      } catch (err) { /* ignore destroy errors */ }
    }

    function dropSession(key, session) {
      if (session) destroySession(session);
      if (key && Object.prototype.hasOwnProperty.call(sessions, key) && sessions[key] === session) {
        delete sessions[key];
      }
    }

    function destroySessions() {
      var keys = Object.keys(sessions);
      for (var i = 0; i < keys.length; i++) {
        dropSession(keys[i], sessions[keys[i]]);
      }
      sessions = {};
    }

    function resolveAdapter() {
      if (options.languageModel) {
        return { api: options.languageModel };
      }
      if (root && typeof root.LanguageModel !== 'undefined' && root.LanguageModel) {
        return { api: root.LanguageModel };
      }
      if (root && root.ai && root.ai.languageModel) {
        return { api: root.ai.languageModel };
      }
      return null;
    }

    async function probeAvailability(adapter) {
      if (!adapter) return { status: 'unsupported', detail: 'Prompt API not available' };
      var api = adapter.api;
      var fn = api.availability || api.capabilities;
      if (typeof fn !== 'function') return { status: 'unsupported', detail: 'Prompt API availability unavailable' };
      try {
        var raw = await Promise.resolve(fn.call(api));
        return {
          status: mapAvailability(raw),
          detail: isObj(raw) ? (raw.available || raw.availability || '') : String(raw || '')
        };
      } catch (err) {
        return { status: 'unavailable', detail: errorMessage(err) };
      }
    }

    function availabilityError(probe) {
      var status = probe.status === 'unsupported' ? 'unsupported' : 'unavailable';
      return {
        ok: false,
        reason: status,
        status: probe.status,
        detail: probe.detail || '',
        error: probe.detail || (status === 'unsupported' ? 'Prompt API not available' : 'Gemini Nano is not available')
      };
    }

    async function warm(personaKeys, onProgress) {
      var keys = normalizeKeys(personaKeys);
      destroySessions();
      var report = createProgressReporter(onProgress);
      if (destroyed) {
        return { ok: false, reason: 'aborted', status: 'unavailable', detail: '', error: 'Narrator destroyed' };
      }

      var adapter = resolveAdapter();
      if (!adapter) {
        return availabilityError({ status: 'unsupported', detail: 'Prompt API not available' });
      }
      var probe = await probeAvailability(adapter);
      if (probe.status !== 'available' && probe.status !== 'downloadable' && probe.status !== 'downloading') {
        return availabilityError(probe);
      }
      if (destroyed) {
        return { ok: false, reason: 'aborted', status: 'unavailable', detail: '', error: 'Narrator destroyed' };
      }

      var count = keys.length;
      if (!count) {
        report(100);
        return { ok: true, status: 'available' };
      }

      var created = {};
      var createdList = [];
      try {
        for (var i = 0; i < count; i++) {
          var key = keys[i];
          var index = i;
          var monitor = (function (idx) {
            return function (m) {
              if (!m || typeof m.addEventListener !== 'function') return;
              try {
                m.addEventListener('downloadprogress', function (event) {
                  var loaded = Number(event && event.loaded);
                  var total = Number(event && event.total);
                  if (!isFinite(loaded)) loaded = 0;
                  if (!isFinite(total)) total = 0;
                  if (total > 0) {
                    var part = Math.max(0, Math.min(1, loaded / total));
                    report(((idx + part) / count) * 100);
                  } else {
                    report(null);
                  }
                });
              } catch (err) { /* ignore monitor errors */ }
            };
          })(index);
          var session = await Promise.resolve(adapter.api.create({ monitor: monitor }));
          if (!session) throw new Error('Gemini Nano did not return a session');
          created[key] = session;
          createdList.push(session);
          report(((index + 1) / count) * 100);
        }
        sessions = created;
        report(100);
        return { ok: true, status: 'available' };
      } catch (err) {
        for (var j = 0; j < createdList.length; j++) destroySession(createdList[j]);
        return {
          ok: false,
          reason: 'failed',
          status: probe.status,
          detail: probe.detail || '',
          error: errorMessage(err)
        };
      }
    }

    async function runPrompt(session, req, maxWords, onChunk) {
      var promptText = buildPromptText({ system: req.system, user: req.user, maxWords: maxWords });
      var callTimeout = isNum(req.timeoutMs) && req.timeoutMs > 0 ? req.timeoutMs : timeoutMs;
      var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      var totalTimer = null;
      var idleTimer = null;
      var rejectTimeout = null;

      function abortWork() {
        if (controller) { try { controller.abort(); } catch (err) { /* ignore */ } }
      }

      function clearTimers() {
        if (totalTimer) { clearTimeout(totalTimer); totalTimer = null; }
        if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
      }

      var timeoutPromise = new Promise(function (_, reject) { rejectTimeout = reject; });
      totalTimer = setTimeout(function () {
        abortWork();
        rejectTimeout(Object.assign(new Error('Gemini Nano timed out after ' + Math.round(callTimeout / 1000) + 's'), { code: 'timeout' }));
      }, callTimeout);

      function resetIdle() {
        if (idleTimer) clearTimeout(idleTimer);
        idleTimer = setTimeout(function () {
          abortWork();
          rejectTimeout(Object.assign(new Error('Gemini Nano stalled without output'), { code: 'timeout' }));
        }, idleTimeoutMs);
      }

      try {
        var promptOpts = {};
        if (controller) promptOpts.signal = controller.signal;
        var rawText = '';
        var canStream = typeof session.promptStreaming === 'function' && typeof onChunk === 'function';

        if (canStream) {
          resetIdle();
          var stream = session.promptStreaming(promptText, promptOpts);
          if (stream && typeof stream.then === 'function') {
            stream = await Promise.race([Promise.resolve(stream), timeoutPromise]);
          }
          if (stream && typeof stream.getReader === 'function') {
            var reader = stream.getReader();
            var decoder = typeof TextDecoder !== 'undefined' ? new TextDecoder() : null;
            var full = '';
            while (true) {
              var step = await Promise.race([reader.read(), timeoutPromise]);
              if (!step || step.done) break;
              resetIdle();
              var value = typeof step.value === 'string' ? step.value : (decoder ? decoder.decode(step.value, { stream: true }) : String(step.value));
              full = value.indexOf(full) === 0 ? value : full + value;
              try { onChunk(full); } catch (err) { /* ignore chunk consumer errors */ }
            }
            rawText = full;
          } else if (stream && typeof stream[Symbol.asyncIterator] === 'function') {
            var iterator = stream[Symbol.asyncIterator]();
            var acc = '';
            while (true) {
              var next = await Promise.race([iterator.next(), timeoutPromise]);
              if (!next || next.done) break;
              resetIdle();
              var piece = typeof next.value === 'string' ? next.value : String(next.value);
              acc = piece.indexOf(acc) === 0 ? piece : acc + piece;
              try { onChunk(acc); } catch (err) { /* ignore chunk consumer errors */ }
            }
            rawText = acc;
          } else if (typeof stream === 'string') {
            rawText = stream;
          } else if (stream && typeof stream.text === 'string') {
            rawText = stream.text;
          } else {
            canStream = false;
          }
        }

        if (!canStream) {
          resetIdle();
          var promptPromise = Promise.resolve().then(function () { return session.prompt(promptText, promptOpts); });
          var text = await Promise.race([promptPromise, timeoutPromise]);
          rawText = typeof text === 'string' ? text : String(text);
        }
        return { ok: true, text: rawText };
      } catch (err) {
        var code = err && err.code === 'timeout' ? 'timeout' : (err && err.code === 'aborted' ? 'aborted' : 'generation');
        return { ok: false, reason: code, error: errorMessage(err) };
      } finally {
        clearTimers();
      }
    }

    async function say(req, onChunk) {
      req = req || {};
      var key = isStr(req.persona) ? req.persona.trim() : (isStr(req.key) ? req.key.trim() : '');
      if (!key) return { ok: false, text: '', reason: 'not-ready', error: 'No persona key was given' };
      if (!Object.prototype.hasOwnProperty.call(sessions, key)) {
        return { ok: false, text: '', reason: 'not-ready', error: 'Gemini Nano session is not ready' };
      }
      var session = sessions[key];
      var maxWords = isNum(req.maxWords) && req.maxWords > 0 ? Math.floor(req.maxWords) : 20;
      try {
        var result = await runPrompt(session, req, maxWords, typeof onChunk === 'function' ? onChunk : null);
        if (!result.ok) {
          dropSession(key, session);
          return { ok: false, text: '', reason: result.reason, error: result.error };
        }
        var cleaned = clipWords(cleanReply(result.text), maxWords);
        if (!cleaned) {
          dropSession(key, session);
          return { ok: false, text: '', reason: 'empty', error: 'Gemini Nano returned an empty reply' };
        }
        return { ok: true, text: cleaned };
      } catch (err) {
        dropSession(key, session);
        return { ok: false, text: '', reason: 'generation', error: errorMessage(err) };
      }
    }

    function destroy() {
      destroyed = true;
      destroySessions();
    }

    return {
      warm: warm,
      say: say,
      destroy: destroy
    };
  }

  return {
    createNarrator: createNarrator,
    buildPromptText: buildPromptText,
    cleanReply: cleanReply,
    clipWords: clipWords,
    countWords: countWords,
    mapAvailability: mapAvailability
  };
});
