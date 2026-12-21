/**
 * Pure state logic for the box-opening logger.
 * No DOM, no network: runs in Node (tests), the browser, and Apps Script.
 *
 * A row's count has two parts:
 *   serverCount — the last count confirmed by the Sheet
 *   pending     — { queued, inFlight } taps not yet confirmed
 * The UI always shows serverCount + queued + inFlight.
 */
(function (root) {
  'use strict';

  function createPending() {
    return { queued: 0, inFlight: 0 };
  }

  function isHit(row) {
    return String(row && row.type || '').trim().toLowerCase() === 'hit';
  }

  function displayCount(serverCount, entry) {
    const e = entry || createPending();
    return serverCount + e.queued + e.inFlight;
  }

  /** Apply a +1/-1 tap. Ignored if it would push the shown count below zero. */
  function tap(entry, serverCount, delta) {
    if (displayCount(serverCount, entry) + delta < 0) return entry;
    return { queued: entry.queued + delta, inFlight: entry.inFlight };
  }

  /** Move queued taps into one in-flight request. One request per row at a time. */
  function takeBatch(entry) {
    if (entry.inFlight !== 0 || entry.queued === 0) return { entry: entry, delta: 0 };
    return { entry: { queued: 0, inFlight: entry.queued }, delta: entry.queued };
  }

  /** Server accepted the batch and returned the row's new count. */
  function confirmBatch(entry, newServerCount) {
    return { entry: { queued: entry.queued, inFlight: 0 }, serverCount: newServerCount };
  }

  /** Request failed: put the taps back in the queue so the next send retries them. */
  function failBatch(entry) {
    return { queued: entry.queued + entry.inFlight, inFlight: 0 };
  }

  function syncStatus(entry, lastSendFailed) {
    const e = entry || createPending();
    if (e.queued === 0 && e.inFlight === 0) return 'saved';
    return lastSendFailed && e.inFlight === 0 ? 'retry' : 'saving';
  }

  /**
   * Merge a polling refresh into local rows. Server wins, except:
   *  - a row with a batch in flight keeps its local count (the server may or
   *    may not include that batch yet; confirmBatch settles it)
   *  - a row with an open note drawer keeps its local parallel/notes
   */
  function mergeRefresh(localRows, serverRows, opts) {
    const pending = (opts && opts.pending) || {};
    const open = new Set((opts && opts.openNoteKeys) || []);
    const byKey = new Map(localRows.map(function (r) { return [r.key, r]; }));

    return serverRows.map(function (s) {
      const l = byKey.get(s.key);
      if (!l) return Object.assign({}, s);
      const p = pending[s.key];
      const merged = Object.assign({}, s);
      if (p && p.inFlight !== 0) merged.count = l.count;
      if (open.has(s.key)) {
        merged.parallel = l.parallel;
        merged.notes = l.notes;
      }
      return merged;
    });
  }

  function shouldAutoOpenNote(row, delta) {
    return Boolean(row && row.isHit) && delta > 0;
  }

  /** Normalize a note submission. Blank side becomes "—" so E and F lines stay paired. */
  function buildNoteEntry(parallel, note) {
    const p = String(parallel || '').trim();
    const n = String(note || '').trim();
    if (!p && !n) return null;
    return { parallel: p || '—', note: n || '—' };
  }

  function appendLine(existing, addition) {
    const a = String(addition || '');
    const e = String(existing || '');
    if (!a) return e;
    return e ? e + '\n' + a : a;
  }

  function boxTotal(rows, pending) {
    const p = pending || {};
    return rows.reduce(function (sum, r) { return sum + displayCount(r.count, p[r.key]); }, 0);
  }

  const api = {
    createPending, isHit, displayCount, tap, takeBatch, confirmBatch, failBatch,
    syncStatus, mergeRefresh, shouldAutoOpenNote, buildNoteEntry, appendLine, boxTotal,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BoxState = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
