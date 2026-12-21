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

/** Set tabs only, one read per tab. */
function listBoxes() {
  return SpreadsheetApp.getActiveSpreadsheet().getSheets()
    .map((sheet) => ({ name: sheet.getName(), summary: summary_(sheet) }))
    .filter(({ summary }) => summary.isSetTab)
    .map(({ name, summary }) => ({ name, title: summary.title || name, status: summary.status }));
}

function getBoxData(sheetName) {
  const sheet = sheet_(sheetName);
  const summary = summary_(sheet);
  const statusCell = sheet.getRange(BoxSheet.STATUS_CELL);
  return {
    name: sheetName,
    title: summary.title || sheetName,
    status: summary.status,
    statusOptions: statusOptions_(statusCell),
    statusEditable: !statusCell.getFormula(),
    rows: readRows_(sheet),
  };
}

/** Set Box Status to one of the cell's own dropdown choices. Won't overwrite a formula. */
function setBoxStatus(sheetName, status) {
  return withLock_(() => {
    const cell = sheet_(sheetName).getRange(BoxSheet.STATUS_CELL);
    if (cell.getFormula()) throw new Error('Box Status is set by a formula in the sheet');
    const match = statusOptions_(cell).find((option) => BoxSheet.toKey(option) === BoxSheet.toKey(status));
    if (!match) throw new Error('Unknown status: ' + status);
    cell.setValue(match);
    return { status: match };
  });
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

function summary_(sheet) {
  return BoxSheet.parseSummary(sheet.getRange(BoxSheet.SUMMARY_RANGE).getDisplayValues());
}

/** The status cell's dropdown choices (list or range), else the defaults. */
function statusOptions_(cell) {
  const rule = cell.getDataValidation();
  const Criteria = SpreadsheetApp.DataValidationCriteria;
  let options = [];
  if (rule && rule.getCriteriaType() === Criteria.VALUE_IN_LIST) options = rule.getCriteriaValues()[0] || [];
  if (rule && rule.getCriteriaType() === Criteria.VALUE_IN_RANGE) options = [].concat(...rule.getCriteriaValues()[0].getDisplayValues());
  options = options.map(String).filter((o) => o.trim());
  return options.length ? options : BoxSheet.DEFAULT_STATUSES.slice();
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
