const test = require('node:test');
const assert = require('node:assert/strict');
const { parseLocally, extractIndianNumber, extractPersonName } = require('../src/server');

test('extracts digit and spoken amounts', () => {
  assert.equal(extractIndianNumber('Aaj 800 ki sale hui'), 800);
  assert.equal(extractIndianNumber('Ramesh ko dedh sau udhaar diya'), 150);
  assert.equal(extractIndianNumber('Das hazaar ka kharcha'), 10000);
});

test('extracts names instead of treating Ramesh as a stop word', () => {
  assert.equal(extractPersonName('Ramesh ko 250 udhaar diya'), 'Ramesh');
  assert.equal(extractPersonName('Aaj 800 ki sale hui'), null);
});

test('parses an udhaar entry', () => {
  const result = parseLocally('Ramesh ko 250 udhaar diya', []);
  assert.equal(result.action, 'add');
  assert.equal(result.entry.category, 'udhaar');
  assert.equal(result.entry.person, 'Ramesh');
  assert.equal(result.entry.amount, 250);
});

test('corrects the latest matching entry', () => {
  const entries = [
    { id:'one', category:'udhaar', person:'Ramesh', amount:250, note:'old' },
    { id:'two', category:'income', person:'Counter', amount:100, note:'sale' }
  ];
  const result = parseLocally('Nahi Ramesh ka 350 karo', entries);
  assert.equal(result.action, 'correct');
  assert.equal(result.targetId, 'one');
  assert.equal(result.entry.amount, 350);
});

test('reports overall balance', () => {
  const entries = [
    { id:'one', category:'income', person:'Counter', amount:800 },
    { id:'two', category:'spend', person:'Tea', amount:120 },
    { id:'three', category:'udhaar', person:'Ramesh', amount:250 }
  ];
  const result = parseLocally('Aaj ka hisab batao', entries);
  assert.equal(result.action, 'query');
  assert.match(result.reply, /income ₹800/);
  assert.match(result.reply, /kharcha ₹120/);
  assert.match(result.reply, /udhaar ₹250/);
});
