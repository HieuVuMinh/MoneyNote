import { h, today, monthOf, shiftMonth, daysInMonth, fmt, compact, uid, pad, isValidDate } from './util.js';
import { db, DEFAULT_WALLET } from './db.js';
import { parseMoneyNote, planImport, SOURCE } from './moneynote.js';
import { buildBackup, validateBackup, MAX_RECURRING } from './backup.js';
import { byMonth, byYear, average, axis, hasMoney } from './report.js';
import { dueRecurring, budgetStatus, compare } from './plan.js';

const main = document.getElementById('main');
const bannersEl = document.getElementById('banners');
const tabsEl = document.getElementById('tabs');
const toastEl = document.getElementById('toast');
const scrollEl = document.getElementById('scroll');

const blankForm = (type = 'chi', date = today()) => ({ id: null, type, amount: '', categoryId: null, date, note: '' });
const state = {
  tab: 'nhap',
  month: monthOf(today()),
  day: today(),
  form: blankForm(),
  cats: [],
  recurring: [], // khoản lặp lại hàng tháng
  budgets: { total: null, byCat: {} }, // mức chi tối đa mỗi tháng: tổng và theo hạng mục
  updateReady: false,
  hideInstallHint: false,
  saving: false,
  openedOn: today(),
  returnTab: 'lich', // tab đã mở form sửa, để sửa xong quay về đúng chỗ
  // scope: 'thang' | 'nam' | 'tatca'; pick: cột đang chọn trên biểu đồ (key của cột) hoặc null
  // cat: hạng mục đang xem chi tiết { id, type } hoặc null; stack: các màn trước đó để nút Quay lại trở về đúng chỗ
  report: { scope: 'thang', year: +today().slice(0, 4), pick: null, cat: null, stack: [] },
};

const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const catById = (id) => state.cats.find((c) => c.id === id);
// Mức ngân sách của một hạng mục; tra bằng hasOwn để mã hạng mục kiểu "constructor" không ra giá trị rác.
const budgetOf = (id) => (Object.hasOwn(state.budgets.byCat, id) ? state.budgets.byCat[id] : null);
const sum = (list, type) => list.filter((t) => t.type === type).reduce((a, t) => a + t.amount, 0);
const monthLabel = (m) => `Tháng ${+m.slice(5)}/${m.slice(0, 4)}`;
const dayLabel = (d) => `${+d.slice(8)}/${+d.slice(5, 7)}/${d.slice(0, 4)}`;

// ---------- Thông báo và hộp thoại ----------

let toastTimer;
function toast(msg) {
  toastEl.textContent = msg;
  // Hộp thoại modal nằm ở lớp trên cùng, nên toast phải vào trong hộp thoại mới thấy được.
  (document.querySelector('dialog[open]') || document.body).append(toastEl);
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2400);
}

// Mở hộp thoại; build(close) trả về nội dung, close(giá_trị) đóng và trả giá trị cho bên gọi.
function modal(build) {
  return new Promise((resolve) => {
    const dlg = h('dialog');
    let done = false;
    const close = (value) => { if (done) return; done = true; dlg.close(); dlg.remove(); resolve(value); };
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(null); });
    dlg.append(...[build(close)].flat(Infinity).filter(Boolean));
    document.body.append(dlg);
    dlg.showModal();
  });
}

const confirmBox = (title, text, okLabel, danger = false) => {
  const openedAt = Date.now();
  return modal((close) => [
    h('h3', null, title),
    h('p', null, text),
    h('div', { class: 'btn-row' },
      h('button', { class: 'btn ghost', onclick: () => close(false) }, 'Huỷ'),
      // Bỏ qua cú chạm ngay sau khi hộp hiện: chạm đúp vào nút mở hộp có thể rơi trúng nút xác nhận.
      h('button', { class: `btn${danger ? ' danger' : ''}`, onclick: () => { if (Date.now() - openedAt > 400) close(true); } }, okLabel)),
  ]);
};

const alertBox = (title, text) => modal((close) => [
  h('h3', null, title), h('p', null, text),
  h('div', { class: 'btn-row' }, h('button', { class: 'btn', onclick: () => close(true) }, 'Đóng')),
]);

function pickFile() {
  return new Promise((resolve) => {
    // Không đặt accept: iOS hay làm mờ file .json và .csv khi lọc theo kiểu.
    const input = h('input', { type: 'file', style: { display: 'none' } });
    input.addEventListener('cancel', () => { input.remove(); resolve(null); });
    input.addEventListener('change', async () => {
      const file = input.files[0];
      input.remove();
      if (!file) { resolve(null); return; }
      if (file.size > MAX_FILE_BYTES) { await alertBox('File quá lớn', 'File lớn hơn 20 MB nên không phải file của app này.'); resolve(null); return; }
      resolve({ name: file.name, text: await file.text() });
    });
    document.body.append(input);
    input.click();
  });
}

const MAX_FILE_BYTES = 20 * 1024 * 1024;

// Đếm số lần ghi từ lần backup trước, để nhắc backup đúng cả khi sửa hoặc thêm rồi xoá.
async function bumpChanges(n = 1) { await db.setSetting('changes', ((await db.getSetting('changes')) || 0) + n); }
async function markBackedUp() { await db.setSetting('backup', { at: Date.now() }); await db.setSetting('changes', 0); }

async function guard(fn) {
  try { await fn(); } catch (e) { console.error(e); await alertBox('Có lỗi', e?.message || String(e)); }
}

// ---------- Khung ----------

let renderSeq = 0;
async function render() {
  const seq = ++renderSeq;
  for (const b of tabsEl.querySelectorAll('button')) b.classList.toggle('on', b.dataset.tab === state.tab);
  let view;
  try { view = await VIEWS[state.tab](); } catch (e) {
    console.error(e);
    view = h('div', { class: 'card' }, h('h2', null, 'Không đọc được dữ liệu'), h('p', { class: 'muted' }, e?.message || String(e)),
      h('button', { class: 'btn', onclick: () => location.reload() }, 'Tải lại app'));
  }
  if (seq !== renderSeq) return;
  main.replaceChildren(...[view].flat(Infinity).filter(Boolean));
  renderBanners();
}

let bannerSeq = 0;
async function renderBanners() {
  const seq = ++bannerSeq;
  const out = [];
  if (state.updateReady) {
    out.push(h('div', { class: 'banner' }, h('span', null, 'Đã có bản mới của app.'),
      h('button', { onclick: applyUpdate }, 'Cập nhật')));
  }
  if (!isStandalone() && !state.hideInstallHint) {
    out.push(h('div', { class: 'banner' },
      h('span', null, 'Hãy thêm app vào MH chính (Chia sẻ → Thêm vào MH chính) trước khi nhập dữ liệu. Dữ liệu nhập ở tab Safari không sang app đã cài.'),
      h('button', { onclick: () => { state.hideInstallHint = true; renderBanners(); } }, 'Ẩn')));
  }
  const [count, backup, changes] = await Promise.all([db.countTransactions(), db.getSetting('backup'), db.getSetting('changes')]);
  if (seq !== bannerSeq) return;
  if (count > 0) {
    const days = backup ? Math.floor((Date.now() - backup.at) / 864e5) : null;
    const fresh = changes || 0;
    if (!backup || days >= 7 || fresh > 30) {
      const why = !backup ? 'Chưa backup lần nào.' : days >= 7 ? `Đã ${days} ngày chưa backup.` : `Có ${fresh} giao dịch thay đổi từ lần backup trước.`;
      out.push(h('div', { class: 'banner' }, h('span', null, why),
        h('button', { onclick: () => guard(exportBackup) }, 'Backup')));
    }
  }
  bannersEl.replaceChildren(...out);
}

// Bàn phím iOS đẩy cả trang lên để lộ ô đang nhập và đôi khi không trả về khi đóng.
// Trang không tự cuộn được, nên phải tự kéo về, nếu không sẽ hở một dải trống dưới đáy.
document.addEventListener('focusout', () => setTimeout(() => {
  if (!document.activeElement?.matches('input, select, textarea') && (scrollY || scrollX)) scrollTo(0, 0);
}, 100));

tabsEl.addEventListener('click', (e) => {
  const b = e.target.closest('button[data-tab]');
  if (!b) return;
  if (state.tab !== b.dataset.tab) scrollEl.scrollTo(0, 0); // sang tab khác thì bắt đầu từ đầu trang
  state.tab = b.dataset.tab;
  render();
});

// ---------- Tab Nhập ----------

async function viewNhap() {
  const f = state.form;
  const editing = !!f.id;
  const cats = state.cats.filter((c) => c.type === f.type && (!c.hidden || c.id === f.categoryId));
  const amount = Number(f.amount || 0);
  const canSave = !!f.categoryId && (amount > 0 || editing);

  // Hạng mục đang chọn có ngân sách thì báo luôn tháng đó đã tiêu tới đâu, tính cả khoản đang nhập.
  let budgetLine = null;
  const limit = f.type === 'chi' && f.categoryId ? budgetOf(f.categoryId) : null;
  if (limit) {
    const month = monthOf(f.date);
    const others = (await db.transactionsBetween(`${month}-01`, `${month}-31`))
      .filter((t) => t.type === 'chi' && t.categoryId === f.categoryId && t.id !== f.id);
    const st = budgetStatus(sum(others, 'chi') + amount, limit, month, today());
    budgetLine = h('p', { class: `muted budget-line${st.over ? ' chi' : ''}` },
      `Ngân sách ${monthLabel(month).toLowerCase()}: ${fmt(limit - st.left)} / ${fmt(limit)} · `,
      st.over ? `vượt ${fmt(-st.left)}` : `còn ${fmt(st.left)}`);
  }

  const key = (label, fn) => h('button', { onclick: () => { fn(); render(); } }, label);
  const digit = (d) => key(d, () => { const next = (f.amount + d).replace(/^0+/, ''); if (next.length <= 12) f.amount = next; });

  return h('div', { class: 'card' },
    editing && h('h2', null, 'Sửa giao dịch'),
    h('div', { class: 'seg' }, ['chi', 'thu'].map((t) =>
      h('button', { class: f.type === t ? 'on' : '', onclick: () => { if (f.type !== t) { f.type = t; f.categoryId = null; render(); } } },
        t === 'chi' ? 'Chi' : 'Thu'))),
    h('div', { class: `amount ${f.type}` }, `${fmt(amount)} ₫`),
    h('div', { class: 'field' },
      h('input', { type: 'date', value: f.date, onchange: (e) => { if (isValidDate(e.target.value)) { f.date = e.target.value; render(); } else e.target.value = f.date; } }),
      h('input', { type: 'text', placeholder: 'Ghi chú', maxlength: 100, value: f.note, autocomplete: 'off', oninput: (e) => { f.note = e.target.value; } })),
    h('div', { class: 'cats' }, cats.map((c) =>
      h('button', { class: `cat${c.id === f.categoryId ? ' on' : ''}`, onclick: () => { f.categoryId = c.id; render(); } },
        h('span', { class: 'e' }, c.icon), h('span', null, c.name)))),
    budgetLine,
    h('div', { class: 'keys' },
      ['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(digit),
      digit('000'), digit('0'), key('⌫', () => { f.amount = f.amount.slice(0, -1); })),
    h('div', { class: 'btn-row' },
      editing && h('button', { class: 'btn ghost', onclick: () => { state.form = blankForm(); state.tab = state.returnTab; render(); } }, 'Huỷ'),
      editing && h('button', { class: 'btn danger', onclick: () => guard(removeForm) }, 'Xoá'),
      h('button', { class: 'btn', disabled: !canSave, onclick: () => guard(saveForm) }, editing ? 'Lưu thay đổi' : 'Lưu')));
}

async function saveForm() {
  if (state.saving) return; // chạm hai lần liên tiếp không được tạo hai giao dịch
  state.saving = true;
  try { await doSave(); } finally { state.saving = false; }
}

async function doSave() {
  const f = state.form;
  const editing = !!f.id;
  const tx = {
    id: f.id || uid(),
    type: f.type,
    amount: Number(f.amount || 0),
    categoryId: f.categoryId,
    walletId: f.walletId || DEFAULT_WALLET,
    date: f.date,
    note: f.note.trim(),
    createdAt: f.createdAt || Date.now(),
  };
  if (f.source) tx.source = f.source;
  await db.putTransaction(tx);
  await bumpChanges();
  toast(editing ? 'Đã lưu thay đổi' : 'Đã lưu');
  // Giữ ngày đang chọn để nhập liền nhiều khoản cho cùng một ngày.
  state.form = blankForm(f.type, editing ? today() : f.date);
  if (editing) {
    state.tab = state.returnTab;
    // Từ Lịch thì nhảy tới ngày của giao dịch; từ Báo cáo thì giữ nguyên kỳ đang xem.
    if (state.tab === 'lich') { state.month = monthOf(tx.date); state.day = tx.date; }
  }
  render();
}

async function removeForm() {
  if (!await confirmBox('Xoá giao dịch?', 'Giao dịch này sẽ bị xoá hẳn.', 'Xoá', true)) return;
  await db.deleteTransaction(state.form.id);
  await bumpChanges();
  toast('Đã xoá');
  state.form = blankForm();
  state.tab = state.returnTab;
  render();
}

// ---------- Tab Lịch ----------

function monthNav() {
  const go = (delta) => {
    state.month = shiftMonth(state.month, delta);
    state.day = state.month === monthOf(today()) ? today() : `${state.month}-01`;
    render();
  };
  return h('div', { class: 'month-nav' },
    h('button', { 'aria-label': 'Tháng trước', onclick: () => go(-1) }, '‹'),
    h('strong', null, monthLabel(state.month)),
    h('button', { 'aria-label': 'Tháng sau', onclick: () => go(1) }, '›'));
}

const monthTransactions = () => db.transactionsBetween(`${state.month}-01`, `${state.month}-31`);

function deltaTag(type, current, previous, suffix = '') {
  const pct = compare(current, previous);
  if (pct === null) return null;
  if (pct === 0) return h('span', { class: 'delta' }, `= ${suffix}`.trim());
  // Màu theo hướng, không theo loại: cao hơn kỳ trước là ▲ đỏ, thấp hơn là ▼ xanh, cho cả thu lẫn chi.
  return h('span', { class: `delta ${pct > 0 ? 'chi' : 'thu'}` }, `${pct > 0 ? '▲' : '▼'} ${fmt(Math.abs(pct))}%${suffix ? ` ${suffix}` : ''}`);
}

// Mức chênh của một hạng mục hiện bằng số tiền, không bằng phần trăm:
// kỳ trước tiêu ít thì phần trăm nhảy rất mạnh (100k lên 400k là "tăng 300%") dù số tiền chênh nhỏ.
function diffTag(type, current, previous, suffix) {
  const diff = current - previous;
  if (diff === 0) return h('span', { class: 'delta' }, `= ${suffix}`);
  // Số hiện là kỳ này trừ kỳ trước, có dấu. Cao hơn kỳ trước: ▲ đỏ; thấp hơn: ▼ xanh, cho cả thu lẫn chi.
  return h('span', { class: `delta ${diff > 0 ? 'chi' : 'thu'}` }, `${diff > 0 ? '▲ +' : '▼ −'}${fmt(Math.abs(diff))} ${suffix}`);
}

// prevTxs: giao dịch của kỳ trước, nếu có thì hiện thêm mức tăng giảm.
function totalsCard(txs, prevTxs) {
  const thu = sum(txs, 'thu');
  const chi = sum(txs, 'chi');
  return h('div', { class: 'card totals' },
    h('div', null, 'Thu', h('strong', { class: 'thu' }, fmt(thu)), prevTxs && deltaTag('thu', thu, sum(prevTxs, 'thu'))),
    h('div', null, 'Chi', h('strong', { class: 'chi' }, fmt(chi)), prevTxs && deltaTag('chi', chi, sum(prevTxs, 'chi'))),
    h('div', null, 'Còn lại', h('strong', null, fmt(thu - chi))));
}

function txRow(t) {
  const c = catById(t.categoryId);
  return h('button', { class: 'item', onclick: () => { state.form = { ...t, amount: String(t.amount) }; state.returnTab = state.tab; state.tab = 'nhap'; render(); } },
    h('span', { class: 'e' }, c?.icon || '❔'),
    h('span', { class: 'grow' },
      h('div', { class: 'ellipsis' }, c?.name || 'Hạng mục đã mất'),
      t.note && h('div', { class: 'muted ellipsis' }, t.note)),
    h('span', { class: `amt ${t.type}` }, `${t.type === 'chi' ? '−' : '+'}${fmt(t.amount)}`));
}

async function viewLich() {
  const txs = await monthTransactions();
  const byDay = new Map();
  for (const t of txs) (byDay.get(t.date) || byDay.set(t.date, []).get(t.date)).push(t);
  const [y, m] = state.month.split('-').map(Number);
  const offset = (new Date(y, m - 1, 1).getDay() + 6) % 7; // tuần bắt đầu từ thứ Hai
  const cells = [];
  for (let i = 0; i < offset; i++) cells.push(h('div'));
  for (let d = 1; d <= daysInMonth(state.month); d++) {
    const date = `${state.month}-${pad(d)}`;
    const list = byDay.get(date) || [];
    const [thu, chi] = [sum(list, 'thu'), sum(list, 'chi')];
    cells.push(h('button', { class: `day${date === today() ? ' today' : ''}${date === state.day ? ' on' : ''}`, onclick: () => { state.day = date; render(); } },
      h('b', null, d),
      thu > 0 && h('span', { class: 'thu' }, compact(thu)),
      chi > 0 && h('span', { class: 'chi' }, compact(chi))));
  }
  const dayList = (byDay.get(state.day) || []).sort((a, b) => b.createdAt - a.createdAt);
  return [
    monthNav(),
    totalsCard(txs),
    h('div', { class: 'card' },
      h('div', { class: 'cal' }, ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'].map((w) => h('div', { class: 'wd' }, w)), cells)),
    h('div', { class: 'card' },
      h('div', { class: 'row' },
        h('h2', { class: 'grow', style: { margin: 0 } }, `Ngày ${dayLabel(state.day)}`),
        h('button', { class: 'btn small ghost', onclick: () => { state.form = blankForm('chi', state.day); state.tab = 'nhap'; render(); } }, '+ Thêm')),
      dayList.length ? dayList.map(txRow) : h('p', { class: 'muted' }, 'Chưa có giao dịch.')),
  ];
}

// ---------- Tab Báo cáo ----------

// Ghi lại màn báo cáo đang xem rồi chuyển sang màn khác; Quay lại sẽ trả về đúng màn này.
// month: nếu có thì đồng thời chuyển sang tháng đó.
let reportNavAt = 0;
// Màn mới chỉ hiện sau khi đọc xong dữ liệu, nên cú chạm thứ hai của một lần chạm đúp phải bị bỏ qua.
const reportNavBusy = () => { const now = Date.now(); if (now - reportNavAt < 350) return true; reportNavAt = now; return false; };

function reportGo(change, month) {
  if (reportNavBusy()) return;
  const r = state.report;
  r.stack.push({ scope: r.scope, year: r.year, pick: r.pick, cat: r.cat, month: state.month, day: state.day });
  Object.assign(r, { pick: null }, change);
  if (month) setMonth(month);
  scrollEl.scrollTo(0, 0);
  render();
}

function reportBack() {
  if (reportNavBusy()) return;
  const r = state.report;
  const prev = r.stack.pop();
  if (prev) {
    Object.assign(r, { scope: prev.scope, year: prev.year, pick: prev.pick, cat: prev.cat });
    state.month = prev.month; state.day = prev.day;
  } else r.cat = null;
  scrollEl.scrollTo(0, 0);
  render();
}

const setMonth = (key) => { state.month = key; state.day = key === monthOf(today()) ? today() : `${key}-01`; };

// onPick(categoryId): chạm vào một hạng mục để xem chi tiết.
function breakdown(txs, type, title, onPick, prevTxs, prevWord) {
  const total = sum(txs, type);
  if (!total) return null;
  const by = new Map();
  for (const t of txs) if (t.type === type) by.set(t.categoryId, (by.get(t.categoryId) || 0) + t.amount);
  const rows = [...by].sort((a, b) => b[1] - a[1]);
  const prevBy = new Map();
  for (const t of prevTxs || []) if (t.type === type) prevBy.set(t.categoryId, (prevBy.get(t.categoryId) || 0) + t.amount);
  return h('div', { class: 'card' },
    h('h2', null, title),
    rows.map(([id, amount]) => {
      const c = catById(id);
      const pct = Math.round((amount / total) * 1000) / 10;
      return h('button', { class: 'item', onclick: () => onPick(id) },
        h('span', { class: 'e' }, c?.icon || '❔'),
        h('span', { class: 'grow' },
          h('div', { class: 'row' },
            h('span', { class: 'grow ellipsis' }, c?.name || 'Hạng mục đã mất'),
            h('span', { class: 'muted' }, `${String(pct).replace('.', ',')}%`),
            h('span', { class: 'amt' }, fmt(amount))),
          h('div', { class: 'bar' }, h('i', { style: { width: `${pct}%`, background: c?.color || '#888888' } })),
          prevTxs && (prevBy.has(id)
            ? diffTag(type, amount, prevBy.get(id), prevWord)
            : h('span', { class: 'delta' }, noPrevText(prevWord)))),
        h('span', { class: 'chev' }, '›'));
    }));
}

const noPrevText = (prevWord) => (prevWord.includes('cùng kỳ') ? 'cùng kỳ tháng trước không có' : 'tháng trước không có');

// Thẻ ngân sách của tháng đang xem: tổng chi và từng hạng mục có đặt mức.
function budgetCard(txs) {
  const { total } = state.budgets;
  const spentBy = new Map();
  for (const t of txs) if (t.type === 'chi') spentBy.set(t.categoryId, (spentBy.get(t.categoryId) || 0) + t.amount);
  const row = (icon, name, spent, limit) => {
    const st = budgetStatus(spent, limit, state.month, today());
    return h('div', { class: 'item' },
      h('span', { class: 'e' }, icon),
      h('span', { class: 'grow' },
        h('div', { class: 'row' },
          h('span', { class: 'grow ellipsis' }, name),
          h('span', { class: 'amt' }, `${fmt(spent)} / ${fmt(limit)}`)),
        h('div', { class: 'bar' }, h('i', { style: { width: `${Math.min(st.pct, 100)}%`, background: st.over ? 'var(--chi)' : 'var(--accent)' } })),
        h('span', { class: `delta${st.over ? ' chi' : ''}` }, st.over
          ? `Vượt ${fmt(-st.left)}`
          : `Còn ${fmt(st.left)}${st.perDay !== null ? ` · ${fmt(st.perDay)} mỗi ngày cho ${st.daysLeft} ngày còn lại` : ''}`)));
  };
  const rows = [
    total && row('💰', 'Tổng chi', sum(txs, 'chi'), total),
    ...state.cats.filter((c) => budgetOf(c.id)).map((c) => row(c.icon, c.name, spentBy.get(c.id) || 0, budgetOf(c.id))),
  ].filter(Boolean);
  return rows.length ? h('div', { class: 'card' }, h('h2', null, 'Ngân sách tháng'), rows) : null;
}

function reportScope() {
  const r = state.report;
  const item = (scope, label) => h('button', { class: r.scope === scope ? 'on' : '', onclick: () => {
    if (scope === 'nam' && r.scope === 'thang') r.year = +state.month.slice(0, 4); // xem tiếp đúng năm của tháng đang mở
    r.scope = scope; r.pick = null; r.cat = null; r.stack = []; render();
  } }, label);
  return h('div', { class: 'seg', style: { marginBottom: '12px' } }, item('thang', 'Tháng'), item('nam', 'Năm'), item('tatca', 'Tất cả'));
}

function yearNav() {
  const r = state.report;
  const go = (delta) => { r.year += delta; r.pick = null; render(); };
  return h('div', { class: 'month-nav' },
    h('button', { 'aria-label': 'Năm trước', onclick: () => go(-1) }, '‹'),
    h('strong', null, `Năm ${r.year}`),
    h('button', { 'aria-label': 'Năm sau', onclick: () => go(1) }, '›'));
}

// Biểu đồ cột đôi: mỗi kỳ một cột thu và một cột chi cạnh nhau, chạm vào kỳ để xem riêng kỳ đó.
function chart(buckets, picked) {
  const { max, ticks } = axis(Math.max(...buckets.map((b) => Math.max(b.thu, b.chi))));
  const bar = (b, type) => h('i', { class: type, style: { height: `${(b[type] / max) * 100}%`, minHeight: b[type] > 0 ? '2px' : '0' } });
  // Hơn 12 cột (nhiều năm) thì giữ bề rộng tối thiểu cho mỗi cột và cho vuốt ngang.
  const wide = buckets.length > 12 ? { minWidth: `${buckets.length * 28 + 40}px` } : null;
  return h('div', { class: 'chart' }, h('div', { style: wide },
    h('div', { class: 'plot' },
      ticks.map((v) => h('div', { class: 'tick', style: { bottom: `${(v / max) * 100}%` } }, h('span', null, compact(v)))),
      h('div', { class: 'cols' }, buckets.map((b) => h('button', {
        class: `col${b.key === picked ? ' on' : ''}`,
        'aria-label': `${b.label}: thu ${fmt(b.thu)}, chi ${fmt(b.chi)}`,
        onclick: () => { state.report.pick = b.key === picked ? null : b.key; render(); },
      }, bar(b, 'thu'), bar(b, 'chi'))))),
    h('div', { class: 'xl' }, buckets.map((b) => h('span', { class: b.key === picked ? 'on' : '' }, b.label)))));
}

// Phần chung của báo cáo năm và báo cáo tất cả các năm.
// unit: tên một cột ('tháng' | 'năm'); full(b): tên đầy đủ của cột; drill(b): mở báo cáo chi tiết của cột.
function periodReport(txs, buckets, { unit, full, drill, empty, openCat }) {
  if (!txs.length) return [h('div', { class: 'card muted' }, empty)];
  const r = state.report;
  const picked = buckets.find((b) => b.key === r.pick && hasMoney(b)) || null;
  const shown = picked ? txs.filter((t) => t.date.startsWith(picked.key)) : txs;
  const used = buckets.filter(hasMoney);
  return [
    totalsCard(txs),
    h('div', { class: 'card' },
      h('div', { class: 'row' },
        h('h2', { class: 'grow', style: { margin: 0 } }, `Thu và chi theo ${unit}`),
        h('span', { class: 'legend' }, h('i', { class: 'thu' }), 'Thu', h('i', { class: 'chi' }), 'Chi')),
      chart(buckets, picked?.key),
      picked
        ? h('div', { class: 'row picked' },
          h('span', { class: 'grow' }, h('strong', null, full(picked)), h('div', { class: 'muted' },
            h('span', { class: 'thu' }, `+${fmt(picked.thu)}`), ' · ', h('span', { class: 'chi' }, `−${fmt(picked.chi)}`))),
          h('button', { class: 'btn small ghost', onclick: () => drill(picked) }, 'Xem chi tiết'),
          h('button', { class: 'btn small ghost', 'aria-label': 'Bỏ chọn', onclick: () => { r.pick = null; render(); } }, '✕'))
        : h('p', { class: 'muted', style: { margin: '8px 0 0' } }, `Chạm vào một cột để xem riêng ${unit} đó.`)),
    used.length > 1 && h('div', { class: 'card totals two' },
      h('div', null, `Thu trung bình mỗi ${unit}`, h('strong', { class: 'thu' }, fmt(average(buckets, 'thu')))),
      h('div', null, `Chi trung bình mỗi ${unit}`, h('strong', { class: 'chi' }, fmt(average(buckets, 'chi'))))),
    breakdown(shown, 'chi', picked ? `Chi theo hạng mục · ${full(picked)}` : 'Chi theo hạng mục', (id) => openCat({ id, type: 'chi' }, picked)),
    breakdown(shown, 'thu', picked ? `Thu theo hạng mục · ${full(picked)}` : 'Thu theo hạng mục', (id) => openCat({ id, type: 'thu' }, picked)),
    h('div', { class: 'card' },
      h('h2', null, `Từng ${unit}`),
      used.map((b) => h('button', { class: 'item', onclick: () => drill(b) },
        h('span', { class: 'grow' }, full(b)),
        h('span', { class: 'amt thu' }, `+${fmt(b.thu)}`),
        h('span', { class: 'amt chi' }, `−${fmt(b.chi)}`)))),
  ];
}

async function viewBaoCao() {
  const r = state.report;
  if (r.cat) return (await viewCategory()).flat();
  if (r.scope === 'nam') {
    const txs = await db.transactionsBetween(`${r.year}-01-01`, `${r.year}-12-31`);
    return [reportScope(), yearNav(), ...periodReport(txs, byMonth(txs, r.year), {
      unit: 'tháng', empty: 'Năm này chưa có giao dịch.',
      full: (b) => monthLabel(b.key),
      drill: (b) => { setMonth(b.key); r.scope = 'thang'; r.pick = null; render(); },
      // Đang chọn một tháng trên biểu đồ thì vào thẳng từng ngày của tháng đó.
      openCat: (cat, picked) => (picked ? reportGo({ cat, scope: 'thang' }, picked.key) : reportGo({ cat })),
    })];
  }
  if (r.scope === 'tatca') {
    const txs = await db.allTransactions();
    return [reportScope(), ...periodReport(txs, byYear(txs), {
      unit: 'năm', empty: 'Chưa có giao dịch nào.',
      full: (b) => `Năm ${b.key}`,
      drill: (b) => { r.year = +b.key; r.scope = 'nam'; r.pick = null; render(); },
      openCat: (cat, picked) => reportGo(picked ? { cat, scope: 'nam', year: +picked.key } : { cat }),
    })];
  }
  const prevMonth = shiftMonth(state.month, -1);
  // Tháng đang chạy dở thì chỉ so với cùng số ngày đầu của tháng trước, để nửa tháng không bị so với cả tháng.
  const partial = state.month === monthOf(today());
  const prevTo = partial ? `${prevMonth}-${today().slice(8)}` : `${prevMonth}-31`;
  const prevWord = partial ? 'so với cùng kỳ tháng trước' : 'so với tháng trước';
  const [txs, prevTxs] = await Promise.all([monthTransactions(), db.transactionsBetween(`${prevMonth}-01`, prevTo)]);
  return [
    reportScope(),
    monthNav(),
    totalsCard(txs, prevTxs),
    partial && txs.length && prevTxs.length ? h('p', { class: 'muted', style: { margin: '-6px 4px 10px' } }, `Mũi tên ▲▼ so với ${today().slice(8) * 1} ngày đầu tháng trước.`) : null,
    txs.length ? null : h('div', { class: 'card muted' }, 'Tháng này chưa có giao dịch.'),
    budgetCard(txs),
    breakdown(txs, 'chi', 'Chi theo hạng mục', (id) => reportGo({ cat: { id, type: 'chi' } }), prevTxs, prevWord),
    breakdown(txs, 'thu', 'Thu theo hạng mục', (id) => reportGo({ cat: { id, type: 'thu' } }), prevTxs, prevWord),
  ];
}

// Chi tiết một hạng mục: ở chế độ Tháng là từng ngày, ở Năm là tổng từng tháng, ở Tất cả là tổng từng năm.
async function viewCategory() {
  const r = state.report;
  const { id, type } = r.cat;
  const c = catById(id);
  const mine = (list) => list.filter((t) => t.categoryId === id && t.type === type);
  const sign = type === 'chi' ? '−' : '+';
  const head = (nav, txs, where) => [
    h('div', { class: 'row', style: { marginBottom: '12px' } },
      h('button', { class: 'btn small ghost', onclick: reportBack }, '‹ Quay lại'),
      h('strong', { class: 'grow ellipsis' }, `${c?.icon || '❔'} ${c?.name || 'Hạng mục đã mất'}`)),
    nav,
    h('div', { class: 'card totals two' },
      h('div', null, `${type === 'chi' ? 'Chi' : 'Thu'} ${where}`, h('strong', { class: type }, fmt(sum(txs, type)))),
      h('div', null, 'Số giao dịch', h('strong', null, fmt(txs.length)))),
  ];
  // Danh sách các kỳ (tháng hoặc năm) có tiền, chạm để xem kỳ đó.
  const periods = (buckets, title, full, open) => {
    const used = buckets.filter((b) => b.count > 0); // kể cả kỳ chỉ có giao dịch 0 đồng, để vẫn mở ra xem được
    const max = Math.max(...used.map((b) => b[type])) || 1;
    return h('div', { class: 'card' }, h('h2', null, title),
      used.map((b) => h('button', { class: 'item', onclick: () => open(b) },
        h('span', { class: 'grow' },
          h('div', { class: 'row' }, h('span', { class: 'grow' }, full(b)), h('span', { class: `amt ${type}` }, `${sign}${fmt(b[type])}`)),
          h('div', { class: 'bar' }, h('i', { style: { width: `${(b[type] / max) * 100}%`, background: c?.color || '#888888' } }))),
        h('span', { class: 'chev' }, '›'))));
  };

  if (r.scope === 'nam') {
    const txs = mine(await db.transactionsBetween(`${r.year}-01-01`, `${r.year}-12-31`));
    if (!txs.length) return [head(yearNav(), txs, `năm ${r.year}`), h('div', { class: 'card muted' }, 'Năm này không có giao dịch của hạng mục này.')];
    return [head(yearNav(), txs, `năm ${r.year}`),
      periods(byMonth(txs, r.year), 'Từng tháng', (b) => monthLabel(b.key), (b) => reportGo({ scope: 'thang' }, b.key))];
  }
  if (r.scope === 'tatca') {
    const txs = mine(await db.allTransactions());
    if (!txs.length) return [head(null, txs, 'tất cả các năm'), h('div', { class: 'card muted' }, 'Không có giao dịch của hạng mục này.')];
    return [head(null, txs, 'tất cả các năm'),
      periods(byYear(txs), 'Từng năm', (b) => `Năm ${b.key}`, (b) => reportGo({ scope: 'nam', year: +b.key }))];
  }
  const txs = mine(await monthTransactions());
  const byDay = new Map();
  for (const t of txs) (byDay.get(t.date) || byDay.set(t.date, []).get(t.date)).push(t);
  const days = [...byDay].sort((a, b) => (a[0] < b[0] ? 1 : -1)); // ngày mới nhất ở trên
  return [head(monthNav(), txs, monthLabel(state.month).toLowerCase()),
    txs.length ? null : h('div', { class: 'card muted' }, 'Tháng này không có giao dịch của hạng mục này.'),
    days.map(([date, list]) => h('div', { class: 'card' },
      h('div', { class: 'row' },
        h('h2', { class: 'grow', style: { margin: 0 } }, `Ngày ${dayLabel(date)}`),
        h('strong', { class: type }, `${sign}${fmt(sum(list, type))}`)),
      list.sort((a, b) => b.createdAt - a.createdAt).map(txRow)))];
}

// ---------- Tab Cài đặt ----------

async function appVersion() {
  if (!('caches' in window)) return 'không có cache';
  const name = (await caches.keys()).find((k) => k.startsWith('so-thu-chi-v'));
  return name ? name.replace('so-thu-chi-v', '') : 'chưa cài offline';
}

async function viewCaiDat() {
  const [count, backup, version, persisted, mnCount] = await Promise.all([
    db.countTransactions(), db.getSetting('backup'), appVersion(),
    navigator.storage?.persisted?.() ?? false, db.countBySource(SOURCE),
  ]);
  const kv = (k, v) => h('div', { class: 'kv' }, h('span', null, k), h('span', null, v));
  const catRow = (c) => h('div', { class: 'item' },
    h('span', { class: 'e' }, c.icon),
    h('span', { class: 'grow ellipsis', style: { opacity: c.hidden ? 0.45 : 1 } }, c.name, h('span', { class: 'muted' }, c.type === 'thu' ? '  · thu' : '')),
    h('button', { class: 'btn small ghost', onclick: () => guard(() => editCategory(c)) }, 'Sửa'),
    h('button', { class: 'btn small ghost', onclick: () => guard(async () => { await db.putCategory({ ...c, hidden: !c.hidden }); await loadCats(); render(); }) }, c.hidden ? 'Hiện' : 'Ẩn'),
    h('button', { class: 'btn small ghost del', onclick: () => guard(() => deleteCategory(c)) }, 'Xoá'));

  return [
    h('div', { class: 'card' },
      h('h2', null, 'Backup'),
      kv('Số giao dịch', fmt(count)),
      kv('Backup gần nhất', backup ? new Date(backup.at).toLocaleString('vi-VN') : 'chưa có'),
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn', onclick: () => guard(exportBackup) }, 'Xuất backup'),
        h('button', { class: 'btn ghost', onclick: () => guard(importBackup) }, 'Nhập backup')),
      h('p', { class: 'muted' }, 'Dữ liệu chỉ nằm trong máy này. Xoá icon app khỏi màn hình chính là mất dữ liệu, hãy xuất backup trước.')),
    h('div', { class: 'card' },
      h('h2', null, 'Nhập từ MoneyNote'),
      h('p', { class: 'muted' }, mnCount
        ? `Đang có ${fmt(mnCount)} giao dịch nhập từ MoneyNote. Nhập lại sẽ thay toàn bộ số này.`
        : 'Chọn file CSV xuất từ app MoneyNote. App cho xem trước rồi mới ghi.'),
      h('button', { class: 'btn ghost', style: { width: '100%' }, onclick: () => guard(importMoneyNote) }, 'Chọn file MoneyNote')),
    h('div', { class: 'card' },
      h('div', { class: 'row' },
        h('h2', { class: 'grow', style: { margin: 0 } }, 'Khoản lặp lại hàng tháng'),
        h('button', { class: 'btn small ghost', onclick: () => guard(() => editRecurring(null)) }, '+ Thêm')),
      state.recurring.length ? state.recurring.map((r) => {
        const c = catById(r.categoryId);
        return h('button', { class: 'item', onclick: () => guard(() => editRecurring(r)) },
          h('span', { class: 'e' }, c?.icon || '❔'),
          h('span', { class: 'grow' },
            h('div', { class: 'ellipsis' }, r.note || c?.name || 'Hạng mục đã mất'),
            h('div', { class: 'muted' }, `Ngày ${r.day} hàng tháng`)),
          h('span', { class: `amt ${r.type}` }, `${r.type === 'chi' ? '−' : '+'}${fmt(r.amount)}`));
      }) : h('p', { class: 'muted' }, 'Ví dụ tiền nhà, gói cước, lương. Tới ngày, app tự ghi giao dịch khi bạn mở app.')),
    h('div', { class: 'card' },
      h('h2', null, 'Ngân sách tháng'),
      h('p', { class: 'muted' }, budgetSummary()),
      h('button', { class: 'btn ghost', style: { width: '100%' }, onclick: () => guard(editBudgets) }, 'Đặt ngân sách')),
    h('div', { class: 'card' },
      h('div', { class: 'row' },
        h('h2', { class: 'grow', style: { margin: 0 } }, 'Hạng mục'),
        h('button', { class: 'btn small ghost', onclick: () => guard(() => editCategory(null)) }, '+ Thêm')),
      state.cats.map(catRow)),
    h('div', { class: 'card' },
      h('h2', null, 'Tình trạng app'),
      kv('Phiên bản', version),
      kv('Chạy từ màn hình chính', isStandalone() ? 'có' : 'không'),
      kv('Lưu bền (không bị dọn khi máy đầy)', persisted ? 'có' : 'chưa được cấp'),
      h('button', { class: 'btn ghost', style: { width: '100%', marginTop: '8px' }, onclick: () => guard(checkUpdate) }, 'Kiểm tra cập nhật')),
  ];
}

async function loadCats() { state.cats = await db.categories(); }

// ---------- Khoản lặp lại và ngân sách ----------

async function loadPlan() {
  state.recurring = (await db.getSetting('recurring')) || [];
  state.budgets = (await db.getSetting('budgets')) || { total: null, byCat: {} };
}

// Ô nhập số tiền: chỉ giữ chữ số, tối đa 12 chữ số như bàn phím nhập tay.
const moneyInput = (value) => h('input', { type: 'text', inputmode: 'numeric', maxlength: 15, autocomplete: 'off', value: value ? fmt(value) : '',
  oninput: (e) => { const n = readMoney(e.target); e.target.value = n ? fmt(n) : ''; } });
const readMoney = (input) => Number(input.value.replace(/\D/g, '').slice(0, 12)) || 0;

// Ghi các khoản lặp lại đã tới hạn. Gọi khi mở app, khi app trở lại từ nền, và sau khi sửa danh sách khoản.
let recurringBusy = false;
async function runRecurring() {
  if (recurringBusy || !state.recurring.length) return;
  recurringBusy = true;
  try {
    if (!dueRecurring(state.recurring, today(), DEFAULT_WALLET, Date.now()).transactions.length) return;
    const { transactions, rules } = await db.updateRecurring((fresh) => dueRecurring(fresh, today(), DEFAULT_WALLET, Date.now()));
    state.recurring = rules;
    if (!transactions.length) return;
    await bumpChanges(transactions.length);
    toast(`Đã ghi ${transactions.length} khoản lặp lại tới hạn`);
    render();
  } finally { recurringBusy = false; }
}

async function editRecurring(rule) {
  const thisMonth = monthOf(today());
  const type = h('select', null, h('option', { value: 'chi' }, 'Chi'), h('option', { value: 'thu' }, 'Thu'));
  type.value = rule?.type || 'chi';
  const category = h('select');
  const fillCats = () => category.replaceChildren(...state.cats
    .filter((c) => c.type === type.value && (!c.hidden || c.id === rule?.categoryId))
    .map((c) => h('option', { value: c.id }, `${c.icon} ${c.name}`)));
  fillCats();
  if (rule) category.value = rule.categoryId;
  type.addEventListener('change', fillCats);
  const amount = moneyInput(rule?.amount);
  const day = h('input', { type: 'number', inputmode: 'numeric', min: 1, max: 31, value: rule?.day || +today().slice(8) });
  const note = h('input', { type: 'text', maxlength: 100, value: rule?.note || '' });
  const start = h('select', null, h('option', { value: thisMonth }, `${monthLabel(thisMonth)} (tháng này)`),
    h('option', { value: shiftMonth(thisMonth, 1) }, monthLabel(shiftMonth(thisMonth, 1))));

  const readValue = () => ({ categoryId: category.value, amount: readMoney(amount), day: Math.trunc(Number(day.value)), note: note.value.trim().slice(0, 100) });
  const check = () => {
    const v = readValue();
    if (!catById(v.categoryId)) return 'Chưa chọn hạng mục';
    if (!(v.amount > 0)) return 'Số tiền phải lớn hơn 0';
    if (!(v.day >= 1 && v.day <= 31)) return 'Ngày phải từ 1 tới 31';
    if (!rule && state.recurring.length >= MAX_RECURRING) return `Tối đa ${MAX_RECURRING} khoản lặp lại`;
    return null;
  };
  const action = await modal((close) => [
    h('h3', null, rule ? 'Sửa khoản lặp lại' : 'Thêm khoản lặp lại'),
    !rule && h('label', null, 'Loại', type),
    h('label', null, 'Hạng mục', category),
    h('label', null, 'Số tiền', amount),
    h('label', null, 'Ngày trong tháng (tháng ngắn thì lấy ngày cuối tháng)', day),
    h('label', null, 'Ghi chú', note),
    !rule && h('label', null, 'Bắt đầu từ', start),
    !rule && h('p', { class: 'muted' }, 'Chọn tháng này mà ngày đã qua thì app ghi luôn khoản của tháng này.'),
    rule && h('p', { class: 'muted' }, 'Thay đổi chỉ áp dụng cho các tháng chưa ghi. Giao dịch đã ghi thì sửa ở Lịch.'),
    h('div', { class: 'btn-row' },
      h('button', { class: 'btn ghost', onclick: () => close(null) }, 'Huỷ'),
      rule && h('button', { class: 'btn danger', onclick: () => close('delete') }, 'Xoá'),
      // Kiểm trước khi đóng, để nhập sai không mất những gì vừa gõ.
      h('button', { class: 'btn', onclick: () => { const problem = check(); if (problem) toast(problem); else close('save'); } }, 'Lưu')),
  ]);
  if (!action) return;

  const value = readValue();
  const created = { id: uid(), type: type.value, ...value, from: start.value, done: null };
  // Sửa trên danh sách vừa đọc từ DB, không phải bản trong bộ nhớ, để không làm mất mốc "đã ghi tới tháng nào".
  const { rules } = await db.updateRecurring((fresh) => ({
    transactions: [],
    rules: action === 'delete' ? fresh.filter((r) => r.id !== rule.id)
      : rule ? fresh.map((r) => (r.id === rule.id ? { ...r, ...value } : r))
        : [...fresh, created].slice(0, MAX_RECURRING),
  }));
  state.recurring = rules;
  await bumpChanges();
  toast(action === 'delete' ? 'Đã xoá khoản lặp lại' : 'Đã lưu khoản lặp lại');
  render();
  await runRecurring();
}

function budgetSummary() {
  const { total } = state.budgets;
  const n = state.cats.filter((c) => budgetOf(c.id)).length;
  if (!total && !n) return 'Chưa đặt. Đặt mức chi tối đa mỗi tháng để app báo đã tiêu tới đâu, ở Báo cáo và ngay lúc nhập.';
  return [total && `Tổng chi: ${fmt(total)}`, n && `${n} hạng mục có mức riêng`].filter(Boolean).join(' · ');
}

async function editBudgets() {
  const total = moneyInput(state.budgets.total);
  const cats = state.cats.filter((c) => c.type === 'chi' && (!c.hidden || budgetOf(c.id)));
  const inputs = cats.map((c) => [c, moneyInput(budgetOf(c.id))]);
  const ok = await modal((close) => [
    h('h3', null, 'Ngân sách mỗi tháng'),
    h('p', { class: 'muted' }, 'Để trống ô nào thì không đặt mức cho ô đó.'),
    h('label', null, '💰 Tổng chi cả tháng', total),
    inputs.map(([c, input]) => h('label', null, `${c.icon} ${c.name}`, input)),
    h('div', { class: 'btn-row' },
      h('button', { class: 'btn ghost', onclick: () => close(false) }, 'Huỷ'),
      h('button', { class: 'btn', onclick: () => close(true) }, 'Lưu')),
  ]);
  if (!ok) return;
  const byCat = {};
  for (const [c, input] of inputs) { const v = readMoney(input); if (v > 0) byCat[c.id] = v; }
  const next = { total: readMoney(total) || null, byCat };
  await db.setSetting('budgets', next);
  state.budgets = next;
  await bumpChanges();
  toast('Đã lưu ngân sách');
  render();
}

const uncatId = (type) => `uncat-${type}`;

// Xoá hạng mục sau khi hỏi lại. Giao dịch đã ghi không mất: chúng chuyển sang "Chưa phân loại".
let deletingCategory = false;
async function deleteCategory(cat) {
  if (deletingCategory) return; // chạm đúp không mở hai hộp xác nhận
  deletingCategory = true;
  try { await deleteCategoryNow(cat); } finally { deletingCategory = false; }
}
async function deleteCategoryNow(cat) {
  if (state.cats.filter((c) => c.type === cat.type).length <= 1) { await alertBox('Không xoá được', `Đây là hạng mục ${cat.type} cuối cùng. Cần ít nhất một hạng mục để nhập giao dịch.`); return; }
  const used = (await db.allTransactions()).filter((t) => t.categoryId === cat.id).length;
  if (used && cat.id === uncatId(cat.type)) { await alertBox('Không xoá được', `"${cat.name}" đang giữ ${fmt(used)} giao dịch chưa phân loại. Hãy chuyển các giao dịch đó sang hạng mục khác trước.`); return; }
  const rules = state.recurring.filter((r) => r.categoryId === cat.id).length;
  const target = catById(uncatId(cat.type))?.name || 'Chưa phân loại'; // người dùng có thể đã đổi tên hạng mục nhận
  const text = [
    used ? `${fmt(used)} giao dịch thuộc hạng mục này sẽ chuyển sang "${target}", không bị xoá.` : 'Hạng mục này chưa có giao dịch nào.',
    rules ? `${rules} khoản lặp lại của hạng mục này sẽ bị gỡ.` : '',
    budgetOf(cat.id) ? 'Mức ngân sách của hạng mục này sẽ bị gỡ.' : '',
    'Không hoàn tác được.',
  ].filter(Boolean).join(' ');
  if (!(await confirmBox(`Xoá hạng mục "${cat.name}"?`, text, 'Xoá', true))) return;
  const order = state.cats.reduce((m, c) => Math.max(m, c.order ?? 0), 0) + 1;
  const fallback = { id: uncatId(cat.type), name: 'Chưa phân loại', type: cat.type, icon: '❔', color: '#888888', order, hidden: false };
  const done = await db.deleteCategory(cat.id, fallback, Date.now());
  await bumpChanges(done.moved + done.rules + 1);
  await loadCats();
  await loadPlan();
  if (state.form.categoryId === cat.id) state.form = blankForm();
  Object.assign(state.report, { cat: null, stack: [], pick: null });
  render();
  toast(done.moved ? `Đã xoá, chuyển ${fmt(done.moved)} giao dịch sang "${target}"` : 'Đã xoá hạng mục');
}

async function editCategory(cat) {
  const name = h('input', { type: 'text', maxlength: 30, value: cat?.name || '' });
  const icon = h('input', { type: 'text', maxlength: 8, value: cat?.icon || '🏷️' });
  const type = h('select', null, h('option', { value: 'chi' }, 'Chi'), h('option', { value: 'thu' }, 'Thu'));
  type.value = cat?.type || 'chi';
  const ok = await modal((close) => [
    h('h3', null, cat ? 'Sửa hạng mục' : 'Thêm hạng mục'),
    h('label', null, 'Tên', name),
    h('label', null, 'Biểu tượng (emoji)', icon),
    !cat && h('label', null, 'Loại', type),
    h('div', { class: 'btn-row' },
      h('button', { class: 'btn ghost', onclick: () => close(false) }, 'Huỷ'),
      h('button', { class: 'btn', onclick: () => close(true) }, 'Lưu')),
  ]);
  if (!ok) return;
  const cleanName = name.value.trim();
  if (!cleanName) { toast('Tên không được trống'); return; }
  const order = state.cats.reduce((m, c) => Math.max(m, c.order ?? 0), 0) + 1;
  await db.putCategory(cat
    ? { ...cat, name: cleanName, icon: icon.value.trim() || '🏷️' }
    : { id: uid(), name: cleanName, type: type.value, icon: icon.value.trim() || '🏷️', color: '#888888', order, hidden: false });
  await loadCats();
  render();
}

// ---------- Backup ----------

async function exportBackup() {
  const data = await db.exportAll();
  const json = JSON.stringify(buildBackup(data, new Date().toISOString()));
  const name = `so-thu-chi-${today()}.json`;
  // iOS từng lỗi khi chia sẻ file kiểu lạ, nên thử application/json trước rồi tới text/plain.
  const file = ['application/json', 'text/plain']
    .map((type) => new File([json], name, { type }))
    .find((f) => navigator.canShare?.({ files: [f] }));
  const saved = await modal((close) => {
    const area = h('textarea', { readonly: true }, json);
    const url = file ? null : URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    return [
      h('h3', null, 'Xuất backup'),
      h('p', null, `File gồm ${fmt(data.transactions.length)} giao dịch và ${data.categories.length} hạng mục. Chọn một cách lưu:`),
      h('div', { class: 'btn-row' },
        // Gọi share ngay trong cú chạm, không await gì trước đó, để Safari không chặn.
        file && h('button', { class: 'btn', onclick: () => navigator.share({ files: [file], title: 'Backup Sổ Thu Chi' }).then(() => close(true), (e) => { if (e.name !== 'AbortError') toast(`Không chia sẻ được: ${e.message}`); }) }, 'Chia sẻ / Lưu vào Tệp'),
        !file && h('a', { class: 'btn', href: url, download: name, onclick: () => setTimeout(() => close(true), 300) }, 'Tải file'),
        h('button', { class: 'btn ghost', onclick: () => { area.select(); navigator.clipboard?.writeText(json).then(() => toast('Đã chép. Hãy dán vào Ghi chú hoặc Tệp rồi bấm Xong.'), () => toast('Hãy tự chép nội dung trong ô.')); } }, 'Chép nội dung')),
      area,
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn ghost', onclick: () => close(false) }, 'Đóng'),
        h('button', { class: 'btn ghost', onclick: () => close(true) }, 'Xong, đã lưu')),
    ];
  });
  if (saved) { await markBackedUp(); toast('Đã ghi nhận backup'); render(); }
}

// Chỉ in thời điểm xuất khi nó đúng là một mốc thời gian, không in chữ tuỳ ý từ file.
function exportedLabel(v) {
  const t = typeof v === 'string' && v.length <= 40 ? Date.parse(v) : NaN;
  return Number.isFinite(t) ? new Date(t).toLocaleString('vi-VN') : 'không rõ';
}

async function importBackup() {
  const picked = await pickFile();
  if (!picked) return;
  let obj;
  try { obj = JSON.parse(picked.text); } catch { await alertBox('Không đọc được file', 'File không phải JSON hợp lệ.'); return; }
  const v = validateBackup(obj);
  if (!v.ok) {
    const more = v.errors.length > 5 ? `\n… và ${v.errors.length - 5} lỗi khác.` : '';
    await alertBox('File backup không hợp lệ', v.errors.slice(0, 5).join('\n') + more);
    return;
  }
  const current = await db.countTransactions();
  const ok = await confirmBox('Nhập backup?',
    `File có ${fmt(v.data.transactions.length)} giao dịch, xuất lúc ${exportedLabel(obj.exportedAt)}.\n\nToàn bộ dữ liệu hiện có (${fmt(current)} giao dịch) sẽ bị thay bằng nội dung file.`,
    'Thay dữ liệu', true);
  if (!ok) return;
  await db.replaceAll(v.data);
  await markBackedUp(); // dữ liệu vừa lấy từ file nên file đó chính là bản backup
  Object.assign(state.report, { cat: null, stack: [], pick: null });
  await loadCats();
  await loadPlan();
  state.form = blankForm();
  toast('Đã nhập backup');
  render();
  await runRecurring();
}

// ---------- Nhập từ MoneyNote ----------

async function importMoneyNote() {
  const picked = await pickFile();
  if (!picked) return;
  const parsed = parseMoneyNote(picked.text, today());
  if (!parsed.ok) { await alertBox('Không đọc được file', parsed.reason); return; }
  const s = parsed.stats;
  if (!s.total) { await alertBox('File không có giao dịch', 'Không có dòng nào nhập được.'); return; }
  const existing = await db.countBySource(SOURCE);
  const lines = [
    `Sẽ nhập ${fmt(s.total)} giao dịch, từ ${dayLabel(s.firstDate)} tới ${dayLabel(s.lastDate)}.`,
    `Tính tới hôm nay: ${fmt(s.upToToday.count)} giao dịch, thu ${fmt(s.upToToday.thu)}, chi ${fmt(s.upToToday.chi)}. Hãy so với số trong MoneyNote.`,
    s.future ? `${s.future} giao dịch có ngày ở tương lai (bạn tự nhập) được giữ.` : null,
    s.skippedFutureRecurring ? `Bỏ qua ${fmt(s.skippedFutureRecurring)} khoản lặp lại MoneyNote sinh sẵn cho tương lai.` : null,
    s.uncategorized ? `${s.uncategorized} giao dịch không rõ hạng mục sẽ vào "Chưa phân loại".` : null,
    parsed.errors.length ? `${parsed.errors.length} dòng không đọc được và sẽ bị bỏ:\n${parsed.errors.slice(0, 5).map((e) => `  dòng ${e.line}: ${e.reason}`).join('\n')}${parsed.errors.length > 5 ? '\n  …' : ''}` : null,
    existing ? `\nĐang có ${fmt(existing)} giao dịch nhập từ MoneyNote. Chúng sẽ bị xoá và thay bằng lô này, kể cả những giao dịch bạn đã sửa trong app.` : null,
  ].filter(Boolean).join('\n');
  if (!await confirmBox('Nhập từ MoneyNote?', lines, existing ? 'Thay và nhập' : 'Nhập', !!existing)) return;
  const plan = planImport(parsed, state.cats, DEFAULT_WALLET, uid);
  await db.replaceSource(SOURCE, plan.newCategories, plan.transactions);
  await bumpChanges(plan.transactions.length);
  // Form có thể đang sửa một giao dịch MoneyNote vừa bị thay; bỏ nó để không ghi lại bản cũ.
  state.form = blankForm();
  Object.assign(state.report, { cat: null, stack: [], pick: null });
  await loadCats();
  toast(`Đã nhập ${fmt(plan.transactions.length)} giao dịch`);
  render();
}

// ---------- Service worker và cập nhật ----------

let swReg = null;
let reloading = false;
const formDirty = () => !!(state.form.id || state.form.amount || state.form.note);

function reloadForUpdate() {
  if (reloading) return;
  reloading = true;
  location.reload();
}

async function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  let controller = navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    const previous = controller;
    controller = navigator.serviceWorker.controller;
    if (!previous) return; // lần cài đầu tiên: trang đang chạy đúng bản vừa cache, không cần tải lại
    // Bản mới đã nắm quyền. Đang nhập dở thì chỉ báo, không tải lại làm mất nội dung.
    if (formDirty()) { state.updateReady = true; renderBanners(); } else reloadForUpdate();
  });
  swReg = await navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' });
}

function applyUpdate() { reloadForUpdate(); }

async function checkUpdate() {
  if (!swReg) { toast('App chưa cài chế độ offline'); return; }
  try { await swReg.update(); } catch { toast('Không kiểm tra được. Máy đang không có mạng?'); return; }
  toast(swReg.installing || swReg.waiting ? 'Có bản mới, đang tải…' : 'Đang dùng bản mới nhất');
}

// App iOS thường được khôi phục từ nền chứ không tải lại: sang ngày mới thì form phải theo ngày mới,
// và đây cũng là lúc duy nhất để hỏi có bản mới không.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  swReg?.update().catch(() => {});
  guard(runRecurring);
  const now = today();
  if (now === state.openedOn) return;
  const stale = state.openedOn;
  state.openedOn = now;
  if (!state.form.id && state.form.date === stale) state.form.date = now;
  if (state.day === stale) { state.day = now; state.month = monthOf(now); }
  render();
});

// ---------- Khởi động ----------

const VIEWS = { nhap: viewNhap, lich: viewLich, baocao: viewBaoCao, caidat: viewCaiDat };

guard(async () => {
  await loadCats();
  await loadPlan();
  await render();
  // Xin lưu bền để hệ thống không dọn dữ liệu khi máy thiếu dung lượng.
  navigator.storage?.persist?.().catch(() => {});
  registerSW().catch((e) => console.warn('Không đăng ký được service worker', e));
  await runRecurring(); // để sau cùng: lỗi ở đây không được chặn việc đăng ký chế độ offline
});
