// The browser calls Apps Script by name, so a missing or renamed server
// function only fails at runtime. These checks catch that before a push.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const code = read('gas/Code.gs');
const serverFunctions = new Set([...code.matchAll(/^function (\w+)\(/gm)].map((m) => m[1]));

test('every call in api.js has a public function in Code.gs', () => {
  const calls = JSON.parse(read('src/api.js').match(/const CALLS = (\[.*?\]);/s)[1].replace(/'/g, '"'));
  for (const name of calls) {
    assert.ok(serverFunctions.has(name), `Code.gs is missing ${name}()`);
    assert.ok(!name.endsWith('_'), `${name} ends in "_", which google.script.run can't call`);
  }
});

test('every BoxSheet / BoxState member Code.gs uses is exported', () => {
  const modules = { BoxSheet: require('../src/sheet.js'), BoxState: require('../src/state.js') };
  for (const [, mod, member] of code.matchAll(/\b(BoxSheet|BoxState)\.(\w+)/g)) {
    assert.ok(member in modules[mod], `${mod}.${member} is not exported`);
  }
});

test('Code.gs serves every page', () => {
  for (const page of ['Index', 'Display', 'Recap']) {
    assert.ok(code.includes(`'${page}'`), `doGet does not serve ${page}`);
    assert.ok(fs.existsSync(path.join(__dirname, '..', 'src', page + '.html')), `src/${page}.html is missing`);
  }
});
