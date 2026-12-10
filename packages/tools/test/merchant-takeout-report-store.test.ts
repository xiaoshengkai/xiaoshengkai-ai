import { completeReport, simpleProduct } from "./fixtures";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createEmptyStore } from "../merchant-takeout/lib/defaults";
import { merchantStoreV5Schema } from "../merchant-takeout/lib/schema";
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

const report: AiReport = completeReport();

function makeDeliveryStore() {
  const store = createEmptyStore("配送报告店");
  store.products = [simpleProduct(store, "p1", "饭", 30, 8)];
  store.baskets = [
    { id: "b1", name: "单份", items: [{ productId: "p1", quantity: 1 }], orderShare: 50 },
    { id: "b2", name: "双份", items: [{ productId: "p1", quantity: 2 }], orderShare: 50 },
  ];
  store.locations = [{
    id: "l1", name: "店址", address: "路1号", lng: 120, lat: 30,
    deliveryRadius: 3, poi: [], poiStats: null, competitors: "", competitorList: [], selected: true,
    costs: {
      annualRent: 0, rentPaymentMonths: 1, deposit: 0, depositRefundable: true,
      transferFee: 0, propertyFee: 0, agencyFee: 0, renovation: 0,
      waterPrice: 0, waterUsage: 0, electricityPrice: 0, electricityUsage: 0,
      gasPrice: 0, gasUsage: 0, area: 1, floor: "1", pickupConvenience: "", conditions: "",
    },
  }];
  store.deliveryDemand = {
    modelVersion: 2,
    subjects: [{ id: "s1", name: "小区", kind: "residents", destinationIds: ["d1"], representativeDestinationId: "d1", scale: { mode: "class", sizeClass: "medium", value: null, unit: "households", basis: "estimated" } }],
    locationId: "l1", radiusKm: 3,
    destinations: [{
      id: "d1", amapId: null, name: "小区", kind: "residents", address: "路2号",
      lng: 120.01, lat: 30.01, enabled: true, sizeMode: "class", exactSize: null, sizeClass: "medium",
      routeStatus: null, routeDistanceKm: null, routeDurationMin: null, routeFetchedAt: null,
      routeErrorKind: null, routeError: null, routePath: null, routeDistanceSource: null, childPois: null,
    }],
    basketPreferences: Object.fromEntries(
      ["students", "residents", "workers", "shoppers", "other"].map((kind) => [kind, { b1: 0.5, b2: 0.5 }]),
    ),
    preferencesConfirmed: true, analyzedAt: 1,
    distanceMix: { within1Km: 20, within2Km: 20, within2_5Km: 20, from2_5To4Km: 20, beyond4Km: 20, confirmed: true },
  };
  return merchantStoreV5Schema.parse(store);
}

for (const [field, mutate] of [
  ["distanceMix", (demand) => { demand.distanceMix.within1Km += 10; demand.distanceMix.beyond4Km -= 10; }],
  ["destinations", (demand) => { demand.destinations[0].sizeClass = "large"; }],
  ["basketPreferences", (demand) => { demand.basketPreferences!.residents = { b1: 0.8, b2: 0.2 }; }],
  ["preferencesConfirmed", (demand) => { demand.preferencesConfirmed = false; }],
] satisfies Array<[string, (demand: NonNullable<MerchantStore["deliveryDemand"]>) => void]>) {
  test(`reportInputHash 纳入 strict v5 deliveryDemand.${field} 变动`, () => {
    const store = makeDeliveryStore();
    const changed = structuredClone(store);
    mutate(changed.deliveryDemand!);
    const validChanged = merchantStoreV5Schema.parse(changed);
    assert.notEqual(reportInputHash(validChanged), reportInputHash(store));
  });
}

test("strict v5 配送店铺的 updatedAt/gameProgress 仍不影响 reportInputHash", () => {
  const store = makeDeliveryStore();
  const changed = merchantStoreV5Schema.parse({
    ...store, updatedAt: store.updatedAt + 1, gameProgress: { completedLevels: [1, 2, 3] },
  });
  assert.equal(reportInputHash(changed), reportInputHash(store));
});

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

test("报告写入和读取拒绝未知字段", () => {
  const store = makeStore();
  assert.throws(() => writeReport(store.id, { ...report, extra: true } as any, reportInputHash(store)));
  writeFileSync(
    path.join(process.env.MERCHANT_TAKEOUT_REPORTS_DIR!, `${store.id}.json`),
    JSON.stringify({ storeId: store.id, generatedAt: 1, inputHash: "hash", report, extra: true }),
  );
  assert.throws(() => readReport(store.id));
});

test("报告读写拒绝缺维度、重复维度和超过三条行动", () => {
  const store = makeStore();
  const hash = reportInputHash(store);
  const invalidReports = [
    { ...report, dimensions: report.dimensions.slice(0, 4) },
    { ...report, dimensions: report.dimensions.map((dimension, index) => index === 4 ? report.dimensions[0] : dimension) },
    { ...report, topActions: [1, 2, 3, 1].map((priority) => ({ priority, action: "行动", reason: "原因", metric: "指标" })) },
  ];
  for (const invalid of invalidReports) assert.throws(() => writeReport(store.id, invalid as AiReport, hash));

  writeFileSync(
    path.join(process.env.MERCHANT_TAKEOUT_REPORTS_DIR!, `${store.id}.json`),
    JSON.stringify({ storeId: store.id, generatedAt: 1, inputHash: hash, report: invalidReports[0] }),
  );
  assert.throws(() => readReport(store.id));
});
