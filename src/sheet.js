/**
 * Pure parsing of a set tab's values. Shared by Apps Script (copied in as
 * sheet.gs) and Node tests.
 *
 * Tab layout: title in B2, summary in B4:F5, header in row 7 (B:F),
 * data rows from row 8 until "Total Pulls" or a blank row.
 * Input is getRange('B7:F' + lastRow).getValues().
 */
(function (root) {
  'use strict';

  const HEADER_ROW = 7;
  const HEADER_LABEL = 'category / set';
  const TOTAL_LABEL = 'total pulls';

  function toKey(category) {
    return String(category || '').trim().toLowerCase();
  }

  function parseBoxRows(values) {
    if (!values || !values.length || toKey(values[0][0]) !== HEADER_LABEL) return null;
    const rows = [];
    for (let i = 1; i < values.length; i++) {
      const v = values[i];
      const key = toKey(v[0]);
      if (!key || key === TOTAL_LABEL) break;
      const type = String(v[1] || '').trim();
      rows.push({
        rowNumber: HEADER_ROW + i,
        key: key,
        category: String(v[0]).trim(),
        type: type,
        count: Number(v[2]) || 0,
        parallel: String(v[3] || ''),
        notes: String(v[4] || ''),
        isHit: type.toLowerCase() === 'hit',
      });
    }
    return rows;
  }

  function findRow(rows, key) {
    return rows.find(function (r) { return r.key === key; }) || null;
  }

  const api = { HEADER_ROW, toKey, parseBoxRows, findRow };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else Object.assign(root, { BoxSheet: api });
})(typeof globalThis !== 'undefined' ? globalThis : this);
