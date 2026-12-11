// Đọc file CSV xuất từ app MoneyNote. Hàm thuần, không đụng DOM hay IndexedDB.
//
// File gồm nhiều phần, mỗi phần mở đầu bằng dòng "#TÊN_PHẦN" rồi tới dòng tiêu đề cột.
// Chỉ dùng #DAILY_DATAS (giao dịch) và #CATEGORIES (hạng mục).

export const SOURCE = 'moneynote';

// Tách CSV theo RFC 4180: ô trong ngoặc kép có thể chứa dấu phẩy, xuống dòng, và "" là một dấu ngoặc kép.
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  const s = text.replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"') {
        if (s[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
      } else cell += c;
    } else if (c === '"' && cell === '') quoted = true; // ngoặc kép giữa ô là ký tự thường
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      rows.push(row); row = [];
    } else cell += c;
  }
  if (quoted) throw new Error('File có ô mở ngoặc kép mà không đóng.');
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

function sections(rows) {
  const out = {};
  let cur = null;
  rows.forEach((row, idx) => {
    // Excel lưu lại file sẽ thêm dấu phẩy thừa sau tên phần, nên chỉ cần các ô còn lại trống.
    if (row[0].startsWith('#') && row.slice(1).every((c) => c === '')) { cur = { header: null, rows: [] }; out[row[0]] = cur; return; }
    if (!cur || (row.length === 1 && row[0] === '')) return;
    if (!cur.header) cur.header = row;
    else cur.rows.push({ line: idx + 1, cells: row });
  });
  return out;
}

const toObj = (header, cells) => Object.fromEntries(header.map((k, i) => [k, cells[i] ?? '']));

// "2025/10/1" -> "2025-10-01"; trả null nếu không phải ngày có thật.
export function normalizeDate(s) {
  const m = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/.exec(s);
  if (!m) return null;
  const [y, mo, d] = [+m[1], +m[2], +m[3]];
  const dt = new Date(y, mo - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return null;
  return `${m[1]}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

const ICONS = [
  [/gửi xe/, '🅿️'], [/nhà/, '🏠'], [/liên lạc/, '📱'], [/bơi/, '🏊'], [/giao lưu/, '🍻'],
  [/y tế/, '💊'], [/giáo dục/, '📚'], [/xăng|xe|di chuyển/, '⛽'], [/du lịch|giải trí/, '✈️'],
  [/shopee/, '🛍️'], [/chi tiêu/, '🛒'], [/ăn/, '🍜'], [/đầu tư/, '📈'], [/thưởng/, '🎁'],
  [/phụ cấp/, '💵'], [/lương/, '💰'], [/thu nhập/, '💼'], [/gym/, '🏋️'], [/^pt$/, '🤸'],
  [/cắt tóc/, '💈'], [/khấu hao/, '📉'],
];
export function guessIcon(name) {
  const n = name.toLowerCase().trim();
  return (ICONS.find(([re]) => re.test(n)) || [null, '🏷️'])[1];
}

const TYPES = new Map([['0', 'chi'], ['1', 'thu']]);
const MAX_AMOUNT_DIGITS = 12; // khớp giới hạn của bàn phím nhập tay

// todayStr: ngày hôm nay dạng YYYY-MM-DD, truyền vào để hàm kiểm thử được.
export function parseMoneyNote(text, todayStr) {
  let secs;
  try { secs = sections(parseCsv(text)); } catch (e) { return { ok: false, reason: e.message }; }
  const daily = secs['#DAILY_DATAS'];
  const cats = secs['#CATEGORIES'];
  if (!daily?.header || !cats?.header) {
    return { ok: false, reason: 'File không có phần #DAILY_DATAS hoặc #CATEGORIES. Đây có phải file xuất từ MoneyNote không?' };
  }
  for (const col of ['inputDateString', 'amount', 'categoryId', 'type']) {
    if (!daily.header.includes(col)) return { ok: false, reason: `Phần giao dịch thiếu cột "${col}".` };
  }

  const categories = [];
  const catIds = new Set();
  for (const { cells } of cats.rows) {
    const c = toObj(cats.header, cells);
    const name = (c.name || '').trim().slice(0, 30);
    if (!c.id || !name || !TYPES.has(c.type)) continue;
    catIds.add(c.id);
    categories.push({
      mnId: c.id,
      name,
      type: TYPES.get(c.type),
      color: /^[0-9a-fA-F]{6}$/.test(c.color) ? `#${c.color}` : '#888888',
      icon: guessIcon(name),
      order: Number.isFinite(+c.index) ? +c.index : 999,
    });
  }

  const transactions = [];
  const errors = [];
  let skippedFutureRecurring = 0;
  for (const { line, cells } of daily.rows) {
    const r = toObj(daily.header, cells);
    const date = normalizeDate(r.inputDateString);
    if (!date) { errors.push({ line, reason: `Ngày không đọc được: "${r.inputDateString}"` }); continue; }
    if (!/^\d+$/.test(r.amount)) { errors.push({ line, reason: `Số tiền không phải số nguyên: "${r.amount.slice(0, 20)}"` }); continue; }
    if (r.amount.length > MAX_AMOUNT_DIGITS) { errors.push({ line, reason: 'Số tiền quá lớn' }); continue; }
    if (!TYPES.has(r.type)) { errors.push({ line, reason: `Loại không rõ: "${r.type}"` }); continue; }
    const recurring = r.fixedCostSettingId && r.fixedCostSettingId !== '0';
    // Khoản lặp lại MoneyNote sinh sẵn cho tương lai: chưa xảy ra nên không nhập.
    if (recurring && date > todayStr) { skippedFutureRecurring++; continue; }
    const created = Date.parse(r.createdAt);
    transactions.push({
      date,
      amount: Number(r.amount),
      note: (r.memo || '').trim().slice(0, 100),
      type: TYPES.get(r.type),
      mnCategoryId: catIds.has(r.categoryId) ? r.categoryId : null,
      createdAt: Number.isFinite(created) ? created : Date.now(),
    });
  }

  const upToToday = transactions.filter((t) => t.date <= todayStr);
  const sum = (list, type) => list.filter((t) => t.type === type).reduce((a, t) => a + t.amount, 0);
  const dates = transactions.map((t) => t.date).sort();
  return {
    ok: true,
    categories,
    transactions,
    errors,
    stats: {
      total: transactions.length,
      skippedFutureRecurring,
      uncategorized: transactions.filter((t) => !t.mnCategoryId).length,
      future: transactions.length - upToToday.length,
      firstDate: dates[0] || null,
      lastDate: dates[dates.length - 1] || null,
      upToToday: { count: upToToday.length, chi: sum(upToToday, 'chi'), thu: sum(upToToday, 'thu') },
    },
  };
}

const norm = (s) => s.normalize('NFC').toLowerCase().trim().replace(/\s+/g, ' ');

// Ghép kết quả đọc với hạng mục đang có trong app: trùng tên và loại thì dùng lại, không thì tạo mới.
// Trả về danh sách hạng mục cần thêm và giao dịch đã gắn mã hạng mục của app.
export function planImport(parsed, existingCategories, walletId, makeId) {
  const byKey = new Map(existingCategories.map((c) => [`${c.type}|${norm(c.name)}`, c]));
  // Hạng mục đã tạo ở lần nhập trước được nhận lại theo mã, để tên, icon, trạng thái ẩn người dùng đã sửa không bị ghi đè.
  const existingIds = new Set(existingCategories.map((c) => c.id));
  const newCategories = [];
  const idOf = new Map();
  let order = existingCategories.reduce((m, c) => Math.max(m, c.order ?? 0), 0);
  for (const c of [...parsed.categories].sort((a, b) => a.order - b.order)) {
    if (existingIds.has(`mn-${c.mnId}`)) { idOf.set(c.mnId, `mn-${c.mnId}`); continue; }
    const hit = byKey.get(`${c.type}|${norm(c.name)}`);
    if (hit) { idOf.set(c.mnId, hit.id); continue; }
    const cat = { id: `mn-${c.mnId}`, name: c.name, type: c.type, icon: c.icon, color: c.color, order: ++order, hidden: false };
    newCategories.push(cat);
    byKey.set(`${c.type}|${norm(c.name)}`, cat);
    idOf.set(c.mnId, cat.id);
  }
  const uncat = {};
  const uncatId = (type) => {
    if (!uncat[type]) {
      const hit = byKey.get(`${type}|chưa phân loại`);
      if (existingIds.has(`uncat-${type}`)) uncat[type] = `uncat-${type}`;
      else if (hit) uncat[type] = hit.id;
      else {
        const cat = { id: `uncat-${type}`, name: 'Chưa phân loại', type, icon: '❔', color: '#888888', order: ++order, hidden: false };
        newCategories.push(cat);
        uncat[type] = cat.id;
      }
    }
    return uncat[type];
  };
  const transactions = parsed.transactions.map((t) => ({
    id: makeId(),
    type: t.type,
    amount: t.amount,
    categoryId: t.mnCategoryId ? idOf.get(t.mnCategoryId) : uncatId(t.type),
    walletId,
    date: t.date,
    note: t.note,
    createdAt: t.createdAt,
    source: SOURCE,
  }));
  return { newCategories, transactions };
}
