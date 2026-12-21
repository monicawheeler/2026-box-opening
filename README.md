# 2026 Box Opening Logger

Mobile-first web app for logging card pulls during the 2026 Christmas Box Opening Extravaganza. Two people tap at once from separate phones; counts and notes save to the Google Sheet through an Apps Script web app.

## Layout

- `src/state.js`: pure tally, sync queue and merge logic (browser, Apps Script, Node)
- `src/sheet.js`: pure parsing of a set tab (Apps Script, Node)
- `src/api.js`: Promise wrapper around `google.script.run`
- `src/dom.js`, `src/Index.html`, `src/styles.css`: the phone logger
- `src/display.js`, `src/Display.html`, `src/display.css`: read-only display (`?view=display`)
- `src/tokens.css`: shared colors and base styles
- `src/mock.js`: fake server for local use; left out of the build
- `gas/Code.gs`, `gas/appsscript.json`: the Apps Script web app
- `scripts/build.js`: inlines CSS/JS into one `Index.html` and writes `dist/` for clasp
- `tests/`: `node --test`, no dependencies

## Sheet contract

Each set tab: header `Category / Set | Type | Pulls / Count | Parallel / Variant | Notes` in B7:F7, data from row 8 until `Total Pulls`. Tabs without that header are skipped. Rows with Type `Hit` open the note drawer on +1. Notes append on a new line; they never overwrite. Rows are matched by Category name, so inserting or reordering rows is safe.

## Commands

```sh
npm test         # unit tests
npm run dev      # open src/Index.html with the mock server (add ?fail to test retries)
open src/Display.html   # the display with the mock server
npm run push     # test, build dist/, clasp push
npm run deploy   # push, then update the existing web app deployment
```

## Setup

Copy `.clasp.example.json` to `.clasp.json` and add your script ID. `.clasp.json` and `.deployment-id` are git-ignored.

## Access

The app runs as whoever opens it, so only people with edit access to the spreadsheet can change it. Sharing the sheet is the access control.

## First deployment (once)

1. `npm run push`
2. `clasp open-script`, then Deploy → New deployment → Web app. Execute as: User accessing the web app. Who has access: Anyone with Google account. Authorize when asked.
3. Copy the Deployment ID: `echo "<id>" > .deployment-id`
4. After that, `npm run deploy` updates the same URL.

## Display

Add `?view=display` to the web app URL. It follows whichever box a phone last opened; add `&box=<tab name>` to pin one box. Read-only, refreshes every 4 seconds, laid out for 16:9.

## Export

"Export all notes (CSV)" at the bottom of the logger downloads every pulled entry (count above 0) that has notes, one line per note, across all boxes.
