import { simpleProduct } from "./fixtures";
import test from "node:test";
import assert from "node:assert/strict";
import { createEmptyStore } from "../merchant-takeout/lib/defaults";
import type { MerchantStore } from "../merchant-takeout/lib/types";
import { buildOpeningCapital, calculateBasket } from "../merchant-takeout/lib/calculate";
import { applyAnnualForecast, calendarMonths } from "../merchant-takeout/lib/annual-forecast";
import type { AnnualSalesForecast, MonthIndex } from "../merchant-takeout/lib/types";

function store(): MerchantStore {
  const s = createEmptyStore("正确性店");
  s.profile = { ...s.profile, availableCapital: 60000, workingCapital: 10000 };
  s.locations = [{
    id: "l1", name: "店", address: "", lng: 0, lat: 0, deliveryRadius: 3,
    poi: [], competitors: "", competitorList: [], selected: true,
    costs: { annualRent: 22000, rentPaymentMonths: 12, deposit: 2000, depositRefundable: true, transferFee: 0, propertyFee: 0, agencyFee: 0, renovation: 5000, waterPrice: 0, waterUsage: 0, electricityPrice: 0, electricityUsage: 0, gasPrice: 0, gasUsage: 0, area: 30, floor: "", pickupConvenience: "", conditions: "" },
  }];
  s.costs.oneTime = { renovation: 5000, equipment: 5000, franchiseFee: 0, transferFee: 0, agencyFee: 0, license: 0, initialInventory: 2000, openingPromotion: 1000 };
  return s;
}

test("可退押金不计入不可回收成本（首批原料计入）", () => {
  const s = store();
  s.locations[0].costs.depositRefundable = true;
  const cap = buildOpeningCapital(s);
  assert.equal(cap.nonRecoverableCosts, 13000); // 5000+5000+2000 首批原料+1000 推广
  assert.equal(cap.deposit, 2000);
});

test("不可退押金计入不可回收成本", () => {
  const s = store();
  s.locations[0].costs.depositRefundable = false;
  const cap = buildOpeningCapital(s);
  assert.equal(cap.nonRecoverableCosts, 15000); // 13000 + 不可退押金 2000
  assert.equal(cap.openingCashRequirement, 15000 + 22000, "不可退押金只产生一次现金流出");
});

test("红包金额不超过剩余金额", () => {
  const s = store();
  s.products = [simpleProduct(s, "p1", "饭", 10, 5, 0, 1, 0)];
  s.platformRules = { ...s.platformRules, commissionRate: 0, commissionBase: { includeProduct: false, includePackagingFee: false, includeDeliveryFee: false }, merchantDeliveryFee: 0, customerDeliveryFee: 0, fixedServiceFee: 0 };
  const basket = { id: "b1", name: "b", items: [{ productId: "p1", quantity: 1 }], orderShare: 100 };
  const r = calculateBasket(basket, s.products, s.materials, s.platformRules, {
    list: [{ id: "rp", type: "redPacket", amount: 20, merchantShare: 1 }],
    stackOrder: ["rp"],
  });
  assert.equal(r.totalDiscount, 10, "红包 20 不应超过商品 10");
  assert.equal(r.settlement, 0, "结算不应因红包为负");
});

test("applyAnnualForecast 预算 0 时新增订单强制为 0", () => {
  const s = store();
  const months = calendarMonths("2026-09");
  const forecast: AnnualSalesForecast = {
    id: "f1", createdAt: Date.now(), sourceUpdatedAt: s.updatedAt,
    config: { openMonth: "2026-09", audience: { students: 40, workers: 30, residents: 20, shoppers: 5, other: 5, confirmed: true }, businessHours: ["lunch"] },
    months: [
      { monthIndex: 1, calendarMonth: "2026-09", conservative: 100, baseline: 200, optimistic: 300, promotionBudget: 0, promotionOrders: 5000, rampFactor: 0.45, audienceFactor: 1, categoryFactor: 1, seasonTags: [], reasons: [] },
      { monthIndex: 2, calendarMonth: "2026-10", conservative: 100, baseline: 200, optimistic: 300, promotionBudget: 100, promotionOrders: 20, rampFactor: 0.65, audienceFactor: 1, categoryFactor: 1, seasonTags: [], reasons: [] },
      ...Array.from({ length: 10 }, (_, i) => ({ monthIndex: (i + 3) as MonthIndex, calendarMonth: months[i + 2], conservative: 100, baseline: 200, optimistic: 300, promotionBudget: 0, promotionOrders: 0, rampFactor: 1, audienceFactor: 1, categoryFactor: 1, seasonTags: [], reasons: [] })),
    ],
    confidence: "low", basis: [], sources: [], assumptions: [], missing: [],
  };
  const applied = applyAnnualForecast(s, forecast);
  assert.equal(applied.sales[0].promotionOrders, 0, "预算 0 的月份新增订单应为 0");
  assert.equal(applied.annualForecast?.months[0].promotionOrders, 0, "采用的预测也应归零");
  assert.equal(applied.sales[1].promotionOrders, 20, "有预算的月份保留新增订单");
});
