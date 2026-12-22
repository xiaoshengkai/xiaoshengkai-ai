/**
 * 数据落盘：快照（snapshots/YYYY-MM-DD.json）+ 累计索引（registry.json）
 */
import fs from "node:fs";
import path from "node:path";
import { DATA_DIR } from "./fetcher.js";
import { config } from "./config.js";

const SNAP_DIR = path.join(DATA_DIR, "snapshots");
const REGISTRY_FILE = path.join(DATA_DIR, "registry.json");

export function todayKey(d = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone:"Asia/Shanghai", year:"numeric",month:"2-digit",day:"2-digit" }).format(d);
}

export function readJson(file, fallback = null) {
  try { return JSON.parse(fs.readFileSync(path.join(DATA_DIR,file),"utf8")); }
  catch (error) { if(error.code === "ENOENT") return fallback; throw error; }
}
export function writeJson(file, value) {
  const destination=path.join(DATA_DIR,file);
  fs.mkdirSync(path.dirname(destination),{recursive:true});
  const temp=`${destination}.${process.pid}.tmp`;
  fs.writeFileSync(temp,JSON.stringify(value,null,2));
  fs.renameSync(temp,destination);
}

export function saveSnapshot(date, houses, meta = {}) {
  fs.mkdirSync(SNAP_DIR, { recursive: true });
  const payload = { date, fetchedAt: new Date().toISOString(), houses, meta };
  writeJson(`snapshots/${date}.json`,payload);
  writeJson("current.json",payload);
}

/** 早于 date 的最近一份快照（跳过中断日，避免误报下架） */
export function loadPreviousSnapshot(date) {
  if (!fs.existsSync(SNAP_DIR)) return null;
  const files = fs
    .readdirSync(SNAP_DIR)
    .filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f) && f.slice(0, 10) < date)
    .sort();
  if (!files.length) return null;
  try {
    return JSON.parse(fs.readFileSync(path.join(SNAP_DIR, files[files.length - 1]), "utf-8"));
  } catch (error) {
    console.error("[beike-store] previous_snapshot_read_failed",{date,errorType:error.name,code:error.code || null});
    return null;
  }
}

export function loadTodaySnapshot(date) {
  const f = path.join(SNAP_DIR, `${date}.json`);
  if (!fs.existsSync(f)) return null;
  try {
    return JSON.parse(fs.readFileSync(f, "utf-8"));
  } catch (error) {
    console.error("[beike-store] snapshot_read_failed",{date,errorType:error.name,code:error.code || null});
    return null;
  }
}

export function loadRegistry() {
  try {
    return JSON.parse(fs.readFileSync(REGISTRY_FILE, "utf-8"));
  } catch (error) {
    if(error.code!=="ENOENT") console.error("[beike-store] registry_read_failed",{errorType:error.name,code:error.code || null});
    return {};
  }
}

export function saveRegistry(registry) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  writeJson("registry.json",registry);
}

export function pruneSnapshots() {
  if (!fs.existsSync(SNAP_DIR)) return;
  const cutoff = new Date(Date.now() - config.retentionDays * 86400000)
    .toISOString()
    .slice(0, 10);
  for (const f of fs.readdirSync(SNAP_DIR)) {
    if (/^\d{4}-\d{2}-\d{2}\.json$/.test(f) && f.slice(0, 10) < cutoff) {
      fs.unlinkSync(path.join(SNAP_DIR, f));
    }
  }
}

// ---------- 运行状态（页面可见性：成功/失败/原因/数据截至日） ----------

const STATUS_FILE = path.join(DATA_DIR, "status.json");

export function readStatus() {
  try {
    return JSON.parse(fs.readFileSync(STATUS_FILE, "utf-8"));
  } catch (error) {
    if(error.code!=="ENOENT") console.error("[beike-store] status_read_failed",{errorType:error.name,code:error.code || null});
    return { lastRun: null, lastOk: null, lastError: null, dataDate: null, baselineDate: null };
  }
}

export function writeStatus(patch) {
  const next = { ...readStatus(), ...patch, updatedAt: new Date().toISOString() };
  fs.mkdirSync(DATA_DIR, { recursive: true });
  writeJson("status.json",next);
  return next;
}
