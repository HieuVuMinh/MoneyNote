// Hàm dùng chung: ngày giờ địa phương, định dạng tiền, dựng DOM.

export const pad = (n) => String(n).padStart(2, '0');

// Ngày luôn là chuỗi giờ địa phương YYYY-MM-DD, không qua UTC.
export const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const today = () => ymd(new Date());
export const monthOf = (dateStr) => dateStr.slice(0, 7);

export function shiftMonth(month, delta) {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
}

export function daysInMonth(month) {
  const [y, m] = month.split('-').map(Number);
  return new Date(y, m, 0).getDate();
}

export function isValidDate(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const d = new Date(+m[1], +m[2] - 1, +m[3]);
  return d.getFullYear() === +m[1] && d.getMonth() === +m[2] - 1 && d.getDate() === +m[3];
}

const nf = new Intl.NumberFormat('vi-VN');
export const fmt = (n) => nf.format(n);

// Số gọn cho ô lịch: 35k, 2tr, 1,5tr.
export function compact(n) {
  // Ngưỡng lùi nửa đơn vị làm tròn để 999.500 ra "1tr" chứ không phải "1000k".
  if (n >= 999.95e6) return trim(n / 1e9) + 'tỷ';
  if (n >= 999.5e3) return trim(n / 1e6) + 'tr';
  if (n >= 1e4) return Math.round(n / 1e3) + 'k';
  if (n >= 1e3) return trim(n / 1e3) + 'k'; // 1.500 ra "1,5k", không làm tròn thành "2k"
  return String(n);
}
const trim = (x) => (Math.round(x * 10) / 10).toString().replace('.', ',');

export function uid() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}

// Dựng phần tử DOM. Chữ luôn đi qua text node nên dữ liệu người dùng không bao giờ thành HTML.
export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style') Object.assign(el.style, v);
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}
