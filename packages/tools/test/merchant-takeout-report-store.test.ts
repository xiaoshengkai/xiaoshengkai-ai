import { simpleProduct } from "./fixtures";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createEmptyStore } from "../merchant-takeout/lib/defaults";
import type { MerchantStore, AiReport } from "../merchant-takeout/lib/types";

process.env.MERCHANT_TAKEOUT_REPORTS_DIR = mkdtempSync(path.join(tmpdir(), "mt-reports-"));

const { reportInputHash, writeReport, readReport, deleteReport } = await import("../merchant-takeout/lib/report-store");
const { buildSnapshotScenarios } = await import("../merchant-takeout/lib/snapshots");

test.after(() => {
  rmSync(process.env.MERCHANT_TAKEOUT_REPORTS_DIR!, { recursive: true, force: true });
});

function makeStore(): MerchantStore {
  const store = createEmptyStore("报告店");
  store.profile = { ...store.profile, city: "杭州", category: "快餐便当", availableCapital: 60000 };
  store.products = [simpleProduct(store, "p1", "饭", 30, 8, 0.1, 1, 1)];
  store.baskets = [{ id: "b1", name: "套餐", items: [{ productId: "p1", quantity: 1 }], orderShare: 100 }];
  store.platformRules = { ...store.platformRules, commissionRate: 0.1, confirmed: true };
  store.staffing = { base: [{ id: "s1", role: "老板", count: 1, monthlySalary: 3000 }], tiers: [] };
  store.loss = { orderLossRate: 0, lossAmountPerOrder: 0, confirmed: true };
  store.tax = { rate: 0, base: "preTaxProfit", confirmed: true };
  store.sales = Array.from({ length: 12 }, (_, i) => ({ monthIndex: i + 1, naturalOrders: 1000, promotionBudget: 0, promotionOrders: 0 }));
  return store;
}

const report: AiReport = {
  feasibility: "较可行",
  headline: "整体可行",
  dimensions: [],
  topActions: [],
};

test("reportInputHash 确定性，且排除 updatedAt/gameProgress", () => {
  const store = makeStore();
  const h1 = reportInputHash(store);
  const h2 = reportInputHash({ ...store, updatedAt: Date.now(), gameProgress: { completedLevels: [1, 2, 3, 4, 5, 6] } });
  assert.equal(h1, h2, "updatedAt/gameProgress 不应改变指纹");

  const changed = { ...store, profile: { ...store.profile, availableCapital: 99999 } };
  assert.notEqual(reportInputHash(changed), h1, "业务数据变化应改变指纹");

  const materialChanged = structuredClone(store);
  materialChanged.materials[0].unitCost += 1;
  assert.notEqual(reportInputHash(materialChanged), h1, "物料变化应改变指纹");

  const evidenceChanged = structuredClone(store);
  evidenceChanged.fieldEvidence = { "sales:1:naturalOrders": { source: "user", status: "confirmed", appliedValue: 1000 } };
  assert.notEqual(reportInputHash(evidenceChanged), h1, "字段证据变化应改变指纹");
});

test("writeReport → readReport 往返一致，二次写入覆盖", () => {
  const store = makeStore();
  const hash = reportInputHash(store);

  writeReport(store.id, report, hash);
  const first = readReport(store.id)!;
  assert.equal(first.report.headline, "整体可行");
  assert.equal(first.inputHash, hash);

  writeReport(store.id, { ...report, headline: "覆盖后" }, hash);
  const second = readReport(store.id)!;
  assert.equal(second.report.headline, "覆盖后");
});

test("readReport 非法 id 返回 null，deleteReport 可删除", () => {
  assert.equal(readReport("not-a-uuid"), null);
  const store = makeStore();
  writeReport(store.id, report, reportInputHash(store));
  assert.ok(readReport(store.id));
  assert.equal(deleteReport(store.id), true);
  assert.equal(readReport(store.id), null);
});

test("buildSnapshotScenarios 产出 12 个月场景，不依赖浏览器 crypto", () => {
  let n = 0;
  const scenarios = buildSnapshotScenarios(makeStore(), () => `id-${++n}`);
  assert.equal(scenarios.length, 12);
  assert.equal(scenarios[0].id, "id-1");
  assert.equal(scenarios[11].id, "id-12");
  assert.ok(scenarios.every((s) => s.totalOrders >= 0));
});
