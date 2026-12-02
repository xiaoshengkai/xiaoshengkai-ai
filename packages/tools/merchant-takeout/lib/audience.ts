/**
 * 外卖开店模拟器 — 周边客群构成推断
 * 纯函数、无副作用。依据 POI 名称关键词分类 + poiStats 粗信号，
 * 产出客群占比建议（合计 100），但必须由用户校正并确认。
 * 「学校」类 POI 不直接等同大学生：只有名称明确命中高校才计入大学生。
 */
import type { StoreLocation, AudienceMix, AudienceBucket } from "./types";

export type { AudienceBucket };

const STUDENT_KEYWORDS = ["大学", "学院", "职业技术", "高等专科", "大学城", "学生公寓", "师范", "医科大学", "理工学院"];
const WORKER_KEYWORDS = ["写字楼", "产业园", "办公楼", "科技园", "商务", "软件园", "创业园", "大厦", "总部", "孵化器"];
const RESIDENT_KEYWORDS = ["住宅", "小区", "公寓", "社区", "花园", "苑", "家园", "新村", "宿舍", "家属院", "城中村"];
const SHOPPER_KEYWORDS = ["商场", "购物中心", "步行街", "景区", "火车站", "高铁", "地铁站", "商圈", "广场", "万达", "万象城", "大悦城", "奥莱", "商业街"];

/** 分类单条 POI 名称；无法归类返回 null */
export function classifyPoi(name: string): AudienceBucket | null {
  const n = name || "";
  if (STUDENT_KEYWORDS.some((k) => n.includes(k))) return "students";
  if (WORKER_KEYWORDS.some((k) => n.includes(k))) return "workers";
  if (RESIDENT_KEYWORDS.some((k) => n.includes(k))) return "residents";
  if (SHOPPER_KEYWORDS.some((k) => n.includes(k))) return "shoppers";
  return null;
}

function emptyMix(): Omit<AudienceMix, "confirmed"> {
  return { students: 0, workers: 0, residents: 0, shoppers: 0, other: 0 };
}

/** 归一化到 100（整数，余数归给最大项） */
export function normalizeMix(partial: Omit<AudienceMix, "confirmed">): Omit<AudienceMix, "confirmed"> {
  const keys: AudienceBucket[] = ["students", "workers", "residents", "shoppers", "other"];
  const total = keys.reduce((s, k) => s + Math.max(0, partial[k]), 0);
  if (total <= 0) return emptyMix();
  const scaled: Record<string, number> = {};
  let acc = 0;
  for (const k of keys) {
    scaled[k] = Math.floor((Math.max(0, partial[k]) / total) * 100);
    acc += scaled[k];
  }
  const largest = [...keys].sort((a, b) => scaled[b] - scaled[a])[0];
  scaled[largest] += 100 - acc;
  return { students: scaled.students, workers: scaled.workers, residents: scaled.residents, shoppers: scaled.shoppers, other: scaled.other };
}

/** 校验占比合计是否等于 100 */
export function isMixComplete(mix: AudienceMix): boolean {
  const sum = mix.students + mix.workers + mix.residents + mix.shoppers + mix.other;
  return Math.abs(sum - 100) < 1e-9;
}

export interface AudienceInference {
  audience: AudienceMix;
  basis: string[];
  confidence: "low" | "medium" | "high";
}

/**
 * 推断周边客群构成：
 * 1. 逐条 POI 名称按关键词分类计数。
 * 2. poiStats 作粗信号补充（residential→居民、office→上班族、mall→商圈），
 *    school 不映射到大学生（可能含中小学），仅在明确命中高校名称时才计入。
 * 3. 归一化到 100。无任何信号返回全 0（低可信）。
 */
export function inferAudienceMix(location: StoreLocation | undefined): AudienceInference {
  const basis: string[] = [];
  const counts = emptyMix();

  const names = location?.poi ?? [];
  for (const n of names) {
    const b = classifyPoi(n);
    if (b) counts[b] += 1;
  }

  const ps = location?.poiStats;
  if (ps) {
    // 粗信号：POI 分类统计只作弱补充，学校类不计入大学生
    counts.residents += Math.max(0, ps.residential || 0);
    counts.workers += Math.max(0, ps.office || 0);
    counts.shoppers += Math.max(0, ps.mall || 0);
    if ((ps.school || 0) > 0) {
      basis.push(`范围内有 ${ps.school} 个学校类 POI，但未确认是否高校，未计入大学生占比`);
    }
  }

  const studentPoi = names.filter((n) => classifyPoi(n) === "students");
  if (studentPoi.length > 0) {
    basis.push(`识别到高校类 POI：${studentPoi.slice(0, 3).join("、")}`);
  }
  const workerPoi = names.filter((n) => classifyPoi(n) === "workers");
  if (workerPoi.length > 0) basis.push(`识别到办公类 POI：${workerPoi.slice(0, 3).join("、")}`);
  const residentPoi = names.filter((n) => classifyPoi(n) === "residents");
  if (residentPoi.length > 0) basis.push(`识别到住宅类 POI：${residentPoi.slice(0, 3).join("、")}`);

  const total = Object.values(counts).reduce((s, n) => s + n, 0);
  const audience = total > 0 ? { ...normalizeMix(counts), confirmed: false } : { ...counts, confirmed: false };

  let confidence: AudienceInference["confidence"] = "low";
  if (total >= 5) confidence = "high";
  else if (total >= 2) confidence = "medium";
  if (total === 0) basis.push("周边 POI 数据不足，客群占比需手动填写");

  return { audience, basis, confidence };
}
