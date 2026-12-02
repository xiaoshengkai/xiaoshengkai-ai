import test from "node:test";
import assert from "node:assert/strict";
import { createEmptyStore } from "../merchant-takeout/lib/defaults";
import type { MerchantStore } from "../merchant-takeout/lib/types";
import {
  describeEvidenceTarget,
  getEvidenceReviewItems,
} from "../merchant-takeout/lib/evidence-review";

function baseStore(): MerchantStore {
  const store = createEmptyStore("复核店");
  store.profile = { ...store.profile, category: "快餐便当", city: "杭州", availableCapital: 60000 };
  store.locations = [
    {
      id: "loc-1", name: "中山店", address: "某路", lng: 120, lat: 30, deliveryRadius: 3,
      poi: [], competitors: "", competitorList: [], selected: true,
      costs: { annualRent: 0, deposit: 0, depositRefundable: true, transferFee: 0, propertyFee: 0, agencyFee: 0, renovation: 0, waterPrice: 0, waterUsage: 0, electricityPrice: 0, electricityUsage: 0, gasPrice: 0, gasUsage: 0, area: 40, floor: "", pickupConvenience: "", conditions: "" },
    },
  ];
  store.staffing = { base: [{ id: "s1", role: "老板", count: 1, monthlySalary: 0 }], tiers: [] };
  store.products = [{ id: "p1", name: "招牌饭", price: 30, ingredientCost: 8, lossRate: 0.05, packagingCost: 1, packagingFee: 1 }];
  store.baskets = [{ id: "b1", name: "套餐", items: [{ productId: "p1", quantity: 1 }], orderShare: 100 }];
  store.platformRules = { ...store.platformRules, commissionRate: 0.1, confirmed: true };
  store.sales = [1, 2, 3, 4].map((m) => ({ monthIndex: m, naturalOrders: 500, promotionBudget: 0, promotionOrders: 0 }));
  return store;
}

test("describeEvidenceTarget 映射关卡/实体/字段/格式", () => {
  const store = baseStore();
  const rent = describeEvidenceTarget(store, "location:loc-1:annualRent");
  assert.equal(rent.levelId, 2);
  assert.equal(rent.groupLabel, "黄金选址");
  assert.equal(rent.entityLabel, "中山店");
  assert.equal(rent.fieldLabel, "年租金");
  assert.equal(rent.format, "money");

  const staff = describeEvidenceTarget(store, "staff:s1:monthlySalary");
  assert.equal(staff.levelId, 3);
  assert.equal(staff.entityLabel, "老板");

  const loss = describeEvidenceTarget(store, "product:p1:lossRate");
  assert.equal(loss.fieldLabel, "损耗率");
  assert.equal(loss.format, "percent");

  const orders = describeEvidenceTarget(store, "sales:4:naturalOrders");
  assert.equal(orders.levelId, 6);
  assert.equal(orders.entityLabel, "稳定期");
  assert.equal(orders.format, "count");
});

test("未确认工资 → 待确认状态与原因", () => {
  const store = baseStore();
  const staff = describeEvidenceTarget(store, "staff:s1:monthlySalary");
  assert.equal(staff.status, "unmarked");
  assert.equal(staff.value, 0);
  assert.match(staff.reason, /需要确认/);
});

test("getEvidenceReviewItems 覆盖线上 9 项：1 待确认工资 + 8 AI 销量", () => {
  const store = baseStore();
  store.sales = [1, 2, 3, 4].map((m) => ({
    monthIndex: m,
    naturalOrders: 500 * m,
    promotionBudget: 0,
    promotionOrders: 0,
  }));
  const items = getEvidenceReviewItems(store);
  const staffItems = items.filter((i) => i.target.startsWith("staff:"));
  const salesItems = items.filter((i) => i.target.startsWith("sales:"));
  assert.equal(staffItems.length, 1);
  assert.equal(staffItems[0].status, "unmarked");
  assert.equal(salesItems.length, 8);
  assert.ok(salesItems.every((i) => i.status === "unmarked" || i.status === "ai"));
});

test("AI 证据标记后复核项 status=ai", () => {
  const store = baseStore();
  store.fieldEvidence = {
    "sales:1:naturalOrders": { source: "ai", status: "confirmed", appliedValue: 500, confirmedAt: Date.now() },
  };
  const item = describeEvidenceTarget(store, "sales:1:naturalOrders");
  assert.equal(item.status, "ai");
  assert.equal(item.sourceLabel, "AI 预测");
});

test("删除商品后复核清单不出现孤儿项", () => {
  const store = baseStore();
  store.fieldEvidence = {
    "product:p1:lossRate": { source: "ai", status: "confirmed", appliedValue: 0.05, confirmedAt: Date.now() },
  };
  store.products = [];
  const items = getEvidenceReviewItems(store);
  assert.ok(!items.some((i) => i.target.startsWith("product:")));
});
