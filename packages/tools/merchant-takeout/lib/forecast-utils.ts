/**
 * 年度预测工具（纯函数、无 node:crypto、客户端安全）。
 * 从 annual-forecast.ts 独立出来，确保报告看板可被客户端 import。
 */
import type { MerchantStore, AnnualForecastConfig, AnnualSalesForecast } from "./types";
import { capacityFlow } from './demand-flow';

/** 只记录预测依据，不含采用后写回的 sales/annualForecast 或更新时间。 */
export function forecastEvidenceKey(store: MerchantStore): string {
  const { name: _name, ...profile } = store.profile;
  const value = JSON.stringify([profile,store.locations.find(l=>l.selected),store.deliveryDemand,store.materials,store.products,store.baskets,store.activities,store.platformRules,store.staffing,store.costs,store.loss,store.tax]);
  let hash = 2166136261;
  for (let i=0;i<value.length;i++) hash = Math.imul(hash ^ value.charCodeAt(i),16777619);
  return `evidence-v6:${(hash>>>0).toString(16)}`;
}

export type ForecastScenario = "conservative" | "baseline" | "optimistic";

export function forecastConfigMatchesStore(store: MerchantStore, config: AnnualForecastConfig): boolean {
  const audience = store.profile.marketCapacity?.mode === 'capacity' ? capacityFlow(store).audience : store.profile.audience;
  const forecastAudience = config.audience;
  const hours = store.profile.businessHours ?? [];
  const forecastHours = config.businessHours ?? [];
  return config.openMonth === (store.profile.openMonth || "")
    && !!audience
    && audience.students === forecastAudience.students
    && audience.workers === forecastAudience.workers
    && audience.residents === forecastAudience.residents
    && audience.shoppers === forecastAudience.shoppers
    && audience.other === forecastAudience.other
    && audience.confirmed === forecastAudience.confirmed
    && hours.length === forecastHours.length
    && hours.every((hour) => forecastHours.includes(hour));
}

/** 年度预测是否已过期：关键输入（开业月/客群/营业时段）与预测时配置不一致 */
export function isForecastStale(store: MerchantStore): boolean {
  if (!store.sales || store.sales.length < 12) return true;
  const f = store.annualForecast;
  if (!f || !f.config) return true;
  return !forecastConfigMatchesStore(store, f.config) || f.evidenceKey !== forecastEvidenceKey(store);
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
    activities: store.sales.find((s) => s.monthIndex === m.monthIndex)?.activities ?? null,
    naturalOrdersReference: null,
  }));
  const a=store.profile.forecastAssumptions;
  if(a) for(const s of sales) {
    const cost=scenario==='conservative'?a.incrementalCostHigh:scenario==='optimistic'?a.incrementalCostLow:a.incrementalCostBase;
    s.promotionOrders=cost && s.promotionBudget>0 ? Math.floor(s.promotionBudget/cost):0;
    if(a.dailyCapacity) s.promotionOrders=Math.max(0,Math.min(s.promotionOrders,a.dailyCapacity*a.operatingDays-s.naturalOrders));
  }
  return { ...store, sales };
}
