// Khoản lặp lại hàng tháng, ngân sách, và so sánh với kỳ trước. Hàm thuần, không đụng DOM hay IndexedDB.
import { daysInMonth, shiftMonth, pad } from './util.js';

export const MAX_CATCH_UP = 36; // app bỏ lâu không mở thì sinh bù tối đa 36 tháng cho mỗi khoản

// Ngày tới hạn của một khoản trong một tháng; ngày 31 ở tháng ngắn thì lùi về ngày cuối tháng.
export const dueDate = (month, day) => `${month}-${pad(Math.min(day, daysInMonth(month)))}`;

// Sinh giao dịch cho các khoản lặp lại đã tới hạn mà chưa sinh.
// rule: { id, type, amount, categoryId, note, day, from: 'YYYY-MM', done: 'YYYY-MM' | null }
// Trả { transactions, rules }: rules là bản đã cập nhật `done`. Mã giao dịch cố định theo khoản và tháng,
// nên chạy lại không sinh trùng.
export function dueRecurring(rules, todayStr, walletId, now) {
  const transactions = [];
  const next = rules.map((rule) => {
    let month = rule.done && rule.done >= rule.from ? shiftMonth(rule.done, 1) : rule.from;
    let done = rule.done;
    for (let i = 0; i < MAX_CATCH_UP && month <= todayStr.slice(0, 7); i++) {
      const date = dueDate(month, rule.day);
      if (date > todayStr) break;
      transactions.push({
        id: `rec-${rule.id}-${month}`, type: rule.type, amount: rule.amount, categoryId: rule.categoryId,
        walletId, date, note: rule.note, createdAt: now,
      });
      done = month;
      month = shiftMonth(month, 1);
    }
    return done === rule.done ? rule : { ...rule, done };
  });
  return { transactions, rules: next };
}

// Tình trạng một mức ngân sách trong tháng. perDay chỉ có khi đang xem tháng hiện tại và còn tiền:
// số được tiêu mỗi ngày cho các ngày còn lại, tính cả hôm nay.
export function budgetStatus(spent, limit, month, todayStr) {
  const left = limit - spent;
  const out = { pct: Math.round((spent / limit) * 100), left, over: left < 0, perDay: null, daysLeft: null };
  if (month === todayStr.slice(0, 7) && left > 0) {
    out.daysLeft = daysInMonth(month) - +todayStr.slice(8) + 1;
    out.perDay = Math.floor(left / out.daysLeft);
  }
  return out;
}

// So với kỳ trước: phần trăm tăng giảm (làm tròn), hoặc null khi kỳ trước không có gì để so.
export function compare(current, previous) {
  if (!(previous > 0)) return null;
  return Math.round(((current - previous) / previous) * 100);
}
