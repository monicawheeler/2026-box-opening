/**
 * Local stand-in for google.script.run, used only when opening src/Index.html
 * directly in a browser. Stripped from the Apps Script build.
 * Add ?fail to the URL to make about a third of calls fail.
 */
(function (root) {
  'use strict';

  const make = (title, names) => ({
    title: title,
    rows: names.map(function (n, i) {
      const type = i === 0 ? 'Base' : /sketch|autograph/i.test(n) ? 'Hit' : 'Insert';
      return { rowNumber: 8 + i, key: n.toLowerCase(), category: n, type: type, count: 0, parallel: '', notes: i === 0 ? 'Base card total: 100' : '', isHit: type === 'Hit' };
    }),
  });

  const boxes = {
    'TLJ': make('2017 Topps Star Wars: The Last Jedi', ['Base Set', 'Sketch cards', 'Autographs', 'Blueprints and Schematics', 'Character Portraits', 'Character Die-Cut Sticker Cards', 'Red Line Artwork', 'Resist!', 'Rey Continuity (Part 2)', 'Star Wars The Last Jedi: Illustrated']),
    'Journey TLJ': make('2017 Topps Journey to Star Wars: The Last Jedi', ['Base Set', 'Sketch cards', 'Autographs', 'Blueprints', 'Character', 'Character Retro Stickers', 'Darkness Rises', 'Illustrated Characters', 'Rey Continuity']),
  };

  const failing = /[?&]fail\b/.test(root.location ? root.location.search : '');
  const clone = (v) => JSON.parse(JSON.stringify(v));
  const row = (name, key) => {
    const r = boxes[name] && boxes[name].rows.find((x) => x.key === key);
    if (!r) throw new Error('No row "' + key + '"');
    return r;
  };

  const server = {
    listBoxes: () => Object.keys(boxes).map((name) => ({ name: name, title: boxes[name].title })),
    getBoxData: (name) => ({ name: name, title: boxes[name].title, rows: clone(boxes[name].rows) }),
    applyDelta: (name, key, delta) => { const r = row(name, key); r.count = Math.max(0, r.count + delta); return { key: key, count: r.count }; },
    appendNote: (name, key, parallel, note) => {
      const r = row(name, key);
      const e = root.BoxState.buildNoteEntry(parallel, note);
      r.parallel = root.BoxState.appendLine(r.parallel, e.parallel);
      r.notes = root.BoxState.appendLine(r.notes, e.note);
      return { key: key, parallel: r.parallel, notes: r.notes };
    },
  };

  root.BoxMockRunner = function () {
    let ok = function () {}, fail = function () {};
    const runner = {
      withSuccessHandler: function (f) { ok = f; return runner; },
      withFailureHandler: function (f) { fail = f; return runner; },
    };
    Object.keys(server).forEach(function (name) {
      runner[name] = function () {
        const args = arguments;
        setTimeout(function () {
          if (failing && name !== 'listBoxes' && Math.random() < 0.33) return fail(new Error('Mock failure'));
          try { ok(server[name].apply(null, args)); } catch (e) { fail(e); }
        }, 250 + Math.random() * 600);
      };
    });
    return runner;
  };
})(window);
