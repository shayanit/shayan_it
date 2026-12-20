(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.LOTR_NANO_STREAM = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function createRevealer(onText, opts) {
    opts = opts || {};
    var interval = typeof opts.interval === 'number' && opts.interval > 0 ? opts.interval : 18;
    var onFirst = typeof opts.onFirst === 'function' ? opts.onFirst : null;
    var onDone = typeof opts.onDone === 'function' ? opts.onDone : null;
    var timer = null;
    var target = '';
    var shown = 0;
    var started = false;
    var finished = false;
    var finalText = '';
    var cancelled = false;

    function stop() {
      if (timer !== null) {
        clearInterval(timer);
        timer = null;
      }
    }

    function reveal(text) {
      if (cancelled || typeof onText !== 'function') return;
      onText(text);
    }

    function finishNow() {
      stop();
      if (cancelled) return;
      reveal(finalText);
      var cb = onDone;
      onDone = null;
      if (cb) cb(finalText);
    }

    function tick() {
      if (cancelled) {
        stop();
        return;
      }
      if (shown >= target.length) {
        stop();
        if (finished) finishNow();
        return;
      }
      var remaining = target.length - shown;
      var step = remaining > 48 ? 4 : (remaining > 20 ? 2 : 1);
      shown = Math.min(target.length, shown + step);
      reveal(target.slice(0, shown));
      if (finished && shown >= target.length) finishNow();
    }

    function ensureTimer() {
      if (timer === null) timer = setInterval(tick, interval);
    }

    function startOnce() {
      if (started) return;
      started = true;
      if (onFirst) onFirst();
    }

    function push(text) {
      if (cancelled) return;
      if (typeof text !== 'string' || !text || text === target) return;
      target = text;
      if (shown > target.length) shown = target.length;
      startOnce();
      ensureTimer();
    }

    function finish(text) {
      if (cancelled) return;
      finalText = typeof text === 'string' ? text : '';
      target = finalText;
      finished = true;
      if (!target) {
        finishNow();
        return;
      }
      startOnce();
      ensureTimer();
    }

    function cancel() {
      cancelled = true;
      stop();
      onFirst = null;
      onDone = null;
    }

    return { push: push, finish: finish, cancel: cancel };
  }

  return { createRevealer: createRevealer };
});
