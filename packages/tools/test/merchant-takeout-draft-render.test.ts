import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createEmptyStore } from "../merchant-takeout/lib/defaults";
import { merchantStoreV5Schema } from "../merchant-takeout/lib/schema";
import { calculateBasket, getReportReadiness } from "../merchant-takeout/lib/calculate";
import { getLevelMetrics, getLevelReadiness } from "../merchant-takeout/lib/game";
import * as charts from "../merchant-takeout/lib/chart-data";
import BasketWaterfallPanel from "../merchant-takeout/client/components/basket-waterfall-panel";
import LevelResult from "../merchant-takeout/client/components/level-result";
import SimulationDashboard from "../merchant-takeout/client/components/simulation-dashboard";
import PrintableReport from "../merchant-takeout/client/components/printable-report";
import { simpleProduct } from "./fixtures";

function draftStore(type: "fullReduction" | "redPacket") {
  const store = createEmptyStore("活动草稿店");
  store.products = [simpleProduct(store, "p1", "饭", 30, 8)];
  store.baskets = [{ id: "b1", name: "单人餐", items: [{ productId: "p1", quantity: 1 }], orderShare: 100 }];
  store.activities = {
    list: [type === "fullReduction"
      ? { id: "a1", type, threshold: 0, reduction: 0, merchantShare: 1 }
      : { id: "a1", type, amount: 0, merchantShare: 1 }],
    stackOrder: ["a1"],
  };
  store.sales = Array.from({ length: 12 }, (_, i) => ({ monthIndex: i + 1, calendarMonth: `2026-${String(i + 1).padStart(2, "0")}`, naturalOrders: 500, promotionBudget: 0, promotionOrders: 0, activities: null, naturalOrdersReference: null }));
  return merchantStoreV5Schema.parse(store);
}

for (const type of ["fullReduction", "redPacket"] as const) {
  test(`${type} 合法草稿：瀑布为空，严格计算及完成/报告门禁仍拒绝`, () => {
    const store = draftStore(type);
    assert.throws(() => calculateBasket(store.baskets[0], store.products, store.materials, store, store.activities), /活动/);
    assert.equal(getLevelReadiness(store, 5).ready, false);
    assert.ok(getReportReadiness(store).includes("活动参数未完成或范围无效"));
    assert.deepEqual(charts.buildBasketWaterfall(store, "b1"), []);
    assert.match(renderToStaticMarkup(createElement(BasketWaterfallPanel, { store })), /待完成|补齐/);
  });

  test(`${type} 草稿：level4 metrics/baseline 与 level5 补齐后的结果页可渲染`, () => {
    const baseline = draftStore(type);
    assert.ok(getLevelMetrics(baseline, 4).every((m) => m.value === null));
    assert.equal(getLevelMetrics(baseline, 5)[0].value, null);
    const store = structuredClone(baseline);
    store.activities.list = [type === "fullReduction"
      ? { id: "a1", type, threshold: 30, reduction: 5, merchantShare: 1 }
      : { id: "a1", type, amount: 5, merchantShare: 1 }];
    store.platformRules.confirmed = true;
    assert.equal(getLevelReadiness(store, 5).ready, true);
    assert.equal(typeof getLevelMetrics(store, 5)[0].value, "number");
    for (const level of [4, 5] as const) {
      assert.match(renderToStaticMarkup(createElement(LevelResult, { store, baseline, level, onNext() {}, onMap() {} })), /通关/);
    }
  });
}

test("活动/配方草稿的月度派生为空，渲染显示待完成而非零利润", () => {
  const draft = draftStore("redPacket");
  const monthly = structuredClone(draft);
  monthly.sales[0].activities = monthly.activities;
  monthly.activities = { list: [], stackOrder: [] };
  assert.ok(charts.buildBasketWaterfall(monthly, "b1").length > 0, "月份草稿不影响当前单笔计算");
  const recipe = structuredClone(monthly);
  recipe.sales[0].activities = null;
  recipe.products[0].recipe = [];
  for (const store of [draft, monthly, recipe]) {
    for (const build of [charts.buildPhaseTrend, charts.buildBreakEvenSeries, charts.buildStableCostSegments, charts.buildCashFlowSeries]) {
      assert.deepEqual(build(store), []);
    }
    assert.ok(getLevelMetrics(store, 6).every((m) => m.value === null));
    assert.match(renderToStaticMarkup(createElement(SimulationDashboard, { store })), /待完成|补齐/);
    assert.match(renderToStaticMarkup(createElement(PrintableReport, { store })), /待完成|补齐/);
    assert.ok(getReportReadiness(store).length > 0);
  }
});

test("readiness guard 不吞掉非草稿计算错误", () => {
  const store = draftStore("redPacket");
  store.activities = { list: [], stackOrder: [] };
  store.baskets[0].items[0].productId = "missing-product";
  assert.throws(() => charts.buildBasketWaterfall(store, "b1"), /不存在的商品/);
  assert.throws(() => getLevelMetrics(store, 4), /不存在的商品/);
});
