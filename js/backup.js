// Dựng và kiểm file backup. Hàm thuần, không đụng DOM hay IndexedDB.

import { isValidDate } from './util.js';

export const APP_ID = 'so-thu-chi';
export const SCHEMA = 1;

export function buildBackup({ transactions, categories, wallets, recurring = [], budgets = { total: null, byCat: {} } }, nowIso) {
  return { app: APP_ID, schema: SCHEMA, exportedAt: nowIso, data: { transactions, categories, wallets, recurring, budgets } };
}

const isStr = (v) => typeof v === 'string' && v.length > 0;
const isId = (v) => isStr(v) && v.length <= 64;
export const MAX_AMOUNT = 999_999_999_999; // 12 chữ số, khớp bàn phím nhập tay
export const MAX_RECURRING = 100;
const TYPES = ['thu', 'chi'];

// Trả { ok, errors, data }. Chỉ giữ các trường đã biết, nên file lạ không nhét thêm được gì vào DB.
export function validateBackup(obj) {
  const errors = [];
  if (!obj || typeof obj !== 'object' || obj.app !== APP_ID) return { ok: false, errors: ['Đây không phải file backup của Sổ Thu Chi.'] };
  if (!Number.isInteger(obj.schema) || obj.schema < 1) return { ok: false, errors: ['File backup thiếu số phiên bản.'] };
  if (obj.schema > SCHEMA) return { ok: false, errors: [`File backup thuộc phiên bản mới hơn (${obj.schema}). Hãy cập nhật app rồi nhập lại.`] };
  const d = obj.data;
  if (!d || !Array.isArray(d.transactions) || !Array.isArray(d.categories) || !Array.isArray(d.wallets)) {
    return { ok: false, errors: ['File backup thiếu phần dữ liệu.'] };
  }

  const categories = [];
  const catIds = new Set();
  d.categories.forEach((c, i) => {
    if (!c || !isId(c.id) || !isStr(c.name) || !TYPES.includes(c.type) || catIds.has(c.id)) { errors.push(`Hạng mục thứ ${i + 1} không hợp lệ.`); return; }
    catIds.add(c.id);
    categories.push({
      id: c.id, name: c.name.slice(0, 30), type: c.type,
      icon: typeof c.icon === 'string' && c.icon ? c.icon.slice(0, 16) : '🏷️',
      color: /^#[0-9a-fA-F]{6}$/.test(c.color) ? c.color : '#888888',
      order: Number.isFinite(c.order) ? c.order : i,
      hidden: c.hidden === true,
    });
  });

  const wallets = [];
  const walletIds = new Set();
  d.wallets.forEach((w, i) => {
    if (!w || !isId(w.id) || !isStr(w.name) || walletIds.has(w.id)) { errors.push(`Ví thứ ${i + 1} không hợp lệ.`); return; }
    walletIds.add(w.id);
    wallets.push({ id: w.id, name: w.name.slice(0, 30), initialBalance: Number.isSafeInteger(w.initialBalance) ? w.initialBalance : 0 });
  });

  const transactions = [];
  const txIds = new Set();
  d.transactions.forEach((t, i) => {
    const bad = (why) => errors.push(`Giao dịch thứ ${i + 1}: ${why}.`);
    if (!t || !isId(t.id) || txIds.has(t.id)) return bad('thiếu mã hoặc trùng mã');
    if (!TYPES.includes(t.type)) return bad('loại không hợp lệ');
    if (!Number.isSafeInteger(t.amount) || t.amount < 0 || t.amount > MAX_AMOUNT) return bad('số tiền không hợp lệ');
    if (typeof t.date !== 'string' || !isValidDate(t.date)) return bad('ngày không hợp lệ');
    if (!catIds.has(t.categoryId)) return bad('hạng mục không có trong file');
    if (!walletIds.has(t.walletId)) return bad('ví không có trong file');
    txIds.add(t.id);
    const tx = {
      id: t.id, type: t.type, amount: t.amount, categoryId: t.categoryId, walletId: t.walletId, date: t.date,
      note: typeof t.note === 'string' ? t.note.slice(0, 100) : '',
      createdAt: Number.isFinite(t.createdAt) ? t.createdAt : Date.now(),
    };
    if (isId(t.source)) tx.source = t.source;
    transactions.push(tx);
  });

  if (errors.length) return { ok: false, errors };
  // App ghi giao dịch mới vào ví 'default', nên backup phải có ví này.
  if (!walletIds.has('default')) return { ok: false, errors: ['File backup thiếu ví mặc định.'] };

  // Khoản lặp lại và ngân sách có từ bản sau; backup cũ không có hai phần này vẫn nhập được.
  const isAmount = (v) => Number.isSafeInteger(v) && v > 0 && v <= MAX_AMOUNT;
  // Năm giới hạn 2000–2100: năm lạ (0001, 9999) làm phép cộng tháng sinh ra ngày sai định dạng.
  const isMonth = (v) => typeof v === 'string' && /^(20\d\d|2100)-(0[1-9]|1[0-2])$/.test(v);
  if (Array.isArray(d.recurring) && d.recurring.length > MAX_RECURRING) return { ok: false, errors: [`File có quá nhiều khoản lặp lại (tối đa ${MAX_RECURRING}).`] };
  const recurring = [];
  const ruleIds = new Set();
  (Array.isArray(d.recurring) ? d.recurring : []).forEach((r, i) => {
    const typeOk = r && TYPES.includes(r.type) && categories.some((c) => c.id === r.categoryId && c.type === r.type);
    // Mã khoản tối đa 40 ký tự để mã giao dịch sinh ra (rec-<mã>-<tháng>) không vượt giới hạn 64.
    if (!r || !isId(r.id) || !/^[\w-]{1,40}$/.test(r.id) || ruleIds.has(r.id) || !typeOk || !isAmount(r.amount) ||
        !Number.isInteger(r.day) || r.day < 1 || r.day > 31 || !isMonth(r.from) || !(r.done == null || isMonth(r.done))) {
      errors.push(`Khoản lặp lại thứ ${i + 1} không hợp lệ.`); return;
    }
    ruleIds.add(r.id);
    recurring.push({
      id: r.id, type: r.type, amount: r.amount, categoryId: r.categoryId,
      note: typeof r.note === 'string' ? r.note.slice(0, 100) : '', day: r.day, from: r.from, done: r.done ?? null,
    });
  });
  if (errors.length) return { ok: false, errors };

  // Mức ngân sách sai hoặc của hạng mục không còn thì bỏ qua, không vì thế mà từ chối cả file.
  const budgets = { total: null, byCat: {} };
  const b = d.budgets;
  if (b && typeof b === 'object') {
    if (isAmount(b.total)) budgets.total = b.total;
    if (b.byCat && typeof b.byCat === 'object') {
      for (const c of categories) if (c.type === 'chi' && Object.hasOwn(b.byCat, c.id) && isAmount(b.byCat[c.id])) budgets.byCat[c.id] = b.byCat[c.id];
    }
  }
  return { ok: true, errors: [], data: { transactions, categories, wallets, recurring, budgets } };
}
