import test from 'node:test';
import assert from 'node:assert/strict';
import { byMonth, byYear, average, axis } from '../js/report.js';
import { compact } from '../js/util.js';

const tx = (date, type, amount) => ({ date, type, amount });
const TXS = [tx('2025-12-31', 'chi', 100), tx('2026-01-01', 'chi', 200), tx('2026-01-15', 'thu', 1000), tx('2026-06-30', 'chi', 50), tx('2028-03-01', 'thu', 7)];

test('byMonth chia đúng 12 tháng và bỏ giao dịch năm khác', () => {
  const b = byMonth(TXS, 2026);
  assert.equal(b.length, 12);
  assert.deepEqual([b[0].key, b[0].label, b[0].thu, b[0].chi, b[0].count], ['2026-01', 'T1', 1000, 200, 2]);
  assert.deepEqual([b[5].chi, b[11].chi, b[11].count], [50, 0, 0]);
  assert.equal(b.reduce((a, x) => a + x.chi, 0), 250);
});

test('byYear chỉ có cột cho năm có giao dịch, xếp tăng dần', () => {
  assert.deepEqual(byYear(TXS).map((b) => [b.key, b.thu, b.chi]), [['2025', 0, 100], ['2026', 1000, 250], ['2028', 7, 0]]);
  assert.deepEqual(byYear([]), []);
  assert.equal(byYear([tx('2206-01-01', 'chi', 1), tx('2026-01-01', 'chi', 1)]).length, 2); // gõ nhầm năm không sinh 181 cột
});

test('trung bình chỉ tính các cột có giao dịch', () => {
  assert.equal(average(byMonth(TXS, 2026), 'chi'), 125); // 250 / 2 tháng có giao dịch, không chia 12
  assert.equal(average(byMonth([], 2026), 'chi'), 0);
  // tháng chỉ có giao dịch 0 đồng không kéo trung bình xuống
  assert.equal(average(byMonth([tx('2026-01-01', 'chi', 300), tx('2026-02-01', 'chi', 0)], 2026), 'chi'), 300);
});

test('trục dọc: mốc tròn, không quá 6 vạch, đỉnh phủ giá trị lớn nhất', () => {
  for (const v of [1, 7, 999, 1000, 35000, 54321000, 55000000, 199757597, 999999999999]) {
    const a = axis(v);
    assert.ok(a.max >= v, `${v}: đỉnh ${a.max}`);
    assert.ok(a.max < v * 2.6, `${v}: đỉnh ${a.max} quá cao`);
    assert.ok(a.ticks.length >= 2 && a.ticks.length <= 6, `${v}: ${a.ticks.length} vạch`);
    assert.equal(a.ticks.at(-1), a.max);
  }
  assert.deepEqual(axis(55000000).ticks, [0, 20000000, 40000000, 60000000]);
  assert.deepEqual(axis(0), { max: 1, ticks: [0] });
  assert.deepEqual(axis(2).ticks, [0, 1, 2]); // không có vạch tiền lẻ 0,5
  for (const v of [1001, 1500, 2000, 2500, 35000, 54321000]) {
    const labels = axis(v).ticks.map(compact);
    assert.equal(new Set(labels).size, labels.length, `${v}: nhãn trùng ${labels}`);
  }
});
