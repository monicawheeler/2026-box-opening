# Box Opening Logger

A mobile-first web app for logging trading card pulls during a live box opening, with two people tapping at the same time on separate phones and every count landing in a Google Sheet.

## The brief

Opening a stack of boxes produces a lot of information worth keeping: how many of each insert came out, which hits were pulled, and the print run and card name of each card logged. That record serves two purposes:

- **Personal review:** what each box actually produced, compared across sets and from one opening to the next.
- **Business listings:** an inventory of pulls, with print runs and card names, ready to turn into product listings.

The record already lives in a Google Sheet with one tab per set, listing every insert and hit category with columns for counts and details. Filling that in by hand during an opening is slow and error-prone, so the goal was a tool that:

- **Logs a pull in one tap.** Each category gets a running count for the box, not a pack-by-pack log.
- **Captures the details of every pull.** Any category can take a print run (e.g., /50) and a card name (e.g., Luke and Leia); on Hit rows, +1 opens that form right away.
- **Works for two people at once.** Two phones tapping at nearly the same moment must never overwrite each other.
- **Keeps the sheet as the source of truth.** No second database; the spreadsheet stays the record.
- **Can be reused.** New boxes are just new tabs in the same layout, so the same app works for every future opening.

It was first built for a 15-box opening and held up in real use: two near-simultaneous taps on the same row both counted.

## At a glance

| | |
|---|---|
| **Front end** | Vanilla HTML, CSS and JavaScript. No framework or runtime libraries. |
| **Back end** | Google Apps Script web app bound to the spreadsheet |
| **Data** | The Google Sheet itself (one tab per box) |
| **Hosting** | Apps Script HTML Service: no separate host, no CORS |
| **Concurrency** | Incremental deltas plus `LockService` on the server |
| **Sync** | Optimistic UI, batched sends, polling |
| **Tests** | 49 unit and contract tests on Node's built-in runner (`node --test`), no dependencies |
| **Deploy** | `clasp`, with a build step that inlines CSS and JS |

## Getting started

### What you need

- Node 20 or newer
- A Google account, and a Google Sheet laid out as described in [The sheet as the database](#the-sheet-as-the-database)
- [`clasp`](https://github.com/google/clasp): `npm install -g @google/clasp`

### Set up

1. Turn on the Google Apps Script API at script.google.com/home/usersettings.
2. Run `clasp login`.
3. In your sheet, open Extensions → Apps Script → Project Settings and copy the Script ID.
4. Copy `.clasp.example.json` to `.clasp.json` and paste the Script ID into it. (`.clasp.json` and `.deployment-id` are git-ignored.)
5. Run `npm test`, then `npm run push`.

### First deployment (once)

1. Run `clasp open-script`, then choose Deploy → New deployment → Web app.
2. Set **Execute as** to *User accessing the web app* and **Who has access** to *Anyone with Google account*. Authorize when asked.
3. Save the deployment ID: `echo "<id>" > .deployment-id`

After that, `npm run deploy` updates the same deployment, so the URL never changes.

### Commands

```sh
npm test         # unit + contract tests
npm run dev      # open the logger with a fake in-browser server (add ?fail to test retries)
npm run push     # test, build dist/, clasp push
npm run deploy   # push, then update the existing web app deployment
```

Open `src/Display.html` directly to see the display page with the same fake server.

### Using it

- **Logger:** the web app URL. Pick a box, tap +1 per pull. On a Hit row, +1 opens the note form with the keyboard ready.
- **Display:** the same URL plus `?view=display`. It follows whichever box a phone opened last; add `&box=<tab name>` to pin one.
- **Done:** "Mark this box as Done" at the bottom of each box.
- **Export:** "Export all notes (CSV)" at the bottom of each box downloads every pulled entry that has notes.
- **Recap:** the same URL plus `?view=recap`. End-of-day totals across every box, a Hits gallery, top inserts and a box-by-box list. Tap Refresh to re-read the sheet.

## Architecture

Everything runs inside Google: the pages are served by Apps Script, call the server through `google.script.run`, and read and write the sheet the page belongs to.

```mermaid
flowchart LR
  subgraph Clients["Browsers"]
    P1["Phone 1: logger"]
    P2["Phone 2: logger"]
    D["Laptop: display<br/>?view=display"]
  end

  subgraph GAS["Apps Script web app"]
    R["doGet<br/>serves Index or Display"]
    API["Public functions<br/>applyDelta · appendNote · setBoxDone<br/>getBoxData · listBoxes · getAllBoxData<br/>getDisplayData · setCurrentBox"]
    L["LockService<br/>script lock"]
    PR["Script Properties<br/>currentBox"]
  end

  S[("Google Sheet<br/>one tab per box")]

  P1 -- "google.script.run" --> API
  P2 -- "google.script.run" --> API
  D -- "poll every 4s" --> API
  R -. "HTML" .-> Clients
  API -- "writes" --> L --> S
  API -- "reads" --> S
  API <--> PR
```

### Code layout

The same pure modules run in three places, which is what makes the logic testable without a browser or Google.

```mermaid
flowchart TB
  subgraph Pure["Pure modules (no DOM, no network)"]
    ST["state.js<br/>tally math, sync queue, merge,<br/>notes, CSV, totals"]
    SH["sheet.js<br/>the sheet contract:<br/>cells, columns, parsing"]
  end
  subgraph Browser
    DOM["dom.js: logger UI"]
    DIS["display.js: display UI"]
    API["api.js: Promise wrapper<br/>around google.script.run"]
  end
  subgraph Server
    CODE["Code.gs"]
  end
  subgraph Node
    T["tests/*.test.js"]
  end
  ST --> DOM & DIS & CODE & T
  SH --> CODE & T
  API --> DOM & DIS
```

```
src/
  state.js       pure logic: deltas, batching, merge, notes, CSV, totals
  sheet.js       the sheet contract: cell addresses, columns, row parsing
  api.js         Promise wrapper around google.script.run
  dom.js         logger UI
  display.js     read-only display UI
  recap.js       end-of-day recap UI
  mock.js        fake server for local dev (left out of the build)
  Index.html     logger markup (row and drawer <template>s)
  Display.html   display markup
  Recap.html     recap markup
  tokens.css     palette and base styles shared by both pages
  styles.css     logger styles
  display.css    display styles
  recap.css      recap styles
gas/
  Code.gs        Apps Script web app
  appsscript.json
scripts/
  build.js       inlines CSS/JS into each page and writes dist/ for clasp
  deploy.js      redeploys the same deployment ID
tests/
  state.test.js  sheet.test.js  api.test.js  recap.test.js  contract.test.js
```

## Key flows

### A tap

The count changes on screen immediately. Taps are grouped for 400 ms, then sent as one delta. The server applies it under a lock and returns the row's real count, which may include the other phone's taps.

```mermaid
sequenceDiagram
  participant U as Phone 1
  participant J as Phone 2
  participant G as Code.gs
  participant L as LockService
  participant S as Sheet

  U->>U: +1, +1 (shows +2 now, "Saving…")
  J->>J: +1
  Note over U: 400 ms quiet → one request
  U->>G: applyDelta(box, "sketch cards", +2)
  J->>G: applyDelta(box, "sketch cards", +1)
  G->>L: waitLock
  G->>S: read row by name, write count + 2
  G->>L: release
  G-->>U: { count: 2 }
  G->>L: waitLock (Phone 2's call was waiting)
  G->>S: read row by name, write count + 1
  G->>L: release
  G-->>J: { count: 3 }
  Note over U,J: Next poll, both phones show 3
```

### Polling without losing taps

Each phone refreshes every 12 seconds and on returning to the tab. The merge rule keeps a refresh from undoing local work:

```mermaid
flowchart TD
  A["Refresh arrives"] --> B{"Row has a request<br/>in flight?"}
  B -- yes --> C["Keep local count<br/>(the confirm will settle it)"]
  B -- no --> D["Take server count"]
  C & D --> E["Shown = count + queued taps"]
  E --> F{"Row's note drawer open?"}
  F -- yes --> G["Keep local parallel/notes"]
  F -- no --> H["Take server parallel/notes"]
```

### The display following along

```mermaid
sequenceDiagram
  participant P as Phone
  participant G as Code.gs
  participant D as Display
  P->>G: setCurrentBox("TLJ") on box switch
  G->>G: Script Properties: currentBox = TLJ
  loop every 4 s
    D->>G: getDisplayData(pinned?)
    G-->>D: pinned box, else currentBox, else first tab
    D->>D: diff vs last read → flash tiles, add new notes to feed
  end
```

## API

All calls go through `google.script.run`, wrapped as Promises in `api.js`. Functions ending in `_` in `Code.gs` are private; Apps Script hides them from the client.

| Function | Arguments | Returns | Notes |
|---|---|---|---|
| `listBoxes` | | `[{ name, title, status, done }]` | Set tabs only; one range read per tab |
| `getBoxData` | `sheetName` | `{ name, title, status, done, baseTotal, rows }` | `rows`: `{ rowNumber, key, category, type, count, parallel, notes, isHit }` |
| `applyDelta` | `sheetName, key, delta` | `{ key, count }` | Locked. Integer, non-zero, at most ±50. Never below 0 |
| `appendNote` | `sheetName, key, parallel, note` | `{ key, parallel, notes }` | Locked. Appends; never overwrites |
| `setBoxDone` | `sheetName, done` | `{ done, status }` | Locked. Ticks G5, returns the recalculated status |
| `getAllBoxData` | | `[{ name, title, status, done, baseTotal, rows }]` | For the CSV export and the recap |
| `setCurrentBox` | `sheetName` | `{ name }` | Stored in Script Properties for the display |
| `getDisplayData` | `pinnedBox?` | same as `getBoxData`, or `null` | Pinned box, else current box, else first tab |

## The sheet as the database

The spreadsheet already existed and is where the record should live, so it is the database. Every assumption about its layout is in one file, `src/sheet.js`.

Each set tab:

| Cell(s) | Contents |
|---|---|
| B2 | Set title |
| B4:H5 | Summary: Base Card Total (B5), totals, Box Status (F5), Done checkbox (G5), optional Skip recap checkbox (H5) |
| B7:F7 | Header: `Category / Set · Type · Pulls / Count · Parallel / Variant · Notes` |
| B8 … | One row per category, until a `Total Pulls` row or a blank row |

- **Finding set tabs:** any tab whose B7 reads "Category / Set". Other tabs are ignored.
- **Finding rows:** by category name, never by row number, so adding or reordering rows mid-opening can't send a count to the wrong row.
- **Hits:** rows whose Type is `Hit`. +1 on these opens the note form.
- **Base:** the row whose Type is `Base`. Base cards aren't counted one by one, so Base is left out of totals and hidden on the display.
- **Box Status:** a formula, so it updates itself:
  `=IF(G5, "Done", IF(D5>0, "In Progress / Opened", "Unopened"))`
- **Notes:** the note form's **Print Run** field saves to the Parallel / Variant column and **Card Name** saves to Notes. The two columns are paired line by line. A blank side is stored as `—`, and the shorter column is padded so lines always pair up. That matters on Base, whose Notes cell starts with reference text ("Base card total: 100") that the app skips.

## Decisions and trade-offs

### Platform

- **Apps Script instead of a separate host.** It lives next to the data, needs no CORS or API keys, and costs nothing. *Trade-off:* every call takes about 1–2 seconds and runs inside Google's iframe, which shaped the sync design below.
- **Runs as the person using it.** Access to the app is the sheet's sharing: only people with edit access can write. An early version ran as the owner, which meant anyone with a Google account and the URL could write. *Trade-off:* each person authorizes the app once, past Google's "unverified app" screen.
- **The sheet as the database.** No second store to keep in sync; the record is human-readable and editable. *Trade-off:* layout is a contract, so it's centralized in `sheet.js` and validated before use.

### Concurrency and sync

- **Deltas, not totals.** Phones send "+2", never "set to 7", so two phones can't overwrite each other.
- **A script lock around every write.** Simultaneous calls queue instead of interleaving. The row is re-read by name inside the lock.
- **Optimistic UI.** Counts change on tap; status shows Saving…, then Saved for two seconds.
- **Batching.** Taps within 400 ms become one request, and each row has at most one request in flight. Fast tapping costs one round trip, not five.
- **Retries keep the taps.** A failed request puts its taps back in the queue and retries every 4 seconds, or immediately via Sync. Nothing is lost.
- **Polling, not push.** Apps Script has no sockets. Phones poll every 12 s; the display every 4 s. *Trade-off:* the other phone's taps appear a few seconds late, which is fine side by side.

### Front end

- **Vanilla, semantic HTML.** Rows are cloned from `<template>`s; the note drawer is a real `<form>`; Done is a real checkbox. No build-time framework, so the deployed page is one self-contained HTML file.
- **Accessibility from the start.** Accessible names that start with the visible label ("+1 Sketch cards"), one live region per tap instead of several, focus returned to the Note button when a drawer closes, 44 px minimum targets, reduced-motion support, forced-colors support, and all text at WCAG AA contrast or better.
- **No layout shift while tapping.** Sync status sits under the count in fixed-height space, so rows never move under a thumb.
- **Fields named for inventory.** The note form asks for Print Run and Card Name on every row, with examples as placeholders, so entries are ready to use in listings.
- **Notes that don't get lost.** Save, Enter, or tapping away all save; Cancel and Esc discard. A failed save puts the text back in the inputs.
- **Visual design.** Cream, pine and gold with pill-shaped controls. Pine is the only strong color and is reserved for +1 and primary actions.
- **Display built for screen recording, responsive everywhere else.** On a large, tall-enough window it's a fixed 16:9 board that scales evenly with the window; on phones, tablets and short windows it becomes a scrolling layout with fewer columns. Tiles flash when a count rises, and a feed shows every pulled note, newest on top. When the feed outgrows its box it switches to a slim one-line view, then scrolls; a short script measures this, since container queries can't detect content overflow. Nothing on it can change the sheet.

### Smaller calls

- **Done as a checkbox the formula reads,** instead of the app overwriting the status formula and freezing it.
- **Export only what was pulled.** One CSV line per note, for rows with a count above 0, with formula-looking text neutralized so it can't run when opened in a spreadsheet.
- **A logged base parallel is a counted Base card.** Tap +1 on Base, then add the note. No special cases.

## End-of-day recap

A read-only page built from one read of every set tab, with all the math in `buildRecap` in `state.js`:

| Section | What it shows |
|---|---|
| Headline stats | Boxes done out of total, total pulls (Base left out), Hits, numbered parallels |
| Hits gallery | Autographs, then sketches, then other Hits, then numbered parallels from any row; sheet order within each group |
| Top inserts | The 5 non-Base, non-Hit categories with the most pulls, summed by name across boxes |
| Box by box | Opened boxes only (a count above 0 or marked Done), with pulls, Hits and status |

To leave a box out of the recap, put a checkbox in that tab's H5 (label H4 "Skip recap" if you like) and tick it. A blank H5 means included. Skipped boxes drop out of every number and list, and the recap lists them under the stats as "Not included".

A numbered parallel is one whose Print Run (the Parallel / Variant column) has a slash and a number, like "/50", "Red /5" or "1/1". Unnumbered entries like "Gold" aren't counted.

## Testing

- **Unit tests** cover the pure modules: tap math and the no-negatives rule, batching, confirm and retry, the polling merge, note pairing, CSV escaping, sheet parsing and totals.
- **Contract tests** read `Code.gs` and fail if the client calls a server function that doesn't exist, or if `Code.gs` uses a helper the shared modules don't export. These were added after a refactor deleted two server functions; the tests now block that before a push.
- **Browser checks** were run with Playwright against the fake server in `mock.js`, including simulated network failures (`?fail`). They aren't part of the repo, to keep it dependency-free.

`npm run push` runs the tests first, so a failing test stops a deploy.

## What's next

- **Keep the screen awake** during an opening with the Screen Wake Lock API.
- **Commit the browser tests** as an optional dev-only Playwright suite.
- **Timestamps on notes,** so the display feed can be ordered by when things were pulled, not by sheet order on first load.
