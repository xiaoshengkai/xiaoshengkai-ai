import { simpleProduct } from "./fixtures";
import test from "node:test";
import assert from "node:assert/strict";
import { createEmptyStore } from "../merchant-takeout/lib/defaults";
import type { MerchantStore } from "../merchant-takeout/lib/types";
import { calculateBasket, getReportReadiness } from "../merchant-takeout/lib/calculate";
import { merchantStoreV5Schema } from "../merchant-takeout/lib/schema";
import {
  LEVELS,
  getLevelReadiness,
  getEffectiveCompletedLevels,
  canOpenBusinessResult,
} from "../merchant-takeout/lib/game";

function baseStore(): MerchantStore {
  return createEmptyStore("闯关店");
}

/** 补齐各关最低条件，返回六关均就绪的店铺 */
function completeStore(): MerchantStore {
  const store = baseStore();
  store.profile = {
    ...store.profile,
    category: "快餐便当",
    city: "杭州",
    availableCapital: 100000,
    targetNetProfit: 20000,
  };
  store.locations = [
    { id: "l1", name: "中山公园店", address: "某路 1 号", lng: 120.1, lat: 30.2, deliveryRadius: 3, poi: [], competitors: "", competitorList: [], selected: true, costs: { annualRent: 120000, rentPaymentMonths: 12, deposit: 0, depositRefundable: true, transferFee: 0, propertyFee: 0, agencyFee: 0, renovation: 0, waterPrice: 0, waterUsage: 0, electricityPrice: 0, electricityUsage: 0, gasPrice: 0, gasUsage: 0, area: 0, floor: "", pickupConvenience: "", conditions: "" } },
  ];
  store.staffing = { base: [{ id: "s1", role: "老板", count: 1, monthlySalary: 8000, salaryConfirmed: true }], tiers: [] };
  store.locations[0].poiStats = null;
  store.products = [simpleProduct(store, "p1", "招牌饭", 30, 8, 0.1, 1, 1)];
  store.baskets = [{ id: "b1", name: "单份套餐", items: [{ productId: "p1", quantity: 1 }], orderShare: 100 }];
  store.platformRules = {
    ...store.platformRules,
    commissionRate: 0.1,
    confirmed: true,
  };
  store.loss = { orderLossRate: 0, lossAmountPerOrder: 0, confirmed: true };
  store.tax = { rate: 0, base: "preTaxProfit", customBase: null, confirmed: true };
  store.profile = {
    ...store.profile,
    openMonth: "2026-09",
    audience: { students: 40, workers: 30, residents: 20, shoppers: 5, other: 5, confirmed: true },
    businessHours: ["lunch", "dinner"],
  };
  store.sales = Array.from({ length: 12 }, (_, i) => ({ monthIndex: i + 1, naturalOrders: 100, promotionBudget: 100, promotionOrders: 10, calendarMonth: null, activities: null, naturalOrdersReference: null }));
  return store;
}

test("空店铺六关均未就绪", () => {
  const store = baseStore();
  for (const level of LEVELS) {
    assert.equal(getLevelReadiness(store, level.id).ready, false, `第 ${level.id} 关应未就绪`);
  }
});

test("第 1 关就绪条件：品类/城市/资金/目标利润", () => {
  const store = baseStore();
  assert.equal(getLevelReadiness(store, 1).ready, false);
  store.profile = { ...store.profile, category: "快餐", city: "杭州", availableCapital: 10000, targetNetProfit: 5000 };
  assert.equal(getLevelReadiness(store, 1).ready, true);
});

test("第 2 关就绪条件：已选定地址", () => {
  const store = baseStore();
  assert.equal(getLevelReadiness(store, 2).ready, false);
  store.locations = [
    { id: "l1", name: "店", address: "", lng: 0, lat: 0, deliveryRadius: 0, poi: [], competitors: "", competitorList: [], selected: false, costs: { annualRent: 0, rentPaymentMonths: 12, deposit: 0, depositRefundable: true, transferFee: 0, propertyFee: 0, agencyFee: 0, renovation: 0, waterPrice: 0, waterUsage: 0, electricityPrice: 0, electricityUsage: 0, gasPrice: 0, gasUsage: 0, area: 0, floor: "", pickupConvenience: "", conditions: "" } },
  ];
  assert.equal(getLevelReadiness(store, 2).ready, false);
  store.locations[0].selected = true;
  assert.equal(getLevelReadiness(store, 2).ready, true);
});

test("第 3 关就绪条件：人员有效且工资已确认", () => {
  const store = baseStore();
  assert.equal(getLevelReadiness(store, 3).ready, false);
  store.staffing = { base: [{ id: "s1", role: "老板", count: 1, monthlySalary: 8000, salaryConfirmed: true }], tiers: [] };
  assert.equal(getLevelReadiness(store, 3).ready, true);
});

test("第 4 关就绪条件：物料+配方+商品+购物篮+占比 100%", () => {
  const store = baseStore();
  assert.equal(getLevelReadiness(store, 4).ready, false);
  // 有商品但无配方（迁移后状态）：物料与配方条件拦截
  store.products = [{ id: "p1", type: "single", name: "饭", price: 30, packagingFee: 1, recipe: [] }];
  store.baskets = [{ id: "b1", name: "套餐", items: [{ productId: "p1", quantity: 1 }], orderShare: 100 }];
  assert.equal(getLevelReadiness(store, 4).ready, false);
  const ready = getLevelReadiness(store, 4);
  assert.ok(ready.missing.includes("食材与耗材库"));
  assert.ok(ready.missing.includes("所有菜单配方完整"));
  // 补齐配方（simpleProduct 会写入物料）后通关
  store.products = [simpleProduct(store, "p1", "饭", 30, 8, 0, 1, 1)];
  store.baskets[0].orderShare = 100;
  assert.equal(getLevelReadiness(store, 4).ready, true);
});

test("第 5 关就绪条件：平台规则确认，活动可选", () => {
  const store = baseStore();
  assert.equal(getLevelReadiness(store, 5).ready, false);
  store.platformRules = { ...store.platformRules, confirmed: true };
  assert.equal(getLevelReadiness(store, 5).ready, true);
});

test("zero full reduction and red packet amounts persist as drafts but block completion and calculation", () => {
  const drafts: MerchantStore["activities"]["list"] = [
    { id: "a", type: "fullReduction", threshold: 0, reduction: 0, merchantShare: 1 },
    { id: "a", type: "fullReduction", threshold: 20, reduction: 0, merchantShare: 1 },
    { id: "a", type: "redPacket", amount: 0, merchantShare: 1 },
  ];
  for (const activity of drafts) {
    const store = completeStore();
    store.activities = { list: [activity], stackOrder: [activity.id] };
    merchantStoreV5Schema.parse(store);
    assert.equal(getLevelReadiness(store, 5).ready, false);
    assert.ok(getReportReadiness(store).some((message) => message.includes("活动")));
    assert.throws(() => calculateBasket(store.baskets[0], store.products, store.materials, store, store.activities), /活动/);
  }
});

test("activity completion checks positive values, ranges and monthly overrides using the same rules", () => {
  const invalid: MerchantStore["activities"]["list"] = [
    { id: "a", type: "fullReduction", threshold: 10, reduction: 11, merchantShare: 1 },
    { id: "a", type: "discount", rate: 0, merchantShare: 1 },
    { id: "a", type: "discount", rate: 1.1, merchantShare: 1 },
    { id: "a", type: "redPacket", amount: 2, merchantShare: 1.1 },
  ];
  for (const activity of invalid) {
    const store = completeStore();
    store.activities = { list: [activity], stackOrder: [activity.id] };
    assert.equal(getLevelReadiness(store, 5).ready, false);
    assert.ok(getReportReadiness(store).some((message) => message.includes("活动")));
    assert.throws(() => calculateBasket(store.baskets[0], store.products, store.materials, store, store.activities), /活动/);
    store.sales[0].activities = store.activities;
    store.activities = { list: [], stackOrder: [] };
    assert.ok(getReportReadiness(store).some((message) => message.includes("活动")));
  }
  for (const activity of [
    { id: "a", type: "fullReduction", threshold: 20, reduction: 5, merchantShare: 0.5 },
    { id: "a", type: "redPacket", amount: 3, merchantShare: 0 },
    { id: "a", type: "discount", rate: 0.9, merchantShare: 1 },
  ] as MerchantStore["activities"]["list"]) {
    const store = completeStore();
    store.activities = { list: [activity], stackOrder: [activity.id] };
    assert.equal(getLevelReadiness(store, 5).ready, true);
    assert.deepEqual(getReportReadiness(store), []);
    assert.ok(Number.isFinite(calculateBasket(store.baskets[0], store.products, store.materials, store, store.activities).contribution));
  }
});

test("第 6 关就绪条件：开业月+客群+时段+12 个月+损失税费确认", () => {
  const store = baseStore();
  assert.equal(getLevelReadiness(store, 6).ready, false);
  store.profile = {
    ...store.profile,
    openMonth: "2026-09",
    audience: { students: 40, workers: 30, residents: 20, shoppers: 5, other: 5, confirmed: true },
    businessHours: ["lunch", "dinner"],
  };
  store.sales = Array.from({ length: 12 }, (_, i) => ({ monthIndex: i + 1, naturalOrders: 100, promotionBudget: 0, promotionOrders: 0 }));
  store.loss = { ...store.loss, confirmed: true };
  store.tax = { ...store.tax, confirmed: true };
  assert.equal(getLevelReadiness(store, 6).ready, true);
});

test("旧店铺缺 gameProgress 时安全返回空进度", () => {
  const store = completeStore();
  delete (store as Partial<MerchantStore>).gameProgress;
  assert.deepEqual(getEffectiveCompletedLevels(store), []);
});

test("已通关关卡删除关键资料后失效", () => {
  const store = completeStore();
  store.gameProgress = { completedLevels: [1, 2, 3, 4, 5, 6] };
  assert.equal(getEffectiveCompletedLevels(store).length, 6);
  store.locations = [];
  const effective = getEffectiveCompletedLevels(store);
  assert.ok(!effective.includes(2), "删除地址后第 2 关应失效");
  assert.ok(effective.includes(1), "其他关保持有效");
});

test("六关有效通关且报告就绪才可开放经营结算", () => {
  const store = completeStore();
  store.gameProgress = { completedLevels: [1, 2, 3, 4, 5, 6] };
  assert.equal(canOpenBusinessResult(store), true);

  const partial = completeStore();
  partial.gameProgress = { completedLevels: [1, 2, 3, 4, 5] };
  assert.equal(canOpenBusinessResult(partial), false);
});

test("店铺创建即带 gameProgress 空进度", () => {
  const store = createEmptyStore("新店");
  assert.deepEqual(store.gameProgress, { completedLevels: [] });
});

test("empty basket items remain a draft but block level4, report and business result", () => {
  const store = completeStore();
  store.gameProgress.completedLevels = [1, 2, 3, 4, 5, 6];
  assert.equal(canOpenBusinessResult(store), true);
  store.baskets[0].items = [];
  merchantStoreV5Schema.parse(store);
  assert.equal(getLevelReadiness(store, 4).ready, false);
  assert.ok(getReportReadiness(store).some((message) => message.includes("购物篮")));
  assert.equal(canOpenBusinessResult(store), false);
  for (const items of [[{ productId: "missing", quantity: 1 }], [{ productId: "p1", quantity: 0 }]]) {
    store.baskets[0].items = items;
    assert.equal(merchantStoreV5Schema.safeParse(store).success, false);
  }
});
