const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../src/state.js');

const emptyEntry = () => S.createPending();

test('tap: +1 queues a delta and shows immediately (optimistic)', () => {
  const e = S.tap(emptyEntry(), 0, 1);
  assert.equal(e.queued, 1);
  assert.equal(S.displayCount(0, e), 1);
});

test('tap: -1 never takes the displayed count below zero', () => {
  let e = S.tap(emptyEntry(), 0, -1);
  assert.equal(S.displayCount(0, e), 0);
  e = S.tap(S.tap(emptyEntry(), 1, -1), 1, -1);
  assert.equal(S.displayCount(1, e), 0);
});

test('tap: counts in-flight deltas when guarding against negatives', () => {
  const sent = S.takeBatch(S.tap(emptyEntry(), 0, 1)).entry; // inFlight 1
  const e = S.tap(S.tap(sent, 0, -1), 0, -1);
  assert.equal(S.displayCount(0, e), 0);
});

test('takeBatch: moves queued taps to in-flight as one combined delta', () => {
  let e = emptyEntry();
  for (let i = 0; i < 5; i++) e = S.tap(e, 0, 1);
  const { entry, delta } = S.takeBatch(e);
  assert.equal(delta, 5);
  assert.deepEqual(entry, { queued: 0, inFlight: 5 });
});

test('takeBatch: nothing to send when taps cancel out or a batch is already in flight', () => {
  const cancelled = S.tap(S.tap(emptyEntry(), 3, 1), 3, -1);
  assert.equal(S.takeBatch(cancelled).delta, 0);
  const busy = S.tap(S.takeBatch(S.tap(emptyEntry(), 0, 1)).entry, 0, 1);
  assert.equal(S.takeBatch(busy).delta, 0, 'one request per row at a time');
});

test('confirmBatch: clears in-flight and adopts the server count, keeping newer taps', () => {
  let e = S.takeBatch(S.tap(emptyEntry(), 2, 1)).entry;
  e = S.tap(e, 2, 1); // tapped again while saving
  const r = S.confirmBatch(e, 3);
  assert.equal(r.serverCount, 3);
  assert.deepEqual(r.entry, { queued: 1, inFlight: 0 });
  assert.equal(S.displayCount(r.serverCount, r.entry), 4);
});

test('failBatch: returns in-flight taps to the queue for retry', () => {
  let e = S.takeBatch(S.tap(S.tap(emptyEntry(), 0, 1), 0, 1)).entry;
  e = S.tap(e, 0, 1);
  assert.deepEqual(S.failBatch(e), { queued: 3, inFlight: 0 });
});

test('syncStatus: idle, saving, briefly saved, or retry', () => {
  assert.equal(S.syncStatus(emptyEntry(), {}), 'idle');
  assert.equal(S.syncStatus(emptyEntry(), { recentlySaved: true }), 'saved');
  assert.equal(S.syncStatus({ queued: 1, inFlight: 0 }, { recentlySaved: true }), 'saving');
  assert.equal(S.syncStatus({ queued: 0, inFlight: 2 }, { failed: true }), 'saving');
  assert.equal(S.syncStatus({ queued: 2, inFlight: 0 }, { failed: true }), 'retry');
});

test('isRecent: true only within the window', () => {
  assert.equal(S.isRecent(1000, 2500, 2000), true);
  assert.equal(S.isRecent(1000, 3500, 2000), false);
  assert.equal(S.isRecent(undefined, 3500, 2000), false);
});

const local = [
  { key: 'sketch cards', category: 'Sketch cards', type: 'Hit', count: 1, parallel: 'Local P', notes: 'typing…', isHit: true },
  { key: 'base set', category: 'Base Set', type: 'Base', count: 4, parallel: '', notes: '', isHit: false },
];
const server = [
  { key: 'sketch cards', category: 'Sketch cards', type: 'Hit', count: 2, parallel: 'Server P', notes: 'from John', isHit: true },
  { key: 'base set', category: 'Base Set', type: 'Base', count: 9, parallel: '', notes: '', isHit: false },
];

test('mergeRefresh: adopts server counts and notes for idle rows', () => {
  const merged = S.mergeRefresh(local, server, { pending: {}, openNoteKeys: [] });
  assert.equal(merged[0].count, 2);
  assert.equal(merged[0].notes, 'from John');
  assert.equal(merged[1].count, 9);
});

test('mergeRefresh: local queued taps stay on top of the server count', () => {
  const pending = { 'base set': { queued: 2, inFlight: 0 } };
  const merged = S.mergeRefresh(local, server, { pending, openNoteKeys: [] });
  assert.equal(merged[1].count, 9);
  assert.equal(S.displayCount(merged[1].count, pending['base set']), 11);
});

test('mergeRefresh: keeps local count while a batch is in flight (avoids double counting)', () => {
  const pending = { 'base set': { queued: 0, inFlight: 3 } };
  const merged = S.mergeRefresh(local, server, { pending, openNoteKeys: [] });
  assert.equal(merged[1].count, 4);
});

test('mergeRefresh: never overwrites parallel/notes of a row whose note drawer is open', () => {
  const merged = S.mergeRefresh(local, server, { pending: {}, openNoteKeys: ['sketch cards'] });
  assert.equal(merged[0].parallel, 'Local P');
  assert.equal(merged[0].notes, 'typing…');
  assert.equal(merged[0].count, 2, 'count still refreshes');
});

test('mergeRefresh: follows the server for added or removed rows', () => {
  const extra = server.concat({ key: 'new insert', category: 'New Insert', type: 'Insert', count: 0, parallel: '', notes: '', isHit: false });
  const merged = S.mergeRefresh(local, extra, { pending: {}, openNoteKeys: [] });
  assert.equal(merged.length, 3);
  assert.equal(merged[2].key, 'new insert');
});

test('shouldAutoOpenNote: only on +1 for Hit rows', () => {
  assert.equal(S.shouldAutoOpenNote({ isHit: true }, 1), true);
  assert.equal(S.shouldAutoOpenNote({ isHit: true }, -1), false);
  assert.equal(S.shouldAutoOpenNote({ isHit: false }, 1), false);
});

test('buildNoteEntry: trims, fills a blank side with an em dash, null when both blank', () => {
  assert.deepEqual(S.buildNoteEntry(' Red /5 ', ' Kyle Hickman sketch '), { parallel: 'Red /5', note: 'Kyle Hickman sketch' });
  assert.deepEqual(S.buildNoteEntry('', 'Mark Hamill auto'), { parallel: S.BLANK, note: 'Mark Hamill auto' });
  assert.equal(S.buildNoteEntry('  ', ''), null);
});

test('noteInputs: turns a saved entry back into input values (placeholder → empty)', () => {
  assert.deepEqual(S.noteInputs({ parallel: S.BLANK, note: 'Mark Hamill auto' }), { parallel: '', note: 'Mark Hamill auto' });
  assert.deepEqual(S.noteInputs({ parallel: 'Red /5', note: S.BLANK }), { parallel: 'Red /5', note: '' });
});

test('noteLines: pairs Parallel and Notes lines for display, skipping placeholders', () => {
  assert.deepEqual(S.noteLines({ parallel: 'Red /5\n—\nGold', notes: 'Kyle sketch\nHamill auto\n—' }),
    ['Red /5 — Kyle sketch', 'Hamill auto', 'Gold']);
  assert.deepEqual(S.noteLines({ parallel: '', notes: 'Base card total: 100' }), [], 'sheet reference text is not a pull note');
  assert.deepEqual(S.noteLines({ parallel: '\nGold', notes: 'Base card total: 110\nBase gold' }), ['Gold — Base gold']);
  assert.deepEqual(S.noteLines({ parallel: '', notes: '' }), []);
});

test('appendLine: appends on a new line, never overwrites', () => {
  assert.equal(S.appendLine('', 'first'), 'first');
  assert.equal(S.appendLine('first', 'second'), 'first\nsecond');
  assert.equal(S.appendLine('first', ''), 'first');
});

test('boxTotal: sums displayed counts including pending taps, leaving out Base', () => {
  const pending = { 'base set': { queued: 1, inFlight: 1 }, 'sketch cards': { queued: 2, inFlight: 0 } };
  assert.equal(S.boxTotal(local, pending), 1 + 2, 'only Sketch cards counts; Base Set is excluded');
});

test('isBaseRow: Type "Base", case and whitespace insensitive', () => {
  assert.equal(S.isBaseRow({ type: ' base ' }), true);
  assert.equal(S.isBaseRow({ type: 'Insert' }), false);
});

test('logOrder: Base rows move to the end, everything else keeps sheet order', () => {
  const rows = [{ key: 'base set', type: 'Base' }, { key: 'sketch cards', type: 'Hit' }, { key: 'resist', type: 'Insert' }];
  assert.deepEqual(S.logOrder(rows).map((r) => r.key), ['sketch cards', 'resist', 'base set']);
  assert.deepEqual(rows.map((r) => r.key), ['base set', 'sketch cards', 'resist'], 'input not mutated');
});

test('noteEntries: paired entries with placeholders emptied and reference text skipped', () => {
  assert.deepEqual(S.noteEntries({ parallel: '\nRed /5\n—', notes: 'Base card total: 100\nRey sketch\nHamill auto' }), [
    { parallel: 'Red /5', note: 'Rey sketch' },
    { parallel: '', note: 'Hamill auto' },
  ]);
});

test('pulledNotes: note entries only for rows with a count above zero', () => {
  const rows = [
    { key: 'sketch cards', category: 'Sketch cards', type: 'Hit', isHit: true, count: 2, parallel: 'Red /5\n—', notes: 'Rey\nLuke' },
    { key: 'autographs', category: 'Autographs', type: 'Hit', isHit: true, count: 0, parallel: '', notes: 'stray note' },
    { key: 'base set', category: 'Base Set', type: 'Base', isHit: false, count: 40, parallel: '', notes: 'Base card total: 100' },
  ];
  assert.deepEqual(S.pulledNotes(rows), [
    { key: 'sketch cards', category: 'Sketch cards', type: 'Hit', isHit: true, count: 2, parallel: 'Red /5', note: 'Rey' },
    { key: 'sketch cards', category: 'Sketch cards', type: 'Hit', isHit: true, count: 2, parallel: '', note: 'Luke' },
  ]);
});

test('addedNotes: entries that appeared since the previous read, newest last', () => {
  const before = [{ key: 'sketch cards', category: 'Sketch cards', type: 'Hit', isHit: true, count: 1, parallel: 'Red /5', notes: 'Rey' }];
  const after = [
    { ...before[0], count: 2, parallel: 'Red /5\nGold /1', notes: 'Rey\nLuke' },
    { key: 'autographs', category: 'Autographs', type: 'Hit', isHit: true, count: 1, parallel: '', notes: 'Hamill' },
  ];
  assert.deepEqual(S.addedNotes(before, after).map((e) => e.note), ['Luke', 'Hamill']);
  assert.deepEqual(S.addedNotes(after, after), []);
});

test('buildNotesCsv: pulled entries with notes, one line per note, with Count', () => {
  const boxes = [
    { name: 'TLJ', title: '2017 Topps Star Wars: The Last Jedi', rows: [
      { key: 'sketch cards', category: 'Sketch cards', type: 'Hit', count: 2, parallel: 'Red /5\n—', notes: 'Rey, by "Kyle"\nLuke' },
      { key: 'autographs', category: 'Autographs', type: 'Hit', count: 0, parallel: '', notes: 'typed by mistake' },
      { key: 'base set', category: 'Base Set', type: 'Base', count: 30, parallel: '', notes: 'Base card total: 100' },
    ] },
    { name: 'Journey', title: 'Journey', rows: [{ key: 'autographs', category: 'Autographs', type: 'Hit', count: 1, parallel: '', notes: '=Hamill' }] },
  ];
  const lines = S.buildNotesCsv(boxes).split('\r\n');
  assert.equal(lines[0], 'Box,Set,Category,Type,Count,Parallel / Variant,Note');
  assert.equal(lines[1], 'TLJ,2017 Topps Star Wars: The Last Jedi,Sketch cards,Hit,2,Red /5,"Rey, by ""Kyle"""');
  assert.equal(lines[2], 'TLJ,2017 Topps Star Wars: The Last Jedi,Sketch cards,Hit,2,,Luke');
  assert.equal(lines[3], "Journey,Journey,Autographs,Hit,1,,'=Hamill", 'formula-looking text is neutralized');
  assert.equal(lines.length, 4, 'zero-count rows and reference notes are left out');
});

test('buildNotesCsv: header only when there are no notes', () => {
  assert.equal(S.buildNotesCsv([{ name: 'A', title: 'A', rows: [] }]), 'Box,Set,Category,Type,Count,Parallel / Variant,Note');
});

test('appendNotePair: keeps Parallel and Notes lines paired when one column is shorter', () => {
  const base = { parallel: '', notes: 'Base card total: 100' };
  const once = S.appendNotePair(base, { parallel: 'Gold /50', note: 'Base #12 Poe' });
  assert.deepEqual(once, { parallel: '—\nGold /50', notes: 'Base card total: 100\nBase #12 Poe' });
  assert.deepEqual(S.noteLines(once), ['Gold /50 — Base #12 Poe']);
  assert.deepEqual(S.appendNotePair({ parallel: '', notes: '' }, { parallel: 'Red /5', note: '—' }), { parallel: 'Red /5', notes: '—' });
  assert.deepEqual(S.appendNotePair({ parallel: 'A\nB', notes: 'x' }, { parallel: 'C', note: 'y' }), { parallel: 'A\nB\nC', notes: 'x\n—\ny' });
});
