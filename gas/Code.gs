/**
 * Box Opening Logger — Apps Script web app.
 * Bound to the "2026 Christmas Box Opening Extravaganza" spreadsheet.
 * Pure helpers live in state.js (BoxState) and sheet.js (BoxSheet).
 */

const COUNT_COL = 4;    // D: Pulls / Count
const PARALLEL_COL = 5; // E: Parallel / Variant
const NOTES_COL = 6;    // F: Notes
const LOCK_WAIT_MS = 10000;
const MAX_DELTA = 50;

function doGet() {
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('Box Opening Logger')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover');
}

/** Set tabs only: any tab whose B7 reads "Category / Set". */
function listBoxes() {
  return SpreadsheetApp.getActiveSpreadsheet().getSheets()
    .filter(function (sh) {
      return BoxSheet.toKey(sh.getRange(BoxSheet.HEADER_ROW, 2).getValue()) === 'category / set';
    })
    .map(function (sh) {
      return { name: sh.getName(), title: sh.getRange('B2').getDisplayValue() || sh.getName() };
    });
}

function getBoxData(sheetName) {
  const sheet = sheet_(sheetName);
  return { name: sheetName, title: sheet.getRange('B2').getDisplayValue() || sheetName, rows: readRows_(sheet) };
}

/** Add delta to a row's count. Returns the new count. Never goes below zero. */
function applyDelta(sheetName, key, delta) {
  delta = Number(delta);
  if (!Number.isInteger(delta) || Math.abs(delta) > MAX_DELTA) throw new Error('Invalid delta: ' + delta);
  return withLock_(function () {
    const sheet = sheet_(sheetName);
    const row = row_(sheet, key);
    const count = Math.max(0, row.count + delta);
    sheet.getRange(row.rowNumber, COUNT_COL).setValue(count);
    SpreadsheetApp.flush();
    return { key: row.key, count: count };
  });
}

/** Append a parallel/note pair on new lines. Never overwrites. */
function appendNote(sheetName, key, parallel, note) {
  const entry = BoxState.buildNoteEntry(parallel, note);
  if (!entry) throw new Error('Empty note');
  return withLock_(function () {
    const sheet = sheet_(sheetName);
    const row = row_(sheet, key);
    const values = [[BoxState.appendLine(row.parallel, entry.parallel), BoxState.appendLine(row.notes, entry.note)]];
    sheet.getRange(row.rowNumber, PARALLEL_COL, 1, 2).setValues(values);
    SpreadsheetApp.flush();
    return { key: row.key, parallel: values[0][0], notes: values[0][1] };
  });
}

// ---- private helpers (trailing underscore hides them from google.script.run) ----

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(LOCK_WAIT_MS);
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

function sheet_(sheetName) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(sheetName);
  if (!sheet) throw new Error('No tab named "' + sheetName + '"');
  return sheet;
}

function readRows_(sheet) {
  const lastRow = sheet.getLastRow();
  if (lastRow < BoxSheet.HEADER_ROW) return [];
  const values = sheet.getRange(BoxSheet.HEADER_ROW, 2, lastRow - BoxSheet.HEADER_ROW + 1, 5).getValues();
  return BoxSheet.parseBoxRows(values) || [];
}

/** Re-read inside the lock so the row is found by name even if rows moved. */
function row_(sheet, key) {
  const row = BoxSheet.findRow(readRows_(sheet), BoxSheet.toKey(key));
  if (!row) throw new Error('No row "' + key + '" on "' + sheet.getName() + '"');
  return row;
}
