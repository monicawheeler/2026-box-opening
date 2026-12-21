/**
 * Promise wrapper around google.script.run. createApi takes a function that
 * returns a fresh runner, so tests and the local mock can stand in.
 */
(function (root) {
  'use strict';

  const CALLS = ['listBoxes', 'getBoxData', 'getAllBoxData', 'getDisplayData', 'setCurrentBox', 'applyDelta', 'appendNote', 'setBoxDone'];

  function createApi(getRunner) {
    return Object.fromEntries(CALLS.map((name) => [
      name,
      (...args) => new Promise((resolve, reject) => {
        getRunner().withSuccessHandler(resolve).withFailureHandler(reject)[name](...args);
      }),
    ]));
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { createApi };
  } else {
    root.BoxApi = createApi(() => (root.google && root.google.script ? root.google.script.run : root.BoxMockRunner()));
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
