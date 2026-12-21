/**
 * Box Opening Logger — Apps Script web app, bound to the spreadsheet.
 * Runs as the person opening it, so the sheet's sharing is the access control.
 * The sheet layout lives in sheet.js (BoxSheet); note helpers in state.js (BoxState).
 */

const LOCK_WAIT_MS = 10000;
const MAX_DELTA = 50;

function doGet() {
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('Box Opening Logger')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover');
}

/** Set tabs only: tabs whose header cell matches the sheet contract. */
function listBoxes() {
  return SpreadsheetApp.getActiveSpreadsheet().getSheets()
    .filter((sheet) => BoxSheet.isHeader(sheet.getRange(BoxSheet.HEADER_ROW, BoxSheet.column('category')).getValue()))
    .map((sheet) => ({ name: sheet.getName(), title: title_(sheet) }));
}

function getBoxData(sheetName) {
  const sheet = sheet_(sheetName);
  return { name: sheetName, title: title_(sheet), rows: readRows_(sheet) };
}

/** Add delta to a row's count; never below zero. Returns the new count. */
function applyDelta(sheetName, key, delta) {
  delta = Number(delta);
  if (!Number.isInteger(delta) || delta === 0 || Math.abs(delta) > MAX_DELTA) throw new Error('Invalid delta: ' + delta);
  return withLock_(() => {
    const { sheet, row } = locate_(sheetName, key);
    const count = Math.max(0, row.count + delta);
    sheet.getRange(row.rowNumber, BoxSheet.column('count')).setValue(count);
    return { key: row.key, count };
  });
}

/** Append a parallel/note pair on new lines. Never overwrites. */
function appendNote(sheetName, key, parallel, note) {
  const entry = BoxState.buildNoteEntry(parallel, note);
  if (!entry) throw new Error('Empty note');
  return withLock_(() => {
    const { sheet, row } = locate_(sheetName, key);
    const next = { parallel: BoxState.appendLine(row.parallel, entry.parallel), notes: BoxState.appendLine(row.notes, entry.note) };
    sheet.getRange(row.rowNumber, BoxSheet.column('parallel'), 1, 2).setValues([[next.parallel, next.notes]]);
    return { key: row.key, ...next };
  });
}

// ---- private helpers (a trailing underscore hides them from google.script.run) ----

/** Serialize writes from both phones. flush() commits before the lock is released. */
function withLock_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(LOCK_WAIT_MS);
  try {
    const result = fn();
    SpreadsheetApp.flush();
    return result;
  } finally {
    lock.releaseLock();
  }
}

function sheet_(sheetName) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(sheetName);
  if (!sheet) throw new Error('No tab named "' + sheetName + '"');
  return sheet;
}

function title_(sheet) {
  return sheet.getRange(BoxSheet.TITLE_CELL).getDisplayValue() || sheet.getName();
}

function readRows_(sheet) {
  const height = sheet.getLastRow() - BoxSheet.HEADER_ROW + 1;
  if (height < 1) return [];
  const values = sheet.getRange(BoxSheet.HEADER_ROW, BoxSheet.column('category'), height, BoxSheet.WIDTH).getValues();
  return BoxSheet.parseBoxRows(values) || [];
}

/** Find a row by name inside the lock, so inserted or moved rows can't misdirect a write. */
function locate_(sheetName, key) {
  const sheet = sheet_(sheetName);
  const row = BoxSheet.findRow(readRows_(sheet), key);
  if (!row) throw new Error('No row "' + key + '" on "' + sheetName + '"');
  return { sheet, row };
}
