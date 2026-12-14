import type { MerchantStore } from './types';
import { audiencePotential } from './audience-potential';
import { comparableEvidence } from './forecast-evidence';
import { audienceFactor } from './seasonality';
import { forecastEvidenceKey } from './forecast-utils';

export function adoptCapacityShares(store: MerchantStore, evidenceKey: string, shares: { low: number; base: number; high: number }): MerchantStore {
  if (store.profile.marketCapacity?.mode !== 'capacity' || forecastEvidenceKey(store) !== evidenceKey) return store;
  if (![shares.low, shares.base, shares.high].every(n => Number.isFinite(n) && n >= 0 && n <= 1) || shares.low > shares.base || shares.base > shares.high) return store;
  return { ...store, profile: { ...store.profile, marketCapacity: { ...store.profile.marketCapacity, shareLow: shares.low, shareBase: shares.base, shareHigh: shares.high, confirmed: false, reviewedKey: undefined } } };
}

export function capacityReviewKey(store: MerchantStore): string {
  const value = JSON.stringify([store.locations.find(l => l.selected), store.deliveryDemand, store.profile.audiencePotential, store.profile.businessHours, store.profile.category]);
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) hash = Math.imul(hash ^ value.charCodeAt(i), 16777619);
  return `capacity-v1:${(hash >>> 0).toString(16)}`;
}

export function marketCapacity(store: MerchantStore, month?: number) {
  const location = store.locations.find(l => l.selected);
  const demand = store.deliveryDemand;
  const potential = location && demand?.locationId === location.id
    ? audiencePotential(location, demand, store.profile.audiencePotential) : null;
  // 容量只使用配送范围内的主体；现有potential已扣距离与可服务比例。
  const rows = potential?.rows.filter(r => r.distance <= (location?.deliveryRadius ?? 0)) ?? [];
  const total = rows.reduce((n, r) => n + r.potential * (month ? audienceFactor(r.kind, month) : 1), 0);
  const share = store.profile.marketCapacity;
  const unknown = rows.filter(r => !r.known).length;
  const multiplier = (low: boolean) => rows.reduce((n, r) => n + r.potential * (month ? audienceFactor(r.kind, month) : 1) * (r.known ? 1 : low ? .5 : 2) * (low ? .75 : 1.25), 0);
  return { rows, total, unknown, baseline: total * (share?.shareBase ?? 0),
    conservative: multiplier(true) * (share?.shareLow ?? 0), optimistic: multiplier(false) * (share?.shareHigh ?? 0),
    warnings: [...(potential?.warnings ?? []), ...(unknown ? [`${unknown} 个主体使用默认/相对规模，容量结果是假设驱动，须核对校区及小区重复人口。`] : []),
      '容量推演采用目标客群口径；商圈/其他和非目标年龄客群不自动外推。',
      '本店获取份额、品类购买频次均为情景假设，不是实测转化率或统计置信区间。'] };
}

export function forecastBlockers(store: MerchantStore): string[] {
  if (store.profile.marketCapacity?.mode !== 'capacity') return comparableEvidence(store).included.length ? [] : ['尚无可比竞店样本，请先录入并核对。'];
  const config = store.profile.marketCapacity;
  const missing: string[] = [];
  if ([config.shareLow, config.shareBase, config.shareHigh].some(n => n === null) || (config.shareLow !== null && config.shareBase !== null && config.shareHigh !== null && !(config.shareLow <= config.shareBase && config.shareBase <= config.shareHigh))) missing.push('请填写递增的三档本店获取份额（不是相对竞店销量的比例）。');
  if (!config.confirmed || config.reviewedKey !== capacityReviewKey(store)) missing.push('请确认主体独立性、规模假设与本店获取份额；主体或参数变更后需重新确认。');
  if (!marketCapacity(store).rows.length) missing.push('配送范围内没有有效人口主体，请先完成选址和主体资料。');
  return missing;
}
