# 2026 Box Opening Logger

Mobile-first web app for logging card pulls during the 2026 Christmas Box Opening Extravaganza. Two people tap at once from separate phones; counts and notes save to the Google Sheet through an Apps Script web app.

## Layout

- `src/state.js`: pure tally, sync queue and merge logic (browser + Node)
- `src/sheet.js`: pure parsing of a set tab (Apps Script + Node)
- `gas/Code.gs`: Apps Script web app (`doGet`, `getBoxData`, `applyDelta`, `appendNote`)
- `tests/`: `node --test`, no dependencies

## Sheet contract

Each set tab: header `Category / Set | Type | Pulls / Count | Parallel / Variant | Notes` in B7:F7, data from row 8 until `Total Pulls`. Rows with Type `Hit` open the note drawer on +1. Notes append on a new line; they never overwrite.

## Test

```sh
npm test
```
