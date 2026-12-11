import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { forecastEvidenceKey } from '../merchant-takeout/lib/forecast-utils';

process.env.MERCHANT_TAKEOUT_DIR = mkdtempSync(path.join(tmpdir(), "mt-api-stores-"));
process.env.MERCHANT_TAKEOUT_SNAPSHOTS_DIR = mkdtempSync(path.join(tmpdir(), "mt-api-snapshots-"));
process.env.MERCHANT_TAKEOUT_REPORTS_DIR = mkdtempSync(path.join(tmpdir(), "mt-api-reports-"));
process.env.MERCHANT_TAKEOUT_ADVISOR_DIR = mkdtempSync(path.join(tmpdir(), "mt-api-advisor-"));

const { createStore, readStore, writeStore } = await import("../merchant-takeout/lib/store");
const { buildAnnualMonths } = await import("../merchant-takeout/lib/annual-forecast");
const { merchantTakeoutHandlers } = await import("../merchant-takeout/server/route");
const { merchantSnapshotsHandlers } = await import("../merchant-takeout/server/snapshots");
const { createSalesPredictionHandlers } = await import("../merchant-takeout/server/sales-prediction");
const { createPlatformRulesHandlers } = await import("../merchant-takeout/server/platform-rules");
const { createReportHandlers } = await import("../merchant-takeout/server/report");
const { createMenuProposalHandlers } = await import("../merchant-takeout/server/menu-proposal");
const { createBasketPreferenceHandlers } = await import("../merchant-takeout/server/basket-preference");
const { createNpcChatHandlers } = await import("../merchant-takeout/server/npc-chat");
const { createAdvisorHandlers } = await import("../merchant-takeout/server/advisor");

const salesHandlers = createSalesPredictionHandlers((() => { throw new Error("不应调用模型"); }) as never);

test.after(() => {
  rmSync(process.env.MERCHANT_TAKEOUT_DIR!, { recursive: true, force: true });
  rmSync(process.env.MERCHANT_TAKEOUT_SNAPSHOTS_DIR!, { recursive: true, force: true });
  rmSync(process.env.MERCHANT_TAKEOUT_REPORTS_DIR!, { recursive: true, force: true });
  rmSync(process.env.MERCHANT_TAKEOUT_ADVISOR_DIR!, { recursive: true, force: true });
});

function jsonRequest(url: string, method: string, body: unknown): NextRequest {
  return new NextRequest(url, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

test("PUT 非法 JSON、损坏顶层结构和非有限数值返回 400", async () => {
  const store = createStore("校验店");
  const url = `http://localhost/api/tools/merchant-takeout?id=${store.id}`;
  const malformed = await merchantTakeoutHandlers.PUT(new NextRequest(url, {
    method: "PUT", headers: { "content-type": "application/json" }, body: "{",
  }));
  assert.equal(malformed.status, 400);

  const damaged = await merchantTakeoutHandlers.PUT(jsonRequest(url, "PUT", { ...store, profile: null }));
  assert.equal(damaged.status, 400);
  assert.ok(Array.isArray((await damaged.json()).details));

  for (const body of [
    { ...store, baskets: null },
    { ...store, profile: [] },
    { ...store, id: randomUUID() },
  ]) {
    const response = await merchantTakeoutHandlers.PUT(jsonRequest(url, "PUT", body));
    const payload = await response.json();
    assert.equal(response.status, 400);
    assert.ok(Array.isArray(payload.details));
  }
});

test("PUT 用 updatedAt 乐观锁并返回实际持久化对象", async () => {
  const store = createStore("锁店");
  const url = `http://localhost/api/tools/merchant-takeout?id=${store.id}`;
  const first = await merchantTakeoutHandlers.PUT(jsonRequest(url, "PUT", {
    ...store,
    createdAt: 0,
    profile: { ...store.profile, name: "新名字" },
  }));
  const firstBody = await first.json();
  assert.equal(first.status, 200);
  assert.ok(firstBody.store.updatedAt > store.updatedAt);
  assert.equal(firstBody.store.createdAt, store.createdAt);
  assert.deepEqual(firstBody.store, readStore(store.id));

  const stale = await merchantTakeoutHandlers.PUT(jsonRequest(url, "PUT", store));
  assert.equal(stale.status, 409);
  assert.equal(readStore(store.id)!.profile.name, "新名字");
});

test("POST 一次接收完整 profile/platformRules 并返回完整店铺", async () => {
  const res = await merchantTakeoutHandlers.POST(jsonRequest("http://localhost/api/tools/merchant-takeout", "POST", {
    name: "一次创建店",
    profile: { city: "杭州", availableCapital: 10000 },
    platformRules: { platform: "taobao-flash" },
  }));
  const body = await res.json();

  assert.equal(res.status, 200);
  assert.equal(body.store.profile.city, "杭州");
  assert.equal(body.store.profile.availableCapital, 10000);
  assert.equal(body.store.platformRules.platform, "taobao-flash");
  assert.ok(body.store.costs.oneTime);
});

test("PUT 要求完整 v5 body", async () => {
  const store = createStore("完整更新店");
  const url = `http://localhost/api/tools/merchant-takeout?id=${store.id}`;

  const partial = await merchantTakeoutHandlers.PUT(jsonRequest(url, "PUT", {
    updatedAt: store.updatedAt,
    status: "preparing",
  }));
  assert.equal(partial.status, 400);
});

test("PUT 校验并保存 v5 deliveryDemand 与 sceneProgress", async () => {
  const store = createStore("可选字段店");
  const basketId = "basket-1";
  const url = `http://localhost/api/tools/merchant-takeout?id=${store.id}`;
  const optional = {
    deliveryDemand: {
      modelVersion: 2,
      subjects: [{ id: "s1", name: "小区", kind: "residents", destinationIds: ["d1"], representativeDestinationId: "d1", scale: { mode: "class", sizeClass: "medium", value: null, unit: "households", basis: "estimated" } }],
      locationId: "loc-1", radiusKm: 4, preferencesConfirmed: false,
      destinations: [{
        id: "d1", amapId: null, name: "小区", kind: "residents", address: "地址", lng: 120, lat: 30,
        enabled: true, sizeMode: "class", exactSize: null, sizeClass: "medium",
        routeDistanceKm: 1, routeDurationMin: null, routeFetchedAt: 1,
        routeStatus: "failed", routeErrorKind: "rate-limit", routeError: "CUQPS_HAS_EXCEEDED_THE_LIMIT",
        routePath: null, routeDistanceSource: "base-fallback",
        childPois: [{ name: "一期", lng: 120.1, lat: 30.1 }],
      }],
      basketPreferences: { residents: { [basketId]: 1 } },
      analyzedAt: null,
      distanceMix: { within1Km: 20, within2Km: 20, within2_5Km: 20, from2_5To4Km: 20, beyond4Km: 20, confirmed: false },
    },
    sceneProgress: {
      version: 1, cat: { name: "咪咪", affinity: 10, lastFedAt: null },
      plants: { hall: { level: 1, waterCount: 2, lastWateredAt: null }, kitchen: { level: 0, waterCount: 0, lastWateredAt: null } },
    },
  };
  const valid = await merchantTakeoutHandlers.PUT(jsonRequest(url, "PUT", {
    ...store,
    locations: [{
      id: "loc-1", name: "当前店", address: "", lng: 120, lat: 30, deliveryRadius: 4,
      poi: [], poiStats: null, competitors: "", selected: true, competitorList: [], costs: {
        annualRent: 0, rentPaymentMonths: 12, deposit: 0, depositRefundable: true, transferFee: 0, propertyFee: 0,
        agencyFee: 0, renovation: 0, waterPrice: 0, waterUsage: 0, electricityPrice: 0, electricityUsage: 0,
        gasPrice: 0, gasUsage: 0, area: 1, floor: "", pickupConvenience: "", conditions: "",
      },
    }],
    baskets: [{ id: basketId, name: "居民篮", items: [], orderShare: 100 }],
    ...optional,
  }));
  const validBody = await valid.json();
  assert.equal(valid.status, 200);
  assert.deepEqual(validBody.store.deliveryDemand, optional.deliveryDemand);
  assert.deepEqual(validBody.store.sceneProgress, optional.sceneProgress);

  const invalidCases = [
    { deliveryDemand: [] },
    { deliveryDemand: { ...optional.deliveryDemand, destinations: [{ ...optional.deliveryDemand.destinations[0], lng: "120" }] } },
    { deliveryDemand: { ...optional.deliveryDemand, destinations: [{ ...optional.deliveryDemand.destinations[0], routeErrorKind: "other" }] } },
    { fieldEvidence: {} },
    { sceneProgress: [] },
    { sceneProgress: { ...optional.sceneProgress, cat: { affinity: "10" } } },
    { sceneProgress: { ...optional.sceneProgress, cat: { affinity: 101 } } },
    { sceneProgress: { ...optional.sceneProgress, cat: { name: "", affinity: 10 } } },
    { sceneProgress: { ...optional.sceneProgress, plants: { ...optional.sceneProgress.plants, hall: { level: 1.5, waterCount: 2 } } } },
    { sceneProgress: { ...optional.sceneProgress, plants: { ...optional.sceneProgress.plants, hall: { level: 1, waterCount: -1 } } } },
    { deliveryDemand: { ...optional.deliveryDemand, basketPreferences: { tourists: { [basketId]: 1 } } } },
    { deliveryDemand: { ...optional.deliveryDemand, basketPreferences: { residents: { [basketId]: 1.1 } } } },
    { deliveryDemand: { ...optional.deliveryDemand, basketPreferences: { residents: { missing: 1 } } } },
    { deliveryDemand: { ...optional.deliveryDemand, preferencesConfirmed: true, basketPreferences: { residents: { [basketId]: 0.98 } } } },
  ];
  const statuses = [];
  for (const invalid of invalidCases) {
    const response = await merchantTakeoutHandlers.PUT(jsonRequest(url, "PUT", {
      ...readStore(store.id)!,
      ...invalid,
    }));
    statuses.push(response.status);
  }
  assert.deepEqual(statuses, invalidCases.map(() => 400));
});

test("PUT 拒绝已确认但缺失购物篮偏好或五类偏好不完整", async () => {
  const store = createStore("偏好完整性店");
  const basketId = "basket-1";
  const url = `http://localhost/api/tools/merchant-takeout?id=${store.id}`;
  const deliveryDemand = {
    locationId: "loc-1", radiusKm: 4, preferencesConfirmed: true, destinations: [],
  };
  const invalidCases = [
    deliveryDemand,
    { ...deliveryDemand, basketPreferences: { residents: { [basketId]: 1 } } },
  ];

  for (const invalid of invalidCases) {
    const response = await merchantTakeoutHandlers.PUT(jsonRequest(url, "PUT", {
      updatedAt: readStore(store.id)!.updatedAt,
      baskets: [{ id: basketId, name: "居民篮", items: [], orderShare: 100 }],
      deliveryDemand: invalid,
    }));
    assert.equal(response.status, 400);
  }
});

test("PUT 保存客户端已清理购物篮偏好的完整店铺", async () => {
  const store = createStore("删除购物篮店");
  store.locations = [{
    id: "loc-1", name: "当前店", address: "", lng: 120, lat: 30, deliveryRadius: 4,
    poi: [], poiStats: null, competitors: "", selected: true, competitorList: [], costs: {
      annualRent: 0, rentPaymentMonths: 12, deposit: 0, depositRefundable: true, transferFee: 0, propertyFee: 0,
      agencyFee: 0, renovation: 0, waterPrice: 0, waterUsage: 0, electricityPrice: 0, electricityUsage: 0,
      gasPrice: 0, gasUsage: 0, area: 1, floor: "", pickupConvenience: "", conditions: "",
    },
  }];
  store.baskets = [{ id: "remove", name: "待删", items: [], orderShare: 100 }];
  store.deliveryDemand = {
    modelVersion: 2, subjects: [],
    locationId: "loc-1", radiusKm: 4, destinations: [], preferencesConfirmed: true, analyzedAt: null,
    distanceMix: { within1Km: 20, within2Km: 20, within2_5Km: 20, from2_5To4Km: 20, beyond4Km: 20, confirmed: false },
    basketPreferences: Object.fromEntries(
      ["students", "residents", "workers", "shoppers", "other"].map((bucket) => [bucket, { remove: 1 }]),
    ),
  };
  const saved = writeStore(store);
  const response = await merchantTakeoutHandlers.PUT(jsonRequest(
    `http://localhost/api/tools/merchant-takeout?id=${saved.id}`,
    "PUT",
    { ...saved, baskets: [], deliveryDemand: { ...saved.deliveryDemand!, basketPreferences: null, preferencesConfirmed: false } },
  ));
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.store.deliveryDemand.basketPreferences, null);
  assert.equal(body.store.deliveryDemand.preferencesConfirmed, false);
});

test("PUT 拒绝 deliveryDemand 绑定非当前选址", async () => {
  const store = createStore("选址绑定店");
  store.locations = [{
    id: "current", name: "当前店", address: "", lng: 120, lat: 30, deliveryRadius: 4,
    poi: [], poiStats: null, competitors: "", selected: true, competitorList: [], costs: {
      annualRent: 0, rentPaymentMonths: 12, deposit: 0, depositRefundable: true, transferFee: 0, propertyFee: 0,
      agencyFee: 0, renovation: 0, waterPrice: 0, waterUsage: 0, electricityPrice: 0, electricityUsage: 0,
      gasPrice: 0, gasUsage: 0, area: 0, floor: "", pickupConvenience: "", conditions: "",
    },
  }];
  const response = await merchantTakeoutHandlers.PUT(jsonRequest(`http://localhost/api/tools/merchant-takeout?id=${store.id}`, "PUT", {
    updatedAt: store.updatedAt,
    locations: store.locations,
    deliveryDemand: { locationId: "other", radiusKm: 4, preferencesConfirmed: false, destinations: [] },
  }));
  assert.equal(response.status, 400);
});

test("PUT 拒绝旧 platformRules.deliveryDistanceMix", async () => {
  const mix = {
    within1Km: 20, within2Km: 20, within2_5Km: 20, from2_5To4Km: 20, beyond4Km: 20, confirmed: true,
  };
  const direct = createStore("直接孤立 mix");
  const directResponse = await merchantTakeoutHandlers.PUT(jsonRequest(`http://localhost/api/tools/merchant-takeout?id=${direct.id}`, "PUT", {
    updatedAt: direct.updatedAt,
    platformRules: { ...direct.platformRules, deliveryDistanceMix: mix },
  }));
  assert.equal(directResponse.status, 400);

});

test("PUT 拒绝重复营业时段和非完整年度 sales", async () => {
  const store = createStore("年度完整店");
  const url = `http://localhost/api/tools/merchant-takeout?id=${store.id}`;
  const sales = Array.from({ length: 12 }, (_, i) => ({
    monthIndex: i + 1, naturalOrders: 0, promotionBudget: 0, promotionOrders: 0,
  }));

  const invalidCases = [
    { ...store, profile: { ...store.profile, businessHours: ["lunch", "lunch"] }, sales },
    { ...store, sales: sales.map((month, i) => ({ ...month, monthIndex: i === 11 ? 11 : month.monthIndex })) },
    { ...store, sales: sales.slice(0, 11) },
  ];
  const statuses = [];
  for (const invalid of invalidCases) {
    const response = await merchantTakeoutHandlers.PUT(jsonRequest(url, "PUT", {
      ...invalid,
      updatedAt: readStore(store.id)!.updatedAt,
    }));
    statuses.push(response.status);
  }
  assert.deepEqual(statuses, invalidCases.map(() => 400));
});

test("PUT 拒绝年度预测配置中的重复营业时段", async () => {
  let store = createStore("预测时段店");
  const config = {
    openMonth: "2027-01",
    audience: { students: 20, workers: 30, residents: 30, shoppers: 10, other: 10, confirmed: true },
    businessHours: ["lunch" as const],
  };
  store = writeStore({ ...store, profile: { ...store.profile, ...config } });
  const forecast = {
    id: randomUUID(), createdAt: Date.now(), sourceUpdatedAt: store.updatedAt,
    config: { ...config, businessHours: ["lunch", "lunch"] },
    months: buildAnnualMonths(store, config), confidence: "medium", basis: [], sources: [], assumptions: [], missing: [],
  };
  const response = await merchantTakeoutHandlers.PUT(jsonRequest(
    `http://localhost/api/tools/merchant-takeout?id=${store.id}`,
    "PUT",
    { ...store, annualForecast: forecast },
  ));
  assert.equal(response.status, 400);
});

test("PUT 拒绝未采用的旧年度预测", async () => {
  const store = createStore("旧预测写入店");
  const config = {
    openMonth: "2027-01",
    audience: { students: 20, workers: 20, residents: 20, shoppers: 20, other: 20, confirmed: true },
    businessHours: ["lunch" as const],
  };
  const forecast = {
    id: randomUUID(), createdAt: Date.now(), config, months: buildAnnualMonths(store, config),
    confidence: "low", basis: [], sources: [], assumptions: [], missing: [],
  };
  const response = await merchantTakeoutHandlers.PUT(jsonRequest(
    `http://localhost/api/tools/merchant-takeout?id=${store.id}`,
    "PUT",
    { ...store, annualForecast: forecast },
  ));
  assert.equal(response.status, 400);
});

test("PUT 要求已确认客群合计在前端同等容差内为 100", async () => {
  let store = createStore("客群校验店");
  const url = `http://localhost/api/tools/merchant-takeout?id=${store.id}`;
  const invalid = await merchantTakeoutHandlers.PUT(jsonRequest(url, "PUT", {
    ...store,
    profile: { ...store.profile, audience: { students: 20, workers: 20, residents: 20, shoppers: 20, other: 19.999, confirmed: true } },
  }));
  assert.equal(invalid.status, 400);

  store = readStore(store.id)!;
  const unconfirmed = await merchantTakeoutHandlers.PUT(jsonRequest(url, "PUT", {
    ...store,
    profile: { ...store.profile, audience: { students: 20, workers: 20, residents: 20, shoppers: 20, other: 10, confirmed: false } },
  }));
  assert.equal(unconfirmed.status, 200);
});

test("年度预测 apply 拒绝非法月份并在配置过期时返回 409", async () => {
  let store = createStore("预测店");
  const config = {
    openMonth: "2027-01",
    audience: { students: 20, workers: 30, residents: 30, shoppers: 10, other: 10, confirmed: true },
    businessHours: ["lunch" as const],
  };
  store = writeStore({ ...store, profile: { ...store.profile, ...config } });
  const months = buildAnnualMonths(store, config);
  const forecast = {
    id: randomUUID(), createdAt: Date.now(), sourceUpdatedAt: store.updatedAt, config, months,
    confidence: "medium", basis: [], sources: [], assumptions: [], missing: [],
  };
  const url = "http://localhost/api/tools/merchant-takeout/sales-prediction";

  const invalid = await salesHandlers.POST(jsonRequest(url, "POST", {
    storeId: store.id, apply: true,
    forecast: { ...forecast, months: months.map((m) => ({ ...m, monthIndex: 1 })) },
  }));
  assert.equal(invalid.status, 400);

  writeStore({ ...store, profile: { ...store.profile, openMonth: "2027-02" } });
  const stale = await salesHandlers.POST(jsonRequest(url, "POST", { storeId: store.id, apply: true, forecast }));
  assert.equal(stale.status, 409);
});

test("年度预测 apply 拒绝同店铺版本中被篡改的预测配置", async () => {
  let store = createStore("预测配置防篡改店");
  const config = {
    openMonth: "2027-01",
    audience: { students: 20, workers: 30, residents: 30, shoppers: 10, other: 10, confirmed: true },
    businessHours: ["lunch" as const, "dinner" as const],
  };
  store = writeStore({ ...store, profile: { ...store.profile, ...config } });
  const forecast = {
    evidenceKey: forecastEvidenceKey(store),
    id: randomUUID(), createdAt: Date.now(), sourceUpdatedAt: store.updatedAt,
    config, months: buildAnnualMonths(store, config),
    confidence: "medium", basis: [], sources: [], assumptions: [], missing: [],
  };
  const url = "http://localhost/api/tools/merchant-takeout/sales-prediction";

  for (const tamperedConfig of [
    { ...config, openMonth: "2027-02" },
    { ...config, audience: { ...config.audience, students: 19, other: 11 } },
    { ...config, audience: { ...config.audience, confirmed: false } },
    { ...config, businessHours: ["lateNight" as const] },
  ]) {
    const response = await salesHandlers.POST(jsonRequest(url, "POST", {
      storeId: store.id,
      apply: true,
      forecast: { ...forecast, config: tamperedConfig, months: buildAnnualMonths(store, tamperedConfig) },
    }));
    assert.equal(response.status, 409);
  }

  const reordered = await salesHandlers.POST(jsonRequest(url, "POST", {
    storeId: store.id,
    apply: true,
    forecast: { ...forecast, config: { ...config, businessHours: ["dinner", "lunch"] } },
  }));
  assert.equal(reordered.status, 200);
});

test("年度预测 apply 拒绝非连续月份、超预算和任意店铺变更后的过期预测", async () => {
  let store = createStore("预测严格店");
  const config = {
    openMonth: "2027-01",
    audience: { students: 20, workers: 30, residents: 30, shoppers: 10, other: 10, confirmed: true },
    businessHours: ["lunch" as const],
  };
  store = writeStore({ ...store, profile: { ...store.profile, ...config, promotionBudgetCap: 100 } });
  const months = buildAnnualMonths(store, config);
  const forecast = {
    evidenceKey: forecastEvidenceKey(store),
    id: randomUUID(), createdAt: Date.now(), sourceUpdatedAt: store.updatedAt, config, months,
    confidence: "medium", basis: [], sources: [], assumptions: [], missing: [],
  };
  const url = "http://localhost/api/tools/merchant-takeout/sales-prediction";

  const nonContinuous = await salesHandlers.POST(jsonRequest(url, "POST", {
    storeId: store.id, apply: true,
    forecast: { ...forecast, months: months.map((m, i) => i === 1 ? { ...m, calendarMonth: "2030-12" } : m) },
  }));
  assert.equal(nonContinuous.status, 400);

  const overBudget = await salesHandlers.POST(jsonRequest(url, "POST", {
    storeId: store.id, apply: true,
    forecast: { ...forecast, months: months.map((m, i) => i === 0 ? { ...m, promotionBudget: 101 } : m) },
  }));
  assert.equal(overBudget.status, 400);

  store = writeStore({ ...store, costs: { ...store.costs, monthlyFixed: { ...store.costs.monthlyFixed, rent: 1 } } });
  const stale = await salesHandlers.POST(jsonRequest(url, "POST", { storeId: store.id, apply: true, forecast }));
  assert.equal(stale.status, 409);
});

test("年度预测生成拒绝未保存到当前店铺版本的 config", async () => {
  let store = createStore("预测配置店");
  const audience = { students: 20, workers: 30, residents: 30, shoppers: 10, other: 10, confirmed: true };
  store = writeStore({
    ...store,
    profile: { ...store.profile, openMonth: "2027-01", audience, businessHours: ["lunch"] },
  });

  const response = await salesHandlers.POST(jsonRequest("http://localhost/api/tools/merchant-takeout/sales-prediction", "POST", {
    storeId: store.id,
    config: { openMonth: "2027-02", audience, businessHours: ["lunch"] },
  }));
  assert.equal(response.status, 409);
});

test("年度预测 generate/apply 都要求当前店铺客群已确认、合计 100 且有营业时段", async () => {
  const validAudience = { students: 20, workers: 30, residents: 30, shoppers: 10, other: 10, confirmed: true };
  const invalidProfiles = [
    { audience: { ...validAudience, confirmed: false }, businessHours: ["lunch" as const] },
    { audience: { ...validAudience, other: 9, confirmed: false }, businessHours: ["lunch" as const] },
    { audience: validAudience, businessHours: [] },
  ];

  for (const [index, invalid] of invalidProfiles.entries()) {
    let store = createStore(`预测门禁店-${index}`);
    const config = { openMonth: "2027-01", audience: invalid.audience, businessHours: invalid.businessHours };
    store = writeStore({ ...store, profile: { ...store.profile, ...config } });
    const generate = await salesHandlers.POST(jsonRequest("http://localhost/api/tools/merchant-takeout/sales-prediction", "POST", {
      storeId: store.id, config,
    }));
    assert.equal(generate.status, 400);

    const forecastConfig = { ...config, audience: validAudience, businessHours: ["lunch" as const] };
    const forecast = {
      id: randomUUID(), createdAt: Date.now(), sourceUpdatedAt: store.updatedAt,
      config: forecastConfig, months: buildAnnualMonths(store, forecastConfig),
      confidence: "medium", basis: [], sources: [], assumptions: [], missing: [],
    };
    const apply = await salesHandlers.POST(jsonRequest("http://localhost/api/tools/merchant-takeout/sales-prediction", "POST", {
      storeId: store.id, apply: true, forecast,
    }));
    assert.equal(apply.status, 400);
  }
});

test("快照 POST 只使用服务端店铺，缺店 404；DELETE 缺快照 404", async () => {
  const store = createStore("服务端店名");
  const url = "http://localhost/api/tools/merchant-takeout/snapshots";
  const created = await merchantSnapshotsHandlers.POST(jsonRequest(url, "POST", { storeId: store.id, label: "可信快照" }));
  const body = await created.json();
  assert.equal(created.status, 200);
  assert.equal(body.snapshot.input.profile.name, "服务端店名");

  const missingStore = await merchantSnapshotsHandlers.POST(jsonRequest(url, "POST", {
    storeId: randomUUID(),
  }));
  assert.equal(missingStore.status, 404);

  const missingDelete = await merchantSnapshotsHandlers.DELETE(
    new NextRequest(`${url}?id=${randomUUID()}`, { method: "DELETE" }),
  );
  assert.equal(missingDelete.status, 404);
});

test("所有 merchant-takeout POST handler 对未知字段稳定返回 400 details", async () => {
  const store = createStore("严格请求店");
  const noModel = (() => { throw new Error("未知字段不应调用模型"); }) as never;
  const cases: Array<[string, (req: NextRequest) => Promise<Response>, unknown]> = [
    ["route", merchantTakeoutHandlers.POST, { name: "新店", extra: true }],
    ["snapshots", merchantSnapshotsHandlers.POST, { storeId: store.id, extra: true }],
    ["sales-prediction", createSalesPredictionHandlers(noModel).POST, { storeId: store.id, extra: true }],
    ["platform-rules", createPlatformRulesHandlers(noModel).POST, { city: "杭州", extra: true }],
    ["report", createReportHandlers(noModel).POST, { storeId: store.id, extra: true }],
    ["menu-proposal", createMenuProposalHandlers(noModel).POST, { storeId: store.id, extra: true }],
    ["basket-preference", createBasketPreferenceHandlers(noModel).POST, { storeId: store.id, extra: true }],
    ["npc-chat", createNpcChatHandlers(noModel).POST, {
      storeId: store.id, npc: { audience: "students" }, messages: [{ role: "user", content: "你好" }], nearby: [], extra: true,
    }],
    ["advisor", createAdvisorHandlers(noModel).POST, { storeId: store.id, message: "看看", extra: true }],
  ];

  for (const [name, handler, requestBody] of cases) {
    const response = await handler(jsonRequest(`http://localhost/${name}`, "POST", requestBody));
    const payload = await response.json();
    assert.equal(response.status, 400, name);
    assert.ok(Array.isArray(payload.details), name);
  }
});

test("店铺、快照、报告、助手坏盘稳定返回脱敏 500", async () => {
  const noModel = (() => { throw new Error("坏盘不应调用模型"); }) as never;
  const corruptStoreId = randomUUID();
  writeFileSync(path.join(process.env.MERCHANT_TAKEOUT_DIR!, `${corruptStoreId}.json`), JSON.stringify({ secret: "不得泄露" }));

  const store = createStore("坏盘关联店");
  const snapshotId = randomUUID();
  writeFileSync(path.join(process.env.MERCHANT_TAKEOUT_SNAPSHOTS_DIR!, `${snapshotId}.json`), JSON.stringify({ secret: "不得泄露" }));
  writeFileSync(path.join(process.env.MERCHANT_TAKEOUT_REPORTS_DIR!, `${store.id}.json`), JSON.stringify({ secret: "不得泄露" }));
  writeFileSync(path.join(process.env.MERCHANT_TAKEOUT_ADVISOR_DIR!, `${store.id}.json`), JSON.stringify({ secret: "不得泄露" }));

  const cases: Array<[string, Promise<Response>]> = [
    ["store", merchantTakeoutHandlers.GET(new NextRequest(`http://localhost/api/tools/merchant-takeout?id=${corruptStoreId}`))],
    ["snapshot", merchantSnapshotsHandlers.GET(new NextRequest(`http://localhost/api/tools/merchant-takeout/snapshots?id=${snapshotId}`))],
    ["report", createReportHandlers(noModel).GET(new NextRequest(`http://localhost/api/tools/merchant-takeout/report?storeId=${store.id}`))],
    ["advisor", createAdvisorHandlers(noModel).GET(new NextRequest(`http://localhost/api/tools/merchant-takeout/advisor?storeId=${store.id}`))],
    ["AI", createMenuProposalHandlers(noModel).POST(jsonRequest("http://localhost/api/tools/merchant-takeout/menu-proposal", "POST", { storeId: corruptStoreId }))],
  ];
  for (const [name, pending] of cases) {
    const response = await pending;
    const payload = await response.json();
    assert.equal(response.status, 500, name);
    assert.equal(payload.ok, false, name);
    assert.equal(payload.error, "店铺数据损坏", name);
    assert.ok(Array.isArray(payload.details) && payload.details.length > 0, name);
    assert.equal(JSON.stringify(payload).includes("不得泄露"), false, name);
  }
});
