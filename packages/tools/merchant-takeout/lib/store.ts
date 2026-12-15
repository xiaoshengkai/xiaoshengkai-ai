/**
 * 外卖开店模拟器 — 店铺 JSON 存储
 * 一家数字店铺一个 JSON 文件；列表扫描 stores/*.json；写入用临时文件 + rename 原子替换。
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync, unlinkSync, readdirSync, renameSync, statSync } from "node:fs";
import path from "node:path";
import { createEmptyStore } from "./defaults";
import { getEffectiveCompletedLevels } from "./game";
import { merchantStoreV5Schema, type V5MerchantStore } from "./schema";
import type { MerchantStore, MerchantStoreSummary } from "./types";
import { InvalidPersistedDataError, persistedDataIssues } from "./data-error";
import { compactForecast } from './forecast-snapshot';

// ponytail: MERCHANT_TAKEOUT_DIR 测试缝隙，默认指向仓库 data/merchant-takeout/stores
const DIR = process.env.MERCHANT_TAKEOUT_DIR || path.resolve(process.cwd(), "..", "..", "data", "merchant-takeout", "stores");

// UUID 校验同时充当路径穿越防线：filePath 只拼 `${id}.json`，非 UUID 一律拒绝。
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// ponytail: 单进程16项缓存；文件身份/修改时间变化立即重新严格校验，不缓存错误。
const readCache = new Map<string, { signature: string; store: MerchantStore }>();

function ensureDir() {
  if (!existsSync(DIR)) mkdirSync(DIR, { recursive: true });
}

function filePath(id: string) {
  return path.join(DIR, `${id}.json`);
}

function isValidId(id: string): boolean {
  return UUID_RE.test(id);
}

export class InvalidMerchantStoreError extends InvalidPersistedDataError {
  constructor(public readonly id: string, issues: unknown[]) {
    super("MerchantStore", persistedDataIssues({ issues }));
    this.name = "InvalidMerchantStoreError";
    this.message = `店铺 ${id} 的磁盘数据无效`;
  }
}

function readV5(p: string): MerchantStore {
  const id = path.basename(p, ".json");
  try {
    const stat = statSync(p, { bigint: true });
    const signature = `${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`;
    const cached = readCache.get(p);
    if (cached?.signature === signature) return structuredClone(cached.store);
    const store = merchantStoreV5Schema.parse(JSON.parse(readFileSync(p, "utf-8")));
    const compact = store.annualForecast ? { ...store, annualForecast: compactForecast(store.annualForecast) } : store;
    if (readCache.size >= 16) readCache.delete(readCache.keys().next().value!);
    readCache.set(p, { signature, store: compact });
    return structuredClone(compact);
  } catch (error) {
    throw new InvalidMerchantStoreError(id, persistedDataIssues(error));
  }
}

export function createStore(name: string): MerchantStore {
  return writeStore(createEmptyStore(name));
}

/**
 * 快速店铺：按关卡白名单复制源店（第 1/3/4/5 关经营配置），重置黄金选址与流量决战。
 * 物料/菜单/配方/购物篮内部 ID 原样保留以维持引用；通关进度只保留仍有效的 1/3/4/5 关。
 */
export function copyStore(sourceId: string, name: string): MerchantStore | null {
  const source = readStore(sourceId);
  if (!source) return null;
  const base = createEmptyStore(name);
  return writeStore({
    ...base,
    profile: {
      ...structuredClone(source.profile),
      name,
      openMonth: "",
      audience: base.profile.audience,
      businessHours: [],
    },
    costs: structuredClone(source.costs),
    staffing: structuredClone(source.staffing),
    materials: structuredClone(source.materials),
    products: structuredClone(source.products),
    baskets: structuredClone(source.baskets),
    platformRules: structuredClone(source.platformRules),
    activities: structuredClone(source.activities),
    sweep: structuredClone(source.sweep),
    gameProgress: {
      completedLevels: getEffectiveCompletedLevels(source).filter((l) => l !== 2 && l !== 6),
    },
  });
}

export function readStore(id: string): MerchantStore | null {
  if (!isValidId(id)) return null;
  const p = filePath(id);
  if (!existsSync(p)) return null;
  return readV5(p);
}

export class StoreConflictError extends Error {
  constructor() {
    super("店铺已被更新，请刷新后重试");
    this.name = "StoreConflictError";
  }
}

export function writeStore(store: MerchantStore | V5MerchantStore, expectedUpdatedAt?: number): MerchantStore {
  // ponytail: CAS 仅覆盖单 Node 进程的同步临界区；多进程部署改用数据库事务或文件锁。
  if (!isValidId(store.id)) throw new Error("非法的店铺 id");
  ensureDir();
  const existing = readStore(store.id);
  if (expectedUpdatedAt !== undefined && existing?.updatedAt !== expectedUpdatedAt) {
    throw new StoreConflictError();
  }
  const record = merchantStoreV5Schema.parse({
    ...store,
    schemaVersion: 5,
    createdAt: existing?.createdAt ?? store.createdAt ?? Date.now(),
    updatedAt: Math.max(Date.now(), (existing?.updatedAt ?? 0) + 1),
  });
  const p = filePath(store.id);
  const tmp = `${p}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, JSON.stringify(record));
  renameSync(tmp, p);
  readCache.delete(p);
  return record;
}

export function listStores(): MerchantStore[] {
  ensureDir();
  return readdirSync(DIR)
    .filter((f) => f.endsWith(".json"))
    .map((f) => readV5(path.join(DIR, f)))
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

export function listStoreSummaries(): MerchantStoreSummary[] {
  return listStores().map((store) => ({
    id: store.id,
    status: store.status,
    updatedAt: store.updatedAt,
    profile: {
      name: store.profile.name,
      category: store.profile.category,
      city: store.profile.city,
    },
    completedLevels: getEffectiveCompletedLevels(store),
  }));
}

export function deleteStore(id: string): boolean {
  if (!isValidId(id)) return false;
  const p = filePath(id);
  if (!existsSync(p)) return false;
  unlinkSync(p);
  readCache.delete(p);
  return true;
}
