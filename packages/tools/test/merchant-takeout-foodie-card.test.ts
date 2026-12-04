import test from "node:test";
import assert from "node:assert/strict";
import { createEmptyStore } from "../merchant-takeout/lib/defaults";
import {
  foodieMerchantCap,
  foodiePlatformCap,
  foodieCardAmounts,
  FOODIE_CARD_TIERS,
  FOODIE_PLATFORM_CAP,
} from "../merchant-takeout/lib/foodie-card";

test("档位表完整且左闭右开覆盖 0..∞", () => {
  assert.equal(FOODIE_CARD_TIERS.length, 9);
  assert.equal(FOODIE_CARD_TIERS[0].min, 0);
  assert.equal(FOODIE_CARD_TIERS[FOODIE_CARD_TIERS.length - 1].max, Infinity);
  for (let i = 1; i < FOODIE_CARD_TIERS.length; i++) {
    assert.equal(FOODIE_CARD_TIERS[i].min, FOODIE_CARD_TIERS[i - 1].max, "档位区间应连续");
  }
});

test("foodieMerchantCap 边界：19.99/20/27.99/28/127.99/128", () => {
  assert.equal(foodieMerchantCap(0), 5);
  assert.equal(foodieMerchantCap(19.99), 5);
  assert.equal(foodieMerchantCap(20), 6, "20 落入 20~28 档");
  assert.equal(foodieMerchantCap(27.99), 6);
  assert.equal(foodieMerchantCap(28), 8);
  assert.equal(foodieMerchantCap(127.99), 18);
  assert.equal(foodieMerchantCap(128), 22, "满 128 落入最高档");
  assert.equal(foodieMerchantCap(999), 22);
  assert.equal(foodieMerchantCap(-5), 5, "非法门槛按 <20 档");
  assert.equal(foodieMerchantCap(Number.NaN), 5);
});

test("foodiePlatformCap = min(商家档位, 12)", () => {
  assert.equal(foodiePlatformCap(18), 5);
  assert.equal(foodiePlatformCap(30), 8);
  assert.equal(foodiePlatformCap(50), 12, "48~58 档位 12，平台恰为 12");
  assert.equal(foodiePlatformCap(60), 12, "58~68 档位 14，平台封顶 12");
  assert.equal(foodiePlatformCap(150), 12, "最高档 22，平台仍封顶 12");
  assert.equal(FOODIE_PLATFORM_CAP, 12);
});

test("foodieCardAmounts：未达门槛/未补满/补满/封顶四态", () => {
  // 未达门槛：双方 0
  assert.deepEqual(foodieCardAmounts({ threshold: 20, merchantSubsidy: 6, platformSubsidy: 6 }, 19.99), {
    merchant: 0,
    platform: 0,
    total: 0,
  });
  // 达门槛但商家未补满：平台强制 0
  assert.deepEqual(foodieCardAmounts({ threshold: 20, merchantSubsidy: 4, platformSubsidy: 6 }, 25), {
    merchant: 4,
    platform: 0,
    total: 4,
  });
  // 商家补满：平台按手填值
  assert.deepEqual(foodieCardAmounts({ threshold: 20, merchantSubsidy: 6, platformSubsidy: 2 }, 25), {
    merchant: 6,
    platform: 2,
    total: 8,
  });
  // 平台手填超过上限：钳到 min(档位, 12)
  assert.deepEqual(foodieCardAmounts({ threshold: 90, merchantSubsidy: 18, platformSubsidy: 20 }, 150), {
    merchant: 18,
    platform: 12,
    total: 30,
  });
  // 商家补贴超档位：钳到档位上限
  assert.deepEqual(foodieCardAmounts({ threshold: 18, merchantSubsidy: 9, platformSubsidy: 0 }, 30), {
    merchant: 5,
    platform: 0,
    total: 5,
  });
  // 商家 0 元（不参与）：平台一分不给
  assert.deepEqual(foodieCardAmounts({ threshold: 18, merchantSubsidy: 0, platformSubsidy: 5 }, 30), {
    merchant: 0,
    platform: 0,
    total: 0,
  });
  // 门槛 0：任何订单都达门槛
  assert.deepEqual(foodieCardAmounts({ threshold: 0, merchantSubsidy: 5, platformSubsidy: 3 }, 10), {
    merchant: 5,
    platform: 3,
    total: 8,
  });
});

test("新店默认不带超级吃货卡", () => {
  const store = createEmptyStore("新店");
  assert.deepEqual(store.activities, { list: [], stackOrder: [] });
  assert.equal(store.dataVersion, 3);
});
