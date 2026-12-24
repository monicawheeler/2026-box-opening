/**
 * The sheet contract, in one place. Pure: shared by Apps Script (pushed as a
 * server file) and Node tests.
 *
 * Set tab layout: title in B2, Base Card Total in B5, Box Status formula in F5
 * (=IF(G5, "Done", IF(D5>0, "In Progress / Opened", "Unopened"))), Done checkbox in G5,
 * optional "Skip recap" checkbox in H5 (blank = included),
 * header in B7:F7, data rows from row 8 until "Total Pulls" or a blank row.
 *   parseSummary takes getRange(SUMMARY_RANGE).getDisplayValues()
 *   parseBoxRows takes getRange(HEADER_ROW, column('category'), n, WIDTH).getValues()
 */
(function (root) {
  'use strict';

  /**
   * @typedef {Object} Row
   * @property {number} rowNumber  1-based sheet row
   * @property {string} key        normalized category, used to find the row
   * @property {string} category
   * @property {string} type       "Base" | "Hit" | "Insert" | …
   * @property {number} count
   * @property {string} parallel   newline-separated
   * @property {string} notes      newline-separated, paired with parallel
   * @property {boolean} isHit
   */

  const HEADER_ROW = 7;
  const SUMMARY_RANGE = 'B2:H7'; // title, summary block, Done and Skip recap checkboxes, header: one read
  const DONE_CELL = 'G5';
  const FIRST_COLUMN = 2; // B
  const COLUMNS = ['category', 'type', 'count', 'parallel', 'notes']; // B..F
  const WIDTH = COLUMNS.length;
  const HEADER_LABEL = 'category / set';
  const TOTAL_LABEL = 'total pulls';

  const toKey = (value) => String(value == null ? '' : value).trim().toLowerCase();
  const isHeader = (cell) => toKey(cell) === HEADER_LABEL;
  const isHitType = (type) => toKey(type) === 'hit';

  /** 1-based sheet column for a field name. */
  function column(name) {
    const i = COLUMNS.indexOf(name);
    if (i < 0) throw new Error('Unknown column: ' + name);
    return FIRST_COLUMN + i;
  }

  /** Title (B2), Base Card Total (B5), Box Status (F5), Done (G5), Skip recap (H5) and whether B7 is the set header. */
  const parseSummary = (values) => ({
    title: String(values[0][0] || '').trim(),
    status: String(values[3][4] || '').trim(),
    done: toKey(values[3][5]) === 'true',
    baseTotal: Number(String(values[3][0]).replace(/[^\d.]/g, '')) || null,
    skipRecap: toKey(values[3][6]) === 'true',
    isSetTab: isHeader(values[5][0]),
  });

  /** @returns {Row[] | null} null when the values don't start with the header */
  function parseBoxRows(values) {
    if (!values || !values.length || !isHeader(values[0][0])) return null;
    const rows = [];
    for (let i = 1; i < values.length; i++) {
      const [category, type, count, parallel, notes] = values[i];
      const key = toKey(category);
      if (!key || key === TOTAL_LABEL) break;
      rows.push({
        rowNumber: HEADER_ROW + i,
        key,
        category: String(category).trim(),
        type: String(type || '').trim(),
        count: Number(count) || 0,
        parallel: String(parallel || ''),
        notes: String(notes || ''),
        isHit: isHitType(type),
      });
    }
    return rows;
  }

  /** @returns {Row | null} */
  const findRow = (rows, key) => rows.find((r) => r.key === toKey(key)) || null;

  const api = {
    HEADER_ROW, SUMMARY_RANGE, DONE_CELL, WIDTH,
    column, isHeader, isHitType, parseSummary, parseBoxRows, findRow,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BoxSheet = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
