import test from "node:test";
import assert from "node:assert/strict";
import { createEmptyStore } from "../merchant-takeout/lib/defaults";
import type { MerchantStore, AnnualForecastConfig } from "../merchant-takeout/lib/types";
import {
  calendarMonths,
  buildAnnualMonths,
  parseAnnualJson,
  applyAnnualForecast,
  predictAnnualForecast,
} from "../merchant-takeout/lib/annual-forecast";

function makeStore(): MerchantStore {
  const store = createEmptyStore("年度店");
  store.profile = { ...store.profile, city: "杭州", category: "奶茶饮品", promotionBudgetCap: 3000 };
  store.locations = [
    {
      id: "l1", name: "大学城店", address: "", lng: 120, lat: 30, deliveryRadius: 3,
      poi: ["某大学", "某学院", "学生公寓"], competitors: "", competitorList: [
        { id: "c1", name: "竞店A", distance: 1, category: "奶茶", monthlyOrders: 1000, avgTicket: 20, rating: 4.5, activities: "", hours: "", note: "" },
        { id: "c2", name: "竞店B", distance: 1, category: "奶茶", monthlyOrders: 1200, avgTicket: 22, rating: 4.6, activities: "", hours: "", note: "" },
        { id: "c3", name: "竞店C", distance: 1, category: "奶茶", monthlyOrders: 800, avgTicket: 18, rating: 4.4, activities: "", hours: "", note: "" },
      ], selected: true,
      costs: { annualRent: 0, rentPaymentMonths: 12, deposit: 0, depositRefundable: true, transferFee: 0, propertyFee: 0, agencyFee: 0, renovation: 0, waterPrice: 0, waterUsage: 0, electricityPrice: 0, electricityUsage: 0, gasPrice: 0, gasUsage: 0, area: 40, floor: "", pickupConvenience: "", conditions: "" },
    },
  ];
  return store;
}

function config(over: Partial<AnnualForecastConfig> = {}): AnnualForecastConfig {
  return {
    openMonth: "2026-09",
    audience: { students: 60, workers: 20, residents: 10, shoppers: 5, other: 5, confirmed: true },
    businessHours: ["lunch", "dinner"],
    ...over,
  };
}

test("calendarMonths 跨年连续 12 个月", () => {
  const months = calendarMonths("2026-09");
  assert.equal(months.length, 12);
  assert.equal(months[0], "2026-09");
  assert.equal(months[11], "2027-08");
});

test("calendarMonths 非法输入返回空", () => {
  assert.deepEqual(calendarMonths("bad"), []);
  assert.deepEqual(calendarMonths("2026-13"), []);
});

test("buildAnnualMonths 产出 12 个月，订单非负且三档有序", () => {
  const store = makeStore();
  const months = buildAnnualMonths(store, config());
  assert.equal(months.length, 12);
  for (const m of months) {
    assert.ok(m.conservative >= 0 && m.baseline >= 0 && m.optimistic >= 0);
    assert.ok(m.conservative <= m.baseline && m.baseline <= m.optimistic);
  }
});

test("buildAnnualMonths 大学生暑假低于开学季（同爬坡阶段比较）", () => {
  const store = makeStore();
  const months = buildAnnualMonths(store, config({ openMonth: "2026-01" }));
  const jul = months.find((m) => m.calendarMonth.endsWith("-07"));
  const sep = months.find((m) => m.calendarMonth.endsWith("-09"));
  assert.ok(jul && sep, "应包含 7 月和 9 月");
  assert.ok(jul!.baseline < sep!.baseline, "大学生 7 月（暑假）应低于 9 月（开学季）");
});

test("parseAnnualJson 校正系数钳制在 ±20%，预算截到上限", () => {
  const store = makeStore();
  const det = buildAnnualMonths(store, config());
  const json = JSON.stringify({
    months: [{ monthIndex: 1, correction: 5, promotionBudget: 99999, promotionOrders: 20 }],
    basis: [], sources: [], assumptions: [], missing: [],
  });
  const parsed = parseAnnualJson(json, store, config());
  assert.ok(parsed);
  const m = parsed!.months.find((x) => x.monthIndex === 1)!;
  assert.ok(Math.abs(m.baseline - det[0].baseline * 1.2) < 1.1, "correction 应被钳制到 1.2");
  assert.ok(m.promotionBudget <= 3000, "预算应截到上限");
});

test("parseAnnualJson 拒绝 AI 输出未知字段", () => {
  const store = makeStore();
  assert.equal(parseAnnualJson(JSON.stringify({
    months: [{ monthIndex: 1, correction: 1, extra: true }],
    basis: [], sources: [], assumptions: [], missing: [],
  }), store, config()), null);
});

test("applyAnnualForecast 写 12 个月到 store.sales 并标 appliedAt", () => {
  const store = makeStore();
  const det = buildAnnualMonths(store, config());
  const forecast = {
    id: "f1", createdAt: Date.now(), sourceUpdatedAt: store.updatedAt, config: config(),
    months: det, confidence: "medium" as const, basis: [], sources: [], assumptions: [], missing: [],
  };
  const applied = applyAnnualForecast(store, forecast);
  assert.equal(applied.sales.length, 12);
  assert.equal(applied.sales[0].naturalOrders, det[0].baseline);
  assert.ok(applied.annualForecast?.appliedAt);
});

test("applyAnnualForecast 拒绝重复月份、非有限负数和倒置区间", () => {
  const store = makeStore();
  const months = buildAnnualMonths(store, config());
  const forecast = {
    id: "f1", createdAt: Date.now(), sourceUpdatedAt: store.updatedAt, config: config(), months,
    confidence: "medium" as const, basis: [], sources: [], assumptions: [], missing: [],
  };

  assert.throws(() => applyAnnualForecast(store, { ...forecast, months: months.map((m) => ({ ...m, monthIndex: 1 })) }));
  assert.throws(() => applyAnnualForecast(store, { ...forecast, months: months.map((m, i) => i === 0 ? { ...m, baseline: -1 } : m) }));
  assert.throws(() => applyAnnualForecast(store, { ...forecast, months: months.map((m, i) => i === 0 ? { ...m, baseline: Number.POSITIVE_INFINITY } : m) }));
  assert.throws(() => applyAnnualForecast(store, { ...forecast, months: months.map((m, i) => i === 0 ? { ...m, conservative: m.optimistic + 1 } : m) }));
  assert.throws(() => applyAnnualForecast(store, { ...forecast, months: months.map((m, i) => ({ ...m, monthIndex: (i === 0 ? 2 : i === 1 ? 1 : i + 1) as typeof m.monthIndex })) }));
  assert.throws(() => applyAnnualForecast(store, { ...forecast, config: { ...forecast.config, businessHours: ["breakfast" as never] } }));
});

test("predictAnnualForecast 无模型时回退确定性 12 个月", async () => {
  const store = makeStore();
  const f = await predictAnnualForecast(store, config());
  assert.equal(f.months.length, 12);
  assert.equal(f.sourceUpdatedAt, store.updatedAt);
  assert.ok(f.assumptions.some((a) => a.includes("确定性")));
});
