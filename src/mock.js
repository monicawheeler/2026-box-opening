/**
 * Local stand-in for google.script.run, used when opening src/Index.html
 * directly (npm run dev). Removed from the Apps Script build.
 * Add ?fail to the URL to make about a third of calls fail.
 */
(function (root) {
  'use strict';

  const LATENCY_MS = [250, 850];
  const FAIL_RATE = 0.33;

  const makeBox = (title, baseTotal, categories) => ({
    title,
    baseTotal,
    done: false,
    rows: ['Base Set', 'Sketch cards', 'Autographs', ...categories].map((category, i) => {
      const type = i === 0 ? 'Base' : i <= 2 ? 'Hit' : 'Insert';
      return {
        rowNumber: 8 + i, key: category.toLowerCase(), category, type, count: 0,
        parallel: '', notes: i === 0 ? 'Base card total: ' + baseTotal : '', isHit: type === 'Hit',
      };
    }),
  });

  const boxes = {
    'TLJ': makeBox('2017 Topps Star Wars: The Last Jedi', 100, ['Blueprints and Schematics', 'Character Portraits', 'Character Die-Cut Sticker Cards', 'Red Line Artwork', 'Resist!', 'Rey Continuity (Part 2)', 'Star Wars The Last Jedi: Illustrated']),
    'Journey TLJ': makeBox('2017 Topps Journey to Star Wars: The Last Jedi', 110, ['Blueprints', 'Character', 'Character Retro Stickers', 'Darkness Rises', 'Illustrated Characters', 'Rey Continuity']),
  };

  let currentBox = null;

  const failing = /[?&]fail\b/.test(root.location.search);
  const copy = (value) => JSON.parse(JSON.stringify(value));
  const findRow = (name, key) => {
    const row = boxes[name] && boxes[name].rows.find((r) => r.key === key);
    if (!row) throw new Error('No row "' + key + '"');
    return row;
  };

  // Mirrors the sheet's F5 formula: =IF(G5, "Done", IF(D5>0, "In Progress / Opened", "Unopened"))
  const statusOf = (box) => (box.done ? 'Done' : box.rows.some((r) => r.count > 0) ? 'In Progress / Opened' : 'Unopened');

  const server = {
    listBoxes: () => Object.keys(boxes).map((name) => ({ name, title: boxes[name].title, status: statusOf(boxes[name]), done: boxes[name].done })),
    getBoxData: (name) => ({
      name, title: boxes[name].title, status: statusOf(boxes[name]), done: boxes[name].done,
      baseTotal: boxes[name].baseTotal,
      rows: copy(boxes[name].rows),
    }),
    setCurrentBox: (name) => { currentBox = name; return { name }; },
    getDisplayData: (pinned) => server.getBoxData([pinned, currentBox].find((n) => n && boxes[n]) || Object.keys(boxes)[0]),
    getAllBoxData: () => Object.keys(boxes).map((name) => ({
      name, title: boxes[name].title, status: statusOf(boxes[name]), done: boxes[name].done,
      baseTotal: boxes[name].baseTotal, skipRecap: Boolean(boxes[name].skipRecap), rows: copy(boxes[name].rows),
    })),
    setSkipRecap: (name, skip) => { boxes[name].skipRecap = skip; return { name, skip }; }, // dev-only: stands in for ticking H5
    setBoxDone: (name, done) => {
      boxes[name].done = Boolean(done);
      return { done: boxes[name].done, status: statusOf(boxes[name]) };
    },
    applyDelta: (name, key, delta) => {
      const row = findRow(name, key);
      row.count = Math.max(0, row.count + delta);
      return { key, count: row.count };
    },
    appendNote: (name, key, parallel, note) => {
      const row = findRow(name, key);
      Object.assign(row, root.BoxState.appendNotePair(row, root.BoxState.buildNoteEntry(parallel, note)));
      return { key, parallel: row.parallel, notes: row.notes };
    },
  };

  root.BoxMockRunner = () => {
    let onSuccess = () => {};
    let onFailure = () => {};
    const runner = {
      withSuccessHandler(fn) { onSuccess = fn; return runner; },
      withFailureHandler(fn) { onFailure = fn; return runner; },
    };
    for (const name of Object.keys(server)) {
      runner[name] = (...args) => {
        const delay = LATENCY_MS[0] + Math.random() * (LATENCY_MS[1] - LATENCY_MS[0]);
        setTimeout(() => {
          if (failing && name !== 'listBoxes' && Math.random() < FAIL_RATE) return onFailure(new Error('Mock failure'));
          try { onSuccess(server[name](...args)); } catch (err) { onFailure(err); }
        }, delay);
      };
    }
    return runner;
  };
})(window);
