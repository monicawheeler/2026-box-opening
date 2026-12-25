/**
 * Read-only display (?view=display). Polls the box a phone last opened (or a
 * pinned ?box=Name), shows counts as tiles and a feed of pulled entries with
 * notes, newest first. Nothing here writes to the sheet.
 */
(function () {
  'use strict';

  const S = window.BoxState;
  const api = window.BoxApi;

  const POLL_MS = 4000;
  const HIGHLIGHT_MS = 2500;

  const $ = (id) => document.getElementById(id);
  const ui = {
    title: $('d-title'),
    base: $('d-base'),
    total: $('d-total'),
    hits: $('d-hits'),
    status: $('d-status'),
    tiles: $('d-tiles'),
    feed: $('d-feed'),
    feedBox: document.querySelector('.feed'),
    feedCount: $('d-feed-count'),
    empty: $('d-empty'),
    message: $('d-message'),
    tileTemplate: $('tile-template'),
    feedTemplate: $('feed-template'),
  };

  const view = { box: null, rows: [], tiles: new Map(), feed: [] };

  /** URL parameters: inside Apps Script the page's own location is Google's frame, not the link. */
  function readParams() {
    const gs = window.google && window.google.script;
    if (gs && gs.url) return new Promise((resolve) => gs.url.getLocation((loc) => resolve(loc.parameter || {})));
    return Promise.resolve(Object.fromEntries(new URLSearchParams(window.location.search)));
  }

  const sum = (rows, keep) => rows.filter(keep).reduce((n, r) => n + r.count, 0);
  /** Base cards aren't counted one by one: no Base tile, and Base stays out of the total. */
  const tileRows = (rows) => rows.filter((r) => !S.isBaseRow(r));
  const noteText = (e) => [e.parallel, e.note].filter(Boolean).join(' — ');

  function flash(el, className) {
    el.classList.remove(className);
    void el.offsetWidth; // restart the transition/animation
    el.classList.add(className);
    setTimeout(() => el.classList.remove(className), HIGHLIGHT_MS);
  }

  // ---- rendering ----

  function renderHeader(data) {
    ui.title.textContent = data.title;
    ui.total.textContent = S.boxTotal(data.rows);
    ui.base.hidden = !data.baseTotal;
    ui.base.textContent = data.baseTotal ? 'Base set · ' + data.baseTotal + ' cards' : '';
    ui.hits.textContent = sum(data.rows, (r) => r.isHit);
    ui.status.textContent = data.status || '—';
    ui.status.dataset.done = String(Boolean(data.done));
    document.title = data.title + ' · Box Opening Display';
  }

  function buildTile(row) {
    const li = ui.tileTemplate.content.firstElementChild.cloneNode(true);
    li.querySelector('.tile-name').textContent = row.category;
    li.querySelector('.tile-tag').hidden = !row.isHit;
    const count = li.querySelector('.tile-count');
    view.tiles.set(row.key, { li, count });
    return li;
  }

  function updateTile(row, previousCount) {
    const tile = view.tiles.get(row.key);
    tile.count.textContent = row.count;
    tile.li.classList.toggle('is-zero', row.count === 0);
    if (previousCount !== undefined && row.count > previousCount) flash(tile.li, 'is-up');
  }

  function renderTiles(rows, previous) {
    const sameRows = rows.map((r) => r.key).join('|') === previous.map((r) => r.key).join('|') && view.tiles.size > 0;
    if (!sameRows) {
      view.tiles.clear();
      ui.tiles.replaceChildren(...rows.map(buildTile));
    }
    const before = new Map(previous.map((r) => [r.key, r.count]));
    rows.forEach((row) => updateTile(row, sameRows ? before.get(row.key) : undefined));
  }

  function buildFeedItem(entry) {
    const li = ui.feedTemplate.content.firstElementChild.cloneNode(true);
    li.classList.toggle('is-hit', entry.isHit);
    li.querySelector('.feed-cat').textContent = entry.category;
    li.querySelector('.feed-text').textContent = noteText(entry);
    return li;
  }

  const overflows = (el) => el.scrollHeight > el.clientHeight + 1;

  /**
   * Fit the feed to its box: normal view if it fits, else the slim view, else
   * scroll. Container queries can't see content overflow, so this measures.
   * Both measurements happen before the browser paints, so there's no flicker.
   */
  function fitFeed() {
    ui.feedBox.classList.remove('is-compact');
    if (overflows(ui.feed)) ui.feedBox.classList.add('is-compact');
    const scrolls = overflows(ui.feed);
    ui.feed.tabIndex = scrolls ? 0 : -1; // keyboard users can scroll it when needed
  }

  /** newEntries: added since the last poll; they go on top and get highlighted. */
  function renderFeed(newEntries) {
    const items = view.feed.map(buildFeedItem);
    ui.feed.replaceChildren(...items);
    items.slice(0, newEntries.length).forEach((li) => flash(li, 'is-new'));
    ui.empty.hidden = view.feed.length > 0;
    ui.feedCount.textContent = view.feed.length ? '(' + view.feed.length + ')' : '';
    fitFeed();
    if (newEntries.length) ui.feed.scrollTop = 0; // newest are on top
  }

  // ---- data ----

  function apply(data) {
    if (!data) {
      ui.message.textContent = 'No set tabs found.';
      return;
    }
    ui.message.textContent = '';
    const boxChanged = data.name !== view.box;
    const previous = boxChanged ? [] : view.rows;

    renderHeader(data);
    renderTiles(tileRows(data.rows), tileRows(previous));

    let added = [];
    const notesRemoved = S.pulledNotes(data.rows).length < S.pulledNotes(previous).length;
    if (boxChanged || notesRemoved) {
      view.feed = S.pulledNotes(data.rows).reverse(); // no timestamps: sheet order, last row first
    } else {
      added = S.addedNotes(previous, data.rows).reverse();
      view.feed = added.concat(view.feed);
    }
    view.box = data.name;
    view.rows = data.rows;
    renderFeed(added);
  }

  function poll(pinnedBox) {
    api.getDisplayData(pinnedBox || null)
      .then(apply)
      .catch((err) => { ui.message.textContent = 'Reconnecting… ' + ((err && err.message) || ''); })
      .finally(() => setTimeout(() => poll(pinnedBox), POLL_MS));
  }

  new ResizeObserver(fitFeed).observe(ui.feedBox);
  readParams().then((params) => poll(params.box));
})();
