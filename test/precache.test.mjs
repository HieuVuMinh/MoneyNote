import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { root, listedAssets, assetHash, stampedVersion } from '../tools/assets.mjs';

const walk = (dir) => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  return statSync(p).isDirectory() ? walk(p) : [p];
});

// Không có bước build nên danh sách cache viết tay; sót một file là app hỏng khi offline.
test('sw.js cache đủ mọi file app cần khi offline', () => {
  const listed = new Set(listedAssets());
  const needed = ['index.html', 'manifest.webmanifest', ...['css', 'js', 'icons'].flatMap((d) => walk(join(root, d)).map((p) => relative(root, p)))];
  assert.deepEqual(needed.filter((f) => !listed.has(f)), []);
  for (const f of listed) assert.ok(statSync(join(root, f)).isFile(), `${f} có trong danh sách nhưng không tồn tại`);
});

test('VERSION trong sw.js khớp nội dung file (quên thì chạy `npm run stamp`)', () => {
  assert.equal(stampedVersion(), assetHash());
});

test('mọi đường dẫn trong index.html và manifest là tương đối', () => {
  for (const f of ['index.html', 'manifest.webmanifest']) {
    const text = readFileSync(join(root, f), 'utf8');
    assert.equal(/(href|src|start_url|scope)"?\s*[:=]\s*"\//.test(text), false, f);
  }
});

test('trang không có script hay style nội tuyến, để chính sách CSP chặt vẫn chạy', () => {
  const html = readFileSync(join(root, 'index.html'), 'utf8');
  assert.match(html, /Content-Security-Policy/);
  assert.equal(/<script(?![^>]*\bsrc=)/.test(html), false);
  assert.equal(/<style|\sstyle=|\son\w+=/.test(html), false);
});
