import test from "node:test";
import assert from "node:assert/strict";
import { createEmptyStore } from "../merchant-takeout/lib/defaults";
import type { MerchantStore, PlatformRules } from "../merchant-takeout/lib/types";
import { calculateBasket, calculateMonth, buildPhases, calculateSimulation, buildOpeningCapital } from "../merchant-takeout/lib/calculate";
import { simpleProduct } from "./fixtures";

/**
 * 资金恒等式测试：确保各阶段推演表的每一行都满足完整资金链。
 *
 * 顾客实付 + 平台补贴 - 平台服务费 - 商家配送费 = 商家结算
 * 商家结算 - 食材 - 损耗 - 包装耗材 = 贡献利润
 * 贡献利润 - 推广 - 人工 - 固定成本 - 订单损失 = 税前利润
 * 税前利润 - 税费 = 税后利润
 */

function makeStore(): MerchantStore {
  const s = createEmptyStore("恒等店");
  s.profile = { ...s.profile, availableCapital: 60000, workingCapital: 10000, city: "杭州", category: "炸鸡汉堡" };
  s.locations = [{
    id: "l1", name: "店", address: "", lng: 120, lat: 30, deliveryRadius: 3,
    poi: [], competitors: "", competitorList: [], selected: true,
    costs: {
      annualRent: 22000, rentPaymentMonths: 12, deposit: 2000, depositRefundable: true,
      transferFee: 0, propertyFee: 0, agencyFee: 0, renovation: 5000,
      waterPrice: 7, waterUsage: 5, electricityPrice: 1.1, electricityUsage: 500,
      gasPrice: 0, gasUsage: 0, area: 30, floor: "", pickupConvenience: "", conditions: "",
    },
  }];
  s.costs.oneTime = { renovation: 10000, equipment: 10000, franchiseFee: 0, transferFee: 0, agencyFee: 0, license: 0, initialInventory: 2000, openingPromotion: 1000 };
  s.products = [
    simpleProduct(s, "p1", "主推套餐", 22.88, 2.31, 0.05, 0.5, 1),
    simpleProduct(s, "p2", "穷鬼套餐", 14.99, 1.82, 0.08, 0.5, 1),
  ];
  s.baskets = [
    { id: "b1", name: "A", items: [{ productId: s.products[0].id, quantity: 1 }], orderShare: 40 },
    { id: "b2", name: "B", items: [{ productId: s.products[0].id, quantity: 1 }], orderShare: 20 },
    { id: "b3", name: "C", items: [{ productId: s.products[0].id, quantity: 1 }], orderShare: 20 },
    { id: "b4", name: "D", items: [{ productId: s.products[1].id, quantity: 1 }], orderShare: 20 },
  ];
  s.platformRules = {
    platform: "taobao-flash",
    commissionRate: 0.08,
    fixedServiceFee: 0,
    merchantDeliveryFee: 3,
    customerDeliveryFee: 0,
    deliveryPricing: { mode: "distance", baseDistanceKm: 2.5, baseFee: 2.2, tiers: [{ fromKm: 2.5, toKm: null, stepKm: 0.1, feePerStep: 0.16 }], maxDistanceKm: 3, roundMode: "ceil" },
    nightOrderShare: 0.2,
    commissionBase: { includeProduct: true, includePackagingFee: true, includeDeliveryFee: false },
    discountBeforeCommission: false,
    confirmed: true,
    source: {},
  } as PlatformRules;
  s.staffing = {
    base: [{ role: "PB", count: 1, monthlySalary: 3000, id: "s1" }],
    tiers: [
      { minMonthlyOrders: 1000, members: [{ role: "店员", count: 1, monthlySalary: 1500, id: "s2" }] },
      { minMonthlyOrders: 2000, members: [{ role: "店员", count: 1, monthlySalary: 1500, id: "s3" }] },
    ],
  };
  s.loss = { orderLossRate: 0, lossAmountPerOrder: 0, confirmed: true };
  s.tax = { rate: 0, base: "preTaxProfit", confirmed: true };
  s.sales = [
    { monthIndex: 1, calendarMonth: "2026-03", naturalOrders: 788, promotionBudget: 0, promotionOrders: 0 },
    { monthIndex: 2, calendarMonth: "2026-04", naturalOrders: 2165, promotionBudget: 0, promotionOrders: 0 },
    { monthIndex: 3, calendarMonth: "2026-05", naturalOrders: 1363, promotionBudget: 500, promotionOrders: 50 },
  ];
  s.costs.monthlyFixed = { ...s.costs.monthlyFixed, rent: 22000 / 12, utilities: 585, network: 58 };
  return s;
}

function checkIdentities(m: ReturnType<typeof calculateMonth>, label: string) {
  const eps = 0.05;
  // 恒等式 1：顾客实付 + 平台补贴 - 平台服务费 - 商家配送费 = 商家结算
  const settlementCheck = m.customerPaymentRevenue + m.platformSubsidyRevenue - m.commissionCost - m.fixedServiceFeeCost - m.deliveryCost;
  assert.ok(
    Math.abs(settlementCheck - m.settlementRevenue) < eps,
    `${label} 恒等式1失败: 计算=${settlementCheck.toFixed(2)} vs 结算=${m.settlementRevenue.toFixed(2)}`,
  );

  // 恒等式 2：商家结算 - 食材 - 损耗 - 包装 - 商家优惠 = 贡献利润（+推广）
  const contributionCheck = m.settlementRevenue - m.foodCost - m.lossCost - m.packagingCost;
  assert.ok(
    Math.abs(contributionCheck - m.grossContribution) < eps,
    `${label} 恒等式2失败: 计算=${contributionCheck.toFixed(2)} vs 贡献=${m.grossContribution.toFixed(2)}`,
  );

  // 恒等式 3：贡献利润 - 推广 - 人工 - 固定成本 - 订单损失 = 税前利润
  const preTaxCheck = m.grossContribution - m.promotionCost - m.laborCost - m.fixedCost - m.orderLossCost;
  assert.ok(
    Math.abs(preTaxCheck - m.preTaxProfit) < eps,
    `${label} 恒等式3失败: 计算=${preTaxCheck.toFixed(2)} vs 税前=${m.preTaxProfit.toFixed(2)}`,
  );

  // 恒等式 4：税前利润 - 税费 = 税后利润
  assert.ok(
    Math.abs(m.preTaxProfit - m.tax - m.netProfit) < eps,
    `${label} 恒等式4失败`,
  );

  // 恒等式 5：顾客实付 = 商品原价 + 包装费 + 配送费 - 优惠
  const customerCheck = m.grossRevenue + m.packagingIncome + m.deliveryIncome - m.merchantDiscountCost - m.platformSubsidyRevenue;
  assert.ok(
    Math.abs(customerCheck - m.customerPaymentRevenue) < eps,
    `${label} 恒等式5失败: 计算=${customerCheck.toFixed(2)} vs 实付=${m.customerPaymentRevenue.toFixed(2)}`,
  );
}

test("无活动时各月资金恒等式成立", () => {
  const s = makeStore();
  for (const phase of buildPhases(s)) {
    const m = calculateMonth(s, { naturalOrders: phase.naturalOrders, promotionOrders: phase.promotionOrders, promotionBudget: phase.promotionBudget, activities: { list: [], stackOrder: [] } });
    checkIdentities(m, `无活动·${phase.label}`);
  }
});

test("有吃货卡时各月资金恒等式成立", () => {
  const s = makeStore();
  s.activities = {
    list: [{ id: "fc1", type: "superFoodieCard", threshold: 20, baseMerchantSubsidy: 5, basePlatformSubsidy: 0, boostMerchantSubsidy: 0 }],
    stackOrder: ["fc1"],
  };
  for (const phase of buildPhases(s)) {
    const m = calculateMonth(s, { naturalOrders: phase.naturalOrders, promotionOrders: phase.promotionOrders, promotionBudget: phase.promotionBudget, activities: s.activities });
    checkIdentities(m, `吃货卡·${phase.label}`);
  }
});

test("吃货卡+满减+红包叠加时资金恒等式成立", () => {
  const s = makeStore();
  s.activities = {
    list: [
      { id: "fc1", type: "superFoodieCard", threshold: 20, baseMerchantSubsidy: 5, basePlatformSubsidy: 0, boostMerchantSubsidy: 0 },
      { id: "fr1", type: "fullReduction", threshold: 20, reduction: 3, merchantShare: 1 },
      { id: "rp1", type: "redPacket", amount: 2, merchantShare: 0.5 },
    ],
    stackOrder: ["fc1", "fr1", "rp1"],
  };
  for (const phase of buildPhases(s)) {
    const m = calculateMonth(s, { naturalOrders: phase.naturalOrders, promotionOrders: phase.promotionOrders, promotionBudget: phase.promotionBudget, activities: s.activities });
    checkIdentities(m, `叠加·${phase.label}`);
  }
});

test("calculateBasket 层面恒等式：顾客实付+补贴-费=结算", () => {
  const s = makeStore();
  s.activities = {
    list: [{ id: "fc1", type: "superFoodieCard", threshold: 20, baseMerchantSubsidy: 5, basePlatformSubsidy: 2, boostMerchantSubsidy: 0 }],
    stackOrder: ["fc1"],
  };
  for (const b of s.baskets) {
    const r = calculateBasket(b, s.products, s.materials, s.platformRules, s.activities);
    assert.ok(
      Math.abs(r.customerPayment + r.platformSubsidy - r.platformFee - r.merchantDeliveryCost - r.settlement) < 0.01,
      `购物篮 ${b.name} 恒等式失败`,
    );
    // 贡献 = 结算 - 变动成本
    assert.ok(
      Math.abs(r.settlement - r.foodCost - r.lossCost - r.packagingCost - r.contribution) < 0.01,
      `购物篮 ${b.name} 贡献恒等式失败`,
    );
  }
});

test("开业资金包含首批原料，现金回收不受影响", () => {
  const s = makeStore();
  const cap = buildOpeningCapital(s);
  // 不可回收 = 装修10000 + 设备10000 + 首批2000 + 推广1000 = 23000
  // 但选址里 renovation=5000 优先于 oneTime.renovation=10000 → 装修按 5000 算 = 18000
  assert.equal(cap.nonRecoverableCosts, 18000);
  assert.equal(cap.openingCashRequirement, 18000 + 22000 + 2000); // + 首期年租 + 押金
  assert.equal(cap.cashAfterOpening, 60000 - 42000);

  // 首批原料不进入月利润（只进开业现金）
  const m = calculateMonth(s, { naturalOrders: 1000, promotionOrders: 0, promotionBudget: 0, activities: { list: [], stackOrder: [] } });
  // 固定成本不含首批原料（房租1833.33 + 水电气585 + 网络58 = 2476.33）
  assert.ok(Math.abs(m.fixedCost - (22000 / 12 + 585 + 58)) < 0.01);
});
