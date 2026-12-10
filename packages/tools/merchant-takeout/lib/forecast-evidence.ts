import type { MerchantStore, Competitor } from "./types";
import type { ForecastAssumptions } from "./types";

export const DEFAULT_FORECAST_ASSUMPTIONS: ForecastAssumptions = {
  captureLow: .3, captureBase: .5, captureHigh: .8,
  promotionBudget: 0, incrementalCostLow: null, incrementalCostBase: null, incrementalCostHigh: null,
  dailyCapacity: null, operatingDays: 30,
};

/** 同名同平台仅计一次。截图单位不明/件数不能作为订单锚点；下限独立展示。 */
export function comparableEvidence(store: MerchantStore) {
  const location = store.locations.find(l => l.selected);
  const seen = new Set<string>();
  const included: Competitor[] = [];
  const excluded: string[] = [];
  for (const c of location?.competitorList ?? []) {
    const key = `${c.sample?.platform ?? ''}:${c.name.trim().toLowerCase()}`;
    const sameCategory = store.profile.category.trim() && c.category.trim() && (c.category.includes(store.profile.category) || store.profile.category.includes(c.category));
    const observed = c.sample?.confirmed;
    const reason = seen.has(key) ? '同名同平台重复样本' : !sameCategory ? '品类不匹配或未填写' : !(c.monthlyOrders > 0) ? '月售未知'
      : observed && (observed.orderUnit !== 'orders' || observed.orderKind !== 'exact') ? '月售为下限、商品件数或口径未知'
      : observed?.distance === null ? '距离未知，需核对是否可比'
      : c.distance > (location?.deliveryRadius ?? 0) ? '超出配送范围' : '';
    if (reason) { excluded.push(`${c.name || '未命名'}：${reason}`); continue; }
    seen.add(key); included.push(c);
  }
  const values = included.map(c=>c.monthlyOrders).sort((a,b)=>a-b);
  const quantile = (q: number) => values.length ? values[Math.round((values.length-1)*q)] : 0;
  return { included, excluded, conservative: quantile(.25), baseline: quantile(.5), optimistic: quantile(.75),
    basis: included.map(c=>`${c.name}：${c.monthlyOrders} 单/月，${c.distance}km，${c.sample ? `${c.sample.platform} ${c.sample.sampledAt}` : '手工录入，采样日期未提供'}`),
    warnings: [ ...(included.length < 3 ? ['可比竞店少于3家，样本不足；区间不是统计置信区间'] : []),
      '竞店展示月售可能含推广与老客，不代表本店自然单；默认不额外叠加推广订单',
      '竞店经营阶段与采样季节可能不同；新店爬坡、价格与季节系数均为待验证情景假设' ] };
}
