// Service worker: cache toàn bộ file để chạy offline.
// VERSION là mã băm nội dung các file trong ASSETS. Sau khi sửa bất kỳ file nào, chạy `npm run stamp`
// để cập nhật; `npm test` sẽ báo đỏ nếu quên. Nhờ vậy sw.js luôn đổi khi app đổi và điện thoại nhận bản mới.
const VERSION = 'e573b4a1';
const CACHE = `so-thu-chi-v${VERSION}`;
const ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/app.css',
  './js/app.js',
  './js/backup.js',
  './js/db.js',
  './js/moneynote.js',
  './js/plan.js',
  './js/report.js',
  './js/util.js',
  './icons/icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await Promise.all(ASSETS.map(async (url) => {
      // ?v= và cache: 'reload' để không lấy nhầm file cũ từ cache của trình duyệt hay của máy chủ.
      const res = await fetch(`${url}?v=${VERSION}`, { cache: 'reload' });
      if (!res.ok) throw new Error(`Không tải được ${url}: ${res.status}`);
      await cache.put(url, res);
    }));
    // Nắm quyền ngay: nếu bản đang chạy bị hỏng thì lần mở sau chắc chắn dùng bản mới.
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith('so-thu-chi-v') && k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    try {
      return await fetch(req);
    } catch (e) {
      if (req.mode === 'navigate') return (await cache.match('./index.html')) || Response.error();
      throw e;
    }
  })());
});
