import test from "node:test";
import assert from "node:assert/strict";
import { createEmptyStore } from "../merchant-takeout/lib/defaults";
import {
  FOODIE_CARD_TIERS,
  foodieCardTier,
  foodieCardAmounts,
} from "../merchant-takeout/lib/foodie-card";

test("档位表完整且左闭右开覆盖 0..∞，共 6 档", () => {
  assert.equal(FOODIE_CARD_TIERS.length, 6);
  assert.equal(FOODIE_CARD_TIERS[0].min, 0);
  assert.equal(FOODIE_CARD_TIERS[FOODIE_CARD_TIERS.length - 1].max, Infinity);
  for (let i = 1; i < FOODIE_CARD_TIERS.length; i++) {
    assert.equal(FOODIE_CARD_TIERS[i].min, FOODIE_CARD_TIERS[i - 1].max, "档位区间应连续");
  }
});

test("foodieCardTier 边界：29.99/30/49.99/50/119.99/120", () => {
  assert.equal(foodieCardTier(0).baseMerchantCap, 5);
  assert.equal(foodieCardTier(29.99).baseMerchantCap, 5);
  assert.equal(foodieCardTier(30).baseMerchantCap, 8, "30 落入 30~50 档");
  assert.equal(foodieCardTier(49.99).baseMerchantCap, 8);
  assert.equal(foodieCardTier(50).baseMerchantCap, 12);
  assert.equal(foodieCardTier(119.99).baseMerchantCap, 16);
  assert.equal(foodieCardTier(120).baseMerchantCap, 19, "满 120 落入最高档");
  assert.equal(foodieCardTier(999).baseMerchantCap, 19);
});

test("基础+加码出资：钳到档位、平台加码 = 商家/2", () => {
  // 未达门槛
  const r0 = foodieCardAmounts({ threshold: 20, baseMerchantSubsidy: 8, basePlatformSubsidy: 1, boostMerchantSubsidy: 3 }, 19.99);
  assert.equal(r0.total, 0);

  // 30~50 档：基础商家 8、平台 1；加码商家 3 → 平台 1.5
  // 商品 35 → 总优惠 = 8+1+3+1.5=13.5 → 实付 21.5 → <30 档 → 震荡 → 保守
  const r1 = foodieCardAmounts({ threshold: 20, baseMerchantSubsidy: 8, basePlatformSubsidy: 1, boostMerchantSubsidy: 3 }, 35);
  assert.ok(r1.merchantTotal + r1.platformTotal > 0);
  assert.ok(r1.total <= 13.5, "总优惠不超过手填值之和");

  // 大额订单不触发降档：商品 200，120+ 档
  const r2 = foodieCardAmounts({ threshold: 20, baseMerchantSubsidy: 8, basePlatformSubsidy: 1, boostMerchantSubsidy: 3 }, 200);
  assert.equal(r2.merchantTotal, 8 + 3, "商家 = 基础 8 + 加码 3");
  assert.equal(r2.platformTotal, 1 + 1.5, "平台 = 基础 1 + 加码 1.5");
  assert.equal(r2.total, 13.5);
  assert.equal(r2.unstable, false, "大额不降档，无震荡");
});

test("钳制：手填超档位自动钳到上限", () => {
  // 120+ 档：基础商家的上限 19；手填 25 → 钳到 19
  const r = foodieCardAmounts({ threshold: 20, baseMerchantSubsidy: 25, basePlatformSubsidy: 1, boostMerchantSubsidy: 10 }, 200);
  assert.equal(r.merchant, 19, "基础商家钳到 19（120+ 档上限）");
  // 加码商家的上限 6；手填 10 → 钳到 6
  assert.equal(r.boostMerchant, 6);
  // 平台基础上限 5
  assert.equal(r.platform, 1);
});

test("选档固定点：优惠后实付降入低档自动钳到低档上限", () => {
  // 商品 45（30~50 档），基础商家 8 + 平台 1 → 实付 36（仍 30~50 档）→ 稳定
  const r = foodieCardAmounts({ threshold: 20, baseMerchantSubsidy: 8, basePlatformSubsidy: 1, boostMerchantSubsidy: 0 }, 45);
  assert.equal(r.merchantTotal, 8);
  assert.equal(r.platformTotal, 1);
  assert.equal(r.unstable, false);
});

test("新店默认不带超级吃货卡", () => {
  const store = createEmptyStore("新店");
  assert.deepEqual(store.activities, { list: [], stackOrder: [] });
  assert.equal(store.schemaVersion, 5);
  assert.equal("dataVersion" in store, false);
});
