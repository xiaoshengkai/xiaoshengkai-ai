import test from "node:test";
import assert from "node:assert/strict";
import { createEmptyStore } from "../merchant-takeout/lib/defaults";
import type { MerchantStore } from "../merchant-takeout/lib/types";
import { calculateSimulation, buildPhases, calculateMonth, buildOpeningCapital, calculateAnnualSummary } from "../merchant-takeout/lib/calculate";
import { foodieCardAmounts } from "../merchant-takeout/lib/foodie-card";
import { simpleProduct } from "./fixtures";

/**
 * 基准回归测试：复制线上店铺（旺拾聚炸鸡）的真实数据。
 * 12 个月合计 17,678 单，用于防止任何计算改动破坏资金链。
 *
 * 手算锚点（无活动时）：
 *   营业额    ¥383,647.96
 *   净利润    ¥176,268.88（单均 ¥9.97）
 *   开业资金  ¥42,000（含首批原料 ¥2,000）
 *
 * 吃货卡（门槛 20 / 商家补 5 / 平台 0）时：
 *   年度商家补贴 ≈ ¥70,712（80% 订单 ≥ 20 元）
 *   净利润      ≈ ¥105,557
 */

const SALES: Array<[string, number]> = [
  ["2026-03", 788],
  ["2026-04", 1196],
  ["2026-05", 1563],
  ["2026-06", 1400],
  ["2026-07", 1127],
  ["2026-08", 1108],
  ["2026-09", 2162],
  ["2026-10", 2165],
  ["2026-11", 1795],
  ["2026-12", 1731],
  ["2026-01", 1280],
  ["2026-02", 1363],
];

const TOTAL_ORDERS = SALES.reduce((s, [, o]) => s + o, 0); // 17,678

function makeWangStore(): MerchantStore {
  const s = createEmptyStore("旺拾聚炸鸡");
  s.profile = { ...s.profile, availableCapital: 60000, workingCapital: 10000, city: "绍兴", category: "炸鸡汉堡" };
  s.locations = [{
    id: "l1", name: "皋埠银兴路", address: "", lng: 120.65, lat: 29.99, deliveryRadius: 3,
    poi: [], competitors: "", competitorList: [], selected: true,
    costs: {
      annualRent: 22000, rentPaymentMonths: 12, deposit: 2000, depositRefundable: true,
      transferFee: 0, propertyFee: 0, agencyFee: 0, renovation: 5000,
      waterPrice: 7, waterUsage: 5, electricityPrice: 1.1, electricityUsage: 500,
      gasPrice: 0, gasUsage: 0, area: 30, floor: "", pickupConvenience: "", conditions: "",
    },
  }];
  s.costs.oneTime = { renovation: 10000, equipment: 10000, franchiseFee: 0, transferFee: 0, agencyFee: 0, license: 0, initialInventory: 2000, openingPromotion: 1000 };
  s.costs.monthlyFixed = { rent: 22000 / 12, utilities: 585, property: 0, network: 58, garbage: 0, other: 0 };

  // 物料
  s.materials = [
    { id: "m1", name: "翅根", kind: "ingredient", unit: "个", unitCost: 0.66, lossRate: 0.05 },
    { id: "m2", name: "无骨鸡肉", kind: "ingredient", unit: "个", unitCost: 0.33, lossRate: 0.05 },
    { id: "m3", name: "鸡米花", kind: "ingredient", unit: "个", unitCost: 1, lossRate: 0.18 },
    { id: "m7", name: "酱料", kind: "packaging", unit: "份", unitCost: 0.2, lossRate: 0 },
    { id: "m8", name: "包装盒", kind: "packaging", unit: "个", unitCost: 0.3, lossRate: 0 },
  ];

  // 商品（对齐线上实际售价与配方——4 个商品全部录入）
  s.products = [
    { id: "p1", type: "combo", name: "主推套餐", price: 22.88, packagingFee: 1,
      recipe: [
        { materialId: "m1", quantity: 2 },
        { materialId: "m2", quantity: 3 },
        { materialId: "m7", quantity: 1 },
        { materialId: "m8", quantity: 1 },
      ] },
    { id: "p2", type: "combo", name: "翅根套餐", price: 23.88, packagingFee: 1,
      recipe: [
        { materialId: "m1", quantity: 5 },
        { materialId: "m7", quantity: 1 },
        { materialId: "m8", quantity: 1 },
      ] },
    { id: "p3", type: "combo", name: "无骨套餐", price: 23.88, packagingFee: 1,
      recipe: [
        { materialId: "m2", quantity: 8 },
        { materialId: "m7", quantity: 1 },
        { materialId: "m8", quantity: 1 },
      ] },
    { id: "p4", type: "combo", name: "穷鬼套餐", price: 14.99, packagingFee: 1,
      recipe: [
        { materialId: "m1", quantity: 1 },
        { materialId: "m2", quantity: 1 },
        { materialId: "m3", quantity: 1 },
        { materialId: "m8", quantity: 1 },
        { materialId: "m7", quantity: 1 },
      ] },
  ];

  // 购物篮（对齐线上占比——4 个购物篮对应 4 个商品）
  s.baskets = [
    { id: "b1", name: "t1", items: [{ productId: "p1", quantity: 1 }], orderShare: 40 },
    { id: "b2", name: "t2", items: [{ productId: "p2", quantity: 1 }], orderShare: 20 },
    { id: "b3", name: "t3", items: [{ productId: "p3", quantity: 1 }], orderShare: 20 },
    { id: "b4", name: "t4", items: [{ productId: "p4", quantity: 1 }], orderShare: 20 },
  ];

  // 平台规则（对齐线上配置）
  s.platformRules = {
    platform: "taobao-flash",
    commissionRate: 0.08,
    fixedServiceFee: 0,
    customerDeliveryFee: 0,
    deliveryPricing: { mode: "distance", baseDistanceKm: 2.5, baseFee: 2.2, tiers: [{ fromKm: 2.5, toKm: null, stepKm: 0.1, feePerStep: 0.16 }], maxDistanceKm: 3, roundMode: "ceil" },
    nightOrderShare: 0.2,
    commissionBase: { includeProduct: true, includePackagingFee: true, includeDeliveryFee: false },
    discountBeforeCommission: false,
    confirmed: true,
    source: {},
  } as MerchantStore["platformRules"];

  // 人员（对齐线上）
  s.staffing = {
    base: [{ role: "PB", count: 1, monthlySalary: 3000, id: "s1" }],
    tiers: [
      { minMonthlyOrders: 1000, members: [{ role: "店员", count: 1, monthlySalary: 1500, id: "s2" }] },
      { minMonthlyOrders: 2000, members: [{ role: "店员", count: 1, monthlySalary: 1500, id: "s3" }] },
    ],
  };
  s.loss = { orderLossRate: 0, lossAmountPerOrder: 0, confirmed: true };
  s.tax = { rate: 0, base: "preTaxProfit", confirmed: true };
  s.sales = SALES.map(([cm, orders], i) => ({ monthIndex: i + 1, calendarMonth: cm, naturalOrders: orders, promotionBudget: 0, promotionOrders: 0 }));
  return s;
}

test("线上基准：无活动年度净利润 ¥176,268.89，单均 ¥9.97", () => {
  const s = makeWangStore();
  const annual = calculateAnnualSummary(s);
  assert.ok(annual, "年度汇总应可计算");
  assert.ok(Math.abs(annual.annualNetProfit - 176268.89) < 0.01, `年度净利润应为 176,268.89，实际 ${annual.annualNetProfit.toFixed(2)}`);
  const perOrder = annual.annualNetProfit / TOTAL_ORDERS;
  assert.ok(Math.abs(perOrder - 9.97) < 0.01, `单均净利润应为约 9.97，实际 ${perOrder.toFixed(2)}`);
  assert.ok(Math.abs(annual.annualRevenue - 383647.96) < 1, `营业额应为 383,647.96，实际 ${annual.annualRevenue.toFixed(2)}`);
});

test("线上基准：开业资金 ¥42,000（含首批原料 ¥2,000）", () => {
  const s = makeWangStore();
  const cap = buildOpeningCapital(s);
  // 选址装修5000 优先 → 不可回收 = 5000+10000+2000+1000 = 18000
  assert.equal(cap.nonRecoverableCosts, 18000);
  assert.equal(cap.openingCashRequirement, 42000); // + 首期年租22000 + 押金2000
  assert.equal(cap.cashAfterOpening, 18000);
});

test("线上基准：吃货卡开启后年度商家补贴约 ¥70,712", () => {
  const s = makeWangStore();
  s.activities = {
    list: [{ id: "fc", type: "superFoodieCard", threshold: 20, baseMerchantSubsidy: 5, basePlatformSubsidy: 0, boostMerchantSubsidy: 0 }],
    stackOrder: ["fc"],
  };
  // 主推 80% ≥ 20 → 触发；穷鬼 20% < 20 → 不触发
  const annual = calculateAnnualSummary(s);
  assert.ok(annual, "年度汇总应可计算");
  assert.ok(
    Math.abs(annual.annualNetProfit - (176268.88 - 70712)) < 1,
    `吃货卡后净利润应为约 ${(176268.88 - 70712).toFixed(0)}，实际 ${annual.annualNetProfit.toFixed(2)}`,
  );
});

test("线上基准：吃货卡按订单金额正确触发（22.88 触发 / 14.99 不触发）", () => {
  const card = { threshold: 20, baseMerchantSubsidy: 5, basePlatformSubsidy: 0, boostMerchantSubsidy: 0 };
  const r1 = foodieCardAmounts(card, 22.88);
  assert.equal(r1.merchantTotal, 5);
  assert.equal(r1.platformTotal, 0);
  const r2 = foodieCardAmounts(card, 14.99);
  assert.equal(r2.total, 0);
  const r3 = foodieCardAmounts(card, 20);
  assert.equal(r3.merchantTotal, 5); // 恰达门槛
});

test("线上基准：3 月手算全对账", () => {
  const s = makeWangStore();
  const m = calculateMonth(s, { naturalOrders: 788, promotionOrders: 0, promotionBudget: 0, activities: { list: [], stackOrder: [] } });
  assert.ok(Math.abs(m.grossRevenue - 17101.18) < 1, `3月营业额应为 17,101.18，实际 ${m.grossRevenue.toFixed(2)}`);
  assert.ok(Math.abs(m.settlementRevenue - 14015.24) < 1, `3月结算收入应约 14,015.24，实际 ${m.settlementRevenue.toFixed(2)}`);
  assert.ok(Math.abs(m.netProfit - 6045.68) < 1, `3月净利润应约 6,045.68，实际 ${m.netProfit.toFixed(2)}`);
});

test("线上基准：12 个月现金余额累计正确", () => {
  const s = makeWangStore();
  const sim = calculateSimulation(s, buildPhases(s));
  assert.equal(sim.months.length, 12);
  // 一年付租：月净利已扣房租但现金未付 → 现金净流入 = 净利 + 月租
  // 第一个月: 18000 + 6045.68 + 1833.33 = 25879.01
  const firstCash = sim.cumulativeCash[0];
  assert.ok(Math.abs(firstCash - 25879.01) < 1, `第一个月现金余额应约 25,879.01，实际 ${firstCash.toFixed(2)}`);
  // 年末: 18000 + 176268.89 + 22000(全年加回房租) = 216268.89
  const lastCash = sim.cumulativeCash[sim.cumulativeCash.length - 1];
  assert.ok(Math.abs(lastCash - 216268.89) < 1, `年末现金余额应约 216,268.89，实际 ${lastCash.toFixed(2)}`);
});
