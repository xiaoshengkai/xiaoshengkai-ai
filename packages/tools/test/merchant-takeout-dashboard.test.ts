import { simpleProduct } from "./fixtures";
import test from "node:test";
import assert from "node:assert/strict";
import { createEmptyStore } from "../merchant-takeout/lib/defaults";
import type { MerchantStore } from "../merchant-takeout/lib/types";
import { buildAnnualPLSummary, buildDecisionDashboard } from "../merchant-takeout/lib/report-dashboard";
import { parseReportJson } from "../merchant-takeout/lib/report";

function makeStore(): MerchantStore {
  const store = createEmptyStore("看板店");
  store.profile = { ...store.profile, city: "杭州", category: "快餐便当", availableCapital: 60000, workingCapital: 10000, targetNetProfit: 15000, experience: "3年餐饮" };
  store.locations = [{
    id: "l1", name: "店", address: "", lng: 120, lat: 30, deliveryRadius: 3,
    poi: ["某大学", "某写字楼"], competitors: "", competitorList: [], selected: true,
    costs: { annualRent: 22000, rentPaymentMonths: 12, deposit: 2000, depositRefundable: true, transferFee: 0, propertyFee: 0, agencyFee: 0, renovation: 5000, waterPrice: 0, waterUsage: 0, electricityPrice: 0, electricityUsage: 0, gasPrice: 0, gasUsage: 0, area: 30, floor: "", pickupConvenience: "", conditions: "" },
  }];
  store.costs.oneTime = { renovation: 5000, equipment: 5000, franchiseFee: 0, transferFee: 0, agencyFee: 0, license: 0, initialInventory: 2000, openingPromotion: 1000 };
  store.costs.monthlyFixed = { ...store.costs.monthlyFixed, rent: 22000 / 12 };
  store.products = [simpleProduct(store, "p1", "饭", 30, 8, 0.1, 1, 1)];
  store.baskets = [{ id: "b1", name: "套餐", items: [{ productId: "p1", quantity: 1 }], orderShare: 100 }];
  store.platformRules = { ...store.platformRules, commissionRate: 0.1, confirmed: true };
  store.staffing = { base: [{ id: "s1", role: "老板", count: 1, monthlySalary: 3000 }], tiers: [] };
  store.loss = { orderLossRate: 0, lossAmountPerOrder: 0, confirmed: true };
  store.tax = { rate: 0, base: "preTaxProfit", confirmed: true };
  store.profile = { ...store.profile, audience: { students: 40, workers: 35, residents: 15, shoppers: 5, other: 5, confirmed: true }, businessHours: ["lunch", "dinner"], openMonth: "2026-09" };
  store.sales = Array.from({ length: 12 }, (_, i) => ({ monthIndex: i + 1, calendarMonth: `2026-${String((i + 9) % 12 + 1).padStart(2, "0")}`, naturalOrders: 1000 + i * 100, promotionBudget: 0, promotionOrders: 0 }));
  return store;
}

test("buildDecisionDashboard 恰好 5 个维度", () => {
  const d = buildDecisionDashboard(makeStore());
  const ids = d.dimensions.map((x) => x.id);
  assert.deepEqual(ids, ["capital", "profitability", "demand", "unitEconomics", "execution"]);
  assert.equal(d.topMetrics.length, 4);
});

test("buildDecisionDashboard 资金维度含开业前现金需求 37,000（含首批原料）", () => {
  const d = buildDecisionDashboard(makeStore());
  const capital = d.dimensions.find((x) => x.id === "capital")!;
  const need = capital.metrics.find((m) => m.label === "开业前现金需求");
  assert.ok(need, "应有开业前现金需求");
  assert.equal(need.value, "¥ 37,000.00");
});

test("单位经济维度同时展示单笔贡献利润与单笔净利润", () => {
  const d = buildDecisionDashboard(makeStore());
  const unit = d.dimensions.find((x) => x.id === "unitEconomics")!;
  const labels = unit.metrics.map((m) => m.label);
  assert.ok(labels.includes("单笔贡献利润（未扣人工和固定成本）"));
  const netMetric = unit.metrics.find((m) => m.label === "单笔净利润（已扣人工/固定/税费）");
  assert.ok(netMetric, "应展示单笔净利润");
  assert.notEqual(netMetric.value, "—", "销量已配置时净利润应可算");
  assert.match(netMetric.value, /\/单$/);
});

test("年度损益无活动基线同时清除销量月份活动", () => {
  const store = makeStore();
  const activity = {
    list: [{ id: "half", type: "discount" as const, rate: 0.5, merchantShare: 1 }],
    stackOrder: ["half"],
  };
  store.sales = store.sales.map((month) => ({ ...month, activities: activity }));

  const summary = buildAnnualPLSummary(store)!;

  assert.ok(summary.baselineNet > summary.netProfit);
  assert.ok(summary.baselineContribution > summary.contribution);
  assert.equal(summary.activityImpact, summary.netProfit - summary.baselineNet);
  assert.equal(
    summary.breakevenIncrementalOrders,
    Math.ceil(Math.abs(summary.activityImpact) / summary.perOrderContribution),
  );
});

test("parseReportJson 缺维度时拒绝，不自动补 ready", () => {
  const json = JSON.stringify({
    feasibility: "较可行",
    headline: "整体可行",
    dimensions: [{ id: "capital", status: "ready", headline: "资金够", explanation: "够用", evidence: ["依据1"] }],
    topActions: [
      { priority: 3, action: "c", reason: "r", metric: "m" },
      { priority: 1, action: "a", reason: "r", metric: "m" },
      { priority: 2, action: "b", reason: "r", metric: "m" },
      { priority: 4, action: "d", reason: "r", metric: "m" },
    ],
  });
  const r = parseReportJson(json);
  assert.equal(r, null);
});

test("parseReportJson 拒绝 AI 输出未知字段", () => {
  const dimensions = ["capital", "profitability", "demand", "unitEconomics", "execution"].map((id) => ({
    id, status: "ready", headline: id, explanation: "ok", evidence: [], extra: true,
  }));
  assert.equal(parseReportJson(JSON.stringify({ feasibility: "较可行", headline: "ok", dimensions, topActions: [] })), null);
});

test("parseReportJson 非法 JSON 返回 null", () => {
  assert.equal(parseReportJson("不是json"), null);
});
