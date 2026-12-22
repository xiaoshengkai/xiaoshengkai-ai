import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createDateLogger } from "@app/shared/logger.js";
import { createInterface } from "node:readline";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const args = process.argv.slice(2);
const sep = args.indexOf("--");
const item = args[0];
const cmd = args.slice(sep + 1);

if (!item || sep === -1 || cmd.length === 0) {
  console.error("用法: log-wrap.js <itemName> -- <command> [args...]");
  process.exit(1);
}

const group = process.env.LOG_GROUP || "services";
const logger = createDateLogger(group, path.resolve(__dirname, "..", "logs", group), item);

const child = spawn(cmd[0], cmd.slice(1), { stdio: ["ignore", "pipe", "pipe"] });

// readline 保留跨 chunk 的 UTF-8/半行，并在 EOF 刷出没有换行的最后一行。
for (const [stream, level] of [[child.stdout, "log"], [child.stderr, "error"]]) {
  createInterface({ input: stream, crlfDelay: Infinity }).on("line", (line) => {
    if (line) logger[level](line);
  });
}
child.on("error", (err) => {
  logger.error(`子进程启动失败: ${err.stack || err.message}`);
  process.exitCode = 1;
});
child.on("close", (code, signal) => {
  if (code !== 0) logger.error(`子进程退出: code=${code}, signal=${signal}`);
  process.exitCode = code ?? 1;
});

for (const sig of ["SIGTERM", "SIGINT"]) {
  process.on(sig, () => child.kill(sig));
}
