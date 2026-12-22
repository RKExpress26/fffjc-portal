import { test } from 'node:test';
import assert from 'node:assert/strict';
import { csvCell, makeCsv, idBatches } from '../assets/admin-csv.mjs';
test('CSV preserves names, commas, quotes, newlines, null and negative numbers', () => {
  assert.equal(makeCsv(['Local', 'Count', 'Difference'], [['Local "A", Québec\nCanada', null, -4.5]]),
    '"Local","Count","Difference"\r\n"Local ""A"", Québec\nCanada","","-4.5"\r\n');
});
test('untrusted formula-like text is treated as text', () => {
  for (const cell of ['=1','  +1','-1','@sum','\tplain','\nplain','\uFEFF =7','＝1','＋1','－1','＠1']) {
    assert.ok(csvCell(cell).startsWith('"\''), JSON.stringify(cell));
  }
  assert.equal(csvCell(-1), '"-1"');
  assert.equal(csvCell('F-253'), '"F-253"');
});
test('CSV rejects inconsistent number of columns', () => {
  assert.throws(() => makeCsv(['Year'], [[2027, 2028]]), RangeError);
});
test('IDs are deduplicated and each query batch is bounded', () => {
  assert.deepEqual(idBatches(['a','b','a','c'], 2), [['a','b'],['c']]);
  assert.deepEqual(idBatches([]), []);
  assert.equal(idBatches(Array.from({length: 76}, (_, i) => i))[1].length, 1);
  assert.throws(() => idBatches(['a'], 0), RangeError);
});
