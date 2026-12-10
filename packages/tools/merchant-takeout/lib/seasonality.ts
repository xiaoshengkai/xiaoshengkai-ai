/**
 * 外卖开店模拟器 — 确定性季节性引擎
 * 纯函数、无副作用。产出三层系数：开业爬坡 × 客群季节 × 品类季节 × 营业时段。
 * 系数以自然月（1=1月）为轴，AI 只能在 ±20% 内校正，避免自由造数。
 */
import type { BusinessHour, AudienceMix, AudienceBucket } from "./types";

/** 开业爬坡系数（第 1..12 个经营月） */
const RAMP = [0.45, 0.65, 0.8, 0.92, 1, 1, 1, 1, 1, 1, 1, 1] as const;

export function rampFactor(operatingMonth: number): number {
  const i = Math.min(11, Math.max(0, operatingMonth - 1));
  return RAMP[i];
}

/** 客群季节系数（按自然月 1..12） */
const AUDIENCE_FACTORS: Record<Exclude<AudienceBucket, "other">, number[]> = {
  //          1     2     3     4     5     6     7     8     9    10    11    12
  students: [0.7, 0.55, 1.1, 1.05, 1.0, 0.85, 0.5, 0.45, 1.15, 1.05, 1.0, 0.9],
  workers: [0.85, 0.7, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.05, 0.95, 1.0, 1.0],
  residents: [1.0, 0.9, 1.0, 1.0, 1.05, 1.0, 1.0, 1.0, 1.0, 1.05, 1.0, 1.0],
  shoppers: [1.0, 1.1, 1.0, 1.05, 1.1, 1.0, 1.1, 1.15, 1.0, 1.1, 0.95, 1.05],
};

export function audienceFactor(bucket: AudienceBucket, calendarMonth: number): number {
  if (bucket === "other") return 1;
  const arr = AUDIENCE_FACTORS[bucket];
  return arr[Math.min(11, Math.max(0, calendarMonth - 1))];
}

/** 月份只调整分配份额，不再给已计算的总单量打折。保持未舍入精度。 */
export function monthlyAudienceMix(base:AudienceMix,calendarMonth:number):AudienceMix {
  const keys=['students','workers','residents','shoppers','other'] as const;
  const weights=keys.map(k=>base[k]*audienceFactor(k,calendarMonth));
  const total=weights.reduce((s,n)=>s+n,0);
  return {...base,...Object.fromEntries(keys.map((k,i)=>[k,total?weights[i]/total*100:0]))};
}

type CategorySeason = "drink" | "hot" | "light" | "stable";

export function categorySeason(category: string): CategorySeason {
  if (["奶茶饮品", "咖啡烘焙", "甜品小吃"].includes(category)) return "drink";
  if (["麻辣烫冒菜", "烧烤夜宵", "米粉面馆", "饺子馄饨"].includes(category)) return "hot";
  if (["轻食沙拉"].includes(category)) return "light";
  return "stable";
}

/** 品类季节系数（按自然月 1..12） */
const CATEGORY_FACTORS: Record<CategorySeason, number[]> = {
  //           1     2     3     4     5     6     7     8     9    10    11    12
  drink: [1.0, 0.95, 1.0, 1.05, 1.1, 1.15, 1.2, 1.2, 1.05, 0.95, 0.95, 1.0],
  hot: [1.1, 1.1, 1.0, 0.95, 0.9, 0.85, 0.8, 0.85, 0.95, 1.05, 1.1, 1.15],
  light: [0.95, 0.9, 1.0, 1.05, 1.1, 1.15, 1.2, 1.15, 1.0, 0.95, 0.9, 0.9],
  stable: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
};

export function categoryFactor(category: string, calendarMonth: number): number {
  const arr = CATEGORY_FACTORS[categorySeason(category)];
  return arr[Math.min(11, Math.max(0, calendarMonth - 1))];
}

/** 营业时段系数：1 段 0.8 / 2 段 1.0 / 3 段 1.1 / 未选 1.0 */
export function hoursFactor(businessHours: BusinessHour[]): number {
  const n = businessHours.length;
  if (n === 0) return 1;
  return [0, 0.8, 1.0, 1.1][Math.min(3, n)];
}

/** 淡旺季标注（自然月） */
export function seasonTags(calendarMonth: number, category: string, audience: AudienceMix): string[] {
  const tags: string[] = [];
  const m = calendarMonth;
  const season = categorySeason(category);

  if (m === 1 || m === 2) tags.push("春节/寒假");
  if (m === 3 || m === 9) tags.push("开学季");
  if (m === 7 || m === 8) tags.push("暑期");
  if (m === 10) tags.push("国庆长假");

  if (season === "drink" && (m >= 6 && m <= 8)) tags.push("饮品旺季");
  if (season === "hot" && (m === 1 || m === 2 || m === 11 || m === 12)) tags.push("热食旺季");
  if (season === "light" && (m >= 5 && m <= 8)) tags.push("轻食旺季");

  const students = audience.students;
  if (students >= 30) {
    if (m === 1 || m === 2 || m === 7 || m === 8) tags.push("大学生离校淡季");
    if (m === 3 || m === 9) tags.push("大学生返校旺季");
  }
  if (audience.workers >= 30 && (m === 1 || m === 2)) tags.push("白领返乡淡季");

  return [...new Set(tags)];
}
