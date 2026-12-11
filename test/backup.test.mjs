import test from 'node:test';
import assert from 'node:assert/strict';
import { buildBackup, validateBackup } from '../js/backup.js';

const sample = () => ({
  categories: [{ id: 'c1', name: 'Ăn uống', type: 'chi', icon: '🍜', color: '#ff8700', order: 1, hidden: false }],
  wallets: [{ id: 'default', name: 'Ví chính', initialBalance: 0 }],
  transactions: [{ id: 't1', type: 'chi', amount: 35000, categoryId: 'c1', walletId: 'default', date: '2026-01-05', note: 'Phở', createdAt: 1 }],
});

test('xuất rồi nhập lại cho đúng dữ liệu ban đầu', () => {
  const round = JSON.parse(JSON.stringify(buildBackup(sample(), '2026-01-06T00:00:00.000Z')));
  const v = validateBackup(round);
  assert.equal(v.ok, true);
  assert.deepEqual(v.data, { ...sample(), recurring: [], budgets: { total: null, byCat: {} } });
});

test('từ chối file lạ, phiên bản mới hơn, và dữ liệu hỏng', () => {
  assert.equal(validateBackup({ foo: 1 }).ok, false);
  assert.equal(validateBackup(null).ok, false);
  assert.equal(validateBackup({ ...buildBackup(sample(), 'x'), schema: 2 }).ok, false);
  const bad = buildBackup(sample(), 'x');
  bad.data.transactions[0].amount = 1.5;
  assert.match(validateBackup(bad).errors[0], /số tiền/);
  const orphan = buildBackup(sample(), 'x');
  orphan.data.transactions[0].categoryId = 'nope';
  assert.match(validateBackup(orphan).errors[0], /hạng mục/);
  const badDate = buildBackup(sample(), 'x');
  badDate.data.transactions[0].date = '2026-02-30';
  assert.match(validateBackup(badDate).errors[0], /ngày/);
});

test('bỏ trường lạ khỏi dữ liệu nhập', () => {
  const b = buildBackup(sample(), 'x');
  b.data.transactions[0].__proto__hack = 'x';
  b.data.categories[0].extra = 1;
  const v = validateBackup(b);
  assert.equal('extra' in v.data.categories[0], false);
  assert.equal('__proto__hack' in v.data.transactions[0], false);
});

test('từ chối số tiền vượt giới hạn và backup thiếu ví mặc định', () => {
  for (const amount of [1e300, 2 ** 53, 1e12]) {
    const b = buildBackup(sample(), 'x');
    b.data.transactions[0].amount = amount;
    assert.equal(validateBackup(b).ok, false, String(amount));
  }
  const b = buildBackup(sample(), 'x');
  b.data.wallets[0].id = 'khac';
  b.data.transactions[0].walletId = 'khac';
  assert.match(validateBackup(b).errors[0], /ví mặc định/);
});

test('chuỗi dài trong backup bị cắt, mã quá dài bị từ chối', () => {
  const b = buildBackup(sample(), 'x');
  b.data.transactions[0].note = 'n'.repeat(100000);
  b.data.categories[0].icon = 'i'.repeat(100000);
  b.data.categories[0].name = 'c'.repeat(100000);
  const v = validateBackup(b);
  assert.equal(v.data.transactions[0].note.length, 100);
  assert.equal(v.data.categories[0].icon.length, 16);
  assert.equal(v.data.categories[0].name.length, 30);
  const long = buildBackup(sample(), 'x');
  long.data.transactions[0].id = 'x'.repeat(65);
  assert.equal(validateBackup(long).ok, false);
});

test('khoá __proto__ trong file không làm bẩn prototype', () => {
  const v = validateBackup(JSON.parse(JSON.stringify(buildBackup(sample(), 'x')).replace('"note":"Phở"', '"note":"Phở","__proto__":{"polluted":1}')));
  assert.equal(v.ok, true);
  assert.equal({}.polluted, undefined);
  assert.equal(v.data.transactions[0].polluted, undefined);
});

test('khoản lặp lại và ngân sách đi theo backup; backup cũ không có vẫn nhập được', () => {
  const full = { ...sample(),
    recurring: [{ id: 'r1', type: 'chi', amount: 59000, categoryId: 'c1', note: 'Nhạc', day: 5, from: '2026-01', done: '2026-03' }],
    budgets: { total: 9000000, byCat: { c1: 5000000 } } };
  const v = validateBackup(JSON.parse(JSON.stringify(buildBackup(full, 'x'))));
  assert.equal(v.ok, true);
  assert.deepEqual(v.data.recurring, full.recurring);
  assert.deepEqual(v.data.budgets, full.budgets);
  const old = buildBackup(sample(), 'x');
  delete old.data.recurring; delete old.data.budgets;
  assert.deepEqual(validateBackup(old).data.recurring, []);
});

test('khoản lặp lại hỏng thì từ chối, mức ngân sách hỏng thì bỏ qua', () => {
  const base = { id: 'r1', type: 'chi', amount: 59000, categoryId: 'c1', note: '', day: 5, from: '2026-01', done: null };
  for (const bad of [{ day: 0 }, { day: 32 }, { amount: 0 }, { amount: 1e300 }, { categoryId: 'khong-co' }, { type: 'thu' }, { from: '2026-13' }, { done: 'x' }, { id: 'a b' }]) {
    const v = validateBackup(buildBackup({ ...sample(), recurring: [{ ...base, ...bad }] }, 'x'));
    assert.equal(v.ok, false, JSON.stringify(bad));
  }
  const v = validateBackup(buildBackup({ ...sample(), budgets: { total: -5, byCat: { c1: 'abc', la: 100, __proto__: { x: 1 } } } }, 'x'));
  assert.deepEqual(v.data.budgets, { total: null, byCat: {} });
});

test('khoản lặp lại từ file lạ: năm ngoài 2000–2100, mã quá dài, quá nhiều khoản đều bị từ chối', () => {
  const base = { id: 'r1', type: 'chi', amount: 59000, categoryId: 'c1', note: '', day: 5, from: '2026-01', done: null };
  for (const bad of [{ from: '0000-01' }, { from: '0100-01' }, { from: '1999-12' }, { from: '2101-01' }, { done: '9999-12' }, { id: 'x'.repeat(41) }]) {
    assert.equal(validateBackup(buildBackup({ ...sample(), recurring: [{ ...base, ...bad }] }, 'x')).ok, false, JSON.stringify(bad));
  }
  const many = Array.from({ length: 101 }, (_, i) => ({ ...base, id: `r${i}` }));
  assert.match(validateBackup(buildBackup({ ...sample(), recurring: many }, 'x')).errors[0], /quá nhiều/);
});

test('giao dịch sinh từ khoản lặp lại nằm trong backup vẫn nhập lại được', async () => {
  const { dueRecurring } = await import('../js/plan.js');
  const rules = [{ id: 'x'.repeat(40), type: 'chi', amount: 59000, categoryId: 'c1', note: 'Nhạc', day: 31, from: '2000-01', done: null }];
  const due = dueRecurring(rules, '2026-03-10', 'default', 1);
  const v = validateBackup(JSON.parse(JSON.stringify(buildBackup({ ...sample(), transactions: due.transactions, recurring: due.rules }, 'x'))));
  assert.deepEqual(v.errors, []);
  assert.equal(v.data.transactions.length, 36);
});

test('khoá __proto__ riêng trong ngân sách và hạng mục mã "constructor" không gây giá trị rác', () => {
  const b = buildBackup(sample(), 'x');
  b.data.categories.push({ id: 'constructor', name: 'Lạ', type: 'chi', icon: 'x', color: '#888888', order: 2, hidden: false });
  const raw = JSON.stringify(b).replace('"byCat":{}', '"byCat":{"__proto__":{"polluted":1},"c1":5000}');
  const v = validateBackup(JSON.parse(raw));
  assert.equal(v.ok, true);
  assert.deepEqual(Object.keys(v.data.budgets.byCat), ['c1']);
  assert.equal(Object.hasOwn(v.data.budgets.byCat, 'constructor'), false);
  assert.equal({}.polluted, undefined);
});
