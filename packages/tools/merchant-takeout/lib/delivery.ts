/**
 * 外卖开店模拟器 — 商家配送计价纯函数（v4）
 * 支持：固定每单 / 多段距离阶梯（v3 单段已迁移）+ 三档时段收费 + 配送费封顶比例。
 * 距离不足一步向上取整；配送费封顶分母 = 商品原价 + 包装费 - 商家活动支出。
 */
import type { DeliveryPricing, DeliveryDistanceMix, PlatformRules, PriceCharge, TimeChargeBand } from "./types";

const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * v4 多段距离阶梯：0~baseDistanceKm 收起步价；超过后按 tiers 逐段加价。
 * 绍兴合同示例：0-2.5km ¥2.80，2.5-4km 每0.5km +¥0.35，4km+ 每0.5km +¥0.50。
 * 4km 处 = 2.80 + 3×0.35 = ¥3.85；4.5km = 3.85 + 1×0.50 = ¥4.35。
 */
export function computeDeliveryFee(pricing: DeliveryPricing | undefined, distanceKm: number): number {
  if (!pricing) return 0;
  if (pricing.mode === "fixed") return r2(pricing.feePerOrder);
  const d = Math.max(0, distanceKm);
  if (d <= pricing.baseDistanceKm) return r2(pricing.baseFee);
  const capped = Math.min(d, pricing.maxDistanceKm);

  // v4 多段
  let fee = pricing.baseFee;
  let prevBoundary = pricing.baseDistanceKm;
  for (const tier of pricing.tiers) {
    const from = Math.max(tier.fromKm, prevBoundary);
    const to = tier.toKm === null ? Infinity : tier.toKm;
    if (capped <= from) break;
    const charged = Math.min(capped, to);
    if (charged > from) {
      const steps = Math.ceil((charged - from) / tier.stepKm - 1e-9);
      fee += steps * tier.feePerStep;
    }
    prevBoundary = to;
    if (capped <= to) break;
  }
  return r2(fee);
}

/** 归一化距离分布到 100（余数归给最大项）；全 0 返回 null */
export function normalizeDistanceMix(mix: Partial<DeliveryDistanceMix>): DeliveryDistanceMix | null {
  const keys = ["within1Km", "within2Km", "within2_5Km", "from2_5To4Km", "beyond4Km"] as const;
  const total = keys.reduce((s, k) => s + Math.max(0, (mix as Record<string, number>)[k] ?? 0), 0);
  if (total <= 0) return null;
  const scaled: Record<string, number> = {};
  let acc = 0;
  for (const k of keys) {
    scaled[k] = Math.floor((Math.max(0, (mix as Record<string, number>)[k] ?? 0) / total) * 100);
    acc += scaled[k];
  }
  const largest = [...keys].sort((a, b) => scaled[b] - scaled[a])[0];
  scaled[largest] += 100 - acc;
  return {
    within1Km: scaled.within1Km,
    within2Km: scaled.within2Km,
    within2_5Km: scaled.within2_5Km,
    from2_5To4Km: scaled.from2_5To4Km,
    beyond4Km: scaled.beyond4Km,
    confirmed: false,
  };
}

function beyondRep(pricing: DeliveryPricing): number {
  if (pricing.mode === "fixed") return 3;
  return (pricing.baseDistanceKm + pricing.maxDistanceKm) / 2;
}

/** 各距离档代表距离 */
const REP_DISTANCE: Record<"within1Km" | "within2Km" | "within2_5Km" | "from2_5To4Km", number> = {
  within1Km: 0.5,
  within2Km: 1.5,
  within2_5Km: 2.25,
  from2_5To4Km: 3.25,
};

/** 按订单距离分布加权平均单笔配送费（不含时段费和价格收费） */
export function computeAverageDeliveryFee(
  pricing: DeliveryPricing | undefined,
  mix: DeliveryDistanceMix | undefined,
): number {
  if (!pricing) return 0;
  // 距离分布缺失时按基础档（baseDistanceKm）估算，不再按最大半径（避免误按最远 8km → ¥7.85/单）
  if (!mix) return computeDeliveryFee(pricing, pricing.mode === "distance" ? pricing.baseDistanceKm : 2.5);
  const total = mix.within1Km + mix.within2Km + mix.within2_5Km + mix.from2_5To4Km + mix.beyond4Km;
  if (total <= 0) return computeDeliveryFee(pricing, pricing.mode === "distance" ? pricing.baseDistanceKm : 2.5);

  let sum = 0;
  sum += (mix.within1Km / total) * computeDeliveryFee(pricing, REP_DISTANCE.within1Km);
  sum += (mix.within2Km / total) * computeDeliveryFee(pricing, REP_DISTANCE.within2Km);
  sum += (mix.within2_5Km / total) * computeDeliveryFee(pricing, REP_DISTANCE.within2_5Km);
  sum += (mix.from2_5To4Km / total) * computeDeliveryFee(pricing, REP_DISTANCE.from2_5To4Km);
  sum += (mix.beyond4Km / total) * computeDeliveryFee(pricing, beyondRep(pricing));
  return r2(sum);
}

/** 平均商家配送费：优先按计价方式 + 距离分布；缺省回退旧字段 merchantDeliveryFee */
export function averageMerchantDeliveryFee(rules: PlatformRules, mix?: DeliveryDistanceMix): number {
  if (rules.deliveryPricing) {
    return computeAverageDeliveryFee(rules.deliveryPricing, mix);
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

/** 时段收费：v4 多档按各自占比加权 */
export function computeTimeCharges(bands: TimeChargeBand[] | undefined): number {
  if (!bands || bands.length === 0) return 0;
  let total = 0;
  for (const band of bands) {
    total += band.fee * Math.min(1, Math.max(0, band.orderShare));
  }
  return r2(total);
}

/** 旧字段兼容：nightOrderShare（21-24点占比 → 0.5×占比）→ v4 时段档 */
export function legacyNightCharge(rules: PlatformRules): number {
  return r2(0.5 * (rules.nightOrderShare ?? 0));
}

/**
 * 商家配送服务费（单笔）= 距离费（或固定价）+ 价格收费 + 时段收费
 * v4：时段收费从 timeChargeBands 取；无 timeChargeBands 时回退 nightOrderShare 旧逻辑。
 * 配送费封顶在 calculate.ts 的 settlement 层钳制（需要订单金额和商家活动支出）。
 */
export function merchantDeliveryServiceFee(rules: PlatformRules, orderAmount: number, mix?: DeliveryDistanceMix): number {
  const distance = averageMerchantDeliveryFee(rules, mix);
  const price = computePriceCharge(rules.priceCharge, orderAmount);
  const time = rules.timeChargeBands ? computeTimeCharges(rules.timeChargeBands) : legacyNightCharge(rules);
  return r2(distance + price + time);
}

/**
 * 配送费封顶（v4）：实际配送费 = min(原始费用, 封顶基数 × 封顶比例)。
 * 封顶基数 = 商品原价 + 包装费 - 商家活动支出（佣金基数口径）。
 * deliveryFeeCapRate 未设置（0）时不封顶。
 */
export function capDeliveryFee(rawFee: number, capBase: number, capRate: number | undefined): number {
  if (!capRate || capRate <= 0) return r2(rawFee);
  return r2(Math.min(rawFee, capBase * capRate));
}
