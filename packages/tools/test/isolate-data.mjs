import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// 在测试模块的静态 import 之前隔离，避免 store 提前捕获生产目录。
const root = mkdtempSync(path.join(tmpdir(), 'merchant-test-'));
for (const [key, dir] of Object.entries({
  MERCHANT_TAKEOUT_DIR: 'stores',
  MERCHANT_TAKEOUT_REPORTS_DIR: 'reports',
  MERCHANT_TAKEOUT_SNAPSHOTS_DIR: 'snapshots',
  MERCHANT_TAKEOUT_ADVISOR_DIR: 'advisor',
  MERCHANT_TAKEOUT_DESIGNS_DIR: 'designs',
})) process.env[key] = path.join(root, dir);
process.on('exit', () => rmSync(root, { recursive: true, force: true }));
