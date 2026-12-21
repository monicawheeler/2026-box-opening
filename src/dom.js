/**
 * UI wiring: renders rows from the <template>, handles taps, note drawers,
 * batched sends, retries and polling. Decisions about counts, merging and
 * notes go through BoxState; this file only moves data to and from the DOM.
 */
(function () {
  'use strict';

  const S = window.BoxState;
  const api = window.BoxApi;

  const SEND_DELAY_MS = 400; // groups rapid taps into one request
  const RETRY_DELAY_MS = 4000;
  const POLL_MS = 12000;
  const SAVED_VISIBLE_MS = 2000; // "Saved" shows briefly, then fades
  const LAST_BOX_KEY = 'boxLogger.lastBox';
  const STATUS_TEXT = { idle: '', saving: 'Saving…', saved: 'Saved', retry: 'Not saved' };

  const $ = (id) => document.getElementById(id);
  const ui = {
    select: $('box-select'),
    total: $('box-total'),
    sync: $('sync-button'),
    title: $('box-title'),
    message: $('app-message'),
    list: $('rows'),
    template: $('row-template'),
    statusBadge: $('box-status-badge'),
    statusField: $('box-status'),
    statusOptions: $('box-status-options'),
    statusReadonly: $('box-status-readonly'),
  };

  const app = {
    box: null,
    boxes: [],           // [{ name, title, status }] for the dropdown
    meta: null,          // { status, statusOptions, statusEditable } for the open box
    statusSaving: false,
    rows: [],
    rowParts: new Map(), // key → cached elements for that row
    openNotes: new Set(),
    stores: {},          // box → { pending, failed, savedAt }
    sendTimers: new Map(),
    refreshing: false,
  };

  // ---- small helpers ----

  /** Per-box sync state survives switching boxes while requests finish. */
  const storeFor = (box) => app.stores[box] || (app.stores[box] = { pending: {}, failed: new Set(), savedAt: {} });
  const findRow = (key) => app.rows.find((r) => r.key === key);
  const rowKeyOf = (el) => el.closest('.row').dataset.key;
  const errorText = (err) => (err && err.message) || String(err || 'Something went wrong');

  function setMessage(text, tone = 'error') {
    ui.message.textContent = text || '';
    ui.message.dataset.tone = tone;
  }

  const lastBox = {
    get() { try { return localStorage.getItem(LAST_BOX_KEY); } catch (e) { return null; } },
    set(name) { try { localStorage.setItem(LAST_BOX_KEY, name); } catch (e) { /* private mode: fine */ } },
  };

  // ---- rendering ----

  function buildRow(row, index) {
    const li = ui.template.content.firstElementChild.cloneNode(true);
    const q = (sel) => li.querySelector(sel);
    const parts = {
      li,
      count: q('.row-count'),
      status: q('.row-status'),
      toggle: q('.note-toggle'),
      noteCount: q('.note-count'),
      form: q('.note-form'),
      lines: q('.note-lines'),
    };
    li.dataset.key = row.key;
    li.classList.toggle('is-hit', row.isHit);
    q('.row-category').textContent = row.category;
    q('.row-badge').hidden = !row.isHit;
    q('.tap-minus').setAttribute('aria-label', 'Remove one ' + row.category);
    q('.tap-plus').setAttribute('aria-label', '+1 ' + row.category);
    parts.count.setAttribute('aria-label', row.category + ' count');
    parts.form.id = 'note-' + index;
    parts.toggle.setAttribute('aria-controls', parts.form.id);
    app.rowParts.set(row.key, parts);
    return li;
  }

  function render() {
    app.rowParts.clear();
    ui.list.replaceChildren(...app.rows.map(buildRow));
    updateAll();
  }

  function updateRow(key) {
    const parts = app.rowParts.get(key);
    const row = findRow(key);
    if (!parts || !row) return;
    const store = storeFor(app.box);
    const entry = store.pending[key];

    parts.count.textContent = S.displayCount(row.count, entry);

    const status = S.syncStatus(entry, {
      failed: store.failed.has(key),
      recentlySaved: S.isRecent(store.savedAt[key], Date.now(), SAVED_VISIBLE_MS),
    });
    parts.status.dataset.status = status;
    if (status !== 'idle') parts.status.textContent = STATUS_TEXT[status]; // idle keeps the text so it can fade

    const lines = S.noteLines(row);
    parts.lines.replaceChildren(...lines.map((text) => Object.assign(document.createElement('li'), { textContent: text })));
    parts.lines.hidden = lines.length === 0;
    parts.noteCount.textContent = lines.length;
    parts.noteCount.hidden = lines.length === 0;
    parts.toggle.setAttribute('aria-label', 'Notes for ' + row.category + (lines.length ? ', ' + lines.length + ' saved' : ''));

    const open = app.openNotes.has(key);
    parts.form.hidden = !open;
    parts.toggle.setAttribute('aria-expanded', String(open));
  }

  function updateTotal() {
    ui.total.textContent = S.boxTotal(app.rows, storeFor(app.box).pending);
  }

  function updateAll() {
    app.rows.forEach((r) => updateRow(r.key));
    updateTotal();
  }

  /** Show "Saved" for a moment, then let it fade. */
  function markSaved(box, key) {
    storeFor(box).savedAt[key] = Date.now();
    if (box === app.box) updateRow(key);
    setTimeout(() => { if (box === app.box) updateRow(key); }, SAVED_VISIBLE_MS + 50);
  }

  // ---- box list and status ----

  const boxLabel = (b) => b.name + (S.isDoneStatus(b.status) ? ' ✓' : '');

  function renderBoxList() {
    ui.select.replaceChildren(...app.boxes.map((b) => new Option(boxLabel(b), b.name)));
    if (app.box) ui.select.value = app.box;
  }

  function renderStatus() {
    const meta = app.meta;
    ui.statusField.hidden = !meta;
    ui.statusBadge.hidden = !meta || !meta.status;
    if (!meta) return;

    ui.statusBadge.textContent = meta.status;
    ui.statusBadge.dataset.done = String(S.isDoneStatus(meta.status));

    const listed = app.boxes.find((b) => b.name === app.box);
    if (listed && listed.status !== meta.status) {
      listed.status = meta.status;
      renderBoxList();
    }

    ui.statusOptions.hidden = !meta.statusEditable;
    ui.statusReadonly.hidden = meta.statusEditable;
    if (!meta.statusEditable) {
      ui.statusReadonly.textContent = (meta.status || 'No status') + ' — set by a formula in the sheet.';
      return;
    }
    const current = meta.status;
    const existing = [...ui.statusOptions.querySelectorAll('input')].map((i) => i.value).join('|');
    if (existing !== meta.statusOptions.join('|')) {
      ui.statusOptions.replaceChildren(...meta.statusOptions.map((option) => {
        const label = document.createElement('label');
        const input = Object.assign(document.createElement('input'), { type: 'radio', name: 'box-status', value: option });
        label.append(input, option);
        return label;
      }));
    }
    ui.statusOptions.querySelectorAll('input').forEach((input) => {
      input.checked = input.value === current;
    });
  }

  function setBoxStatus(status) {
    const box = app.box;
    const previous = app.meta.status;
    app.meta.status = status;
    app.statusSaving = true;
    renderStatus();
    api.setBoxStatus(box, status)
      .then((res) => {
        if (box !== app.box) return;
        app.meta.status = res.status;
        renderStatus();
      })
      .catch((err) => {
        if (box !== app.box) return;
        app.meta.status = previous;
        renderStatus();
        setMessage('Couldn’t update box status: ' + errorText(err));
      })
      .finally(() => { app.statusSaving = false; });
  }

  // ---- counts: tap → queue → batched send ----

  function handleTap(key, delta) {
    const row = findRow(key);
    if (!row) return;
    const store = storeFor(app.box);
    const before = store.pending[key] || S.createPending();
    const after = S.tap(before, row.count, delta);
    if (after === before) return; // would go below zero
    store.pending[key] = after;
    updateRow(key);
    updateTotal();
    scheduleSend(app.box, key, SEND_DELAY_MS);
    if (S.shouldAutoOpenNote(row, delta)) openNote(key);
  }

  function scheduleSend(box, key, delay) {
    const id = box + '::' + key;
    clearTimeout(app.sendTimers.get(id));
    app.sendTimers.set(id, setTimeout(() => send(box, key), delay));
  }

  function send(box, key) {
    const store = storeFor(box);
    const batch = S.takeBatch(store.pending[key] || S.createPending());
    if (batch.delta === 0) return;
    store.pending[key] = batch.entry;
    store.failed.delete(key);
    if (box === app.box) updateRow(key);

    api.applyDelta(box, key, batch.delta)
      .then((res) => {
        const confirmed = S.confirmBatch(store.pending[key], res.count);
        store.pending[key] = confirmed.entry;
        if (confirmed.entry.queued !== 0) scheduleSend(box, key, 0);
        if (box !== app.box) return; // that box reloads fresh counts when reopened
        const row = findRow(key);
        if (row) row.count = confirmed.serverCount;
        if (confirmed.entry.queued === 0) markSaved(box, key);
        else updateRow(key);
        updateTotal();
        if (!store.failed.size) setMessage('');
      })
      .catch((err) => {
        store.pending[key] = S.failBatch(store.pending[key]);
        store.failed.add(key);
        scheduleSend(box, key, RETRY_DELAY_MS);
        if (box !== app.box) return;
        updateRow(key);
        setMessage('Couldn’t save: ' + errorText(err) + '. Retrying…');
      });
  }

  function retryFailed() {
    storeFor(app.box).failed.forEach((key) => scheduleSend(app.box, key, 0));
  }

  // ---- notes ----

  function openNote(key) {
    app.openNotes.add(key);
    updateRow(key);
    app.rowParts.get(key).form.elements.parallel.focus();
  }

  function closeNote(key) {
    app.openNotes.delete(key);
    updateRow(key);
    app.rowParts.get(key).toggle.focus(); // keep keyboard/screen reader place
  }

  function cancelNote(key, form) {
    delete form.dataset.skipBlurSave;
    form.reset();
    closeNote(key);
  }

  /** Optimistically append the note, then confirm with the server. close: collapse the drawer. */
  function saveNote(key, form, close) {
    const row = findRow(key);
    const entry = S.buildNoteEntry(form.elements.parallel.value, form.elements.note.value);
    if (!row || !entry) {
      if (close) closeNote(key);
      return;
    }

    const box = app.box;
    const previous = { parallel: row.parallel, notes: row.notes };
    form.reset();
    row.parallel = S.appendLine(row.parallel, entry.parallel);
    row.notes = S.appendLine(row.notes, entry.note);
    if (close) closeNote(key);
    else updateRow(key);

    api.appendNote(box, key, entry.parallel, entry.note)
      .then((res) => {
        if (box !== app.box) return;
        Object.assign(findRow(key) || {}, { parallel: res.parallel, notes: res.notes });
        markSaved(box, key);
      })
      .catch((err) => {
        if (box !== app.box) return;
        Object.assign(findRow(key) || {}, previous);
        const inputs = S.noteInputs(entry); // put the text back so nothing typed is lost
        form.elements.parallel.value = inputs.parallel;
        form.elements.note.value = inputs.note;
        app.openNotes.add(key);
        updateRow(key);
        setMessage('Note not saved: ' + errorText(err) + '. Tap Save to try again.');
      });
  }

  // ---- loading and polling ----

  function loadBox(name) {
    app.box = name;
    app.rows = [];
    app.meta = null;
    app.openNotes.clear();
    renderStatus();
    ui.list.replaceChildren();
    ui.title.textContent = '';
    setMessage('Loading…', 'info');
    lastBox.set(name);
    return api.getBoxData(name)
      .then((data) => {
        if (app.box !== name) return;
        app.rows = data.rows;
        app.meta = { status: data.status, statusOptions: data.statusOptions, statusEditable: data.statusEditable };
        ui.title.textContent = data.title;
        document.title = data.title + ' · Box Opening Logger';
        setMessage(data.rows.length ? '' : 'No rows found on this tab.');
        render();
        renderStatus();
      })
      .catch((err) => {
        if (app.box === name) setMessage('Couldn’t load this box: ' + errorText(err));
      });
  }

  function refresh() {
    if (app.refreshing || !app.box) return;
    const box = app.box;
    app.refreshing = true;
    ui.sync.setAttribute('aria-busy', 'true');
    api.getBoxData(box)
      .then((data) => {
        if (app.box !== box) return;
        const keysBefore = app.rows.map((r) => r.key).join('|');
        app.rows = S.mergeRefresh(app.rows, data.rows, {
          pending: storeFor(box).pending,
          openNoteKeys: [...app.openNotes],
        });
        if (app.rows.map((r) => r.key).join('|') === keysBefore) updateAll();
        else render();
        if (app.meta && !app.statusSaving) {
          app.meta = { status: data.status, statusOptions: data.statusOptions, statusEditable: data.statusEditable };
          renderStatus();
        }
      })
      .catch(() => { /* quiet: the next poll tries again */ })
      .finally(() => {
        app.refreshing = false;
        ui.sync.removeAttribute('aria-busy');
      });
  }

  // ---- events ----

  ui.list.addEventListener('click', (event) => {
    const target = event.target;
    if (!target.closest('.row')) return;
    const key = rowKeyOf(target);
    const tapButton = target.closest('.tap');
    if (tapButton) handleTap(key, Number(tapButton.dataset.delta));
    else if (target.closest('.note-toggle')) app.openNotes.has(key) ? closeNote(key) : openNote(key);
    else if (target.closest('.note-cancel')) cancelNote(key, target.closest('.note-form'));
  });

  ui.list.addEventListener('submit', (event) => {
    event.preventDefault();
    const form = event.target;
    delete form.dataset.skipBlurSave;
    saveNote(rowKeyOf(form), form, true);
  });

  ui.list.addEventListener('keydown', (event) => {
    const form = event.target.form;
    if (!form) return;
    if (event.key === 'Escape') {
      cancelNote(rowKeyOf(form), form);
    } else if (event.key === 'Enter' && event.target.name === 'parallel') {
      event.preventDefault(); // Enter in Parallel moves to Note instead of submitting
      form.elements.note.focus();
    }
  });

  // Cancel/Save blur the input before their click (iOS reports no relatedTarget),
  // so mark the form to skip that blur's auto-save and let the button decide.
  ui.list.addEventListener('pointerdown', (event) => {
    const button = event.target.closest('.note-cancel, .note-save');
    if (button) button.form.dataset.skipBlurSave = 'true';
  });

  // Auto-save when focus leaves the drawer for anywhere else.
  ui.list.addEventListener('focusout', (event) => {
    const form = event.target.form;
    if (!form || form.contains(event.relatedTarget)) return;
    if (form.dataset.skipBlurSave) {
      delete form.dataset.skipBlurSave;
      return;
    }
    saveNote(rowKeyOf(form), form, false);
  });

  ui.select.addEventListener('change', () => loadBox(ui.select.value));

  ui.statusOptions.addEventListener('change', (event) => setBoxStatus(event.target.value));

  ui.sync.addEventListener('click', () => {
    retryFailed();
    refresh();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') refresh();
  });

  window.addEventListener('beforeunload', (event) => {
    const unsaved = Object.values(app.stores).some((store) =>
      Object.values(store.pending).some((e) => e.queued !== 0 || e.inFlight !== 0));
    if (!unsaved) return;
    event.preventDefault();
    event.returnValue = ''; // Safari still needs this
  });

  setInterval(() => {
    if (document.visibilityState === 'visible') refresh();
  }, POLL_MS);

  // ---- start ----

  api.listBoxes()
    .then((boxes) => {
      app.boxes = boxes;
      ui.select.disabled = false;
      if (!boxes.length) return setMessage('No set tabs found.');
      const saved = lastBox.get();
      const start = boxes.some((b) => b.name === saved) ? saved : boxes[0].name;
      app.box = start;
      renderBoxList();
      loadBox(start);
    })
    .catch((err) => setMessage('Couldn’t reach the sheet: ' + errorText(err)));
})();
