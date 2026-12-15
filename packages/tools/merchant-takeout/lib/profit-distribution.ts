/**
 * 外卖开店模拟器 — 订单组合利润分布引擎（确定性纯函数）
 * ============================================================================
 * 枚举 月 × 客群 × 目的地 × 购物篮 × 时段 的所有有效组合，
 * 每个组合独立计算配送费、贡献利润、分摊负担和单笔最终净利润。
 * 按订单权重排序输出 P10/P50/P90 + 加权平均，以及全年保守/基准/乐观情景。
 * 不做随机 Monte Carlo；全部确定性可测试。
 */
import type {
  MerchantStore,
  StoreBasket,
  AudienceBucket,
  DemandDestination,
  TimeChargeBand,
} from "./types";
import { calculateBasket, buildPhases, calculateSimulation } from "./calculate";
import { allocateAudienceDestinations, currentDeliveryDemand, effectiveDistanceKm } from "./delivery-demand";
import { demandFlow, forecastFlow } from './demand-flow';

const r2 = (n: number) => Math.round(n * 100) / 100;

export interface DistributionStats {
  p10: number;
  p50: number;
  p90: number;
  weightedAvg: number;
}

export interface AnnualScenarios {
  conservative: number;
  baseline: number;
  optimistic: number;
}

export interface ProfitDistribution {
  deliveryFee: DistributionStats;
  contribution: DistributionStats;
  finalNet: DistributionStats;
  annualScenarios: AnnualScenarios;
  totalCombos: number;
  totalWeight: number;
}

interface ComboRow {
  weight: number;
  deliveryFee: number;
  contribution: number;
  finalNet: number;
  month: number;
}

/** 加权分位数：按权重排序后取累积占比 q 的值 */
function weightedQuantile(rows: ComboRow[], field: keyof ComboRow, q: number): number {
  if (rows.length === 0) return 0;
  const sorted = [...rows].sort((a, b) => a[field] - b[field]);
  const totalWeight = sorted.reduce((s, r) => s + r.weight, 0);
  if (totalWeight <= 0) return sorted[0][field] as number;

  let cumulative = 0;
  for (const row of sorted) {
    cumulative += row.weight / totalWeight;
    if (cumulative >= q) return row[field] as number;
  }
  return sorted[sorted.length - 1][field] as number;
}

function weightedAverage(rows: ComboRow[], field: keyof ComboRow): number {
  if (rows.length === 0) return 0;
  const totalWeight = rows.reduce((s, r) => s + r.weight, 0);
  if (totalWeight <= 0) return 0;
  return r2(rows.reduce((s, r) => s + (r[field] as number) * r.weight, 0) / totalWeight);
}

function statsOf(rows: ComboRow[], field: "deliveryFee" | "contribution" | "finalNet"): DistributionStats {
  return {
    p10: r2(weightedQuantile(rows, field, 0.1)),
    p50: r2(weightedQuantile(rows, field, 0.5)),
    p90: r2(weightedQuantile(rows, field, 0.9)),
    weightedAvg: weightedAverage(rows, field),
  };
}

/**
 * 获取某客群的购物篮偏好（未确认时回退全店占比）。
 * 偏好格式：{ basketId: percent }，百分比合计应 100。
 */
function getBasketPrefs(
  store: MerchantStore,
  audience: AudienceBucket,
): Record<string, number> {
  const demand = currentDeliveryDemand(store);
  const prefs = demand?.basketPreferences;
  const confirmed = demand?.preferencesConfirmed;
  if (confirmed && prefs && prefs[audience]) {
    return prefs[audience];
  }
  // 回退：全店购物篮占比
  const fallback: Record<string, number> = {};
  const total = store.baskets.reduce((s, b) => s + (b.orderShare || 0), 0);
  if (total > 0) {
    for (const b of store.baskets) {
      fallback[b.id] = (b.orderShare || 0) / total;
    }
  } else if (store.baskets.length > 0) {
    for (const b of store.baskets) fallback[b.id] = 1 / store.baskets.length;
  }
  return fallback;
}

/**
 * 时段档归一化：三档 orderShare + 普通时段（剩余）合计 1。
 */
function timeBands(rules: MerchantStore["platformRules"]): Array<{ fee: number; share: number }> {
  const bands: Array<{ fee: number; share: number }> = [];
  const tc = rules.timeChargeBands ?? [];
  let chargeShare = 0;
  for (const b of tc) {
    const share = Math.min(1, Math.max(0, b.orderShare));
    chargeShare += share;
    if (share > 0) bands.push({ fee: b.fee, share });
  }
  const normalShare = Math.max(0, 1 - chargeShare);
  if (normalShare > 0) bands.push({ fee: 0, share: normalShare });
  return bands;
}

/**
 * 计算全年订单级利润分布。
 * 前置条件：选址已确认、客群已确认、购物篮已配置、平台规则已确认、销量 12 个月已配置。
 * 不可算时返回 null。
 */
export function calculateProfitDistribution(store: MerchantStore): ProfitDistribution | null {
  const frozen = store.annualForecast?.months.every(m => !!forecastFlow(store, m.monthIndex));
  if (!frozen && store.deliveryDemand?.modelVersion === 2 && !store.deliveryDemand.distanceMix.confirmed) return null;
  const location = store.locations.find((l) => l.selected);
  if (!location) return null;
  const audience = frozen ? forecastFlow(store, 1)!.audience : demandFlow(store).audience;
  if (!audience || !audience.confirmed) return null;
  if (store.baskets.length === 0) return null;

  const phases = buildPhases(store);
  const sim = calculateSimulation(store, phases);
  if (sim.months.length === 0) return null;

  const demand = currentDeliveryDemand(store);
  const destinations = demand?.destinations ?? [];
  const center = { lng: location.lng, lat: location.lat };
  let allocations = allocateAudienceDestinations(audience, destinations, center, demand?.subjects);

  // 时段档
  const bands = timeBands(store.platformRules);

  // 客群列表（有目的地的 + other 回退）
  const audienceKeys: AudienceBucket[] = ["students", "workers", "residents", "shoppers"];
  let otherShare = Math.max(0, audience.other ?? 0) / 100;

  // 无目的地的客群回退距离（按基础档 2.5km）
  const fallbackKm = 2.5;

  const rows: ComboRow[] = [];
  let totalWeight = 0;

  for (let monthIdx = 0; monthIdx < sim.months.length; monthIdx++) {
    const sale=store.sales.find(s=>s.monthIndex===phases[monthIdx].monthIndex);
    const month=sale?.calendarMonth?Number(sale.calendarMonth.split('-')[1]):null;
    const flow = demandFlow(store, month ?? undefined, phases[monthIdx].monthIndex);
    const mix = flow.audience;
    allocations = flow.allocations;
    otherShare=Math.max(0,mix.other)/100;
    const monthResult = sim.months[monthIdx].result;
    const monthOrders = monthResult.totalOrders;
    if (monthOrders <= 0) continue;
    const annualOrders = sim.months.reduce((s, m) => s + m.result.totalOrders, 0);
    if (annualOrders <= 0) continue;
    const monthWeight = monthOrders / annualOrders;

    // 当月单均负担（人工+固定+推广+损失+税费）
    const monthlyBurden =
      monthResult.laborCost +
      monthResult.fixedCost +
      monthResult.promotionCost +
      monthResult.orderLossCost +
      monthResult.tax;
    const perOrderBurden = monthlyBurden / monthOrders;

    // 四类已定位客群 × 目的地
    for (const alloc of allocations) {
      const bucket = alloc.destination.kind as AudienceBucket;
      const basketPrefs = getBasketPrefs(store, bucket);
      const basketEntries = Object.entries(basketPrefs).filter(([id, share]) => share > 0 && store.baskets.some((b) => b.id === id));

      for (const [basketId, basketShare] of basketEntries) {
        const basket = store.baskets.find((b) => b.id === basketId);
        if (!basket) continue;

        for (const band of bands) {
          const comboWeight =
            monthWeight *
            alloc.totalOrderShare *
            basketShare *
            band.share;

          if (comboWeight <= 0) continue;

          const routeKm = alloc.destination.routeDistanceKm;
          const effectiveKm = alloc.distanceKm ?? effectiveDistanceKm(center, alloc.destination);
          const scenario = {
            routeDistanceKm: Number.isFinite(effectiveKm) && effectiveKm > 0 ? effectiveKm : fallbackKm,
            timeChargeFee: band.fee,
          };

          try {
            const r = calculateBasket(basket, store.products, store.materials, store, phases[monthIdx].activities, scenario);
            rows.push({
              weight: comboWeight,
              deliveryFee: r.merchantDeliveryCost,
              contribution: r.contribution,
              finalNet: r.contribution - perOrderBurden,
              month: monthIdx + 1,
            });
            totalWeight += comboWeight;
          } catch {
            // 配方不完整的购物篮跳过
          }
        }
      }
    }

    // "other" 客群（无目的地 → 用基础档距离）
    if (otherShare > 0) {
      const basketPrefs = getBasketPrefs(store, "other");
      const basketEntries = Object.entries(basketPrefs).filter(([id, share]) => share > 0 && store.baskets.some((b) => b.id === id));

      for (const [basketId, basketShare] of basketEntries) {
        const basket = store.baskets.find((b) => b.id === basketId);
        if (!basket) continue;

        for (const band of bands) {
          const comboWeight = monthWeight * otherShare * basketShare * band.share;
          if (comboWeight <= 0) continue;

          const scenario = {
            routeDistanceKm: fallbackKm,
            timeChargeFee: band.fee,
          };

          try {
            const r = calculateBasket(basket, store.products, store.materials, store, phases[monthIdx].activities, scenario);
            rows.push({
              weight: comboWeight,
              deliveryFee: r.merchantDeliveryCost,
              contribution: r.contribution,
              finalNet: r.contribution - perOrderBurden,
              month: monthIdx + 1,
            });
            totalWeight += comboWeight;
          } catch {
            // skip
          }
        }
      }
    }

    // 无目的地的四类客群（目的地全部禁用或未分析时）
    for (const bucket of audienceKeys) {
      const audienceShare = Math.max(0, audience[bucket] ?? 0) / 100;
      if (audienceShare <= 0) continue;
      const hasAlloc = allocations.some((a) => a.destination.kind === (bucket as string));
      if (hasAlloc) continue;

      const basketPrefs = getBasketPrefs(store, bucket);
      const basketEntries = Object.entries(basketPrefs).filter(([id, share]) => share > 0 && store.baskets.some((b) => b.id === id));

      for (const [basketId, basketShare] of basketEntries) {
        const basket = store.baskets.find((b) => b.id === basketId);
        if (!basket) continue;

        for (const band of bands) {
          const comboWeight = monthWeight * audienceShare * basketShare * band.share;
          if (comboWeight <= 0) continue;

          const scenario = {
            routeDistanceKm: fallbackKm,
            timeChargeFee: band.fee,
          };

          try {
            const r = calculateBasket(basket, store.products, store.materials, store, phases[monthIdx].activities, scenario);
            rows.push({
              weight: comboWeight,
              deliveryFee: r.merchantDeliveryCost,
              contribution: r.contribution,
              finalNet: r.contribution - perOrderBurden,
              month: monthIdx + 1,
            });
            totalWeight += comboWeight;
          } catch {
            // skip
          }
        }
      }
    }
  }

  if (rows.length === 0 || totalWeight <= 0) return null;

  // 年度情景：按每月订单量 × 该月 P10/平均/P90
  let conservative = 0;
  let baseline = 0;
  let optimistic = 0;
  for (let m = 1; m <= sim.months.length; m++) {
    const monthRows = rows.filter((r) => r.month === m);
    if (monthRows.length === 0) continue;
    const monthOrders = sim.months[m - 1].result.totalOrders;
    conservative += monthOrders * weightedQuantile(monthRows, "finalNet", 0.1);
    baseline += monthOrders * weightedAverage(monthRows, "finalNet");
    optimistic += monthOrders * weightedQuantile(monthRows, "finalNet", 0.9);
  }

  return {
    deliveryFee: statsOf(rows, "deliveryFee"),
    contribution: statsOf(rows, "contribution"),
    finalNet: statsOf(rows, "finalNet"),
    annualScenarios: {
      conservative: r2(conservative),
      baseline: r2(baseline),
      optimistic: r2(optimistic),
    },
    totalCombos: rows.length,
    totalWeight: r2(totalWeight),
  };
}
