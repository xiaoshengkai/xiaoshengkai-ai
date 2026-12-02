/**
 * 年度预测工具（纯函数、无 node:crypto、客户端安全）。
 * 从 annual-forecast.ts 独立出来，确保报告看板可被客户端 import。
 */
import type { MerchantStore, AnnualSalesForecast } from "./types";

export type ForecastScenario = "conservative" | "baseline" | "optimistic";

/** 年度预测是否已过期：关键输入（开业月/客群/营业时段）与预测时配置不一致 */
export function isForecastStale(store: MerchantStore): boolean {
  if (!store.sales || store.sales.length < 12) return true;
  const f = store.annualForecast;
  if (!f || !f.config) return true;
  const cfg = f.config;
  if (cfg.openMonth !== (store.profile.openMonth || "")) return true;
  const a = store.profile.audience;
  const fa = cfg.audience;
  if (!a || !fa) return true;
  if (a.students !== fa.students || a.workers !== fa.workers || a.residents !== fa.residents || a.shoppers !== fa.shoppers || a.other !== fa.other) return true;
  const bh = store.profile.businessHours ?? [];
  const fbh = cfg.businessHours ?? [];
  if (bh.length !== fbh.length || !bh.every((h) => fbh.includes(h))) return true;
  return false;
}

/** 构建指定情景的虚拟店铺：sales[].naturalOrders 使用对应情景值 */
export function buildScenarioStore(store: MerchantStore, scenario: ForecastScenario): MerchantStore {
  const f = store.annualForecast;
  if (!f) return store;
  const sales = f.months.map((m) => ({
    monthIndex: m.monthIndex,
    calendarMonth: m.calendarMonth,
    naturalOrders: m[scenario],
    promotionBudget: m.promotionBudget,
    promotionOrders: m.promotionBudget > 0 ? m.promotionOrders : 0,
    activities: store.sales.find((s) => s.monthIndex === m.monthIndex)?.activities,
  }));
  return { ...store, sales };
}