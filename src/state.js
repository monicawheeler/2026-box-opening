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

  const DONE_STATUS = /^(done|complete|completed|finished)$/i;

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

  const isDoneStatus = (status) => DONE_STATUS.test(String(status || '').trim());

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

  function appendLine(existing, addition) {
    const a = String(addition || '');
    const e = String(existing || '');
    if (!a) return e;
    return e ? e + '\n' + a : a;
  }

  /** Display lines for a row's notes: "Parallel — Note", placeholders dropped. */
  function noteLines({ parallel, notes }) {
    const ps = parallel ? parallel.split('\n') : [];
    const ns = notes ? notes.split('\n') : [];
    const lines = [];
    for (let i = 0; i < Math.max(ps.length, ns.length); i++) {
      if (REFERENCE_NOTE.test(ns[i] || '')) continue;
      const parts = [ps[i], ns[i]].filter((s) => s && s !== BLANK);
      if (parts.length) lines.push(parts.join(' — '));
    }
    return lines;
  }

  const boxTotal = (rows, pending = {}) => rows.reduce((sum, r) => sum + displayCount(r.count, pending[r.key]), 0);

  const api = {
    BLANK, createPending, displayCount, tap, takeBatch, confirmBatch, failBatch, syncStatus, isRecent, isDoneStatus,
    mergeRefresh, shouldAutoOpenNote, buildNoteEntry, noteInputs, appendLine, noteLines, boxTotal,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BoxState = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
