const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../src/state.js');

const row = (key, type, count, parallel = '', notes = '') =>
  ({ key: key.toLowerCase(), category: key, type, isHit: type === 'Hit', count, parallel, notes });

const boxes = [
  { name: 'TLJ', title: 'Last Jedi', status: 'Done', done: true, baseTotal: 100, rows: [
    row('Sketch cards', 'Hit', 2, 'Red /5\n—', 'Rey by Kyle\nLuke by Dan'),
    row('Autographs', 'Hit', 1, '', 'Mark Hamill'),
    row('Resist!', 'Insert', 5, 'Gold /50\nRainbow', 'nice\nshiny'),
    row('Blueprints', 'Insert', 3),
    row('Base Set', 'Base', 40, '—\nBlack /10', 'Base card total: 100\nPoe'),
  ] },
  { name: 'Journey', title: 'Journey', status: 'In Progress / Opened', done: false, baseTotal: 110, rows: [
    row('Autographs', 'Hit', 1, 'Blue /25', 'Daisy Ridley'),
    row('Blueprints', 'Insert', 4),
    row('Character', 'Insert', 2),
  ] },
  { name: 'Rogue', title: 'Rogue One', status: 'Unopened', done: false, baseTotal: 90, rows: [
    row('Autographs', 'Hit', 0, '', 'typed early'),
  ] },
];

test('isNumberedParallel: a slash followed by a number', () => {
  for (const yes of ['Red /5', 'Gold/50', 'Orange / 99', '1/1']) assert.equal(S.isNumberedParallel(yes), true, yes);
  for (const no of ['Gold', 'Rainbow Foil', '', '—', 'Red/']) assert.equal(S.isNumberedParallel(no), false, no);
});

test('buildRecap: headline stats', () => {
  const r = S.buildRecap(boxes);
  assert.equal(r.boxesTotal, 3);
  assert.equal(r.boxesOpened, 2);
  assert.equal(r.boxesDone, 1);
  assert.equal(r.totalPulls, 2 + 1 + 5 + 3 + 1 + 4 + 2, 'Base left out');
  assert.equal(r.hits, 2 + 1 + 1);
  assert.equal(r.numbered, 4, 'Red /5, Gold /50, Black /10 (counted Base), Blue /25');
});

test('buildRecap: gallery is autographs, then sketches, then numbered parallels', () => {
  const g = S.buildRecap(boxes).gallery;
  assert.deepEqual(g.map((e) => [e.kind, e.note]), [
    ['auto', 'Mark Hamill'],
    ['auto', 'Daisy Ridley'],
    ['sketch', 'Rey by Kyle'],
    ['sketch', 'Luke by Dan'],
    ['numbered', 'nice'],
    ['numbered', 'Poe'],
  ]);
  assert.equal(g[1].parallel, 'Blue /25', 'a numbered auto stays with autos');
  assert.equal(g[0].boxTitle, 'Last Jedi');
});

test('buildRecap: top inserts summed across boxes, Base and Hits left out', () => {
  assert.deepEqual(S.buildRecap(boxes).topInserts, [
    { category: 'Blueprints', count: 7 },
    { category: 'Resist!', count: 5 },
    { category: 'Character', count: 2 },
  ]);
});

test('buildRecap: box list has opened boxes only', () => {
  assert.deepEqual(S.buildRecap(boxes).boxList, [
    { name: 'TLJ', title: 'Last Jedi', pulls: 11, hits: 3, status: 'Done', done: true },
    { name: 'Journey', title: 'Journey', pulls: 7, hits: 1, status: 'In Progress / Opened', done: false },
  ]);
});

test('buildRecap: empty day', () => {
  const r = S.buildRecap([{ name: 'A', title: 'A', status: 'Unopened', done: false, rows: [row('Autographs', 'Hit', 0)] }]);
  assert.deepEqual([r.boxesOpened, r.totalPulls, r.gallery.length, r.topInserts.length, r.boxList.length], [0, 0, 0, 0, 0]);
});

test('buildRecap: boxes marked Skip recap are left out of everything and listed', () => {
  const skipped = boxes.map((b) => (b.name === 'Journey' ? { ...b, skipRecap: true } : b));
  const r = S.buildRecap(skipped);
  assert.deepEqual(r.skipped, ['Journey']);
  assert.equal(r.boxesTotal, 2);
  assert.equal(r.boxesOpened, 1);
  assert.equal(r.totalPulls, 2 + 1 + 5 + 3);
  assert.equal(r.hits, 3);
  assert.equal(r.numbered, 3, 'Blue /25 from Journey is gone');
  assert.ok(!r.gallery.some((e) => e.box === 'Journey'));
  assert.deepEqual(r.topInserts.map((i) => [i.category, i.count]), [['Resist!', 5], ['Blueprints', 3]]);
  assert.deepEqual(r.boxList.map((b) => b.name), ['TLJ']);
  assert.deepEqual(S.buildRecap(boxes).skipped, [], 'nothing skipped by default');
});
