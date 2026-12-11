// Đọc danh sách ASSETS trong sw.js và tính mã băm nội dung, dùng chung cho `npm run stamp` và test.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = fileURLToPath(new URL('..', import.meta.url));
export const swPath = join(root, 'sw.js');

export function listedAssets(sw = readFileSync(swPath, 'utf8')) {
  const block = /const ASSETS = \[([\s\S]*?)\];/.exec(sw)[1];
  return [...block.matchAll(/'\.\/([^']*)'/g)].map((m) => m[1]).filter(Boolean);
}

export function assetHash() {
  const hash = createHash('sha256');
  for (const f of listedAssets().sort()) hash.update(f).update('\0').update(readFileSync(join(root, f)));
  return hash.digest('hex').slice(0, 8);
}

export const stampedVersion = (sw = readFileSync(swPath, 'utf8')) => /const VERSION = '([^']*)';/.exec(sw)[1];
