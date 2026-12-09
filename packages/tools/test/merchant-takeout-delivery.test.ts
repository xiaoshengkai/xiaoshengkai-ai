import test from "node:test";
import assert from "node:assert/strict";
import type { DeliveryPricing, DeliveryDistanceMix, PlatformRules, TimeChargeBand } from "../merchant-takeout/lib/types";
import {
  computeDeliveryFee,
  computeAverageDeliveryFee,
  normalizeDistanceMix,
  averageMerchantDeliveryFee,
  computePriceCharge,
  computeTimeCharges,
  merchantDeliveryServiceFee,
  capDeliveryFee,
} from "../merchant-takeout/lib/delivery";

/** 绍兴合同多段阶梯 */
const shaoxingPricing: DeliveryPricing = {
  mode: "distance",
  baseDistanceKm: 2.5,
  baseFee: 2.8,
  tiers: [
    { fromKm: 2.5, toKm: 4, stepKm: 0.5, feePerStep: 0.35 },
    { fromKm: 4, toKm: null, stepKm: 0.5, feePerStep: 0.5 },
  ],
  maxDistanceKm: 8,
  roundMode: "ceil",
};

/** 旧 v3 单段（迁移后兼容） */
const v3SingleTier: DeliveryPricing = {
  mode: "distance",
  baseDistanceKm: 2.5,
  baseFee: 2,
  tiers: [{ fromKm: 2.5, toKm: null, stepKm: 0.1, feePerStep: 0.16 }],
  maxDistanceKm: 3,
  roundMode: "ceil",
};

function rules(over: Partial<PlatformRules> = {}): PlatformRules {
  return {
    platform: "taobao-flash",
    commissionRate: 0.076,
    commissionBase: { includeProduct: true, includePackagingFee: true, includeDeliveryFee: false },
    discountBeforeCommission: true,
    confirmed: true,
    source: {},
    ...over,
  };
}

test("绍兴多段距离：2.5km=2.80 / 3.0=3.15 / 4.0=3.85 / 4.5=4.35 / 5.0=4.85", () => {
  assert.equal(computeDeliveryFee(shaoxingPricing, 1), 2.8);
  assert.equal(computeDeliveryFee(shaoxingPricing, 2.5), 2.8);
  assert.equal(computeDeliveryFee(shaoxingPricing, 3.0), 3.15);
  assert.equal(computeDeliveryFee(shaoxingPricing, 3.5), 3.5);
  assert.equal(computeDeliveryFee(shaoxingPricing, 4.0), 3.85);
  assert.equal(computeDeliveryFee(shaoxingPricing, 4.5), 4.35);
  assert.equal(computeDeliveryFee(shaoxingPricing, 5.0), 4.85);
  assert.equal(computeDeliveryFee(shaoxingPricing, 8), 7.85); // 2.8+3*0.35+8*0.5
  assert.equal(computeDeliveryFee(shaoxingPricing, 10), 7.85, "超最大半径封顶");
});

test("v3 单段迁移兼容：2.5/2.55/2.6/3.0/3.5", () => {
  assert.equal(computeDeliveryFee(v3SingleTier, 2.5), 2);
  assert.equal(computeDeliveryFee(v3SingleTier, 2.55), 2.16);
  assert.equal(computeDeliveryFee(v3SingleTier, 2.6), 2.16);
  assert.equal(computeDeliveryFee(v3SingleTier, 3.0), 2.8);
  assert.equal(computeDeliveryFee(v3SingleTier, 3.5), 2.8);
});

test("computeDeliveryFee 固定价", () => {
  assert.equal(computeDeliveryFee({ mode: "fixed", feePerOrder: 3 }, 5), 3);
});

test("三档时段收费：按各自占比加权", () => {
  const bands: TimeChargeBand[] = [
    { startHour: 21, endHour: 24, fee: 0.5, orderShare: 0.3 },
    { startHour: 0, endHour: 3, fee: 1.0, orderShare: 0.1 },
    { startHour: 3, endHour: 6, fee: 1.5, orderShare: 0.05 },
  ];
  // 0.5×0.3 + 1.0×0.1 + 1.5×0.05 = 0.15+0.10+0.075 = 0.325
  assert.equal(computeTimeCharges(bands), 0.33); // r2
  assert.equal(computeTimeCharges(undefined), 0);
});

test("配送费封顶：min(原始费, 基数×比例)", () => {
  assert.equal(capDeliveryFee(4.85, 20, 0.5), 4.85, "4.85 < 10 不封顶");
  assert.equal(capDeliveryFee(4.85, 8, 0.5), 4, "4.85 > 8×0.5=4 → 封到 4");
  assert.equal(capDeliveryFee(3, 20, 0), 3, "未设置封顶（0）不生效");
  assert.equal(capDeliveryFee(3, 20, undefined), 3);
});

test("computeAverageDeliveryFee 按距离分布加权（绍兴多段）", () => {
  const allNear: DeliveryDistanceMix = { within1Km: 100, within2Km: 0, within2_5Km: 0, from2_5To4Km: 0, beyond4Km: 0, confirmed: true };
  assert.equal(computeAverageDeliveryFee(shaoxingPricing, allNear), 2.8);

  const allMid: DeliveryDistanceMix = { within1Km: 0, within2Km: 0, within2_5Km: 0, from2_5To4Km: 100, beyond4Km: 0, confirmed: true };
  // 代表距离 3.25 → 2.8 + ceil(0.75/0.5)×0.35 = 2.8+2×0.35=3.5
  assert.equal(computeAverageDeliveryFee(shaoxingPricing, allMid), 3.5);

  const allFar: DeliveryDistanceMix = { within1Km: 0, within2Km: 0, within2_5Km: 0, from2_5To4Km: 0, beyond4Km: 100, confirmed: true };
  // 代表距离 (2.5+8)/2=5.25 → 2.8+3×0.35+ceil(1.25/0.5)×0.5=2.8+1.05+3×0.5=5.35
  assert.equal(computeAverageDeliveryFee(shaoxingPricing, allFar), 5.35);
});

test("normalizeDistanceMix 5 档归一化到 100", () => {
  const m = normalizeDistanceMix({ within1Km: 20, within2Km: 20, within2_5Km: 20, from2_5To4Km: 20, beyond4Km: 20 });
  assert.ok(m);
  assert.equal(m.within1Km + m.within2Km + m.within2_5Km + m.from2_5To4Km + m.beyond4Km, 100);
  assert.equal(normalizeDistanceMix({ within1Km: 0, within2Km: 0, within2_5Km: 0, from2_5To4Km: 0, beyond4Km: 0 }), null);
});

test("merchantDeliveryServiceFee = 距离 + 价格收费 + 时段（v4 timeChargeBands）", () => {
  const r = rules({
    deliveryPricing: { mode: "fixed", feePerOrder: 3 },
    timeChargeBands: [
      { startHour: 21, endHour: 24, fee: 0.5, orderShare: 0.5 },
    ],
  });
  // 3 + 0 + 0.5×0.5 = 3.25
  assert.equal(merchantDeliveryServiceFee(r, 25), 3.25);
});

test("merchantDeliveryServiceFee 只消费调用方筛选后的距离分布", () => {
  const staleMix: DeliveryDistanceMix = {
    within1Km: 0, within2Km: 0, within2_5Km: 0, from2_5To4Km: 0, beyond4Km: 100, confirmed: true,
  };
  const r = rules({ deliveryPricing: shaoxingPricing, deliveryDistanceMix: staleMix });
  assert.equal(merchantDeliveryServiceFee(r, 20), 2.8, "未显式提供安全 mix 时不得读取 rules 中的陈旧值");
  assert.equal(merchantDeliveryServiceFee(r, 20, staleMix), 5.35);
});

test("computePriceCharge 版本 A 阶梯", () => {
  const pc = { freeBelow: 25, tiers: [{ upTo: 50, perAmount: 3, fee: 0.57 }, { upTo: null, perAmount: 3, fee: 0.54 }] };
  assert.equal(computePriceCharge(pc, 20), 0);
  assert.equal(computePriceCharge(pc, 25), 0);
  assert.equal(computePriceCharge(pc, 28), 0.57);
  assert.equal(computePriceCharge(pc, 50), 4.56);
  assert.equal(computePriceCharge(pc, 56), 5.64);
  assert.equal(computePriceCharge(undefined, 100), 0);
});

// ── 回归：无距离分布时按基础档而非最大半径 ──

test("无距离分布 → 按基础档 2.5km 计算配送费（不再按 maxDistanceKm 8km）", () => {
  // 绍兴合同：0-2.5km ¥2.80，2.5-4 每0.5km +0.35，4km+ 每0.5km +0.50，maxDistanceKm=8
  // 修复前：按 8km 计算 = 2.80+3×0.35+8×0.50 = ¥7.85（过度保守）
  // 修复后：按基础档 2.5km = ¥2.80
  assert.equal(computeAverageDeliveryFee(shaoxingPricing, undefined), 2.8, "无距离分布应按基础档 ¥2.80");
  // 全 0 的距离分布同理
  const zeroMix: DeliveryDistanceMix = { within1Km: 0, within2Km: 0, within2_5Km: 0, from2_5To4Km: 0, beyond4Km: 0, confirmed: false };
  assert.equal(computeAverageDeliveryFee(shaoxingPricing, zeroMix), 2.8, "全 0 距离分布应按基础档");
});
