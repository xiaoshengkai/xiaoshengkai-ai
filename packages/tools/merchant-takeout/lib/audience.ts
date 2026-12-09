/**
 * 外卖开店模拟器 — 周边客群构成推断
 * 纯函数、无副作用。依据 POI 名称关键词分类 + poiStats 分类统计，
 * 产出客群占比建议（合计 100），但必须由用户校正并确认。
 * 规则：
 * 1. 「学校」类 POI 不直接等同大学生：只有名称明确命中高校才计入。
 * 2. 有 poiStats 时住宅/写字楼/商场只按分类统计计数，名称样本不重复累计（高校名称除外——stats 不含高校分类）。
 * 3. 明确识别高校时设大学生占比下限：1 个 40%，≥2 个或大学城/学生公寓 50%；
 *    学生偏好品类（炸鸡汉堡等）再 +8，封顶 65%（原始信号本身高于 65% 时不降低）。
 */
import type { StoreLocation, AudienceMix, AudienceBucket } from "./types";

export type { AudienceBucket };

const STUDENT_KEYWORDS = ["大学", "学院", "职业技术", "高等专科", "大学城", "学生公寓", "师范", "医科大学", "理工学院"];
const WORKER_KEYWORDS = ["写字楼", "产业园", "办公楼", "科技园", "商务", "软件园", "创业园", "大厦", "总部", "孵化器"];
const RESIDENT_KEYWORDS = ["住宅", "小区", "公寓", "社区", "花园", "苑", "家园", "新村", "宿舍", "家属院", "城中村"];
const SHOPPER_KEYWORDS = ["商场", "购物中心", "步行街", "景区", "火车站", "高铁", "地铁站", "商圈", "广场", "万达", "万象城", "大悦城", "奥莱", "商业街"];

/** 强高校信号：命中即按 50% 下限处理（哪怕只识别到 1 个） */
const STRONG_CAMPUS_KEYWORDS = ["大学城", "学生公寓"];

/** 学生偏好品类：外卖高频、客单低，高校周边占比再 +8（封顶 65） */
const STUDENT_PREFERRED_CATEGORIES = [
  "快餐便当",
  "炸鸡汉堡",
  "米粉面馆",
  "麻辣烫冒菜",
  "烧烤夜宵",
  "饺子馄饨",
  "奶茶饮品",
  "甜品小吃",
];

/** 学生占比下限与品类加成的封顶 */
const STUDENT_FLOOR = { single: 40, strong: 50 };
const STUDENT_CAP = 65;
const CATEGORY_BONUS = 8;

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

export function canConfirmAudience(mix: AudienceMix): boolean {
  return isMixComplete(mix);
}

export function normalizeAudience(mix: AudienceMix): AudienceMix {
  return canConfirmAudience(mix) ? mix : { ...mix, confirmed: false };
}

export interface AudienceInference {
  audience: AudienceMix;
  basis: string[];
  confidence: "low" | "medium" | "high";
}

const OTHER_KEYS: AudienceBucket[] = ["workers", "residents", "shoppers", "other"];

/**
 * 把大学生占比抬到 target，其余客群按当前占比等比压缩（四舍五入 + 差额归最大项，保证合计恰为 100）。
 * target ≤ 当前值或其余合计为 0 时不动作。
 */
function liftStudents(mix: Omit<AudienceMix, "confirmed">, target: number): Omit<AudienceMix, "confirmed"> {
  const othersTotal = OTHER_KEYS.reduce((s, k) => s + Math.max(0, mix[k]), 0);
  if (target <= mix.students || othersTotal <= 0) return mix;
  const remaining = 100 - target;
  const scaled = OTHER_KEYS.map((k) => Math.round((Math.max(0, mix[k]) / othersTotal) * remaining));
  const diff = remaining - scaled.reduce((s, n) => s + n, 0);
  const largestIdx = scaled.indexOf(Math.max(...scaled));
  scaled[largestIdx] += diff;
  return {
    students: target,
    workers: scaled[0],
    residents: scaled[1],
    shoppers: scaled[2],
    other: scaled[3],
  };
}

/**
 * 推断周边客群构成：
 * 1. 有 poiStats：住宅/写字楼/商场按分类统计计数；名称样本只用于识别高校（不重复累计）。
 *    无 poiStats（旧数据）：全部按名称关键词分类计数。
 * 2. 明确命中高校 → 大学生占比下限（1 个 40%；≥2 或大学城/学生公寓 50%）；
 *    学生偏好品类 +8，封顶 65（原始信号更高时不降低）。
 * 3. 归一化到 100。无任何信号返回全 0（低可信）。
 */
export function inferAudienceMix(location: StoreLocation | undefined, category = ""): AudienceInference {
  const basis: string[] = [];
  const names = location?.poi ?? [];
  const ps = location?.poiStats;
  const counts = emptyMix();

  const studentPoi = names.filter((n) => classifyPoi(n) === "students");

  if (ps) {
    // 高校分类不在 poiStats（school 含中小学不映射），名称识别不重复
    counts.students += studentPoi.length;
    counts.residents += Math.max(0, ps.residential || 0);
    counts.workers += Math.max(0, ps.office || 0);
    counts.shoppers += Math.max(0, ps.mall || 0);
    if ((ps.school || 0) > 0) {
      basis.push(`范围内有 ${ps.school} 个学校类 POI，未确认是否高校，不计入大学生`);
    }
  } else {
    for (const n of names) {
      const b = classifyPoi(n);
      if (b) counts[b] += 1;
    }
  }

  if (studentPoi.length > 0) {
    basis.push(`识别到高校类 POI：${studentPoi.slice(0, 3).join("、")}`);
  }
  if (!ps) {
    const workerPoi = names.filter((n) => classifyPoi(n) === "workers");
    if (workerPoi.length > 0) basis.push(`识别到办公类 POI：${workerPoi.slice(0, 3).join("、")}`);
    const residentPoi = names.filter((n) => classifyPoi(n) === "residents");
    if (residentPoi.length > 0) basis.push(`识别到住宅类 POI：${residentPoi.slice(0, 3).join("、")}`);
  }

  const total = Object.values(counts).reduce((s, n) => s + n, 0);
  let mix: Omit<AudienceMix, "confirmed"> = total > 0 ? normalizeMix(counts) : { ...counts };

  // 高校下限 + 品类加成
  if (studentPoi.length > 0) {
    const strongCampus = names.some((n) => STRONG_CAMPUS_KEYWORDS.some((k) => n.includes(k)));
    const floor = studentPoi.length >= 2 || strongCampus ? STUDENT_FLOOR.strong : STUDENT_FLOOR.single;
    const bonus = STUDENT_PREFERRED_CATEGORIES.includes(category) ? CATEGORY_BONUS : 0;
    basis.push(`高校客群基础下限 ${floor}%`);
    if (bonus > 0) basis.push(`${category} 属学生偏好品类：+${bonus}%`);
    const target = mix.students > STUDENT_CAP ? mix.students : Math.min(Math.max(mix.students, floor) + bonus, STUDENT_CAP);
    mix = liftStudents(mix, target);
  }

  const audience: AudienceMix = { ...mix, confirmed: false };

  let confidence: AudienceInference["confidence"] = "low";
  if (total >= 5) confidence = "high";
  else if (total >= 2) confidence = "medium";
  if (total === 0) basis.push("周边 POI 数据不足，客群占比需手动填写");

  return { audience, basis, confidence };
}
