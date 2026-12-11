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
  assert.deepEqual(v.data, sample());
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
