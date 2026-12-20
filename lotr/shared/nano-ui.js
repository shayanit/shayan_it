(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.LOTR_NANO_UI = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var CHROME_GUIDANCE = 'Gemini Nano is not available in this browser. Open this page in Chrome on desktop to enable Gemini Nano.';
  var FALLBACK_GUIDANCE = 'Gemini Nano could not be loaded. Using Gemma 3 1B via WebGPU; first load downloads the model and caches it in this browser.';

  function mountNanoGate(container, narrator, opts) {
    opts = opts || {};
    var personaKeys = Array.isArray(opts.personaKeys) ? opts.personaKeys.slice() : [];
    var onChange = typeof opts.onChange === 'function' ? opts.onChange : function () {};

    if (!container || !narrator) {
      return {
        enable: function () { return Promise.resolve(false); },
        markInterrupted: function () {},
        isReady: function () { return false; },
        getState: function () { return 'load-failed'; },
        getRuntime: function () { return null; },
        destroy: function () {}
      };
    }

    container.innerHTML = '';
    container.classList.add('nano-gate-slot');

    var bar = document.createElement('div');
    bar.className = 'nano-gate';
    bar.setAttribute('data-state', 'locked');

    var row = document.createElement('div');
    row.className = 'nano-gate-row';

    var labelEl = document.createElement('span');
    labelEl.className = 'nano-gate-label';
    labelEl.setAttribute('role', 'status');
    labelEl.setAttribute('aria-live', 'polite');

    var enableBtn = document.createElement('button');
    enableBtn.type = 'button';
    enableBtn.className = 'btn nano-gate-enable';
    enableBtn.textContent = 'Load assets';

    row.appendChild(labelEl);
    row.appendChild(enableBtn);

    var progressWrap = document.createElement('div');
    progressWrap.className = 'nano-gate-progress';
    progressWrap.setAttribute('role', 'progressbar');
    progressWrap.setAttribute('aria-valuemin', '0');
    progressWrap.setAttribute('aria-valuemax', '100');
    progressWrap.setAttribute('aria-label', 'Gemini Nano preparation');
    progressWrap.hidden = true;

    var track = document.createElement('span');
    track.className = 'nano-gate-progress-track';
    var fill = document.createElement('span');
    fill.className = 'nano-gate-progress-fill';
    track.appendChild(fill);

    var percentEl = document.createElement('span');
    percentEl.className = 'nano-gate-percent';
    progressWrap.appendChild(track);
    progressWrap.appendChild(percentEl);

    var guidance = document.createElement('p');
    guidance.className = 'nano-gate-guidance';
    guidance.textContent = CHROME_GUIDANCE;
    guidance.hidden = true;

    bar.appendChild(row);
    bar.appendChild(progressWrap);
    bar.appendChild(guidance);
    container.appendChild(bar);

    var state = 'locked';
    var percent = null;
    var source = null;
    var stage = null;
    var runtime = null;
    var guidanceText = '';
    var destroyed = false;
    var attempt = 0;
    var enablePromise = null;

    function notify(ready) {
      try { onChange(!!ready); } catch (err) { /* ignore onChange errors */ }
    }

    function sourceLabel() {
      return source === 'gemma' ? 'Gemma 3 1B' : 'Gemini Nano';
    }

    function render() {
      bar.setAttribute('data-state', state);
      if (source) bar.setAttribute('data-source', source);
      else bar.removeAttribute('data-source');
      if (stage) bar.setAttribute('data-stage', stage);
      else bar.removeAttribute('data-stage');

      var showEnable = state === 'locked' || state === 'interrupted';
      var showProgress = state === 'loading';
      var showGuidance = state === 'load-failed' || (state === 'loading' && source === 'gemma');

      enableBtn.hidden = !showEnable;
      enableBtn.disabled = state === 'loading' || state === 'ready';
      enableBtn.textContent = 'Load assets';

      progressWrap.hidden = !showProgress;
      guidance.hidden = !showGuidance;
      guidance.classList.toggle('is-info', state === 'loading' && source === 'gemma');
      guidance.textContent = state === 'load-failed'
        ? (guidanceText || CHROME_GUIDANCE)
        : (source === 'gemma' ? FALLBACK_GUIDANCE : '');
      progressWrap.setAttribute('aria-label', sourceLabel() + ' preparation');

      if (state === 'locked') {
        labelEl.textContent = 'Gemini Nano is locked.';
      } else if (state === 'interrupted') {
        labelEl.textContent = runtime === 'gemma' ? 'Gemma 3 1B was interrupted.' : 'Gemini Nano was interrupted.';
      } else if (state === 'ready') {
        labelEl.textContent = runtime === 'gemma' ? 'Gemma 3 1B fallback ready.' : 'Gemini Nano ready.';
      } else if (state === 'load-failed') {
        labelEl.textContent = 'The narrator could not be enabled here.';
      } else if (state === 'loading') {
        var known = typeof percent === 'number' && isFinite(percent);
        var isGemma = source === 'gemma';
        if (known) {
          progressWrap.classList.remove('is-indeterminate');
          progressWrap.setAttribute('aria-valuenow', String(percent));
          fill.style.width = percent + '%';
          percentEl.textContent = percent + '%';
          if (isGemma) {
            if (stage === 'warming') {
              labelEl.textContent = percent >= 100 ? 'Finishing Gemma 3 1B\u2026' : 'Finishing Gemma 3 1B\u2026 ' + percent + '%';
            } else {
              labelEl.textContent = percent >= 100 ? 'Finishing Gemma 3 1B\u2026' : 'Downloading & loading Gemma 3 1B\u2026 ' + percent + '%';
            }
          } else {
            labelEl.textContent = percent >= 100 ? 'Finishing Gemini Nano\u2026' : 'Enabling Gemini Nano\u2026 ' + percent + '%';
          }
        } else {
          progressWrap.classList.add('is-indeterminate');
          progressWrap.removeAttribute('aria-valuenow');
          fill.style.width = '35%';
          percentEl.textContent = '';
          labelEl.textContent = isGemma
            ? (stage === 'warming' ? 'Finishing Gemma 3 1B\u2026' : 'Downloading & loading Gemma 3 1B\u2026')
            : 'Enabling Gemini Nano\u2026';
        }
      }
    }

    function updateProgressNext(progress) {
      var nextPercent = null;
      var nextSource = null;
      var nextStage = null;
      if (typeof progress === 'number' || progress === null) {
        nextPercent = progress;
      } else if (progress && typeof progress === 'object') {
        nextPercent = progress.percent;
        if (progress.source === 'gemini' || progress.source === 'gemma') nextSource = progress.source;
        if (typeof progress.stage === 'string') nextStage = progress.stage;
      }

      if (nextSource && nextSource !== source) {
        source = nextSource;
        percent = null;
        stage = nextStage;
      } else if (nextSource) {
        source = nextSource;
        if (nextStage) stage = nextStage;
      } else if (nextStage) {
        stage = nextStage;
      }

      if (nextPercent === null || typeof nextPercent !== 'number' || !isFinite(nextPercent)) {
        if (percent === null) percent = null;
      } else {
        var rounded = Math.round(Math.max(0, Math.min(100, nextPercent)));
        percent = percent === null ? rounded : Math.max(percent, rounded);
      }
      if (state === 'loading' && !destroyed) render();
    }

    function enable() {
      if (destroyed) return Promise.resolve(false);
      if (state === 'ready') return Promise.resolve(true);
      if (state === 'loading' && enablePromise) return enablePromise;

      var myAttempt = ++attempt;
      state = 'loading';
      percent = null;
      source = null;
      stage = null;
      runtime = null;
      guidanceText = '';
      render();
      notify(false);

      var run = Promise.resolve().then(function () {
        return narrator.warm(personaKeys, function (progress) {
          if (destroyed || myAttempt !== attempt) return;
          updateProgressNext(progress);
        });
      }).then(function (res) {
        if (destroyed || myAttempt !== attempt) return false;
        if (res && res.ok) {
          state = 'ready';
          percent = 100;
          runtime = res.runtime === 'gemma' ? 'gemma' : 'gemini';
          source = runtime;
          guidanceText = '';
          render();
          notify(true);
          return true;
        }
        state = 'load-failed';
        percent = null;
        runtime = null;
        guidanceText = res && res.guidance ? String(res.guidance) : '';
        render();
        notify(false);
        return false;
      }).catch(function () {
        if (destroyed || myAttempt !== attempt) return false;
        state = 'load-failed';
        percent = null;
        runtime = null;
        guidanceText = '';
        render();
        notify(false);
        return false;
      }).then(function (ok) {
        if (myAttempt === attempt) enablePromise = null;
        return ok;
      });

      enablePromise = run;
      return run;
    }

    function markInterrupted() {
      if (destroyed) return;
      attempt++;
      enablePromise = null;
      state = 'interrupted';
      percent = null;
      source = null;
      stage = null;
      render();
      notify(false);
    }

    enableBtn.addEventListener('click', enable);
    render();

    function destroy() {
      destroyed = true;
      attempt++;
      enablePromise = null;
      enableBtn.removeEventListener('click', enable);
      if (container) container.innerHTML = '';
    }

    return {
      enable: enable,
      markInterrupted: markInterrupted,
      isReady: function () { return state === 'ready'; },
      getState: function () { return state; },
      getRuntime: function () { return runtime; },
      destroy: destroy
    };
  }

  return { mountNanoGate: mountNanoGate };
});
