/**
 * DOM wiring: renders rows from the <template>, handles taps, note drawers,
 * batching, retries and polling. All count/merge decisions go through BoxState.
 */
(function () {
  'use strict';

  const S = window.BoxState;
  const api = window.BoxApi;

  const SEND_DELAY_MS = 400;   // group rapid taps into one request
  const RETRY_DELAY_MS = 4000;
  const POLL_MS = 12000;
  const STORAGE_KEY = 'boxLogger.lastBox';

  const ui = {
    select: document.getElementById('box-select'),
    total: document.getElementById('box-total'),
    sync: document.getElementById('sync-button'),
    title: document.getElementById('box-title'),
    message: document.getElementById('app-message'),
    list: document.getElementById('rows'),
    template: document.getElementById('row-template'),
  };

  const app = {
    box: null,
    rows: [],
    rowEls: new Map(),
    openNotes: new Set(),
    pendingByBox: {},
    failedByBox: {},
    touched: new Set(),
    sendTimers: new Map(),
    polling: false,
  };

  // ---- small helpers ----

  const pendingFor = (box) => app.pendingByBox[box] || (app.pendingByBox[box] = {});
  const failedFor = (box) => app.failedByBox[box] || (app.failedByBox[box] = {});
  const entryFor = (box, key) => pendingFor(box)[key] || S.createPending();
  const findRow = (key) => app.rows.find((r) => r.key === key);
  const touchId = (box, key) => box + '::' + key;

  function storage(action, value) {
    try {
      if (action === 'get') return window.localStorage.getItem(STORAGE_KEY);
      window.localStorage.setItem(STORAGE_KEY, value);
    } catch (e) { /* storage unavailable: fine */ }
    return null;
  }

  function showMessage(text) { ui.message.textContent = text || ''; }

  function errorText(err) {
    return (err && err.message) || String(err || 'Something went wrong');
  }

  // ---- rendering ----

  function render() {
    app.rowEls.clear();
    const frag = document.createDocumentFragment();
    app.rows.forEach(function (row, i) {
      const li = ui.template.content.firstElementChild.cloneNode(true);
      li.dataset.key = row.key;
      li.classList.toggle('is-hit', row.isHit);
      li.querySelector('.row-category').textContent = row.category;
      li.querySelector('.row-badge').hidden = !row.isHit;
      li.querySelector('.tap-minus').setAttribute('aria-label', 'Remove one ' + row.category);
      li.querySelector('.tap-plus').setAttribute('aria-label', 'Add one ' + row.category);
      li.querySelector('.row-count').setAttribute('aria-label', row.category + ' count');
      const form = li.querySelector('.note-form');
      form.id = 'note-' + i;
      form.setAttribute('aria-label', 'Note for ' + row.category);
      const toggle = li.querySelector('.note-toggle');
      toggle.setAttribute('aria-controls', form.id);
      toggle.setAttribute('aria-label', 'Note for ' + row.category);
      app.rowEls.set(row.key, li);
      frag.appendChild(li);
    });
    ui.list.replaceChildren(frag);
    app.rows.forEach((r) => updateRow(r.key));
    updateTotal();
  }

  function noteLines(row) {
    const ps = row.parallel ? row.parallel.split('\n') : [];
    const ns = row.notes ? row.notes.split('\n') : [];
    const lines = [];
    for (let i = 0; i < Math.max(ps.length, ns.length); i++) {
      const parts = [ps[i], ns[i]].filter((s) => s && s !== '—');
      if (parts.length) lines.push(parts.join(' — '));
    }
    return lines;
  }

  function updateRow(key) {
    const li = app.rowEls.get(key);
    const row = findRow(key);
    if (!li || !row) return;
    const entry = entryFor(app.box, key);
    const failed = Boolean(failedFor(app.box)[key]);

    li.querySelector('.row-count').textContent = S.displayCount(row.count, entry);

    const status = S.syncStatus(entry, failed);
    const statusEl = li.querySelector('.row-status');
    statusEl.dataset.status = status;
    statusEl.textContent = status === 'saving' ? 'Saving…'
      : status === 'retry' ? 'Not saved'
      : app.touched.has(touchId(app.box, key)) ? 'Saved' : '';
    li.querySelector('.retry').hidden = status !== 'retry';

    const lines = noteLines(row);
    const list = li.querySelector('.note-lines');
    list.replaceChildren.apply(list, lines.map(function (text) {
      const item = document.createElement('li');
      item.textContent = text;
      return item;
    }));
    list.hidden = lines.length === 0;
    const toggle = li.querySelector('.note-toggle');
    if (lines.length) toggle.dataset.count = lines.length; else delete toggle.dataset.count;

    const open = app.openNotes.has(key);
    li.querySelector('.note-form').hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
  }

  function updateTotal() {
    ui.total.textContent = S.boxTotal(app.rows, pendingFor(app.box));
  }

  // ---- counts: tap → queue → batched send ----

  function handleTap(key, delta) {
    const row = findRow(key);
    if (!row) return;
    const box = app.box;
    const pending = pendingFor(box);
    const before = entryFor(box, key);
    const after = S.tap(before, row.count, delta);
    if (after === before) return; // would go below zero
    pending[key] = after;
    app.touched.add(touchId(box, key));
    updateRow(key);
    updateTotal();
    scheduleSend(box, key, SEND_DELAY_MS);
    if (S.shouldAutoOpenNote(row, delta)) openNote(key, true);
  }

  function scheduleSend(box, key, delay) {
    const id = touchId(box, key);
    clearTimeout(app.sendTimers.get(id));
    app.sendTimers.set(id, setTimeout(function () { send(box, key); }, delay));
  }

  function send(box, key) {
    const pending = pendingFor(box);
    const batch = S.takeBatch(pending[key] || S.createPending());
    if (batch.delta === 0) return;
    pending[key] = batch.entry;
    delete failedFor(box)[key];
    if (box === app.box) updateRow(key);

    api.applyDelta(box, key, batch.delta).then(function (res) {
      const confirmed = S.confirmBatch(pending[key], res.count);
      pending[key] = confirmed.entry;
      setServerCount(box, key, confirmed.serverCount);
      if (confirmed.entry.queued !== 0) scheduleSend(box, key, 0);
    }).catch(function (err) {
      pending[key] = S.failBatch(pending[key]);
      failedFor(box)[key] = true;
      if (box === app.box) {
        updateRow(key);
        showMessage('Couldn’t save: ' + errorText(err) + '. Retrying…');
      }
      scheduleSend(box, key, RETRY_DELAY_MS);
    });
  }

  function setServerCount(box, key, count) {
    if (box !== app.box) return; // next load of that box reads fresh counts
    const row = findRow(key);
    if (row) row.count = count;
    updateRow(key);
    updateTotal();
    if (!Object.keys(failedFor(box)).length) showMessage('');
  }

  // ---- notes ----

  function openNote(key, focus) {
    app.openNotes.add(key);
    updateRow(key);
    if (focus) {
      const input = app.rowEls.get(key).querySelector('input[name="parallel"]');
      input.focus({ preventScroll: false });
    }
  }

  function closeNote(key, returnFocus) {
    app.openNotes.delete(key);
    updateRow(key);
    if (returnFocus) app.rowEls.get(key).querySelector('.note-toggle').focus();
  }

  function cancelNote(key, form) {
    delete form.dataset.skipBlurSave;
    form.reset();
    closeNote(key, true);
  }

  function saveNote(key, form, close) {
    const row = findRow(key);
    const entry = S.buildNoteEntry(form.elements.parallel.value, form.elements.note.value);
    if (!row || !entry) { if (close) closeNote(key, true); return; }

    const box = app.box;
    const previous = { parallel: row.parallel, notes: row.notes };
    form.elements.parallel.value = '';
    form.elements.note.value = '';
    row.parallel = S.appendLine(row.parallel, entry.parallel);
    row.notes = S.appendLine(row.notes, entry.note);
    if (close) closeNote(key, true); else updateRow(key);

    api.appendNote(box, key, entry.parallel, entry.note).then(function (res) {
      if (box !== app.box) return;
      const r = findRow(key);
      if (r) { r.parallel = res.parallel; r.notes = res.notes; }
      app.touched.add(touchId(box, key));
      updateRow(key);
    }).catch(function (err) {
      if (box !== app.box) return;
      const r = findRow(key);
      if (r) { r.parallel = previous.parallel; r.notes = previous.notes; }
      // Put the text back so nothing typed is lost.
      form.elements.parallel.value = entry.parallel === '—' ? '' : entry.parallel;
      form.elements.note.value = entry.note === '—' ? '' : entry.note;
      app.openNotes.add(key);
      updateRow(key);
      showMessage('Note not saved: ' + errorText(err) + '. Tap Save to try again.');
    });
  }

  // ---- loading and polling ----

  function loadBox(name) {
    app.box = name;
    app.openNotes.clear();
    app.rows = [];
    ui.list.replaceChildren();
    ui.title.textContent = '';
    showMessage('Loading…');
    storage('set', name);
    return api.getBoxData(name).then(function (data) {
      if (app.box !== name) return;
      app.rows = data.rows;
      ui.title.textContent = data.title;
      document.title = data.title + ' · Box Opening Logger';
      showMessage(data.rows.length ? '' : 'No rows found on this tab.');
      render();
    }).catch(function (err) {
      if (app.box === name) showMessage('Couldn’t load this box: ' + errorText(err));
    });
  }

  function refresh() {
    if (app.polling || !app.box) return Promise.resolve();
    const box = app.box;
    app.polling = true;
    ui.sync.setAttribute('aria-busy', 'true');
    return api.getBoxData(box).then(function (data) {
      if (app.box !== box) return;
      const before = app.rows.map((r) => r.key).join('|');
      app.rows = S.mergeRefresh(app.rows, data.rows, {
        pending: pendingFor(box),
        openNoteKeys: Array.from(app.openNotes),
      });
      if (app.rows.map((r) => r.key).join('|') !== before) {
        render();
      } else {
        app.rows.forEach((r) => updateRow(r.key));
        updateTotal();
      }
    }).catch(function () {
      /* polling errors are quiet; the next poll tries again */
    }).finally(function () {
      app.polling = false;
      ui.sync.removeAttribute('aria-busy');
    });
  }

  function retryFailed() {
    Object.keys(failedFor(app.box)).forEach((key) => scheduleSend(app.box, key, 0));
  }

  // ---- events ----

  ui.list.addEventListener('click', function (event) {
    const li = event.target.closest('.row');
    if (!li) return;
    const key = li.dataset.key;
    const tapBtn = event.target.closest('.tap');
    if (tapBtn) return handleTap(key, Number(tapBtn.dataset.delta));
    if (event.target.closest('.note-toggle')) {
      return app.openNotes.has(key) ? closeNote(key) : openNote(key, true);
    }
    if (event.target.closest('.retry')) return scheduleSend(app.box, key, 0);
    if (event.target.closest('.note-cancel')) cancelNote(key, event.target.closest('.note-form'));
  });

  // Tapping Cancel or Save blurs the input first (iOS gives no relatedTarget),
  // so flag the form to skip the blur auto-save; the button's own action wins.
  ui.list.addEventListener('pointerdown', function (event) {
    const btn = event.target.closest('.note-cancel, .note-save');
    if (btn) btn.form.dataset.skipBlurSave = 'true';
  });

  ui.list.addEventListener('submit', function (event) {
    event.preventDefault();
    const form = event.target;
    delete form.dataset.skipBlurSave;
    saveNote(form.closest('.row').dataset.key, form, true);
  });

  // Enter in Parallel moves to Note instead of submitting.
  ui.list.addEventListener('keydown', function (event) {
    const form = event.target.closest && event.target.closest('.note-form');
    if (event.key === 'Escape' && form) {
      form.dataset.skipBlurSave = 'true';
      return cancelNote(form.closest('.row').dataset.key, form);
    }
    if (event.key === 'Enter' && event.target.name === 'parallel') {
      event.preventDefault();
      event.target.form.elements.note.focus();
    }
  });

  // Auto-save when focus leaves the drawer.
  ui.list.addEventListener('focusout', function (event) {
    const form = event.target.closest('.note-form');
    if (!form || form.contains(event.relatedTarget)) return;
    if (form.dataset.skipBlurSave) { delete form.dataset.skipBlurSave; return; }
    saveNote(form.closest('.row').dataset.key, form, false);
  });

  ui.select.addEventListener('change', function () { loadBox(ui.select.value); });

  ui.sync.addEventListener('click', function () {
    retryFailed();
    refresh();
  });

  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible') refresh();
  });

  window.addEventListener('beforeunload', function (event) {
    const unsaved = Object.values(app.pendingByBox).some(function (byKey) {
      return Object.values(byKey).some((e) => e.queued !== 0 || e.inFlight !== 0);
    });
    if (unsaved) event.preventDefault();
  });

  setInterval(function () {
    if (document.visibilityState === 'visible') refresh();
  }, POLL_MS);

  // ---- start ----

  api.listBoxes().then(function (boxes) {
    ui.select.replaceChildren.apply(ui.select, boxes.map(function (b) {
      const opt = document.createElement('option');
      opt.value = b.name;
      opt.textContent = b.title;
      return opt;
    }));
    ui.select.disabled = false;
    if (!boxes.length) return showMessage('No set tabs found.');
    const last = storage('get');
    const start = boxes.some((b) => b.name === last) ? last : boxes[0].name;
    ui.select.value = start;
    loadBox(start);
  }).catch(function (err) {
    showMessage('Couldn’t reach the sheet: ' + errorText(err));
  });
})();
