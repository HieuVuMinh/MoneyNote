# Sổ Thu Chi

App ghi thu chi cá nhân, chạy trên iPhone như một app cài từ Safari (PWA). Dữ liệu chỉ nằm trong máy, không gửi đi đâu.

## Cài lên iPhone

1. Mở trang app bằng Safari.
2. Bấm Chia sẻ → Thêm vào MH chính.
3. Luôn mở app từ icon trên màn hình chính. Dữ liệu nhập trong tab Safari không sang app đã cài.

Xoá icon khỏi màn hình chính là mất dữ liệu. Hãy xuất backup trong tab Cài đặt trước.

## Có gì

- Nhập thu chi bằng bàn phím số, chọn hạng mục.
- Lịch tháng, báo cáo tháng theo hạng mục.
- Xuất và nhập backup (JSON).
- Nhập dữ liệu từ file CSV xuất của app MoneyNote.
- Chạy offline.

## Phát triển

Không có bước build. Chạy một máy chủ tĩnh ở thư mục gốc, ví dụ `python3 -m http.server 8765`, rồi mở `http://localhost:8765/`.

Chạy test: `npm test` (cần Node 20 trở lên, không cần cài gì thêm).

Sau khi sửa file, chạy `npm run stamp` để cập nhật `VERSION` trong `sw.js` (mã băm nội dung), nhờ đó điện thoại nhận ra bản mới. File mới phải thêm vào danh sách `ASSETS` trong `sw.js`. `npm test` báo đỏ nếu quên một trong hai việc.

Không đưa dữ liệu thu chi thật hay tin nhắn ngân hàng thật vào repo. File mẫu trong `test/fixtures` là số giả.
