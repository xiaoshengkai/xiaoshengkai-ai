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
import os from 'node:os';
import { createDateLogger } from '@app/shared/logger.js';
import { assertRuntimePaths } from './runtime-user.js';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const COOKIE_FILE = path.resolve(__dirname, "..", "..", "..", "..", "data", "beike-houses", "cookies.json");

const PY = `
import json, os, tempfile, datetime, time, re
cookies = cdp("Storage.getCookies")
ck = [c for c in cookies.get("cookies", []) if c.get("domain", "").lstrip(".") == "ke.com" or c.get("domain", "").endswith(".ke.com")]
if not ck:
    raise RuntimeError("没有找到贝壳Cookie，未替换旧文件")
for c in ck:
    if not isinstance(c.get("name"), str) or not re.fullmatch(r"[!#$%&'*+.^_\x60|~0-9A-Za-z-]+", c["name"]) or not isinstance(c.get("value"), str) or re.search(r"[\\x00-\\x20\\x7f;]", c["value"]) or not isinstance(c.get("path"), str) or not c["path"].startswith("/") or not isinstance(c.get("secure"), bool) or not isinstance(c.get("expires"), (int, float)):
        raise RuntimeError("Cookie属性无效，未替换旧文件")
applicable = [c for c in ck if (c["domain"] in ("sx.ke.com", ".sx.ke.com", ".ke.com")) and (c.get("session") or c["expires"] < 0 or c["expires"] > time.time()) and ("/ershoufang/" == c["path"] or "/ershoufang/".startswith(c["path"].rstrip("/") + "/"))]
if any(c.get("partitionKey") or c.get("partitionKeyOpaque") for c in applicable):
    raise RuntimeError("存在目标适用的分区Cookie，保持暂停，未替换旧文件")
if not any(c["name"] == "lianjia_token" and c["value"] for c in applicable):
    raise RuntimeError("缺少目标适用的登录凭据，未替换旧文件")
out = {"version": 2, "exportedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(), "cookies": ck}
destination = ${JSON.stringify(COOKIE_FILE)}
fd, temp = tempfile.mkstemp(prefix=".cookies-", dir=os.path.dirname(destination))
try:
    os.fchmod(fd, 0o600)
    with os.fdopen(fd, "w") as f:
        json.dump(out, f, indent=2)
        f.flush()
        os.fsync(f.fileno())
    os.replace(temp, destination)
finally:
    if os.path.exists(temp): os.unlink(temp)
print(json.dumps({"count": len(ck), "applicableCount": len(applicable), "auth": True}))
`;

/** browser-harness 可执行位置（cron 环境可能无 ~/.local/bin） */
function harnessBin() {
  const home = process.env.HOME || "";
  const candidate = path.join(home, ".local", "bin", "browser-harness");
  return fs.existsSync(candidate) ? candidate : "browser-harness";
}

export async function exportCookies() {
  if(process.getuid?.()===0) {
    console.error("[export-cookies] 禁止 root 导出；请以 Mac 登录用户执行，避免生成不可读的600权限文件");
    throw new Error('请以 Mac 登录用户同步 Chrome 登录态，不能使用 root');
  }
  const root=path.resolve(__dirname,'../../../..');
  const home=os.homedir();
  const runtime=path.join(home,'.config/browser-harness/runtime');
  assertRuntimePaths([path.dirname(COOKIE_FILE),COOKIE_FILE,path.join(root,'logs'),path.join(root,'logs/tasks'),runtime,
    path.join(runtime,'bu-default.pid'),path.join(runtime,'bu-default.sock')]);
  const logDir=path.join(root,'logs/tasks');
  const logFile=path.join(logDir,`tasks-${new Date().getFullYear()}-${String(new Date().getMonth()+1).padStart(2,'0')}-${String(new Date().getDate()).padStart(2,'0')}.log`);
  assertRuntimePaths([logFile]);
  const logger=createDateLogger('tasks',logDir,'export-cookies');
  const log=(...args)=>{console.log(...args);logger.info(...args);};
  fs.mkdirSync(path.dirname(COOKIE_FILE), { recursive: true });
  log("[export-cookies] 经 browser-harness 连接本机 Chrome 提取贝壳 Cookie…");
  log("[export-cookies] 前提：Chrome 已登录 sx.ke.com（首次需按提示开启远程调试）");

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
    // 不打印子进程stdout/stderr，避免Cookie值进入日志。
    console.error('[beike-cookie] sync_failed',{stage:'browser_export',errorType:err.name,code:err.code ?? null,timedOut:!!err.killed});
    logger.error('sync_failed',{stage:'browser_export',errorType:err.name,code:err.code ?? null,timedOut:!!err.killed});
    console.error("[export-cookies] 导出失败，旧文件保留；请检查浏览器登录、Cookie属性及文件权限");
    console.error("排查：1) Chrome 是否在运行且已登录 sx.ke.com；2) browser-harness --doctor");
    throw new Error('同步贝壳登录态失败：请确认 Mac Chrome 已登录 sx.ke.com，且允许远程调试；原 Cookie 保留，采集保持暂停');
  }

  fs.mkdirSync(path.dirname(COOKIE_FILE), { recursive: true });
  log(`[export-cookies] 已导出 ${info.count} 条完整Cookie，目标适用 ${info.applicableCount} 条 → ${COOKIE_FILE}`);
  if (!info.auth) {
    console.error("[export-cookies] ⚠ 未发现 lianjia_token（登录态缺失）：请先在 Chrome 完成 sx.ke.com 登录后重跑");
    throw new Error('Chrome 中缺少贝壳登录凭据，请先登录 sx.ke.com');
  }

  log("[export-cookies] 登录态已同步，未请求房源；恢复按钮流程将继续解除暂停，单独导出不会自动恢复采集");
}

if(process.argv[1]===fileURLToPath(import.meta.url)) exportCookies().catch(error=>{console.error(error.message);process.exitCode=1;});
