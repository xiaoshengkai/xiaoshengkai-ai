import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// ponytail: MERCHANT_TAKEOUT_DIR 测试缝隙，隔离真实 data/merchant-takeout
process.env.MERCHANT_TAKEOUT_DIR = mkdtempSync(path.join(tmpdir(), "merchant-takeout-"));

const { createStore, readStore, writeStore, listStores, listStoreSummaries, deleteStore, StoreConflictError } = await import(
  "../merchant-takeout/lib/store"
);
const { getEffectiveCompletedLevels } = await import("../merchant-takeout/lib/game");
const { buildAnnualMonths, applyAnnualForecast } = await import("../merchant-takeout/lib/annual-forecast");
const { merchantStoreV5Schema, annualForecastDraftSchema } = await import("../merchant-takeout/lib/schema");

test.after(() => {
  rmSync(process.env.MERCHANT_TAKEOUT_DIR!, { recursive: true, force: true });
});

test("create → read 往返一致，默认 status=simulation", () => {
  const s = createStore("我的小店");
  const read = readStore(s.id);
  assert.ok(read);
  assert.equal(read.id, s.id);
  assert.equal(read.profile.name, "我的小店");
  assert.equal(read.status, "simulation");
  assert.equal(read.createdAt, s.createdAt);
  const persisted = JSON.parse(readFileSync(path.join(process.env.MERCHANT_TAKEOUT_DIR!, `${s.id}.json`), "utf8"));
  assert.doesNotThrow(() => merchantStoreV5Schema.parse(persisted));
});

test('重复读取缓存不泄露可变对象，外部写盘仍被重新校验', () => {
  const s = createStore('cache');
  readStore(s.id)!.profile.name = '不能污染缓存';
  assert.equal(readStore(s.id)!.profile.name, 'cache');
  const p = path.join(process.env.MERCHANT_TAKEOUT_DIR!, `${s.id}.json`);
  const raw = JSON.parse(readFileSync(p, 'utf8'));
  raw.profile.name = '外部更新';
  writeFileSync(p, JSON.stringify(raw));
  assert.equal(readStore(s.id)!.profile.name, '外部更新');
  writeFileSync(p, '{broken');
  assert.throws(() => readStore(s.id));
  deleteStore(s.id);
});

test("write 保留 createdAt、刷新 updatedAt", () => {
  const s = createStore("店A");
  const first = readStore(s.id)!;
  const firstCreated = first.createdAt;

  // 传脏 createdAt/updatedAt，验证 writeStore 保留已有 createdAt、忽略传入的旧 updatedAt
  writeStore({ ...first, createdAt: 1, updatedAt: 1, profile: { ...first.profile, name: "改名" } });

  const second = readStore(s.id)!;
  assert.equal(second.profile.name, "改名");
  assert.equal(second.createdAt, firstCreated);
  assert.ok(second.updatedAt > 1);
});

test("writeStore 在真正写入前执行 CAS，连续保存使用服务端新版本", () => {
  const original = createStore("CAS 店");
  const first = writeStore(
    { ...original, profile: { ...original.profile, name: "第一次" } },
    original.updatedAt,
  );
  const second = writeStore(
    { ...first, profile: { ...first.profile, name: "第二次" } },
    first.updatedAt,
  );

  assert.equal(readStore(original.id)?.profile.name, "第二次");
  assert.throws(
    () => writeStore({ ...original, profile: { ...original.profile, name: "过期覆盖" } }, original.updatedAt),
    StoreConflictError,
  );
  assert.equal(readStore(original.id)?.updatedAt, second.updatedAt);
});

test("list 按 updatedAt 倒序", async () => {
  const a = createStore("A");
  await new Promise((r) => setTimeout(r, 10));
  const b = createStore("B");
  const list = listStores().filter((s) => s.id === a.id || s.id === b.id);
  assert.equal(list[0].id, b.id);
  assert.equal(list[1].id, a.id);
});

test("listStoreSummaries 只返回卡片字段与有效通关关卡", () => {
  const s = createStore("摘要店");
  const summary = listStoreSummaries().find((item) => item.id === s.id);
  assert.ok(summary);
  assert.deepEqual(Object.keys(summary).sort(), ["completedLevels", "id", "profile", "status", "updatedAt"]);
  assert.deepEqual(Object.keys(summary.profile).sort(), ["category", "city", "name"]);
  assert.equal(summary.profile.name, "摘要店");
  assert.deepEqual(summary.completedLevels, getEffectiveCompletedLevels(readStore(s.id)!));
});

test("delete 删除后 read 返回 null", () => {
  const s = createStore("待删");
  assert.equal(readStore(s.id)?.id, s.id);
  assert.equal(deleteStore(s.id), true);
  assert.equal(readStore(s.id), null);
  assert.equal(deleteStore(s.id), false);
});

test("非法 id 被拒绝（非 UUID）", () => {
  const s = createStore("合法");
  assert.equal(readStore("not-a-uuid"), null);
  assert.throws(() => writeStore({ ...s, id: "not-a-uuid" }), /非法/);
  assert.equal(deleteStore("not-a-uuid"), false);
});

test("路径穿越被拒绝", () => {
  const s = createStore("合法");
  const traversal = "../../../etc/passwd";
  assert.equal(readStore(traversal), null);
  assert.throws(() => writeStore({ ...s, id: traversal }));
  assert.equal(deleteStore(traversal), false);
});

test("readStore 拒绝旧结构且不在线迁移或改写", () => {
  const s = createStore("旧店");
  const legacy = { ...s, schemaVersion: 4, dataVersion: 4 };
  const p = path.join(process.env.MERCHANT_TAKEOUT_DIR!, `${s.id}.json`);
  writeFileSync(p, JSON.stringify(legacy));
  const before = readFileSync(p, "utf8");
  const beforeMtime = statSync(p).mtimeMs;
  assert.throws(
    () => readStore(s.id),
    (error: unknown) => error instanceof Error
      && error.message.includes(s.id)
      && Array.isArray((error as Error & { issues?: unknown[] }).issues),
  );
  assert.equal(readFileSync(p, "utf8"), before);
  assert.equal(statSync(p).mtimeMs, beforeMtime);
});

test("writeStore 拒绝带未知字段的非 HTTP 店铺对象", () => {
  const store = createStore("非 HTTP 边界店");
  assert.throws(() => writeStore({ ...store, legacy: true } as any));
});

test("writeStore 持久化真实非空 v5 数据并可重新 parse", () => {
  const s = createStore("完整店");
  const config = {
    openMonth: "2027-01",
    audience: { students: 20, workers: 20, residents: 20, shoppers: 20, other: 20, confirmed: true },
    businessHours: ["lunch" as const],
  };
  const withRelations: any = {
    ...s,
    locations: [{
      id: "location-1", name: "地址", address: "路 1 号", lng: 120, lat: 30, deliveryRadius: 3,
      poi: [], poiStats: null, competitors: "", competitorList: [], selected: true,
      costs: { annualRent: 0, rentPaymentMonths: 1, deposit: 0, depositRefundable: true, transferFee: 0, propertyFee: 0, agencyFee: 0, renovation: 0, waterPrice: 0, waterUsage: 0, electricityPrice: 0, electricityUsage: 0, gasPrice: 0, gasUsage: 0, area: 1, floor: "1", pickupConvenience: "", conditions: "" },
    }],
    materials: [{ id: "material-1", name: "米", kind: "ingredient", unit: "克", unitCost: 0.01, lossRate: 0 }],
    products: [{ id: "product-1", name: "米饭", price: 2, packagingFee: 0, recipe: [{ materialId: "material-1", quantity: 100 }], optionGroups: [] }],
    baskets: [{ id: "basket-1", name: "单品", items: [{ productId: "product-1", quantity: 1 }], orderShare: 100 }],
    deliveryDemand: {
      modelVersion: 2, subjects: [],
      locationId: "location-1", radiusKm: 3, destinations: [], basketPreferences: null,
      preferencesConfirmed: false, analyzedAt: null,
      distanceMix: { within1Km: 20, within2Km: 20, within2_5Km: 20, from2_5To4Km: 20, beyond4Km: 20, confirmed: true },
    },
  };
  const draft = annualForecastDraftSchema.parse({
    id: "forecast", createdAt: 1, sourceUpdatedAt: s.updatedAt, config,
    months: buildAnnualMonths(withRelations, config), confidence: "low",
    basis: [], sources: [], assumptions: [], missing: [], score: null, suggestions: null,
  });
  const saved = writeStore(applyAnnualForecast(withRelations, draft));
  const persisted = JSON.parse(readFileSync(path.join(process.env.MERCHANT_TAKEOUT_DIR!, `${s.id}.json`), "utf8"));
  assert.deepEqual(merchantStoreV5Schema.parse(persisted), saved);
  assert.equal("sourceUpdatedAt" in persisted.annualForecast, false);
});
