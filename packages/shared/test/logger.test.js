import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createDateLogger, archiveLegacyLogs } from "../logger.js";

test("date loggers append without overwriting other writers and rotate at local midnight", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "date-logger-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  t.mock.timers.enable({ apis: ["Date"], now: new Date(2026, 11, 22, 23, 59).getTime() });
  const first = createDateLogger("tasks", dir, "first");
  const second = createDateLogger("tasks", dir, "second");
  first.log("one");
  second.error("two");
  first.log("three");
  const lines = fs.readFileSync(path.join(dir, "tasks-2026-12-22.log"), "utf8").trim().split("\n");
  assert.equal(lines.length, 3);
  assert.match(lines[0], /\[first\] \[LOG\] one$/);
  assert.match(lines[1], /\[second\] \[ERR\] two$/);
  assert.match(lines[2], /three$/);
  t.mock.timers.tick(120000);
  second.log("tomorrow");
  assert.match(fs.readFileSync(path.join(dir, "tasks-2026-12-23.log"), "utf8"), /tomorrow/);
});

test("background wrapper preserves split lines, execution ID, and crash stack", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "log-wrapper-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, "scripts"));
  const source = fs.readFileSync(new URL("../../../scripts/log-wrap.js", import.meta.url), "utf8")
    .replace('"@app/shared/logger.js"', JSON.stringify(new URL("../logger.js", import.meta.url).href));
  const wrapper = path.join(root, "scripts", "log-wrap.mjs");
  fs.writeFileSync(wrapper, source);
  assert.throws(() => execFileSync(process.execPath, [wrapper, "exec-test", "--", process.execPath, "-e",
    'process.stdout.write("hel"); setTimeout(() => { process.stdout.write("lo\\n"); throw new Error("crash-test"); }, 20);'],
  { env: { ...process.env, LOG_GROUP: "workflows" }, stdio: "pipe" }));
  const dir = path.join(root, "logs", "workflows");
  const files = fs.readdirSync(dir);
  assert.equal(files.length, 1);
  assert.match(files[0], /^workflows-\d{4}-\d{2}-\d{2}\.log$/);
  const text = fs.readFileSync(path.join(dir, files[0]), "utf8");
  assert.match(text, /\[exec-test\] \[LOG\] hello/);
  assert.match(text, /\[exec-test\] \[ERR\].*Error: crash-test/);
  assert.match(text, /子进程退出: code=1/);
});

test("legacy files are archived intact without replacing an existing archive", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "log-archive-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, "hot-news.log"), "old lines");
  fs.writeFileSync(path.join(dir, "tasks-2026-12-22.log"), "daily lines");
  archiveLegacyLogs(dir, "tasks");
  assert.equal(fs.readFileSync(path.join(dir, "archive", "hot-news.log"), "utf8"), "old lines");
  assert.deepEqual(fs.readdirSync(dir).sort(), ["archive", "tasks-2026-12-22.log"]);
  fs.writeFileSync(path.join(dir, "hot-news.log"), "new lines");
  archiveLegacyLogs(dir, "tasks");
  assert.equal(fs.readFileSync(path.join(dir, "archive", "hot-news.log"), "utf8"), "old lines");
  assert.equal(fs.readFileSync(path.join(dir, "hot-news.log"), "utf8"), "new lines");
});

test("HTTP task execution writes tagged daily logs instead of task-name files", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "task-log-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const cwd = path.join(root, "packages", "ai-chat");
  const task = path.join(root, "packages", "tasks", "tasks", "sample");
  fs.mkdirSync(cwd, { recursive: true });
  fs.mkdirSync(task, { recursive: true });
  fs.writeFileSync(path.join(task, "index.js"), 'console.log("task-output"); console.error("task-stderr");');
  execFileSync(process.execPath, ["--input-type=module", "-e", `
    import assert from "node:assert/strict";
    import { handleRun } from ${JSON.stringify(new URL("../../tasks/lib/handlers.js", import.meta.url).href)};
    const result = await handleRun({request: new Request("http://test", {method:"POST", body:JSON.stringify({name:"sample"})})});
    assert.equal(result.ok, true);
  `], { cwd, stdio: "pipe" });
  const dir = path.join(root, "logs", "tasks");
  const files = fs.readdirSync(dir);
  assert.equal(files.length, 1);
  assert.match(files[0], /^tasks-\d{4}-\d{2}-\d{2}\.log$/);
  const text = fs.readFileSync(path.join(dir, files[0]), "utf8");
  assert.match(text, /\[sample\] \[LOG\] task-output/);
  assert.match(text, /\[sample\] \[ERR\] task-stderr/);
});
