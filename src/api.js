/**
 * Thin Promise wrapper around google.script.run.
 * createApi takes a function that returns a fresh runner, so tests (and the
 * local mock) can stand in for Apps Script.
 */
(function (root) {
  'use strict';

  const CALLS = ['listBoxes', 'getBoxData', 'applyDelta', 'appendNote'];

  function createApi(getRunner) {
    const api = {};
    CALLS.forEach(function (name) {
      api[name] = function () {
        const args = Array.prototype.slice.call(arguments);
        return new Promise(function (resolve, reject) {
          const runner = getRunner().withSuccessHandler(resolve).withFailureHandler(reject);
          runner[name].apply(runner, args);
        });
      };
    });
    return api;
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { createApi: createApi };
  } else {
    root.BoxApi = createApi(function () {
      return root.google && root.google.script ? root.google.script.run : root.BoxMockRunner();
    });
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
