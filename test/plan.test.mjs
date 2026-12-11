import test from 'node:test';
import assert from 'node:assert/strict';
import { dueRecurring, dueDate, budgetStatus, compare, MAX_CATCH_UP } from '../js/plan.js';

const rule = (over = {}) => ({ id: 'r1', type: 'chi', amount: 59000, categoryId: 'c1', note: 'Nhạc', day: 5, from: '2026-01', done: null, ...over });
const run = (rules, today) => dueRecurring(rules, today, 'default', 1);

test('khoản lặp lại: sinh đủ các tháng đã tới hạn, chưa tới ngày thì chưa sinh', () => {
  const r = run([rule()], '2026-03-04');
  assert.deepEqual(r.transactions.map((t) => [t.id, t.date, t.amount]), [['rec-r1-2026-01', '2026-01-05', 59000], ['rec-r1-2026-02', '2026-02-05', 59000]]);
  assert.equal(r.rules[0].done, '2026-02');
  assert.equal(run([rule()], '2026-03-05').transactions.length, 3); // đúng ngày tới hạn thì sinh
});

test('khoản lặp lại: chạy lại không sinh trùng, và giữ nguyên khoản không đổi', () => {
  const first = run([rule()], '2026-03-10');
  const again = run(first.rules, '2026-03-10');
  assert.deepEqual(again.transactions, []);
  assert.equal(again.rules[0], first.rules[0]);
  assert.deepEqual(run(first.rules, '2026-04-05').transactions.map((t) => t.date), ['2026-04-05']);
});

test('khoản lặp lại: ngày 31 lùi về cuối tháng ngắn, bắt đầu ở tương lai thì chưa sinh', () => {
  assert.equal(dueDate('2026-02', 31), '2026-02-28');
  assert.equal(dueDate('2028-02', 30), '2028-02-29');
  assert.deepEqual(run([rule({ day: 31, from: '2026-02' })], '2026-02-28').transactions.map((t) => t.date), ['2026-02-28']);
  assert.deepEqual(run([rule({ from: '2026-05' })], '2026-03-10').transactions, []);
});

test('khoản lặp lại: bỏ app nhiều năm thì sinh bù có giới hạn, lần mở sau sinh tiếp', () => {
  const r = run([rule({ from: '2000-01' })], '2026-03-10');
  assert.equal(r.transactions.length, MAX_CATCH_UP);
  assert.equal(new Set(r.transactions.map((t) => t.id)).size, MAX_CATCH_UP);
  assert.equal(run(r.rules, '2026-03-10').transactions[0].date, '2003-01-05');
});

test('ngân sách: phần trăm, còn lại, vượt, và mức mỗi ngày cho tháng hiện tại', () => {
  assert.deepEqual(budgetStatus(3000000, 5000000, '2026-03', '2026-03-22'), { pct: 60, left: 2000000, over: false, perDay: 200000, daysLeft: 10 });
  assert.deepEqual(budgetStatus(6000000, 5000000, '2026-03', '2026-03-22'), { pct: 120, left: -1000000, over: true, perDay: null, daysLeft: null });
  assert.equal(budgetStatus(1, 5000000, '2026-02', '2026-03-22').perDay, null); // tháng đã qua
  assert.equal(budgetStatus(0, 310, '2026-03', '2026-03-31').perDay, 310); // ngày cuối tháng còn đúng 1 ngày
});

test('so với kỳ trước', () => {
  assert.equal(compare(132, 100), 32);
  assert.equal(compare(50, 100), -50);
  assert.equal(compare(100, 100), 0);
  assert.equal(compare(100, 0), null);
  assert.equal(compare(0, 100), -100);
});
