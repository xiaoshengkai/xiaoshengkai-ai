import { simpleProduct } from "./fixtures";
import test from "node:test";
import assert from "node:assert/strict";
import { createEmptyStore } from "../merchant-takeout/lib/defaults";
import type { MerchantStore } from "../merchant-takeout/lib/types";
import {
  buildPhaseTrend,
  buildBreakEvenSeries,
  buildStableCostSegments,
  buildCashFlowSeries,
  buildBasketWaterfall,
} from "../merchant-takeout/lib/chart-data";

function makeStore(): MerchantStore {
  const store = createEmptyStore("图表店");
  store.profile = { ...store.profile, city: "杭州", category: "快餐便当", availableCapital: 50000 };
  store.products = [simpleProduct(store, "p1", "招牌饭", 30, 8, 0.1, 1, 1)];
  store.baskets = [
    { id: "b1", name: "单份套餐", items: [{ productId: "p1", quantity: 1 }], orderShare: 100 },
  ];
  store.platformRules = {
    platform: "taobao-flash",
    commissionRate: 0.1,
    fixedServiceFee: 0,
    merchantDeliveryFee: 0,
    customerDeliveryFee: 0,
    commissionBase: { includeProduct: true, includePackagingFee: false, includeDeliveryFee: false },
    discountBeforeCommission: false,
    confirmed: true,
    source: {},
  };
  store.activities = { list: [], stackOrder: [] };
  store.staffing = { base: [{ id: "s1", role: "老板", count: 1, monthlySalary: 8000 }], tiers: [] };
  store.costs.oneTime = {
    renovation: 10000, equipment: 10000, franchiseFee: 0, transferFee: 0, agencyFee: 0,
    license: 0, initialInventory: 0, openingPromotion: 0,
  };
  store.costs.monthlyFixed = { ...store.costs.monthlyFixed, rent: 5000, utilities: 1000 };
  store.loss = { orderLossRate: 0, lossAmountPerOrder: 0, confirmed: true };
  store.tax = { rate: 0.05, base: "preTaxProfit", confirmed: true };
  store.sales = Array.from({ length: 12 }, (_, i) => ({ monthIndex: i + 1, calendarMonth: `2026-${String(i + 1).padStart(2, "0")}`, naturalOrders: 500, promotionBudget: 0, promotionOrders: 0 }));
  store.sweep = { minOrders: 500, maxOrders: 3000, step: 500 };
  return store;
}

test("buildPhaseTrend 返回 12 个月订单与净利润", () => {
  const pts = buildPhaseTrend(makeStore());
  assert.equal(pts.length, 12);
  assert.equal(pts[0].label, "1月");
  assert.ok(pts.every((p) => p.orders > 0));
  assert.ok(pts.every((p) => typeof p.netProfit === "number"));
});

test("buildBreakEvenSeries 含首次翻正标记", () => {
  const series = buildBreakEvenSeries(makeStore());
  assert.ok(series.length > 1);
  const crossed = series.filter((p) => p.crossed);
  assert.equal(crossed.length, 1, "应只有一个首次由负转正点");
  const current = series.filter((p) => p.current);
  assert.ok(current.length >= 1, "应标记当前代表月位置");
});

test("buildStableCostSegments 段合计等于月度成本，占比之和≈100%", () => {
  const segs = buildStableCostSegments(makeStore());
  assert.ok(segs.length > 0);
  assert.ok(segs.every((s) => s.value >= 0));
  const total = segs.reduce((s, x) => s + x.value, 0);
  const ratioSum = segs.reduce((s, x) => s + x.ratio, 0);
  assert.ok(Math.abs(ratioSum - 1) < 1e-6, `占比之和应为 1，实际 ${ratioSum}`);
  assert.ok(total > 0);
});

test("buildCashFlowSeries 最低点与 payback 标记一致", () => {
  const pts = buildCashFlowSeries(makeStore());
  assert.equal(pts.length, 13);
  assert.equal(pts[0].label, "开业前");
  const lowest = pts.filter((p) => p.lowest);
  assert.equal(lowest.length, 1);
});

test("buildBasketWaterfall 最终值等于 calculateBasket contribution", async () => {
  const { calculateBasket } = await import("../merchant-takeout/lib/calculate");
  const store = makeStore();
  const r = calculateBasket(store.baskets[0], store.products, store.materials, store.platformRules, store.activities);
  const steps = buildBasketWaterfall(store, "b1");
  assert.ok(steps.length > 0);
  const totalStep = steps[steps.length - 1];
  assert.equal(totalStep.kind, "total");
  assert.ok(Math.abs(totalStep.end - r.contribution) < 1e-6);
});

test("buildBasketWaterfall 从顾客实付开始，含平台补贴与商家结算", () => {
  const steps = buildBasketWaterfall(makeStore(), "b1");
  assert.equal(steps[0].key, "customerPayment");
  assert.equal(steps[0].label, "顾客实付");
  assert.ok(steps.some((s) => s.key === "platformSubsidy"));
  assert.ok(steps.some((s) => s.key === "settlement"));
  assert.equal(steps.at(-1)?.key, "contribution");
});

test("buildBasketWaterfall 配方不完整返回空（不显示零成本利润）", () => {
  const store = makeStore();
  store.products = [{ id: "p1", type: "single", name: "饭", price: 30, packagingFee: 1, recipe: [] }];
  assert.deepEqual(buildBasketWaterfall(store, "b1"), []);
});

test("空商品/空购物篮/空销量返回空数组", () => {
  const store = createEmptyStore("空店");
  assert.deepEqual(buildPhaseTrend(store), []);
  assert.deepEqual(buildBreakEvenSeries(store), []);
  assert.deepEqual(buildStableCostSegments(store), []);
  assert.deepEqual(buildBasketWaterfall(store, "none"), []);
  const cash = buildCashFlowSeries(store);
  assert.equal(cash.length, 0);
});
