const test = require('node:test');
const assert = require('node:assert/strict');
const { parseBoxRows, parseSummary, findRow, isHeader, isHitType, column, usesDoneCheckbox, STATUS_FORMULA, HEADER_ROW } = require('../src/sheet.js');

// values = getRange(B7:F<lastRow>).getValues()
const values = [
  ['Category / Set', 'Type', 'Pulls / Count', 'Parallel / Variant', 'Notes'],
  ['Base Set', 'Base', 0, '', 'Base card total: 100'],
  ['Sketch cards', 'Hit', 2, 'Red', 'Artist A'],
  ['Blueprints', 'Insert', '', '', ''],
  ['Total Pulls', '', 2, '', ''],
  ['', '', '', '', ''],
];

test('parseBoxRows: reads data rows between the header and Total Pulls', () => {
  const rows = parseBoxRows(values);
  assert.equal(rows.length, 3);
  assert.deepEqual(rows[1], {
    rowNumber: HEADER_ROW + 2, key: 'sketch cards', category: 'Sketch cards', type: 'Hit',
    count: 2, parallel: 'Red', notes: 'Artist A', isHit: true,
  });
  assert.equal(rows[2].count, 0, 'blank count reads as 0');
});

test('parseBoxRows: stops at a blank row when Total Pulls is missing', () => {
  const rows = parseBoxRows([values[0], values[1], ['', '', '', '', ''], ['Stray', 'Insert', 1, '', '']]);
  assert.equal(rows.length, 1);
});

test('parseBoxRows: returns null for a tab without the expected header', () => {
  assert.equal(parseBoxRows([['Summary', '', '', '', '']]), null);
  assert.equal(parseBoxRows([]), null);
});

test('findRow: locates a row by key, not by position', () => {
  const rows = parseBoxRows(values);
  assert.equal(findRow(rows, 'blueprints').rowNumber, HEADER_ROW + 3);
  assert.equal(findRow(rows, 'missing'), null);
});

test('isHeader: recognizes the set-tab header cell', () => {
  assert.equal(isHeader(' Category / Set '), true);
  assert.equal(isHeader('Summary'), false);
});

test('isHitType: Type "Hit", case and whitespace insensitive', () => {
  assert.equal(isHitType(' hit '), true);
  assert.equal(isHitType('Insert'), false);
  assert.equal(isHitType(''), false);
});

test('column: sheet column numbers come from one definition (B..F)', () => {
  assert.deepEqual(['category', 'type', 'count', 'parallel', 'notes'].map(column), [2, 3, 4, 5, 6]);
  assert.throws(() => column('nope'), /Unknown column/);
});

test('parseSummary: title, status, Done checkbox and set-tab check from B2:G7 in one read', () => {
  const summary = [
    ['2017 Topps Star Wars: The Last Jedi', '', '', '', '', ''],
    ['', '', '', '', '', ''],
    ['Base Card Total', 'Category Count', 'Total Cards Pulled', 'Hits (Sketch / Auto)', 'Box Status', 'Done'],
    ['100', '10', '3', '0', 'In Progress / Opened', 'FALSE'],
    ['', '', '', '', '', ''],
    ['Category / Set', 'Type', 'Pulls / Count', 'Parallel / Variant', 'Notes', ''],
  ];
  assert.deepEqual(parseSummary(summary), { title: '2017 Topps Star Wars: The Last Jedi', status: 'In Progress / Opened', done: false, baseTotal: 100, isSetTab: true });
  summary[3][0] = '';
  assert.equal(parseSummary(summary).baseTotal, null, 'blank base total');
  summary[3][0] = '100';
  summary[3][5] = 'TRUE';
  assert.equal(parseSummary(summary).done, true);
  summary[5][0] = 'Something else';
  assert.equal(parseSummary(summary).isSetTab, false);
});

test('status formula: reads the Done checkbox first, then pulls', () => {
  assert.equal(STATUS_FORMULA, '=IF(G5, "Done", IF(D5>0, "In Progress / Opened", "Unopened"))');
  assert.equal(usesDoneCheckbox(STATUS_FORMULA), true);
  assert.equal(usesDoneCheckbox('=IF(D5>0, "In Progress / Opened", "Unopened")'), false);
  assert.equal(usesDoneCheckbox(''), false);
});
