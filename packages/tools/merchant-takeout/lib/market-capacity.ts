import type { MerchantStore } from './types';
import { audiencePotential } from './audience-potential';
import { comparableEvidence } from './forecast-evidence';
import { audienceFactor } from './seasonality';
import { forecastEvidenceKey } from './forecast-utils';

export function adoptCapacityShares(store: MerchantStore, evidenceKey: string, shares: { low: number; base: number; high: number }): MerchantStore {
  if (store.profile.marketCapacity?.mode !== 'capacity' || forecastEvidenceKey(store) !== evidenceKey) return store;
  if (![shares.low, shares.base, shares.high].every(n => Number.isFinite(n) && n >= 0 && n <= 1) || shares.low > shares.base || shares.base > shares.high) return store;
  return { ...store, profile: { ...store.profile, marketCapacity: { ...store.profile.marketCapacity, shareLow: shares.low, shareBase: shares.base, shareHigh: shares.high, confirmed: true, reviewedKey: capacityReviewKey(store) } } };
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
  const campuses = potential?.rows.filter(r => r.kind === 'students').map(r => ({
    name: r.name, distance: r.distance, destinationId: r.destination.id,
    status: r.destination.routeStatus !== 'ready' ? '待核对骑行路线' : r.distance > (location?.deliveryRadius ?? 0) ? '超出配送范围' : '已纳入',
    entrance: demand?.subjects.some(s => s.pickupDestinationId === r.destination.id) ? '已核对取餐入口' : /校门|大门|入口|门岗|南门|北门|东门|西门/.test(r.destination.name) ? '校门候选（需核对可取餐）' : '校区POI（取餐入口待核对）',
  })) ?? [];
  const multiplier = (low: boolean) => rows.reduce((n, r) => n + r.potential * (month ? audienceFactor(r.kind, month) : 1) * (r.known ? 1 : low ? .5 : 2) * (low ? .75 : 1.25), 0);
  return { rows, total, unknown, campuses, baseline: total * (share?.shareBase ?? 0),
    conservative: total * (share?.shareLow ?? 0), optimistic: total * (share?.shareHigh ?? 0),
    stressLow: multiplier(true) * (share?.shareLow ?? 0), stressHigh: multiplier(false) * (share?.shareHigh ?? 0),
    warnings: [...(potential?.warnings ?? []), ...(unknown ? [`${unknown} 个主体使用默认/相对规模，容量结果是假设驱动，须核对校区及小区重复人口。`] : []),
      '容量推演采用目标客群口径；商圈/其他和非目标年龄客群不自动外推。',
      '本店获取份额、品类购买频次均为情景假设，不是实测转化率或统计置信区间。'] };
}

export function forecastBlockers(store: MerchantStore): string[] {
  if (store.profile.marketCapacity?.mode !== 'capacity') return ['新预测统一使用市场容量，请点击“开始市场容量估算”，核对需求并估算本店份额。旧销量保留。'];
  const config = store.profile.marketCapacity;
  const missing: string[] = [];
  if ([config.shareLow, config.shareBase, config.shareHigh].some(n => n === null) || (config.shareLow !== null && config.shareBase !== null && config.shareHigh !== null && !(config.shareLow <= config.shareBase && config.shareBase <= config.shareHigh))) missing.push('请填写递增的三档本店获取份额（不是相对竞店销量的比例）。');
  if (!config.confirmed || config.reviewedKey !== capacityReviewKey(store)) missing.push('请确认主体独立性、规模假设与本店获取份额；主体或参数变更后需重新确认。');
  if (!(marketCapacity(store).total > 0)) missing.push('配送范围内没有正需求的有效人口主体，请先完成选址、主体资料和购买频次。');
  return missing;
}
