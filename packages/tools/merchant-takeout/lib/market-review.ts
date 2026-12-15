import type { MerchantStore } from './types';
import { marketCapacity } from './market-capacity';
import { categoryFactor, rampFactor } from './seasonality';
import { basketPriceAcceptance } from './market-menu';
import { forecastEvidenceKey } from './forecast-utils';

/** 实际订单必须匹配同平台、同品类，促销订单不冒充自然获取。只返回可预览校准值。 */
export function calibrateShare(store: MerchantStore, input: { calendarMonth: string; operatingMonth: number; orders: number; operatingDays: number; source: string }) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(input.calendarMonth) || !Number.isInteger(input.operatingMonth) || input.operatingMonth < 1 || input.operatingMonth > 12 || !Number.isFinite(input.orders) || input.orders < 0 || !Number.isFinite(input.operatingDays) || input.operatingDays <= 0 || !input.source.trim() || input.source.length > 500) throw new Error('请填写有效月份、经营月序、自然订单、营业天数与来源（最多500字）');
  const [year, month] = input.calendarMonth.split('-').map(Number);
  if (input.operatingDays > new Date(Date.UTC(year, month, 0)).getUTCDate()) throw new Error('营业天数超过当月自然天数');
  const demand = marketCapacity(store, month).total;
  const denominator = demand * rampFactor(input.operatingMonth) * categoryFactor(store.profile.category, month) * basketPriceAcceptance(store).factor * input.operatingDays / 30;
  if (!(denominator > 0)) throw new Error('当前区域需求不足，无法校准');
  const share = input.orders / denominator;
  if (share > 1) throw new Error('反推份额超过100%，请先检查人口漏计、订单口径与购买频次');
  return { ...input, source: input.source.trim(), evidenceKey: forecastEvidenceKey(store), share };
}

export function marketReview(store: MerchantStore) {
  const market = marketCapacity(store);
  const subjects = store.deliveryDemand?.subjects ?? [];
  const duplicateNames = subjects.filter((s, i) => subjects.findIndex(x => x.name.replace(/[\s（）()]/g, '') === s.name.replace(/[\s（）()]/g, '')) < i).map(s => s.name);
  return { id: store.id, name: store.profile.name, category: store.profile.category, total: market.total,
    ordersAtOnePercent: market.total * .01, share: store.profile.marketCapacity?.shareBase ?? null,
    known: market.rows.length - market.unknown, subjects: market.rows.length, duplicateNames,
    complete: store.deliveryDemand?.poiSearch?.complete ?? false };
}
