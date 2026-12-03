/**
 * 外卖开店模拟器 — 商家配送计价纯函数
 * 支持固定每单与按距离阶梯两种签约计价方式；距离不足一步向上取整。
 * 订单距离分布（0-1 / 1-2 / 2-2.5 / 2.5+ km）用于加权平均配送费。
 */
import type { DeliveryPricing, DeliveryDistanceMix, PlatformRules, PriceCharge } from "./types";

const r2 = (n: number) => Math.round(n * 100) / 100;

/** 单笔配送费：固定价 或 距离阶梯（不足一步向上取整，超最大半径封顶） */
export function computeDeliveryFee(pricing: DeliveryPricing | undefined, distanceKm: number): number {
  if (!pricing) return 0;
  if (pricing.mode === "fixed") return r2(pricing.feePerOrder);
  const d = Math.max(0, distanceKm);
  if (d <= pricing.baseDistanceKm) return r2(pricing.baseFee);
  const capped = Math.min(d, pricing.maxDistanceKm);
  const steps = Math.ceil((capped - pricing.baseDistanceKm) / pricing.extraStepKm - 1e-9);
  return r2(pricing.baseFee + steps * pricing.extraFeePerStep);
}

/** 归一化距离分布到 100（余数归给最大项）；全 0 返回 null */
export function normalizeDistanceMix(mix: Partial<DeliveryDistanceMix>): DeliveryDistanceMix | null {
  const keys = ["within1Km", "within2Km", "within2_5Km", "beyond2_5Km"] as const;
  const total = keys.reduce((s, k) => s + Math.max(0, mix[k] ?? 0), 0);
  if (total <= 0) return null;
  const scaled: Record<string, number> = {};
  let acc = 0;
  for (const k of keys) {
    scaled[k] = Math.floor((Math.max(0, mix[k] ?? 0) / total) * 100);
    acc += scaled[k];
  }
  const largest = [...keys].sort((a, b) => scaled[b] - scaled[a])[0];
  scaled[largest] += 100 - acc;
  return {
    within1Km: scaled.within1Km,
    within2Km: scaled.within2Km,
    within2_5Km: scaled.within2_5Km,
    beyond2_5Km: scaled.beyond2_5Km,
    confirmed: false,
  };
}

function beyondRep(pricing: DeliveryPricing): number {
  if (pricing.mode === "fixed") return 2.75;
  return (pricing.baseDistanceKm + pricing.maxDistanceKm) / 2;
}

/** 各距离档代表距离 */
const REP_DISTANCE: Record<"within1Km" | "within2Km" | "within2_5Km", number> = {
  within1Km: 0.5,
  within2Km: 1.5,
  within2_5Km: 2.25,
};

/** 按订单距离分布加权平均单笔配送费 */
export function computeAverageDeliveryFee(pricing: DeliveryPricing | undefined, mix: DeliveryDistanceMix | undefined): number {
  if (!pricing) return 0;
  if (!mix) return computeDeliveryFee(pricing, pricing.mode === "distance" ? pricing.maxDistanceKm : 2.5);
  const total = mix.within1Km + mix.within2Km + mix.within2_5Km + mix.beyond2_5Km;
  if (total <= 0) return computeDeliveryFee(pricing, 2.5);

  let sum = 0;
  sum += (mix.within1Km / total) * computeDeliveryFee(pricing, REP_DISTANCE.within1Km);
  sum += (mix.within2Km / total) * computeDeliveryFee(pricing, REP_DISTANCE.within2Km);
  sum += (mix.within2_5Km / total) * computeDeliveryFee(pricing, REP_DISTANCE.within2_5Km);
  sum += (mix.beyond2_5Km / total) * computeDeliveryFee(pricing, beyondRep(pricing));
  return r2(sum);
}

/** 平均商家配送费：优先按计价方式 + 距离分布；缺省回退旧字段 merchantDeliveryFee */
export function averageMerchantDeliveryFee(rules: PlatformRules): number {
  if (rules.deliveryPricing) {
    return computeAverageDeliveryFee(rules.deliveryPricing, rules.deliveryDistanceMix);
  }
  return r2(rules.merchantDeliveryFee ?? 0);
}

/** 配送价格收费：金额低于免费门槛为 0；否则逐档每满 perAmount 加价 fee（活动前原价口径） */
export function computePriceCharge(pc: PriceCharge | undefined, amount: number): number {
  if (!pc || amount <= pc.freeBelow) return 0;
  let fee = 0;
  let floor = pc.freeBelow;
  for (const tier of pc.tiers) {
    if (amount <= floor) break;
    const ceiling = tier.upTo === null ? Infinity : tier.upTo;
    const charged = Math.min(amount, ceiling);
    const steps = Math.floor((charged - floor) / tier.perAmount);
    fee += steps * tier.fee;
    if (amount <= ceiling) break;
    floor = ceiling;
  }
  return r2(fee);
}

/** 商家配送服务费（单笔）= 起步价(距离) + 距离加价 + 价格收费 + 时段收费 */
export function merchantDeliveryServiceFee(rules: PlatformRules, orderAmount: number): number {
  const distance = averageMerchantDeliveryFee(rules);
  const price = computePriceCharge(rules.priceCharge, orderAmount);
  const night = r2(0.5 * (rules.nightOrderShare ?? 0));
  return r2(distance + price + night);
}
