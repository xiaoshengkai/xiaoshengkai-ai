import test from "node:test";
import { createDemandSubjects } from "../merchant-takeout/lib/delivery-demand";
import assert from "node:assert/strict";
import { createEmptyStore } from "../merchant-takeout/lib/defaults";
import type { DemandDestination, MerchantStore } from "../merchant-takeout/lib/types";
import { simpleProduct } from "./fixtures";
import { calculateProfitDistribution } from "../merchant-takeout/lib/profit-distribution";

function makeStore(): MerchantStore {
  const s = createEmptyStore("分布店");
  const p1 = simpleProduct(s, "p1", "低价套餐", 16.88, 5, 0.05, 0.5, 0);
  const p2 = simpleProduct(s, "p2", "主力套餐", 19.88, 7, 0.05, 0.5, 0);
  s.products = [p1, p2];
  s.baskets = [
    { id: "b1", name: "低价篮", items: [{ productId: p1.id, quantity: 1 }], orderShare: 40 },
    { id: "b2", name: "主力篮", items: [{ productId: p2.id, quantity: 1 }], orderShare: 60 },
  ];
  s.profile = {
    ...s.profile,
    city: "绍兴",
    category: "炸鸡汉堡",
    availableCapital: 50000,
    workingCapital: 10000,
    targetNetProfit: 15000,
    openMonth: "2026-01",
    audience: { students: 50, workers: 10, residents: 30, shoppers: 5, other: 5, confirmed: true },
    businessHours: ["lunch", "dinner"],
  };
  s.locations = [{
    id: "l1", name: "店", address: "", lng: 120.5, lat: 30.0, deliveryRadius: 4,
    poi: [], competitors: "", selected: true, competitorList: [],
    costs: { annualRent: 24000, rentPaymentMonths: 3, deposit: 6000, depositRefundable: true, transferFee: 0, propertyFee: 200, agencyFee: 0, renovation: 5000, waterPrice: 3, waterUsage: 15, electricityPrice: 1, electricityUsage: 800, gasPrice: 3, gasUsage: 50, area: 20, floor: "1F", pickupConvenience: "", conditions: "" },
  }];
  s.platformRules = {
    ...s.platformRules,
    commissionRate: 0.076,
    minCommission: 1.12,
    customerDeliveryFee: 0,
    commissionBase: { includeProduct: true, includePackagingFee: true, includeDeliveryFee: false },
    discountBeforeCommission: true,
    deliveryFeeCapRate: 0.5,
    deliveryPricing: {
      mode: "distance",
      baseDistanceKm: 2.5,
      baseFee: 2.8,
      tiers: [
        { fromKm: 2.5, toKm: 4, stepKm: 0.5, feePerStep: 0.35 },
        { fromKm: 4, toKm: null, stepKm: 0.5, feePerStep: 0.5 },
      ],
      maxDistanceKm: 5,
      roundMode: "ceil",
    },
    timeChargeBands: [
      { startHour: 21, endHour: 24, fee: 0.5, orderShare: 0.1 },
      { startHour: 0, endHour: 3, fee: 1.0, orderShare: 0 },
      { startHour: 3, endHour: 6, fee: 1.5, orderShare: 0 },
    ],
    confirmed: true,
  };
  s.staffing = { base: [{ id: "s1", role: "老板", count: 1, monthlySalary: 3000 }], tiers: [] };
  s.loss = { orderLossRate: 0.01, lossAmountPerOrder: 5, confirmed: true };
  s.tax = { rate: 0.01, base: "preTaxProfit", confirmed: true };
  s.sales = Array.from({ length: 12 }, (_, i) => ({ monthIndex: i + 1, naturalOrders: 800 + i * 50, promotionBudget: 0, promotionOrders: 0 }));
  return s;
}

function dest(over: Partial<DemandDestination> = {}): DemandDestination {
  return {
    id: `d-${Math.random().toString(36).slice(2, 8)}`,
    name: "目的地",
    kind: "students",
    address: "",
    lng: 120.5,
    lat: 30.0,
    enabled: true,
    sizeMode: "default",
    routeStatus: "ready",
    ...over,
  };
}

test("calculateProfitDistribution：P10≤P50≤P90，权重合计≈1", () => {
  const s = makeStore();
  s.deliveryDemand = {
    locationId: "l1",
    radiusKm: 4,
    destinations: [
      dest({ name: "近大学", kind: "students", routeDistanceKm: 1.2, sizeMode: "exact", exactSize: 8000 }),
      dest({ name: "远大学", kind: "students", routeDistanceKm: 3.5, sizeMode: "exact", exactSize: 4000 }),
      dest({ name: "近小区", kind: "residents", routeDistanceKm: 0.8, sizeMode: "exact", exactSize: 2000 }),
      dest({ name: "远小区", kind: "residents", routeDistanceKm: 4.2, sizeMode: "exact", exactSize: 3000 }),
    ],
    preferencesConfirmed: false,
  };
  s.deliveryDemand!.modelVersion = 2;
  s.deliveryDemand!.distanceMix = { within1Km: 20, within2Km: 20, within2_5Km: 20, from2_5To4Km: 20, beyond4Km: 20, confirmed: true };
  s.deliveryDemand!.subjects = createDemandSubjects(s.deliveryDemand!.destinations);
  const r = calculateProfitDistribution(s);
  assert.ok(r, "应返回分布结果");
  assert.ok(r.deliveryFee.p10 <= r.deliveryFee.p50, `配送费 P10≤P50：${r.deliveryFee.p10} vs ${r.deliveryFee.p50}`);
  assert.ok(r.deliveryFee.p50 <= r.deliveryFee.p90, `配送费 P50≤P90：${r.deliveryFee.p50} vs ${r.deliveryFee.p90}`);
  assert.ok(r.contribution.p10 <= r.contribution.p90, "贡献利润 P10≤P90");
  assert.ok(Math.abs(r.totalWeight - 1) < 0.01, `权重合计应≈1，实际 ${r.totalWeight}`);
  assert.ok(r.totalCombos > 0, "应有有效组合");
  assert.ok(r.annualScenarios.conservative <= r.annualScenarios.baseline, "保守≤基准");
  assert.ok(r.annualScenarios.baseline <= r.annualScenarios.optimistic, "基准≤乐观");
});

test("calculateProfitDistribution：近目的地配送费低于远目的地", () => {
  const s = makeStore();
  s.deliveryDemand = {
    locationId: "l1",
    radiusKm: 4,
    destinations: [
      dest({ name: "近大学", kind: "students", routeDistanceKm: 0.5, sizeMode: "exact", exactSize: 10000 }),
    ],
    preferencesConfirmed: false,
  };
  s.deliveryDemand!.modelVersion = 2;
  s.deliveryDemand!.distanceMix = { confirmed: true } as never;
  s.deliveryDemand!.subjects = createDemandSubjects(s.deliveryDemand!.destinations);
  const near = calculateProfitDistribution(s)!;
  assert.ok(near, "近距离分布");

  s.deliveryDemand = {
    ...s.deliveryDemand,
    destinations: [
      dest({ name: "远大学", kind: "students", routeDistanceKm: 4.5, sizeMode: "exact", exactSize: 10000 }),
    ],
  };
  s.deliveryDemand!.subjects = createDemandSubjects(s.deliveryDemand!.destinations);
  const far = calculateProfitDistribution(s)!;
  assert.ok(far, "远距离分布");

  assert.ok(
    near.deliveryFee.weightedAvg < far.deliveryFee.weightedAvg,
    `近配送费 ${near.deliveryFee.weightedAvg} 应低于远 ${far.deliveryFee.weightedAvg}`,
  );
  assert.ok(
    near.contribution.weightedAvg > far.contribution.weightedAvg,
    `近贡献利润 ${near.contribution.weightedAvg} 应高于远 ${far.contribution.weightedAvg}`,
  );
});

test("calculateProfitDistribution：无目的地时仍可计算（回退基础档）", () => {
  const s = makeStore();
  // 不设置 deliveryDemand
  const r = calculateProfitDistribution(s);
  assert.ok(r, "无目的地时仍应返回分布（全部回退 2.5km 基础档）");
  assert.ok(r.deliveryFee.weightedAvg > 0, "配送费应大于 0");
  assert.ok(r.totalWeight > 0.9, "权重应基本覆盖");
});

test("calculateProfitDistribution：不消费其他选址的旧配送需求", () => {
  const s = makeStore();
  s.deliveryDemand = {
    locationId: "old-location",
    radiusKm: 4,
    destinations: [dest({ routeDistanceKm: 8, sizeMode: "exact", exactSize: 10000 })],
    preferencesConfirmed: false,
  };

  const stale = calculateProfitDistribution(s)!;
  delete s.deliveryDemand;
  const fallback = calculateProfitDistribution(s)!;
  assert.deepEqual(stale, fallback);
});

test("calculateProfitDistribution：客群购物篮偏好影响利润", () => {
  const s = makeStore();
  s.deliveryDemand = {
    locationId: "l1",
    radiusKm: 4,
    destinations: [dest({ name: "大学", kind: "students", routeDistanceKm: 1, sizeMode: "exact", exactSize: 10000 })],
    preferencesConfirmed: true,
    basketPreferences: {
      students: { b1: 1.0 }, // 学生全部买低价
      residents: { b2: 1.0 }, // 居民全部买主力
    },
  };
  s.deliveryDemand!.modelVersion = 2;
  s.deliveryDemand!.distanceMix = { confirmed: true } as never;
  s.deliveryDemand!.subjects = createDemandSubjects(s.deliveryDemand!.destinations);
  const withPref = calculateProfitDistribution(s)!;

  s.deliveryDemand = {
    ...s.deliveryDemand,
    basketPreferences: {
      students: { b2: 1.0 }, // 反转
      residents: { b1: 1.0 },
    },
  };
  const reversed = calculateProfitDistribution(s)!;

  // 学生占比 50%，偏好反转后应改变加权平均利润
  assert.notEqual(
    withPref.contribution.weightedAvg,
    reversed.contribution.weightedAvg,
    "偏好反转应改变利润",
  );
});

test("calculateProfitDistribution：组合利润使用每月销量阶段活动", () => {
  const s = makeStore();
  const noActivity = calculateProfitDistribution(s)!;
  const activity = {
    list: [{ id: "half", type: "discount" as const, rate: 0.5, merchantShare: 1 }],
    stackOrder: ["half"],
  };
  s.sales = s.sales.map((month) => ({ ...month, activities: activity }));

  const withMonthlyActivity = calculateProfitDistribution(s)!;

  assert.ok(withMonthlyActivity.contribution.weightedAvg < noActivity.contribution.weightedAvg);
});

test("calculateProfitDistribution：不完整数据返回 null", () => {
  const s = createEmptyStore("空店");
  assert.equal(calculateProfitDistribution(s), null, "无选址无客群");

  const s2 = makeStore();
  s2.profile = { ...s2.profile, audience: { ...s2.profile.audience!, confirmed: false } };
  assert.equal(calculateProfitDistribution(s2), null, "客群未确认");
});

test("unconfirmed subject model cannot feed financial route allocation", () => {
  const store = makeStore();
  store.deliveryDemand = { modelVersion: 2, locationId: "l1", destinations: [dest({ routeDistanceKm: 7 })], subjects: [], distanceMix: { confirmed: false } } as never;
  store.deliveryDemand!.subjects = createDemandSubjects(store.deliveryDemand!.destinations);
  assert.equal(calculateProfitDistribution(store), null);
});
