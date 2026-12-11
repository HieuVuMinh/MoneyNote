import test from 'node:test';
import assert from 'node:assert/strict';
import { compact, isValidDate, shiftMonth, daysInMonth } from '../js/util.js';

test('compact không ra "1000k" hay "1000tr" ở biên', () => {
  assert.deepEqual([999, 35000, 999499, 999500, 1500000, 999949999, 999950000, 2e9].map(compact),
    ['999', '35k', '999k', '1tr', '1,5tr', '999,9tr', '1tỷ', '2tỷ']);
});

test('ngày và tháng', () => {
  assert.equal(isValidDate('2026-02-29'), false);
  assert.equal(isValidDate('2028-02-29'), true);
  assert.equal(isValidDate('2026-2-9'), false);
  assert.equal(shiftMonth('2026-01', -1), '2025-12');
  assert.equal(shiftMonth('2026-12', 1), '2027-01');
  assert.equal(daysInMonth('2026-02'), 28);
});
