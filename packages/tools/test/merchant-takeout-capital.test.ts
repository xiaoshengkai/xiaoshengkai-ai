import { simpleProduct } from "./fixtures";
import test from "node:test";
import assert from "node:assert/strict";
import { createEmptyStore } from "../merchant-takeout/lib/defaults";
import type { MerchantStore, StoreLocation } from "../merchant-takeout/lib/types";
import {
  buildOpeningCapital,
  rentCashPayments,
  calculateSimulation,
  buildPhases,
  type SimulationPhase,
} from "../merchant-takeout/lib/calculate";

function loc(over: Partial<StoreLocation> = {}): StoreLocation {
  return {
    id: "l1", name: "店", address: "", lng: 0, lat: 0, deliveryRadius: 3,
    poi: [], competitors: "", competitorList: [], selected: true,
    costs: {
      annualRent: 22000, rentPaymentMonths: 12, deposit: 2000, depositRefundable: true,
      transferFee: 0, propertyFee: 0, agencyFee: 0, renovation: 5000,
      waterPrice: 0, waterUsage: 0, electricityPrice: 0, electricityUsage: 0,
      gasPrice: 0, gasUsage: 0, area: 0, floor: "", pickupConvenience: "", conditions: "",
    },
    ...over,
  };
}

function baseStore(): MerchantStore {
  const store = createEmptyStore("资金店");
  store.profile = { ...store.profile, availableCapital: 60000, workingCapital: 10000 };
  store.locations = [loc()];
  store.costs.oneTime = {
    renovation: 5000, equipment: 5000, franchiseFee: 0, transferFee: 0,
    agencyFee: 0, license: 0, initialInventory: 2000, openingPromotion: 1000,
  };
  store.costs.monthlyFixed = { ...store.costs.monthlyFixed, rent: 22000 / 12 };
  store.products = [simpleProduct(store, "p1", "饭", 10, 0, 0, 0, 0)];
  store.baskets = [{ id: "b1", name: "套餐", items: [{ productId: "p1", quantity: 1 }], orderShare: 100 }];
  store.platformRules = { ...store.platformRules, commissionRate: 0, confirmed: true };
  store.loss = { orderLossRate: 0, lossAmountPerOrder: 0, confirmed: true };
  store.tax = { rate: 0, base: "preTaxProfit", confirmed: true };
  store.staffing = { base: [], tiers: [] };
  return store;
}

test("buildOpeningCapital 一年付：开业前现金需求 37,000（含首批原料 2,000），余额 23,000，安全余量 13,000", () => {
  const cap = buildOpeningCapital(baseStore());
  assert.equal(cap.nonRecoverableCosts, 13000); // 5000+5000+2000 首批原料+1000 推广
  assert.equal(cap.initialRentPayment, 22000);
  assert.equal(cap.deposit, 2000);
  assert.equal(cap.openingCashRequirement, 37000);
  assert.equal(cap.cashAfterOpening, 23000);
  assert.equal(cap.workingCapitalReserve, 10000);
  assert.equal(cap.safetyHeadroom, 13000);
});

test("buildOpeningCapital 按季付：首期只付 3 个月租金", () => {
  const store = baseStore();
  store.locations = [loc({ costs: { ...loc().costs, rentPaymentMonths: 3 } })];
  const cap = buildOpeningCapital(store);
  assert.equal(cap.initialRentPayment, 22000 / 4);
  assert.equal(cap.openingCashRequirement, 13000 + 22000 / 4 + 2000);
});

test("rentCashPayments 一年付首年内无续付，按季付在 4/7/10 月续付", () => {
  const monthly = 1000;
  const annual = rentCashPayments(12, monthly, 12);
  assert.equal(annual.reduce((s, x) => s + x, 0), 0);

  const quarterly = rentCashPayments(3, monthly, 12);
  assert.deepEqual(quarterly.filter((x) => x > 0).map((x) => x / monthly), [3, 3, 3]);

  const monthlyPay = rentCashPayments(1, monthly, 12);
  assert.equal(monthlyPay.reduce((s, x) => s + x, 0), 11 * monthly);
});

test("calculateSimulation 一年付：现金净流入=净利+月租，双回本口径", () => {
  const store = baseStore();
  store.sales = Array.from({ length: 12 }, (_, i) => ({ monthIndex: i + 1, calendarMonth: `2026-${String(i + 1).padStart(2, "0")}`, naturalOrders: 200, promotionBudget: 0, promotionOrders: 0 }));

  // 200 单 × 贡献 10 = 2000；月租 1833.33；净利 = 166.67；现金净流入 = 166.67 + 1833.33 = 2000
  const sim = calculateSimulation(store, buildPhases(store));

  assert.equal(sim.openingCapital.openingCashRequirement, 37000);
  assert.equal(sim.openingCapital.cashAfterOpening, 23000);
  assert.equal(sim.minCash, 23000);
  assert.equal(sim.minSafetyHeadroom, 13000);

  const first = sim.months[0];
  assert.ok(Math.abs(first.result.netProfit - 166.66666666666669) < 0.01);
  assert.ok(Math.abs(first.cashNetInflow - 2000) < 0.01);

  // 累计净利覆盖 13000 需 13000/166.67 ≈ 78 个月 → 12 个月内未回本
  assert.equal(sim.setupPaybackMonths, null);
  // 累计现金恢复到 60000：23000 + 2000×k ≥ 60000 → k≥18.5 → 12 个月内未回本
  assert.equal(sim.cashRecoveryMonths, null);
});

test("calculateSimulation 现金回收期锚点", () => {
  const store = baseStore();
  store.profile = { ...store.profile, availableCapital: 20000, workingCapital: 0 };
  store.locations = [loc({ costs: { ...loc().costs, annualRent: 12000, rentPaymentMonths: 12, deposit: 0 } })];
  store.costs.oneTime = {
    renovation: 5000, equipment: 0, franchiseFee: 0, transferFee: 0,
    agencyFee: 0, license: 0, initialInventory: 0, openingPromotion: 0,
  };
  store.costs.monthlyFixed = { ...store.costs.monthlyFixed, rent: 1000 };
  // 净利 = 300单×10 - 1000 = 2000；现金净流入 = 2000 + 1000 = 3000
  store.sales = Array.from({ length: 12 }, (_, i) => ({ monthIndex: i + 1, naturalOrders: 300, promotionBudget: 0, promotionOrders: 0 }));

  const sim = calculateSimulation(store, buildPhases(store));
  // 开业前需求 5000+12000=17000，余额 3000；累计净利覆盖 5000 → 2000/月 → 第 3 月
  assert.equal(sim.setupPaybackMonths, 3);
  // 累计现金恢复到 20000：3000 + 3000×k ≥ 20000 → k≥5.67 → 第 6 月
  assert.equal(sim.cashRecoveryMonths, 6);
});
