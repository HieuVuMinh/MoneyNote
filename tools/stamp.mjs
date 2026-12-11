// Ghi mã băm nội dung hiện tại vào VERSION của sw.js. Chạy trước mỗi lần commit: `npm run stamp`.
import { readFileSync, writeFileSync } from 'node:fs';
import { assetHash, stampedVersion, swPath } from './assets.mjs';

const sw = readFileSync(swPath, 'utf8');
const next = assetHash();
if (stampedVersion(sw) === next) console.log(`VERSION đã đúng: ${next}`);
else {
  writeFileSync(swPath, sw.replace(/const VERSION = '[^']*';/, `const VERSION = '${next}';`));
  console.log(`VERSION: ${stampedVersion(sw)} -> ${next}`);
}
