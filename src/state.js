/**
 * Pure state logic: no DOM, no network. Runs in Node (tests), the browser,
 * and Apps Script.
 *
 * A row's shown count = serverCount + pending.queued + pending.inFlight
 *   serverCount — last count confirmed by the Sheet
 *   queued      — taps not sent yet
 *   inFlight    — taps in the one request currently out for this row
 */
(function (root) {
  'use strict';

  /** Placeholder for the empty side of a note, so Parallel and Notes lines stay paired. */
  const BLANK = '—';

  /** Reference text the sheet keeps in Notes (e.g. "Base card total: 100"); not a pull note. */
  const REFERENCE_NOTE = /^base card total:/i;

  const createPending = () => ({ queued: 0, inFlight: 0 });

  const displayCount = (serverCount, entry = createPending()) => serverCount + entry.queued + entry.inFlight;

  /** Apply a +1/-1 tap. Returns the same entry if it would push the shown count below zero. */
  function tap(entry, serverCount, delta) {
    if (displayCount(serverCount, entry) + delta < 0) return entry;
    return { queued: entry.queued + delta, inFlight: entry.inFlight };
  }

  /** Move queued taps into one request. Only one request per row at a time. */
  function takeBatch(entry) {
    if (entry.inFlight !== 0 || entry.queued === 0) return { entry, delta: 0 };
    return { entry: { queued: 0, inFlight: entry.queued }, delta: entry.queued };
  }

  /** The server applied the batch and returned the row's new count. */
  const confirmBatch = (entry, newServerCount) => ({ entry: { queued: entry.queued, inFlight: 0 }, serverCount: newServerCount });

  /** The request failed: put its taps back in the queue for the next send. */
  const failBatch = (entry) => ({ queued: entry.queued + entry.inFlight, inFlight: 0 });

  /** @returns {'idle' | 'saving' | 'saved' | 'retry'} 'saved' shows only right after a save. */
  function syncStatus(entry = createPending(), { failed = false, recentlySaved = false } = {}) {
    if (entry.queued === 0 && entry.inFlight === 0) return recentlySaved ? 'saved' : 'idle';
    return failed && entry.inFlight === 0 ? 'retry' : 'saving';
  }

  const isRecent = (time, now, windowMs) => time !== undefined && now - time < windowMs;

  /**
   * Merge a polling refresh into local rows. The server wins, except:
   *  - a row with a request in flight keeps its local count (the refresh may
   *    or may not include that request; confirmBatch settles it)
   *  - a row with an open note drawer keeps its local parallel/notes
   * Row order and membership follow the server.
   */
  function mergeRefresh(localRows, serverRows, { pending = {}, openNoteKeys = [] } = {}) {
    const local = new Map(localRows.map((r) => [r.key, r]));
    const open = new Set(openNoteKeys);
    return serverRows.map((s) => {
      const l = local.get(s.key);
      const merged = { ...s };
      if (!l) return merged;
      if (pending[s.key] && pending[s.key].inFlight !== 0) merged.count = l.count;
      if (open.has(s.key)) Object.assign(merged, { parallel: l.parallel, notes: l.notes });
      return merged;
    });
  }

  const shouldAutoOpenNote = (row, delta) => Boolean(row && row.isHit) && delta > 0;

  /** Normalize a note submission. Returns null when both fields are blank. */
  function buildNoteEntry(parallel, note) {
    const p = String(parallel || '').trim();
    const n = String(note || '').trim();
    if (!p && !n) return null;
    return { parallel: p || BLANK, note: n || BLANK };
  }

  /** Inverse of buildNoteEntry, for putting unsaved text back in the inputs. */
  const noteInputs = (entry) => ({
    parallel: entry.parallel === BLANK ? '' : entry.parallel,
    note: entry.note === BLANK ? '' : entry.note,
  });

  const lineCount = (text) => (text ? String(text).split('\n').length : 0);

  /** Append a note entry to a row's Parallel and Notes cells, padding the shorter column so lines stay paired. */
  function appendNotePair({ parallel, notes }, entry) {
    const lines = Math.max(lineCount(parallel), lineCount(notes));
    const pad = (text) => [text, ...Array(lines - lineCount(text)).fill(BLANK)].filter((t, i) => i > 0 || t).join('\n');
    return {
      parallel: appendLine(pad(parallel), entry.parallel),
      notes: appendLine(pad(notes), entry.note),
    };
  }

  function appendLine(existing, addition) {
    const a = String(addition || '');
    const e = String(existing || '');
    if (!a) return e;
    return e ? e + '\n' + a : a;
  }

  /** A row's notes as { parallel, note } pairs: placeholders emptied, sheet reference text skipped. */
  function noteEntries({ parallel, notes }) {
    const ps = parallel ? parallel.split('\n') : [];
    const ns = notes ? notes.split('\n') : [];
    const entries = [];
    for (let i = 0; i < Math.max(ps.length, ns.length); i++) {
      if (REFERENCE_NOTE.test(ns[i] || '')) continue;
      const clean = (s) => (s && s !== BLANK ? s : '');
      const entry = { parallel: clean(ps[i]), note: clean(ns[i]) };
      if (entry.parallel || entry.note) entries.push(entry);
    }
    return entries;
  }

  /** Display lines: "Parallel — Note". */
  const noteLines = (row) => noteEntries(row).map((e) => [e.parallel, e.note].filter(Boolean).join(' — '));

  /** Note entries for rows that were actually pulled (count > 0), flattened with their row's details. */
  const pulledNotes = (rows) => rows
    .filter((row) => Number(row.count) > 0)
    .flatMap((row) => noteEntries(row).map((e) => ({
      key: row.key, category: row.category, type: row.type, isHit: Boolean(row.isHit), count: Number(row.count), ...e,
    })));

  /** Pulled-note entries in `next` that weren't in `prev`, compared per row by position. */
  function addedNotes(prevRows, nextRows) {
    const seen = new Map();
    pulledNotes(prevRows).forEach((e) => seen.set(e.key, (seen.get(e.key) || 0) + 1));
    const index = new Map();
    return pulledNotes(nextRows).filter((e) => {
      const i = index.get(e.key) || 0;
      index.set(e.key, i + 1);
      return i >= (seen.get(e.key) || 0);
    });
  }

  // ---- end-of-day recap ----

  /** A serially numbered parallel: a slash followed by a number, like "Red /5" or "1/1". */
  const isNumberedParallel = (text) => /\/\s*\d+/.test(String(text || ''));

  /** Gallery order: autographs, sketches, other Hits, then numbered parallels from any row. */
  const KIND_ORDER = ['auto', 'sketch', 'hit', 'numbered'];

  function recapKind(entry) {
    if (entry.isHit && /auto/i.test(entry.category)) return 'auto';
    if (entry.isHit && /sketch/i.test(entry.category)) return 'sketch';
    if (entry.isHit) return 'hit';
    return isNumberedParallel(entry.parallel) ? 'numbered' : null;
  }

  const isOpened = (box) => Boolean(box.done) || box.rows.some((r) => Number(r.count) > 0);
  const hitCount = (rows) => rows.filter((r) => r.isHit).reduce((n, r) => n + Number(r.count), 0);

  /** Everything the recap page shows. boxes: [{ name, title, status, done, skipRecap, rows }]. Boxes marked Skip recap are left out and listed. */
  function buildRecap(allBoxes) {
    const boxes = allBoxes.filter((b) => !b.skipRecap);
    const opened = boxes.filter(isOpened);
    const notes = boxes.flatMap((box) => pulledNotes(box.rows).map((e) => ({ ...e, box: box.name, boxTitle: box.title })));

    const gallery = notes
      .map((e) => ({ ...e, kind: recapKind(e) }))
      .filter((e) => e.kind)
      .map((e, i) => ({ e, i }))
      .sort((a, b) => KIND_ORDER.indexOf(a.e.kind) - KIND_ORDER.indexOf(b.e.kind) || a.i - b.i)
      .map(({ e }) => e);

    const inserts = new Map();
    boxes.forEach((box) => box.rows.forEach((r) => {
      if (r.isHit || isBaseRow(r) || !(Number(r.count) > 0)) return;
      const key = String(r.category).trim().toLowerCase();
      const item = inserts.get(key) || { category: String(r.category).trim(), count: 0 };
      item.count += Number(r.count);
      inserts.set(key, item);
    }));
    const topInserts = [...inserts.values()].sort((a, b) => b.count - a.count).slice(0, 5);

    return {
      skipped: allBoxes.filter((b) => b.skipRecap).map((b) => b.name),
      boxesTotal: boxes.length,
      boxesOpened: opened.length,
      boxesDone: boxes.filter((b) => b.done).length,
      totalPulls: boxes.reduce((n, b) => n + boxTotal(b.rows), 0),
      hits: boxes.reduce((n, b) => n + hitCount(b.rows), 0),
      numbered: notes.filter((e) => isNumberedParallel(e.parallel)).length,
      gallery,
      topInserts,
      boxList: opened.map((b) => ({ name: b.name, title: b.title, pulls: boxTotal(b.rows), hits: hitCount(b.rows), status: b.status, done: Boolean(b.done) })),
    };
  }

  const CSV_HEADER = ['Box', 'Set', 'Category', 'Type', 'Count', 'Parallel / Variant', 'Note'];

  /** Quote when needed; prefix text a spreadsheet would run as a formula. */
  function csvCell(value) {
    let v = String(value == null ? '' : value);
    if (/^[=+\-@]/.test(v)) v = "'" + v;
    return /[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
  }

  /** Pulled entries with notes across boxes, one CSV line per note. boxes: [{ name, title, rows }]. */
  function buildNotesCsv(boxes) {
    const lines = [CSV_HEADER];
    boxes.forEach((box) => pulledNotes(box.rows).forEach((e) => {
      lines.push([box.name, box.title, e.category, e.type, e.count, e.parallel, e.note]);
    }));
    return lines.map((cells) => cells.map(csvCell).join(',')).join('\r\n');
  }

  /** Base cards aren't counted one by one, so Base rows stay out of totals and sit last in the logger. */
  const isBaseRow = (row) => String(row.type || '').trim().toLowerCase() === 'base';

  const logOrder = (rows) => [...rows.filter((r) => !isBaseRow(r)), ...rows.filter(isBaseRow)];

  /** Total pulls shown in the header: every row except Base, including pending taps. */
  const boxTotal = (rows, pending = {}) => rows
    .filter((r) => !isBaseRow(r))
    .reduce((sum, r) => sum + displayCount(r.count, pending[r.key]), 0);

  const api = {
    BLANK, createPending, displayCount, tap, takeBatch, confirmBatch, failBatch, syncStatus, isRecent,
    mergeRefresh, shouldAutoOpenNote, buildNoteEntry, noteInputs, appendLine, appendNotePair, noteEntries, noteLines, pulledNotes, addedNotes, buildNotesCsv, isBaseRow, logOrder, boxTotal, isNumberedParallel, buildRecap,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BoxState = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
