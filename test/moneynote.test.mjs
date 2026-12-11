import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseCsv, parseMoneyNote, planImport, normalizeDate } from '../js/moneynote.js';

const text = readFileSync(new URL('./fixtures/moneynote-sample.csv', import.meta.url), 'utf8');
const TODAY = '2026-03-01';

test('parseCsv giữ dấu phẩy và ngoặc kép trong ô', () => {
  assert.deepEqual(parseCsv('a,"b, c","d ""e"""\r\n1,2,3'), [['a', 'b, c', 'd "e"'], ['1', '2', '3']]);
});

test('normalizeDate đổi ngày không có số 0 đứng đầu và loại ngày không có thật', () => {
  assert.equal(normalizeDate('2025/10/1'), '2025-10-01');
  assert.equal(normalizeDate('2026/2/30'), null);
  assert.equal(normalizeDate('1/2/2026'), null);
});

test('bỏ khoản lặp lại ngày tương lai, giữ giao dịch tương lai tự nhập', () => {
  const r = parseMoneyNote(text, TODAY);
  assert.equal(r.ok, true);
  assert.equal(r.stats.skippedFutureRecurring, 2);
  assert.ok(r.transactions.some((t) => t.date === '2026-08-20' && t.amount === 3000000));
  assert.ok(r.transactions.some((t) => t.date === '2026-02-01' && t.note === 'Nhạc'));
  assert.equal(r.stats.future, 1);
});

test('giữ dòng số tiền 0 và cả hai dòng giống hệt nhau', () => {
  const r = parseMoneyNote(text, TODAY);
  assert.equal(r.transactions.filter((t) => t.amount === 0).length, 1);
  assert.equal(r.transactions.filter((t) => t.date === '2026-01-05' && t.amount === 5000).length, 2);
});

test('dòng hỏng được liệt kê kèm số dòng, không bị bỏ im', () => {
  const r = parseMoneyNote(text, TODAY);
  assert.equal(r.errors.length, 2);
  assert.match(r.errors[0].reason, /Ngày/);
  assert.match(r.errors[1].reason, /Số tiền/);
  assert.equal(r.errors[0].line, 14);
});

test('tổng tới hôm nay tách thu và chi', () => {
  const r = parseMoneyNote(text, TODAY);
  assert.equal(r.stats.total, 9);
  assert.deepEqual(r.stats.upToToday, { count: 8, chi: 35000 + 5000 + 5000 + 99000 + 0 + 120000 + 70000, thu: 15000000 });
  assert.equal(r.stats.firstDate, '2026-01-05');
});

test('file không phải MoneyNote bị từ chối', () => {
  assert.equal(parseMoneyNote('a,b\n1,2', TODAY).ok, false);
});

test('planImport dùng lại hạng mục trùng tên, tạo mới phần còn lại và "Chưa phân loại"', () => {
  const r = parseMoneyNote(text, TODAY);
  const existing = [{ id: 'd-1', name: 'ăn  uống', type: 'chi', order: 1 }];
  let n = 0;
  const plan = planImport(r, existing, 'default', () => `id-${++n}`);
  assert.deepEqual(plan.newCategories.map((c) => c.id), ['mn-12', 'mn-19', 'mn-20', 'mn-24', 'uncat-chi']);
  assert.equal(plan.transactions.find((t) => t.note === 'Cà phê, bánh').categoryId, 'd-1');
  assert.equal(plan.transactions.find((t) => t.note === 'Lạ').categoryId, 'uncat-chi');
  assert.ok(plan.transactions.every((t) => t.source === 'moneynote' && t.walletId === 'default'));
  assert.equal(new Set(plan.transactions.map((t) => t.id)).size, 9);
});

const HEAD = '#DAILY_DATAS\ninputDateString,amount,memo,categoryId,type,createdAt,updatedAt,fixedCostSettingId,accountingId\n';
const CATS = '\n#CATEGORIES\nid,name,icon,color,type,index,accountingId,originId\n1,Ăn uống,x,ff8700,0,1,1,1\n';
const row = (over = {}) => {
  const r = { d: '2026/1/5', a: '1000', m: '', c: '1', t: '0', ...over };
  return `${r.d},${r.a},${r.m},${r.c},${r.t},2026-01-05T00:00:00.000+07:00,2026-01-05T00:00:00.000+07:00,0,1\n`;
};

test('loại chỉ nhận 0 hoặc 1, không nhận tên thuộc tính kế thừa như "constructor"', () => {
  const r = parseMoneyNote(HEAD + row({ t: 'constructor' }) + row({ t: 'toString' }) + row() + CATS, TODAY);
  assert.equal(r.transactions.length, 1);
  assert.equal(r.errors.length, 2);
  assert.equal(typeof r.transactions[0].type, 'string');
});

test('số tiền quá 12 chữ số bị từ chối, không thành Infinity', () => {
  const r = parseMoneyNote(HEAD + row({ a: '9'.repeat(400) }) + row({ a: '999999999999' }) + CATS, TODAY);
  assert.deepEqual(r.transactions.map((t) => t.amount), [999999999999]);
  assert.match(r.errors[0].reason, /quá lớn/);
});

test('dấu ngoặc kép lẻ trong ghi chú không nuốt các dòng sau', () => {
  const r = parseMoneyNote(HEAD + row({ m: 'TV 5" moi' }) + row() + row() + row({ m: 'ong 2" x' }) + row() + CATS, TODAY);
  assert.equal(r.stats.total, 5);
  assert.equal(r.transactions[0].note, 'TV 5" moi');
});

test('ô mở ngoặc kép mà không đóng thì từ chối cả file kèm lý do', () => {
  const r = parseMoneyNote(HEAD + row({ m: '"chưa đóng' }) + row() + CATS, TODAY);
  assert.equal(r.ok, false);
  assert.match(r.reason, /ngoặc kép/);
});

test('ghi chú và tên hạng mục dài bị cắt; hạng mục tên trống bị bỏ', () => {
  const cats = '\n#CATEGORIES\nid,name,icon,color,type,index,accountingId,originId\n1,' + 'a'.repeat(500) + ',x,ff8700,0,1,1,1\n2,   ,x,ff8700,0,2,1,2\n';
  const r = parseMoneyNote(HEAD + row({ m: 'b'.repeat(5000) }) + row({ c: '2' }) + cats, TODAY);
  assert.equal(r.categories.length, 1);
  assert.equal(r.categories[0].name.length, 30);
  assert.equal(r.transactions[0].note.length, 100);
  assert.equal(r.transactions[1].mnCategoryId, null);
});

test('file từng lưu lại bằng Excel (dấu phẩy thừa sau tên phần, CRLF, BOM) vẫn đọc được', () => {
  const raw = (HEAD + row() + CATS).replace('#DAILY_DATAS\n', '#DAILY_DATAS,,,,,,,,\n').replace(/\n/g, '\r\n');
  const r = parseMoneyNote('﻿' + raw, TODAY);
  assert.equal(r.ok, true);
  assert.equal(r.stats.total, 1);
});

test('khoản lặp lại đúng ngày hôm nay được giữ', () => {
  const line = '2026/3/1,99000,Nhạc,1,0,2026-01-05T00:00:00.000+07:00,2026-01-05T00:00:00.000+07:00,2,1\n';
  assert.equal(parseMoneyNote(HEAD + line + CATS, TODAY).stats.total, 1);
});

test('nhập lại không ghi đè hạng mục người dùng đã đổi tên hoặc ẩn', () => {
  const r = parseMoneyNote(text, TODAY);
  let n = 0;
  const first = planImport(r, [], 'default', () => `a-${++n}`);
  const edited = first.newCategories.map((c) => (c.id === 'mn-12' ? { ...c, name: 'Lương công ty', hidden: true } : c));
  const second = planImport(r, edited, 'default', () => `b-${++n}`);
  assert.deepEqual(second.newCategories, []);
  assert.equal(second.transactions.find((t) => t.type === 'thu').categoryId, 'mn-12');
  assert.equal(second.transactions.find((t) => t.note === 'Lạ').categoryId, 'uncat-chi');
});

test('"Chưa phân loại" tạo riêng cho thu', () => {
  const r = parseMoneyNote(HEAD + row({ c: '-1', t: '1' }) + CATS, TODAY);
  const plan = planImport(r, [], 'default', () => 'x');
  assert.deepEqual(plan.newCategories.map((c) => [c.id, c.type]), [['mn-1', 'chi'], ['uncat-thu', 'thu']]);
});
