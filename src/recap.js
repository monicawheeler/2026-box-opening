/**
 * End-of-day recap (?view=recap). Reads every set tab once, works out the
 * numbers with BoxState.buildRecap, and renders. Read-only; Refresh re-reads.
 */
(function () {
  'use strict';

  const S = window.BoxState;
  const api = window.BoxApi;

  const KIND_TITLES = { auto: 'Autographs', sketch: 'Sketches', hit: 'Other hits', numbered: 'Numbered parallels' };

  const $ = (id) => document.getElementById(id);
  const ui = {
    refresh: $('r-refresh'),
    updated: $('r-updated'),
    message: $('r-message'),
    done: $('r-done'),
    totalBoxes: $('r-total-boxes'),
    pulls: $('r-pulls'),
    hits: $('r-hits'),
    numbered: $('r-numbered'),
    skipped: $('r-skipped'),
    gallery: $('r-gallery'),
    galleryEmpty: $('r-gallery-empty'),
    inserts: $('r-inserts'),
    insertsEmpty: $('r-inserts-empty'),
    boxes: document.querySelector('#r-boxes tbody'),
    boxesTable: $('r-boxes'),
    boxesEmpty: $('r-boxes-empty'),
    hitTemplate: $('hit-template'),
  };

  const el = (tag, props = {}, children = []) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  };

  function setMessage(text, tone = 'info') {
    ui.message.textContent = text;
    ui.message.dataset.tone = tone;
  }

  // ---- rendering ----

  function renderStats(r) {
    ui.done.textContent = r.boxesDone;
    ui.totalBoxes.textContent = r.boxesTotal;
    ui.pulls.textContent = r.totalPulls;
    ui.hits.textContent = r.hits;
    ui.numbered.textContent = r.numbered;
    ui.skipped.hidden = r.skipped.length === 0;
    ui.skipped.textContent = 'Not included: ' + r.skipped.join(', ') + ' (Skip recap is ticked on ' + (r.skipped.length === 1 ? 'that tab' : 'those tabs') + ').';
  }

  function hitCard(entry) {
    const li = ui.hitTemplate.content.firstElementChild.cloneNode(true);
    // With no note, the parallel becomes the main line instead of repeating in the label.
    const label = entry.note ? [entry.category, entry.parallel].filter(Boolean).join(' · ') : entry.category;
    li.querySelector('.hit-label').textContent = label;
    li.querySelector('.hit-note').textContent = entry.note || entry.parallel;
    li.querySelector('.hit-box').textContent = entry.boxTitle;
    return li;
  }

  /** One group per kind, in the order buildRecap already sorted them. */
  function renderGallery(gallery) {
    const groups = new Map();
    gallery.forEach((entry) => {
      if (!groups.has(entry.kind)) groups.set(entry.kind, []);
      groups.get(entry.kind).push(entry);
    });
    ui.gallery.replaceChildren(...[...groups].map(([kind, entries]) => el('section', { className: 'r-group' }, [
      el('h3', { textContent: KIND_TITLES[kind] + ' (' + entries.length + ')' }),
      el('ul', {}, entries.map(hitCard)),
    ])));
    ui.galleryEmpty.hidden = gallery.length > 0;
  }

  function renderInserts(inserts) {
    const max = Math.max(1, ...inserts.map((i) => i.count));
    ui.inserts.replaceChildren(...inserts.map((item) => {
      const fill = el('span', { className: 'r-bar-fill' });
      fill.style.width = Math.round((item.count / max) * 100) + '%';
      return el('li', { className: 'r-bar' }, [
        el('span', { className: 'r-bar-name', textContent: item.category }),
        el('span', { className: 'r-bar-count', textContent: item.count }),
        el('span', { className: 'r-bar-track', ariaHidden: 'true' }, [fill]),
      ]);
    }));
    ui.insertsEmpty.hidden = inserts.length > 0;
  }

  function renderBoxes(boxes) {
    ui.boxes.replaceChildren(...boxes.map((b) => {
      const pill = el('span', { className: 'r-pill', textContent: b.status || (b.done ? 'Done' : 'In progress') });
      pill.dataset.done = String(b.done);
      return el('tr', {}, [
        el('td', { className: 'r-box-name', textContent: b.name }),
        el('td', { className: 'num', textContent: b.pulls }),
        el('td', { className: 'num hits', textContent: b.hits }),
        el('td', {}, [pill]),
      ]);
    }));
    ui.boxesTable.hidden = boxes.length === 0;
    ui.boxesEmpty.hidden = boxes.length > 0;
  }

  // ---- data ----

  function load() {
    if (ui.refresh.getAttribute('aria-busy') === 'true') return;
    ui.refresh.setAttribute('aria-busy', 'true');
    api.getAllBoxData()
      .then((boxes) => {
        const recap = S.buildRecap(boxes);
        renderStats(recap);
        renderGallery(recap.gallery);
        renderInserts(recap.topInserts);
        renderBoxes(recap.boxList);
        setMessage(boxes.length ? '' : 'No set tabs found.');
        ui.updated.textContent = 'Updated ' + new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
      })
      .catch((err) => setMessage('Couldn’t load the recap: ' + ((err && err.message) || err), 'error'))
      .finally(() => ui.refresh.removeAttribute('aria-busy'));
  }

  ui.refresh.addEventListener('click', load);
  load();
})();
