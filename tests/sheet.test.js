const test = require('node:test');
const assert = require('node:assert/strict');
const { parseBoxRows, parseSummary, findRow, isHeader, isHitType, column, HEADER_ROW } = require('../src/sheet.js');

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

test('parseSummary: title, box status and set-tab check from B2:F7 in one read', () => {
  const summary = [
    ['2017 Topps Star Wars: The Last Jedi', '', '', '', ''],
    ['', '', '', '', ''],
    ['Base Card Total', 'Category Count', 'Total Cards Pulled', 'Hits (Sketch / Auto)', 'Box Status'],
    ['100', '10', '0', '0', 'Unopened'],
    ['', '', '', '', ''],
    ['Category / Set', 'Type', 'Pulls / Count', 'Parallel / Variant', 'Notes'],
  ];
  assert.deepEqual(parseSummary(summary), { title: '2017 Topps Star Wars: The Last Jedi', status: 'Unopened', isSetTab: true });
  summary[5][0] = 'Something else';
  assert.equal(parseSummary(summary).isSetTab, false);
});
