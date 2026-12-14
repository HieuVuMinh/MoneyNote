// Lớp lưu trữ trên IndexedDB. Mỗi thao tác là một transaction; không await giữa chừng
// để transaction không tự đóng trên Safari.

const NAME = 'so-thu-chi-db';
const VERSION = 1;
export const DEFAULT_WALLET = 'default';

const DEFAULT_CATEGORIES = [
  ['chi', 'Ăn uống', '🍜', '#ff8700'], ['chi', 'Chi tiêu hàng ngày', '🛒', '#00b547'],
  ['chi', 'Đi lại', '⛽', '#a9673c'], ['chi', 'Nhà cửa', '🏠', '#ffa400'],
  ['chi', 'Điện nước, liên lạc', '📱', '#696969'], ['chi', 'Sức khoẻ', '💊', '#61e396'],
  ['chi', 'Gym', '🏋️', '#e0b400'], ['chi', 'Giải trí', '🎬', '#00a0f5'],
  ['chi', 'Mua sắm', '🛍️', '#f264ff'], ['chi', 'Giáo dục', '📚', '#ff4950'],
  ['chi', 'Khác', '📦', '#888888'],
  ['thu', 'Lương', '💰', '#4eb46a'], ['thu', 'Thưởng', '🎁', '#ff2e00'],
  ['thu', 'Thu nhập phụ', '💼', '#00c7ff'], ['thu', 'Khác', '🪙', '#888888'],
];

let opening;
function open() {
  opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(NAME, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      const tx = db.createObjectStore('transactions', { keyPath: 'id' });
      tx.createIndex('date', 'date');
      tx.createIndex('source', 'source');
      db.createObjectStore('categories', { keyPath: 'id' });
      db.createObjectStore('wallets', { keyPath: 'id' });
      db.createObjectStore('settings', { keyPath: 'key' });
      // Dữ liệu ban đầu ghi ngay trong transaction nâng version.
      const t = req.transaction;
      DEFAULT_CATEGORIES.forEach(([type, name, icon, color], i) =>
        t.objectStore('categories').put({ id: `d-${i + 1}`, name, type, icon, color, order: i + 1, hidden: false }));
      t.objectStore('wallets').put({ id: DEFAULT_WALLET, name: 'Ví chính', initialBalance: 0 });
    };
    req.onsuccess = () => {
      const db = req.result;
      // iOS có thể đóng kết nối khi app nằm nền; bỏ kết nối cũ để lần gọi sau mở lại.
      db.onclose = db.onversionchange = () => { db.close(); opening = undefined; };
      resolve(db);
    };
    req.onerror = () => { opening = undefined; reject(req.error); };
  });
  return opening;
}

// Chạy fn(stores) trong một transaction; fn phát các request đồng bộ và trả về hàm lấy kết quả.
async function run(names, mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    let t;
    try { t = db.transaction(names, mode); } catch (e) { opening = undefined; reject(e); return; }
    const failed = () => reject(t.error || new Error('Không lưu được. Máy có thể đã hết dung lượng.'));
    const stores = Object.fromEntries(names.map((n) => [n, t.objectStore(n)]));
    let result;
    try { result = fn(stores); } catch (e) { t.abort(); reject(e); return; }
    t.oncomplete = () => resolve(typeof result === 'function' ? result() : result);
    t.onerror = failed;
    t.onabort = failed;
  });
}

const all = (store, query, index) => {
  const r = (index ? store.index(index) : store).getAll(query);
  return () => r.result;
};

export const db = {
  transactionsBetween: (from, to) =>
    run(['transactions'], 'readonly', (s) => all(s.transactions, IDBKeyRange.bound(from, to), 'date')),
  allTransactions: () => run(['transactions'], 'readonly', (s) => all(s.transactions)),
  countTransactions: () => run(['transactions'], 'readonly', (s) => { const r = s.transactions.count(); return () => r.result; }),
  countBySource: (source) =>
    run(['transactions'], 'readonly', (s) => { const r = s.transactions.index('source').count(source); return () => r.result; }),
  putTransaction: (tx) => run(['transactions'], 'readwrite', (s) => { s.transactions.put(tx); }),
  deleteTransaction: (id) => run(['transactions'], 'readwrite', (s) => { s.transactions.delete(id); }),

  categories: async () => (await run(['categories'], 'readonly', (s) => all(s.categories))).sort((a, b) => a.order - b.order),
  putCategory: (c) => run(['categories'], 'readwrite', (s) => { s.categories.put(c); }),
  // Xoá một hạng mục trong một transaction. Giao dịch của nó không bị xoá mà chuyển sang `fallback`
  // (hạng mục "Chưa phân loại", được tạo nếu chưa có); khoản lặp lại và mức ngân sách của nó bị gỡ.
  // Trả { moved, rules }: số giao dịch đã chuyển và số khoản lặp lại đã gỡ.
  deleteCategory: (id, fallback, now) => run(['transactions', 'categories', 'settings'], 'readwrite', (s) => {
    const out = { moved: 0, rules: 0 };
    s.transactions.openCursor().onsuccess = (e) => {
      const cur = e.target.result;
      if (!cur) return;
      if (cur.value.categoryId === id) {
        if (!out.moved) s.categories.get(fallback.id).onsuccess = (g) => { if (!g.target.result) s.categories.put(fallback); };
        out.moved += 1;
        cur.update({ ...cur.value, categoryId: fallback.id, updatedAt: now });
      }
      cur.continue();
    };
    s.categories.delete(id);
    const rec = s.settings.get('recurring');
    rec.onsuccess = () => {
      const rules = rec.result?.value || [];
      const kept = rules.filter((r) => r.categoryId !== id);
      out.rules = rules.length - kept.length;
      if (out.rules) s.settings.put({ key: 'recurring', value: kept });
    };
    const bud = s.settings.get('budgets');
    bud.onsuccess = () => {
      const b = bud.result?.value;
      if (!b?.byCat || !Object.hasOwn(b.byCat, id)) return;
      const byCat = { ...b.byCat };
      delete byCat[id];
      s.settings.put({ key: 'budgets', value: { ...b, byCat } });
    };
    return () => out;
  }),
  wallets: () => run(['wallets'], 'readonly', (s) => all(s.wallets)),

  getSetting: (key) => run(['settings'], 'readonly', (s) => { const r = s.settings.get(key); return () => r.result?.value; }),
  setSetting: (key, value) => run(['settings'], 'readwrite', (s) => { s.settings.put({ key, value }); }),

  exportAll: () => run(['transactions', 'categories', 'wallets', 'settings'], 'readonly', (s) => {
    const [t, c, w] = [all(s.transactions), all(s.categories), all(s.wallets)];
    const [r, b] = [s.settings.get('recurring'), s.settings.get('budgets')];
    return () => ({ transactions: t(), categories: c(), wallets: w(), recurring: r.result?.value || [], budgets: b.result?.value || { total: null, byCat: {} } });
  }),

  // Ghi các giao dịch vừa sinh từ khoản lặp lại cùng lúc với mốc "đã sinh tới tháng nào",
  // để không bao giờ có cảnh giao dịch đã ghi mà mốc chưa cập nhật.
  // Danh sách khoản được đọc lại ngay trong transaction ghi, rồi mới đưa cho `change` tính,
  // nên một tab mở từ trước (bộ nhớ cũ) không thể sinh lại tháng đã ghi hay ghi đè khoản vừa sửa ở tab khác.
  // change(rules) trả { rules, transactions }; hàm này trả lại đúng kết quả đó.
  updateRecurring: (change) => run(['transactions', 'settings'], 'readwrite', (s) => {
    let result;
    const req = s.settings.get('recurring');
    req.onsuccess = () => {
      result = change(req.result?.value || []);
      result.transactions.forEach((row) => s.transactions.put(row));
      s.settings.put({ key: 'recurring', value: result.rules });
    };
    return () => result;
  }),

  // Thay toàn bộ dữ liệu bằng nội dung backup, trong một transaction: hỏng giữa chừng thì dữ liệu cũ còn nguyên.
  replaceAll: (data) => run(['transactions', 'categories', 'wallets', 'settings'], 'readwrite', (s) => {
    for (const name of ['transactions', 'categories', 'wallets']) {
      s[name].clear();
      data[name].forEach((row) => s[name].put(row));
    }
    s.settings.put({ key: 'recurring', value: data.recurring });
    s.settings.put({ key: 'budgets', value: data.budgets });
  }),

  // Xoá mọi giao dịch của một nguồn rồi ghi lô mới, cùng một transaction.
  replaceSource: (source, categories, transactions) => run(['transactions', 'categories'], 'readwrite', (s) => {
    const cursor = s.transactions.index('source').openKeyCursor(IDBKeyRange.only(source));
    cursor.onsuccess = () => {
      const c = cursor.result;
      if (c) { s.transactions.delete(c.primaryKey); c.continue(); return; }
      categories.forEach((row) => s.categories.put(row));
      transactions.forEach((row) => s.transactions.put(row));
    };
  }),
};
