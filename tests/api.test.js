const test = require('node:test');
const assert = require('node:assert/strict');
const { createApi } = require('../src/api.js');

// Mimics google.script.run: chainable handlers, then the server function by name.
function fakeRunner(impl) {
  return function () {
    let ok, fail;
    const r = {
      withSuccessHandler(f) { ok = f; return r; },
      withFailureHandler(f) { fail = f; return r; },
    };
    for (const name of Object.keys(impl)) {
      r[name] = (...args) => { setTimeout(() => { try { ok(impl[name](...args)); } catch (e) { fail(e); } }, 0); };
    }
    return r;
  };
}

test('createApi: resolves with the server return value and passes arguments through', async () => {
  const seen = [];
  const api = createApi(fakeRunner({
    applyDelta: (box, key, delta) => { seen.push([box, key, delta]); return { key, count: 3 }; },
  }));
  assert.deepEqual(await api.applyDelta('TLJ', 'sketch cards', 2), { key: 'sketch cards', count: 3 });
  assert.deepEqual(seen, [['TLJ', 'sketch cards', 2]]);
});

test('createApi: rejects when the server throws', async () => {
  const api = createApi(fakeRunner({ getBoxData: () => { throw new Error('Lock timeout'); } }));
  await assert.rejects(api.getBoxData('TLJ'), /Lock timeout/);
});

test('createApi: exposes exactly the server calls', () => {
  const api = createApi(fakeRunner({}));
  assert.deepEqual(Object.keys(api).sort(), ['appendNote', 'applyDelta', 'getAllBoxData', 'getBoxData', 'getDisplayData', 'listBoxes', 'setBoxDone', 'setCurrentBox']);
});
