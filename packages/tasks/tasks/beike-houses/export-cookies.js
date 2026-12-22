#!/usr/bin/env node
/**
 * 贝壳 Cookie 一键续期（Mac 侧）
 *
 * 用法：先在 Chrome 登录 sx.ke.com，然后运行：
 *   node packages/tasks/tasks/beike-houses/export-cookies.js
 *
 * 原理：browser-harness 经 CDP 连接本机 Chrome → Storage.getCookies →
 *       提取 ke.com 域 Cookie → 写入 data/beike-houses/cookies.json（gitignored）
 * 仅导出用户已登录的会话，不请求贝壳做连通测试，不自动解除采集暂停。
 */
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const COOKIE_FILE = path.resolve(__dirname, "..", "..", "..", "..", "data", "beike-houses", "cookies.json");

const PY = `
import json
cookies = cdp("Storage.getCookies")
ck = [c for c in cookies.get("cookies", []) if c.get("domain", "").lstrip(".") == "ke.com" or c.get("domain", "").endswith(".ke.com")]
out = {c["name"]: c["value"] for c in ck}
open(${JSON.stringify(COOKIE_FILE)}, "w").write(json.dumps(out, indent=2))
print(json.dumps({"count": len(out), "auth": "lianjia_token" in out}))
`;

/** browser-harness 可执行位置（cron 环境可能无 ~/.local/bin） */
function harnessBin() {
  const home = process.env.HOME || "";
  const candidate = path.join(home, ".local", "bin", "browser-harness");
  return fs.existsSync(candidate) ? candidate : "browser-harness";
}

async function main() {
  fs.mkdirSync(path.dirname(COOKIE_FILE), { recursive: true });
  console.log("[export-cookies] 经 browser-harness 连接本机 Chrome 提取贝壳 Cookie…");
  console.log("[export-cookies] 前提：Chrome 已登录 sx.ke.com（首次需按提示开启远程调试）");

  let info;
  try {
    const { stdout } = await execFileAsync(
      "bash",
      ["-c", `${harnessBin()} <<'PYEOF'\n${PY}\nPYEOF`],
      { timeout: 90000 }
    );
    const line = stdout.trim().split("\n").filter(Boolean).pop() || "";
    info = JSON.parse(line);
  } catch (err) {
    console.error("[export-cookies] 导出失败:", err.message);
    console.error("排查：1) Chrome 是否在运行且已登录 sx.ke.com；2) browser-harness --doctor");
    process.exitCode = 1;
    return;
  }

  fs.mkdirSync(path.dirname(COOKIE_FILE), { recursive: true });
  console.log(`[export-cookies] 已导出 ${info.count} 个 ke.com Cookie → ${COOKIE_FILE}`);
  if (!info.auth) {
    console.error("[export-cookies] ⚠ 未发现 lianjia_token（登录态缺失）：请先在 Chrome 完成 sx.ke.com 登录后重跑");
    process.exitCode = 1;
    return;
  }

  console.log("[export-cookies] 未发起网站请求；若采集已暂停，请人工检查原因后使用 index.js --resume 恢复下一正常窗口");
}

main();
