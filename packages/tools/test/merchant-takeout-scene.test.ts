import test from "node:test";
import assert from "node:assert/strict";
import { createEmptyStore } from "../merchant-takeout/lib/defaults";
import type { MerchantStore } from "../merchant-takeout/lib/types";
import {
  deriveStoreScene,
  clampToBounds,
  nextPosition,
  nearestZone,
  STORE_BOUNDS,
} from "../merchant-takeout/lib/store-scene";

function baseStore(): MerchantStore {
  return createEmptyStore("场景店");
}

function completeStore(): MerchantStore {
  const store = baseStore();
  store.profile = {
    ...store.profile,
    category: "快餐便当",
    city: "杭州",
    availableCapital: 100000,
    targetNetProfit: 20000,
    openMonth: "2026-09",
    audience: { students: 40, workers: 30, residents: 20, shoppers: 5, other: 5, confirmed: true },
    businessHours: ["lunch", "dinner"],
  };
  store.locations = [
    { id: "l1", name: "店", address: "某路 1 号", lng: 120.1, lat: 30.2, deliveryRadius: 3, poi: [], competitors: "", competitorList: [], selected: true, costs: { annualRent: 120000, rentPaymentMonths: 12, deposit: 0, depositRefundable: true, transferFee: 0, propertyFee: 0, agencyFee: 0, renovation: 0, waterPrice: 0, waterUsage: 0, electricityPrice: 0, electricityUsage: 0, gasPrice: 0, gasUsage: 0, area: 0, floor: "", pickupConvenience: "", conditions: "" } },
  ];
  store.staffing = { base: [{ id: "s1", role: "老板", count: 1, monthlySalary: 8000 }], tiers: [] };
  store.fieldEvidence = { "staff:s1:monthlySalary": { source: "user", status: "confirmed", appliedValue: 8000, confirmedAt: Date.now() } };
  store.products = [{ id: "p1", name: "招牌饭", price: 30, ingredientCost: 8, lossRate: 0.1, packagingCost: 1, packagingFee: 1 }];
  store.baskets = [{ id: "b1", name: "单份套餐", items: [{ productId: "p1", quantity: 1 }], orderShare: 100 }];
  store.platformRules = { ...store.platformRules, commissionRate: 0.1, confirmed: true };
  store.loss = { orderLossRate: 0, lossAmountPerOrder: 0, confirmed: true };
  store.tax = { rate: 0, base: "preTaxProfit", confirmed: true };
  store.sales = Array.from({ length: 12 }, (_, i) => ({ monthIndex: i + 1, naturalOrders: 100, promotionBudget: 100, promotionOrders: 10 }));
  store.gameProgress = { completedLevels: [1, 2, 3, 4, 5, 6] };
  return store;
}

test("空店铺恰好六区且全部未完成", () => {
  const scene = deriveStoreScene(baseStore());
  assert.equal(scene.zones.length, 6);
  assert.equal(scene.growthStage, 0);
  for (const z of scene.zones) {
    assert.equal(z.completed, false, `空店铺第 ${z.level} 关不应完成`);
  }
});

test("六区 level 与 1..6 一一对应且顺序稳定", () => {
  const scene = deriveStoreScene(baseStore());
  assert.deepEqual(
    scene.zones.map((z) => z.level),
    [1, 2, 3, 4, 5, 6],
  );
});

test("六区位置稳定不随数据重排", () => {
  const a = deriveStoreScene(baseStore()).zones.map((z) => `${z.position.x},${z.position.z}`);
  const b = deriveStoreScene(completeStore()).zones.map((z) => `${z.position.x},${z.position.z}`);
  assert.deepEqual(a, b);
});

test("通关后成长阶段正确，删除关键资料后回退", () => {
  const store = completeStore();
  assert.equal(deriveStoreScene(store).growthStage, 6);
  store.locations = [];
  const scene = deriveStoreScene(store);
  assert.ok(!scene.effectiveLevels.includes(2));
  assert.ok(scene.growthStage < 6);
});

test("同一店铺派生结果确定", () => {
  const store = completeStore();
  assert.deepEqual(deriveStoreScene(store), deriveStoreScene(store));
});

test("人员可视数量封顶", () => {
  const store = baseStore();
  store.staffing = { base: [{ id: "s1", role: "工人", count: 50, monthlySalary: 3000 }], tiers: [] };
  assert.equal(deriveStoreScene(store).caps.staff, 8);
});

test("骑手可视数量由峰值订单派生并封顶", () => {
  const store = baseStore();
  store.sales = [
    { monthIndex: 1, naturalOrders: 1500, promotionBudget: 0, promotionOrders: 0 },
    { monthIndex: 2, naturalOrders: 100, promotionBudget: 0, promotionOrders: 0 },
  ];
  assert.equal(deriveStoreScene(store).caps.riders, 6);
});

test("边界裁剪约束角色位置", () => {
  assert.deepEqual(clampToBounds({ x: 999, z: -999 }), { x: STORE_BOUNDS.maxX, z: STORE_BOUNDS.minZ });
});

test("斜向输入归一化不加速", () => {
  const p = { x: 0, z: 0 };
  const diag = nextPosition(p, { x: 1, z: 1 }, 1, 1);
  const axis = nextPosition(p, { x: 1, z: 0 }, 1, 1);
  assert.ok(Math.abs(Math.hypot(diag.x, diag.z) - Math.hypot(axis.x, axis.z)) < 1e-9);
});

test("大 delta 被限制防止穿墙", () => {
  const p = { x: 0, z: 0 };
  const moved = nextPosition(p, { x: 1, z: 0 }, 10, 100);
  // speed 10 × 上限 0.05s = 0.5 步长，不应一步跨出边界
  assert.ok(moved.x < 5);
});

test("靠近区域返回对应关卡", () => {
  const scene = deriveStoreScene(baseStore());
  const front = scene.zones.find((z) => z.level === 1)!;
  const p = { x: front.position.x, z: front.position.z };
  assert.equal(nearestZone(p, scene.zones), 1);
});

test("远离所有区域返回 null", () => {
  const scene = deriveStoreScene(baseStore());
  assert.equal(nearestZone({ x: -11, z: -7 }, scene.zones, 0.1), null);
});
