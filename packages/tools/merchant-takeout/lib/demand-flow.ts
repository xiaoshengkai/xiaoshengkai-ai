import type { AudienceMix, MerchantStore } from './types';
import { audiencePotential } from './audience-potential';
import { audienceFactor, monthlyAudienceMix } from './seasonality';
import { allocateAudienceDestinations, currentDeliveryDemand, type DestinationAllocation } from './delivery-demand';

export function forecastFlow(store: MerchantStore, monthIndex?: number): { audience: AudienceMix; allocations: DestinationAllocation[] } | undefined {
  const f = store.annualForecast;
  const m = f?.months.find(m => m.monthIndex === monthIndex);
  if (m?.demandFlow) return m.demandFlow;
  if (!m?.demandWeights || !f?.demandSnapshot) return undefined;
  const audience = m.demandWeights.audience;
  return { audience, allocations: f.demandSnapshot.map((a, i) => {
    const share = m.demandWeights!.shares[i];
    return { ...a, destination: { ...a.destination, amapId: null, address: '', lng: 0, lat: 0, enabled: true, sizeMode: 'default', exactSize: null, sizeClass: null, childPois: null,
      routeStatus: null, routeDistanceKm: null, routeDurationMin: null, routeFetchedAt: null, routeErrorKind: null, routeError: null, routePath: null, routeDistanceSource: null },
      totalOrderShare: share, withinGroupShare: audience[a.destination.kind] > 0 ? share / (audience[a.destination.kind] / 100) : 0 };
  }) };
}

/** 容量模式唯一分配来源；指定经营月时优先读取已采用快照。 */
export function capacityFlow(store: MerchantStore, month?: number, monthIndex?: number): { audience: AudienceMix; allocations: DestinationAllocation[] } {
  const snapshot = forecastFlow(store, monthIndex);
  if (snapshot) return snapshot;
  const location = store.locations.find(l => l.selected);
  const demand = currentDeliveryDemand(store);
  const rows = location && demand ? audiencePotential(location, demand, store.profile.audiencePotential).rows.filter(r => r.distance <= location.deliveryRadius) : [];
  const weights = rows.map(r => r.potential * (month ? audienceFactor(r.kind, month) : 1));
  const total = weights.reduce((n, w) => n + w, 0);
  const audience: AudienceMix = { students: 0, residents: 0, workers: 0, shoppers: 0, other: 0, confirmed: total > 0 };
  const totals = new Map<string, number>();
  rows.forEach((r, i) => totals.set(r.kind, (totals.get(r.kind) ?? 0) + weights[i]));
  for (const [kind, value] of totals) audience[kind as keyof Omit<AudienceMix, 'confirmed'>] = total > 0 ? value / total * 100 : 0;
  const allocations = rows.flatMap((r, i) => {
    if (weights[i] <= 0 || total <= 0) return [];
    const subject = {
      id: r.id, name: r.name, kind: r.kind, destinationIds: [r.destination.id], representativeDestinationId: r.destination.id,
      scale: { mode: r.known ? 'exact' as const : 'default' as const, value: r.known ? r.units : null,
        unit: r.kind === 'residents' ? 'households' as const : 'people' as const, sizeClass: null, basis: r.known ? 'estimated' as const : 'default' as const },
    };
    return [{ subject, destination: r.destination, distanceKm: r.distance, withinGroupShare: weights[i] / totals.get(r.kind)!, totalOrderShare: weights[i] / total }];
  });
  return { audience, allocations };
}

/** 历史预测保留旧口径；新容量预测与当前容量预览使用主体需求。 */
export function demandFlow(store: MerchantStore, month?: number, monthIndex?: number) {
  const snapshot = forecastFlow(store, monthIndex);
  if (snapshot) return snapshot;
  if (store.profile.marketCapacity?.mode === 'capacity' && (monthIndex === undefined || !store.annualForecast)) return capacityFlow(store, month);
  const base = store.annualForecast?.config.audience ?? store.profile.audience;
  const audience = month ? monthlyAudienceMix(base, month) : base;
  const location = store.locations.find(l => l.selected);
  const demand = currentDeliveryDemand(store);
  return { audience, allocations: location && demand ? allocateAudienceDestinations(audience, demand.destinations, location, demand.subjects) : [] };
}

export function operatingDays(store: MerchantStore, calendarMonth?: string): number {
  const configured = store.profile.forecastAssumptions?.operatingDays ?? 30;
  const [year, month] = (calendarMonth ?? '').split('-').map(Number);
  return Math.min(configured, year && month ? new Date(Date.UTC(year, month, 0)).getUTCDate() : 30);
}
