/**
 * Box Opening Logger — Apps Script web app, bound to the spreadsheet.
 * Runs as the person opening it, so the sheet's sharing is the access control.
 * The sheet layout lives in sheet.js (BoxSheet); note helpers in state.js (BoxState).
 */

const LOCK_WAIT_MS = 10000;
const MAX_DELTA = 50;

const CURRENT_BOX_KEY = 'currentBox';

/** The logger by default; ?view=display serves the read-only display. */
function doGet(e) {
  const display = e && e.parameter && e.parameter.view === 'display';
  return HtmlService.createHtmlOutputFromFile(display ? 'Display' : 'Index')
    .setTitle(display ? 'Box Opening Display' : 'Box Opening Logger')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover');
}

/** Remember the box a phone is showing, so the display can follow it. */
function setCurrentBox(sheetName) {
  sheet_(sheetName); // must exist
  PropertiesService.getScriptProperties().setProperty(CURRENT_BOX_KEY, sheetName);
  return { name: sheetName };
}

/** Data for the display: a pinned box, else the box a phone last opened, else the first set tab. */
function getDisplayData(pinnedBox) {
  const remembered = PropertiesService.getScriptProperties().getProperty(CURRENT_BOX_KEY);
  for (const name of [pinnedBox, remembered]) {
    if (name && SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name)) return getBoxData(name);
  }
  const first = listBoxes()[0];
  return first ? getBoxData(first.name) : null;
}

/** Set tabs only, one read per tab. */
function listBoxes() {
  return SpreadsheetApp.getActiveSpreadsheet().getSheets()
    .map((sheet) => ({ name: sheet.getName(), summary: summary_(sheet) }))
    .filter(({ summary }) => summary.isSetTab)
    .map(({ name, summary }) => ({ name, title: summary.title || name, status: summary.status, done: summary.done }));
}

function getBoxData(sheetName) {
  const sheet = sheet_(sheetName);
  const summary = summary_(sheet);
  return {
    name: sheetName,
    title: summary.title || sheetName,
    status: summary.status,
    done: summary.done,
    doneReady: BoxSheet.usesDoneCheckbox(sheet.getRange(BoxSheet.STATUS_CELL).getFormula()),
    rows: readRows_(sheet),
  };
}

/** Every set tab's title and rows, for the notes export. */
function getAllBoxData() {
  return SpreadsheetApp.getActiveSpreadsheet().getSheets()
    .map((sheet) => ({ sheet, summary: summary_(sheet) }))
    .filter(({ summary }) => summary.isSetTab)
    .map(({ sheet, summary }) => ({ name: sheet.getName(), title: summary.title || sheet.getName(), rows: readRows_(sheet) }));
}

/** Tick or untick the tab's Done checkbox. Returns the recalculated Box Status. */
function setBoxDone(sheetName, done) {
  return withLock_(() => {
    const sheet = sheet_(sheetName);
    if (!BoxSheet.usesDoneCheckbox(sheet.getRange(BoxSheet.STATUS_CELL).getFormula())) {
      throw new Error('This tab has no Done checkbox yet. Run setupDoneCheckbox in Apps Script.');
    }
    sheet.getRange(BoxSheet.DONE_CELL).setValue(Boolean(done));
    SpreadsheetApp.flush(); // recalculate F5 before reading it back
    const summary = summary_(sheet);
    return { done: summary.done, status: summary.status };
  });
}

/**
 * One-time setup: run from the Apps Script editor (choose it, click Run).
 * On every set tab: "Done" label in G4, checkbox in G5 (formatted like F4:F5),
 * and the Box Status formula in F5 pointed at the checkbox. Safe to re-run.
 */
function setupDoneCheckbox() {
  const updated = [];
  SpreadsheetApp.getActiveSpreadsheet().getSheets().forEach((sheet) => {
    if (!summary_(sheet).isSetTab) return;
    const status = sheet.getRange(BoxSheet.STATUS_CELL);
    if (BoxSheet.usesDoneCheckbox(status.getFormula())) return;

    const label = sheet.getRange(BoxSheet.DONE_LABEL_CELL);
    const box = sheet.getRange(BoxSheet.DONE_CELL);
    const copyFormat = (from, to) => from.copyTo(to, SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
    copyFormat(status.offset(-1, 0), label);
    copyFormat(status, box);
    label.setValue('Done');
    box.insertCheckboxes();
    status.setFormula(BoxSheet.STATUS_FORMULA);
    updated.push(sheet.getName());
  });
  Logger.log(updated.length ? 'Added Done checkbox to: ' + updated.join(', ') : 'All set tabs already have a Done checkbox.');
  return updated;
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
