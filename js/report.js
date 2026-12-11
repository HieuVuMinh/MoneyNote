// Gom số liệu cho báo cáo năm và báo cáo tất cả các năm. Hàm thuần, không đụng DOM hay IndexedDB.

const blank = (key, label) => ({ key, label, thu: 0, chi: 0, count: 0 });
const add = (b, t) => { b[t.type] += t.amount; b.count++; };

// 12 cột của một năm; key 'YYYY-MM' là tiền tố ngày của giao dịch thuộc cột đó.
export function byMonth(txs, year) {
  const out = Array.from({ length: 12 }, (_, i) => blank(`${year}-${String(i + 1).padStart(2, '0')}`, `T${i + 1}`));
  for (const t of txs) if (t.date.slice(0, 4) === String(year)) add(out[+t.date.slice(5, 7) - 1], t);
  return out;
}

// Mỗi năm có giao dịch một cột, xếp tăng dần. Không chèn năm trống, để một ngày gõ nhầm năm
// (ví dụ 2206) không sinh ra hàng trăm cột rỗng.
export function byYear(txs) {
  const map = new Map();
  for (const t of txs) {
    const y = t.date.slice(0, 4);
    if (!map.has(y)) map.set(y, blank(y, y));
    add(map.get(y), t);
  }
  return [...map.values()].sort((a, b) => a.key.localeCompare(b.key));
}

// Cột có tiền thật; kỳ chỉ có giao dịch 0 đồng không tính là có số liệu.
export const hasMoney = (b) => b.thu + b.chi > 0;

// Trung bình chỉ tính trên các cột có tiền, để tháng chưa tới không kéo số xuống.
export function average(buckets, type) {
  const used = buckets.filter(hasMoney);
  return used.length ? Math.round(used.reduce((a, b) => a + b[type], 0) / used.length) : 0;
}

// Thang trục dọc: mốc tròn, tối đa 6 vạch kể cả vạch 0, đỉnh không thấp hơn giá trị lớn nhất.
export function axis(maxValue) {
  if (!(maxValue > 0)) return { max: 1, ticks: [0] };
  const pow = 10 ** Math.floor(Math.log10(maxValue));
  const step = Math.max(1, [0.5, 1, 2, 5, 10].map((m) => m * pow).find((s) => maxValue / s <= 5));
  const max = Math.ceil(maxValue / step) * step;
  const ticks = [];
  for (let v = 0; v <= max; v += step) ticks.push(v);
  return { max, ticks };
}
