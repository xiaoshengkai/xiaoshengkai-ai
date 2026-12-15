/**
 * 外卖开店模拟器 — 销量预测基础工具（纯函数）
 * 只保留确定性基础计算：竞店中位数 / 客单价 / 可信度 / 基础单量区间 / 预算上限。
 * 年度 12 个月预测逻辑见 annual-forecast.ts。
 */
import type { Competitor, MerchantStore } from "./types";
import { hasCompleteMenu } from "./materials";
import { comparableEvidence } from "./forecast-evidence";
import { marketCapacity } from './market-capacity';

/** 返回 monthlyOrders 中位数；空数组返回 0；忽略 monthlyOrders<=0 的项 */
export function competitorMedian(competitors: Competitor[]): number {
  const orders = competitors
    .map((c) => c.monthlyOrders)
    .filter((n) => n > 0)
    .sort((a, b) => a - b);
  if (orders.length === 0) return 0;
  const mid = Math.floor(orders.length / 2);
  if (orders.length % 2 === 1) return orders[mid];
  return (orders[mid - 1] + orders[mid]) / 2;
}

/** 返回 avgTicket 均值（忽略 0 值）；空返回 0 */
export function averageTicket(competitors: Competitor[]): number {
  const tickets = competitors.map((c) => c.avgTicket).filter((n) => n > 0);
  if (tickets.length === 0) return 0;
  return tickets.reduce((s, n) => s + n, 0) / tickets.length;
}

const POI_KEYS = ["residential", "office", "school", "mall", "restaurant"] as const;

export interface ConfidenceResult {
  score: number;
  confidence: "low" | "medium" | "high";
  suggestions: string[];
}

/** 确定性可信度评分：按数据完整度打分，不交给 AI 自报 */
export function computeConfidence(store: MerchantStore, hasSources: boolean): ConfidenceResult {
  if (store.profile.marketCapacity?.mode === 'capacity') {
    const market = marketCapacity(store);
    const knownShare = market.total > 0 ? market.rows.filter(r => r.known).reduce((n, r) => n + r.potential, 0) / market.total : 0;
    const score = Math.round(knownShare * 60 + (store.deliveryDemand?.poiSearch?.complete ? 20 : 0));
    return { score, confidence: score >= 70 ? 'medium' : 'low', suggestions: [
      `数值规模需求覆盖 ${(knownShare * 100).toFixed(0)}%，数值仍需核对来源；本分数不是预测准确率。`,
      '获取份额没有真实经营订单校准，不评为高可信。',
      ...(store.deliveryDemand?.poiSearch?.complete ? [] : ['周边搜索非全量，不对缺失人口外推。']),
    ] };
  }
  let score = 0;
  const suggestions: string[] = [];
  const loc = store.locations.find((l) => l.selected) ?? store.locations[0];

  const add = (points: number, ok: boolean, tip: string) => {
    if (ok) score += points;
    else suggestions.push(tip);
  };

  add(10, !!loc && Number.isFinite(loc.lng) && Number.isFinite(loc.lat), "选定一个有效经营地址");
  const ps = loc?.poiStats;
  add(15, !!ps && POI_KEYS.every((k) => Number.isFinite(ps[k])), "完成周边 POI 分类统计");
  const comps = comparableEvidence(store).included;
  add(25, comps.length >= 3, "至少录入 3 家竞店的月售");
  add(10, comps.length > 0 && comps.every((c) => c.avgTicket > 0 && c.rating > 0), "补全竞店客单价与评分");
  add(15, hasCompleteMenu(store) && store.baskets.length > 0, "补齐食材库、菜单配方与典型购物篮");
  add(10, store.platformRules.confirmed, "确认淘宝闪购规则");
  add(5, store.profile.promotionBudgetCap > 0, "设置月推广预算上限");
  add(5, hasSources, "获取可靠公开资料来源");

  const confidence: ConfidenceResult["confidence"] = score >= 70 ? "high" : score >= 40 ? "medium" : "low";
  return { score, confidence, suggestions };
}

/** 确定性基础单量区间（纯公式，禁止随机/Date.now） */
export function baseOrderRange(store: MerchantStore): {
  conservative: number;
  baseline: number;
  optimistic: number;
} {
  const { conservative, baseline, optimistic } = comparableEvidence(store);
  return { conservative, baseline, optimistic };
}

/** cap<=0 视为无上限，返回 max(0,budget)；否则返回 min(max(0,budget), cap) */
export function clampPromotionBudget(budget: number, cap: number): number {
  const b = Math.max(0, budget);
  if (cap <= 0) return b;
  return Math.min(b, cap);
}
