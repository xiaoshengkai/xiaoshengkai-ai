/**
 * 外卖开店模拟器 — AI 报告持久化存储
 * 一店一份最新报告：data/merchant-takeout/reports/<storeId>.json，重新生成时原子覆盖。
 * inputHash 用于判定「报告是否仍对应当前方案数据」，避免旧结论被误认为针对当前数据。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, unlinkSync } from "node:fs";
import path from "node:path";
import type { MerchantStore, AiReport, StoredAiReport } from "./types";
import { storedAiReportSchema } from "./schema";
import { InvalidPersistedDataError, persistedDataIssues } from "./data-error";

export class InvalidReportError extends InvalidPersistedDataError {
  constructor(error: unknown) { super("Report", persistedDataIssues(error)); }
}

// ponytail: MERCHANT_TAKEOUT_REPORTS_DIR 测试缝隙，默认指向仓库 data/merchant-takeout/reports
const DIR = process.env.MERCHANT_TAKEOUT_REPORTS_DIR || path.resolve(process.cwd(), "..", "..", "data", "merchant-takeout", "reports");

// UUID 校验同时充当路径穿越防线：filePath 只拼 `${id}.json`
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type { StoredAiReport };

function isValidId(id: string): boolean {
  return UUID_RE.test(id);
}

function ensureDir() {
  if (!existsSync(DIR)) mkdirSync(DIR, { recursive: true });
}

function filePath(storeId: string) {
  return path.join(DIR, `${storeId}.json`);
}

function fnv1a(str: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = (h * 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v as Record<string, unknown>).sort()) out[k] = sortKeys((v as Record<string, unknown>)[k]);
    return out;
  }
  return v;
}

/**
 * 报告输入指纹：只哈希影响报告的业务数据，排除 updatedAt / gameProgress / 报告本身。
 * 稳定键排序 + FNV-1a，不依赖 HTTPS 或 crypto.subtle。
 */
export function reportInputHash(store: MerchantStore): string {
  const input = {
    profile: store.profile,
    locations: store.locations,
    costs: store.costs,
    staffing: store.staffing,
    materials: store.materials,
    products: store.products,
    baskets: store.baskets,
    platformRules: store.platformRules,
    deliveryDemand: store.deliveryDemand,
    activities: store.activities,
    loss: store.loss,
    tax: store.tax,
    sales: store.sales,
    annualForecast: store.annualForecast,
  };
  return fnv1a(JSON.stringify(sortKeys(input)));
}

export function writeReport(storeId: string, report: AiReport, inputHash: string): StoredAiReport {
  if (!isValidId(storeId)) throw new Error("非法的店铺 id");
  ensureDir();
  const record = storedAiReportSchema.parse({ storeId, generatedAt: Date.now(), inputHash, report });
  const p = filePath(storeId);
  const tmp = `${p}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, JSON.stringify(record, null, 2));
  renameSync(tmp, p);
  return record;
}

export function readReport(storeId: string): StoredAiReport | null {
  if (!isValidId(storeId)) return null;
  const p = filePath(storeId);
  if (!existsSync(p)) return null;
  try {
    return storedAiReportSchema.parse(JSON.parse(readFileSync(p, "utf-8")));
  } catch (error) {
    throw new InvalidReportError(error);
  }
}

export function deleteReport(storeId: string): boolean {
  if (!isValidId(storeId)) return false;
  const p = filePath(storeId);
  if (!existsSync(p)) return false;
  unlinkSync(p);
  return true;
}
