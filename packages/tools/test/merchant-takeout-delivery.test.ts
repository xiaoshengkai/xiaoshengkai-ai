import test from "node:test";
import assert from "node:assert/strict";
import type { DeliveryPricing, DeliveryDistanceMix, PlatformRules } from "../merchant-takeout/lib/types";
import { computeDeliveryFee, computeAverageDeliveryFee, normalizeDistanceMix, averageMerchantDeliveryFee, computePriceCharge, merchantDeliveryServiceFee } from "../merchant-takeout/lib/delivery";

const distancePricing: DeliveryPricing = {
  mode: "distance",
  baseDistanceKm: 2.5,
  baseFee: 2,
  extraStepKm: 0.1,
  extraFeePerStep: 0.16,
  maxDistanceKm: 3,
  roundMode: "ceil",
};

function rules(over: Partial<PlatformRules> = {}): PlatformRules {
  return {
    platform: "taobao-flash",
    commissionRate: 0.08,
    commissionBase: { includeProduct: true, includePackagingFee: false, includeDeliveryFee: false },
    discountBeforeCommission: false,
    confirmed: true,
    source: {},
    ...over,
  };
}

test("computeDeliveryFee 距离阶梯：基础/向上取整/封顶", () => {
  assert.equal(computeDeliveryFee(distancePricing, 1), 2);
  assert.equal(computeDeliveryFee(distancePricing, 2.5), 2);
  assert.equal(computeDeliveryFee(distancePricing, 2.55), 2.16);
  assert.equal(computeDeliveryFee(distancePricing, 2.6), 2.16);
  assert.equal(computeDeliveryFee(distancePricing, 2.7), 2.32);
  assert.equal(computeDeliveryFee(distancePricing, 3.0), 2.8);
  assert.equal(computeDeliveryFee(distancePricing, 3.5), 2.8);
});

test("computeDeliveryFee 固定价", () => {
  assert.equal(computeDeliveryFee({ mode: "fixed", feePerOrder: 3 }, 5), 3);
});

test("computeAverageDeliveryFee 按距离分布加权", () => {
  const allNear: DeliveryDistanceMix = { within1Km: 100, within2Km: 0, within2_5Km: 0, beyond2_5Km: 0, confirmed: true };
  assert.equal(computeAverageDeliveryFee(distancePricing, allNear), 2);

  const allFar: DeliveryDistanceMix = { within1Km: 0, within2Km: 0, within2_5Km: 0, beyond2_5Km: 100, confirmed: true };
  assert.equal(computeAverageDeliveryFee(distancePricing, allFar), 2.48); // 代表距离 2.75 → 2 + ceil(0.25/0.1)*0.16
});

test("normalizeDistanceMix 归一化到 100", () => {
  const m = normalizeDistanceMix({ within1Km: 20, within2Km: 30, within2_5Km: 30, beyond2_5Km: 20 });
  assert.ok(m);
  assert.equal(m.within1Km + m.within2Km + m.within2_5Km + m.beyond2_5Km, 100);
  assert.equal(normalizeDistanceMix({ within1Km: 0, within2Km: 0, within2_5Km: 0, beyond2_5Km: 0 }), null);
});

test("averageMerchantDeliveryFee 旧字段兼容", () => {
  assert.equal(averageMerchantDeliveryFee(rules({ merchantDeliveryFee: 3 })), 3);
  assert.equal(averageMerchantDeliveryFee(rules({ merchantDeliveryFee: 3, deliveryPricing: distancePricing })), 2.8);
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

test("merchantDeliveryServiceFee = 起步价 + 价格收费 + 时段收费", () => {
  const r = rules({
    deliveryPricing: { mode: "fixed", feePerOrder: 3 },
    priceCharge: { freeBelow: 20, tiers: [{ upTo: null, perAmount: 1, fee: 1 }] },
    nightOrderShare: 0.5,
  });
  assert.equal(merchantDeliveryServiceFee(r, 25), 8.25);
});
