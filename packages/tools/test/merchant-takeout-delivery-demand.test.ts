import test from "node:test";
import assert from "node:assert/strict";
import type { AudienceMix, DemandDestination, DeliveryDistanceMix } from "../merchant-takeout/lib/types";
import {
  DEMAND_KIND_LIMITS,
  DEMAND_MAX,
  SIZE_CLASS_WEIGHTS,
  dedupeDemandDestinations,
  selectDemandDestinations,
  destinationSizeWeight,
  destinationDistanceWeight,
  allocateAudienceDestinations,
  deriveDistanceMix,
  demandCoverage,
  applyDestinationSizeSelection,
  createDeliveryAnalysisSignature,
  extractRoutePath,
  manualDestinationLocation,
  isCurrentGeneration,
  invalidateDeliveryModel,
  invalidateChangedDeliveryModel,
  currentDeliveryDistanceMix,
  invalidateMismatchedDeliveryModel,
  finalizeRouteResult,
  classifyAmapError,
  createAmapRequestQueue,
  searchDemandPoiPages,
  calculatePendingRoutes,
  routeAnalysisPhase,
} from "../merchant-takeout/lib/delivery-demand";
import { createEmptyStore } from "../merchant-takeout/lib/defaults";
import { demandDestinationSchema } from "../merchant-takeout/lib/schema";

const CENTER = { lng: 120.5, lat: 30.0 };

function dest(over: Partial<DemandDestination> = {}): DemandDestination {
  const routeStatus = over.routeStatus ?? (typeof over.routeDistanceKm === "number" ? "ready" : null);
  const route = routeStatus === "ready"
    ? {
        routeDistanceKm: over.routeDistanceKm ?? 1,
        routeDurationMin: over.routeDurationMin ?? 1,
        routeFetchedAt: over.routeFetchedAt ?? 1,
        routeStatus,
        routeErrorKind: null,
        routeError: null,
        routePath: over.routePath ?? [CENTER, { lng: over.lng ?? CENTER.lng + 0.01, lat: over.lat ?? CENTER.lat + 0.01 }],
        routeDistanceSource: "riding" as const,
      }
    : routeStatus === "failed"
      ? {
          routeDistanceKm: over.routeDistanceKm ?? 1,
          routeDurationMin: null,
          routeFetchedAt: over.routeFetchedAt ?? 1,
          routeStatus,
          routeErrorKind: over.routeErrorKind ?? "no-route",
          routeError: over.routeError ?? "no route",
          routePath: null,
          routeDistanceSource: over.routeDistanceSource === "base-fallback" ? "base-fallback" as const : "straight-estimate" as const,
        }
      : {
          routeDistanceKm: null,
          routeDurationMin: null,
          routeFetchedAt: null,
          routeStatus,
          routeErrorKind: null,
          routeError: null,
          routePath: null,
          routeDistanceSource: null,
        };
  return demandDestinationSchema.parse({
    id: `d-${Math.random().toString(36).slice(2, 8)}`,
    amapId: null,
    name: "测试目的地",
    kind: "residents",
    address: "",
    lng: 120.5,
    lat: 30.0,
    enabled: true,
    sizeMode: "default",
    exactSize: null,
    sizeClass: null,
    ...route,
    childPois: null,
    ...over,
    ...route,
  });
}

const AUDIENCE: AudienceMix = {
  students: 58,
  workers: 8,
  residents: 30,
  shoppers: 4,
  other: 0,
  confirmed: true,
};

const AUDIENCE_WITH_OTHER: AudienceMix = {
  students: 40,
  workers: 10,
  residents: 30,
  shoppers: 5,
  other: 15,
  confirmed: true,
};

test("高德 complete 但真实路径不足两点时降级为直线估算", () => {
  const destination = dest({ lng: 120.51, lat: 30.01 });
  const result = finalizeRouteResult(CENTER, destination, { distance: 1.2, duration: 8, path: [] }, 123);

  assert.equal(result.routeStatus, "failed");
  assert.equal(result.routeDistanceSource, "straight-estimate");
  assert.ok(result.routeDistanceKm !== null && result.routeDistanceKm > 0);
  assert.equal(result.routeDurationMin, null);
  assert.equal(result.routePath, null);
  assert.equal(result.routeErrorKind, "no-route");
  assert.equal(typeof result.routeError, "string");
});

test("高德真实路径至少两点时才标记 ready/riding", () => {
  const destination = dest();
  const path = [CENTER, { lng: 120.51, lat: 30.01 }];
  const result = finalizeRouteResult(CENTER, destination, { distance: 1.2, duration: 8, path }, 123);

  assert.equal(result.routeStatus, "ready");
  assert.equal(result.routeDistanceSource, "riding");
  assert.equal(result.routePath, path);
  assert.equal(result.routeErrorKind, null);
  assert.equal(result.routeError, null);
});

test("dedupeDemandDestinations：同名去重 + 有规模优先", () => {
  const a = dest({ name: "阳光小区（东门）", amapId: "poi-1" });
  const b = dest({ name: "阳光小区（西门）", amapId: "poi-1", sizeMode: "class", sizeClass: "large" });
  const result = dedupeDemandDestinations(CENTER, [a, b]);
  assert.equal(result.length, 1);
  assert.equal(result[0].sizeMode, "class", "有规模输入的优先保留");
});

test("dedupeDemandDestinations：无 id 时名称+50 米内去重", () => {
  const a = dest({ name: "文理学院", lng: 120.5, lat: 30.0 });
  const b = dest({ name: "文理学院（一期）", lng: 120.5001, lat: 30.0001 });
  const result = dedupeDemandDestinations(CENTER, [a, b]);
  assert.equal(result.length, 1, "规范化后同名且坐标 50 米内应去重");
});

test("dedupeDemandDestinations：不同非空 id 不合并，无 id 仅规范化同名合并", () => {
  const differentIds = dedupeDemandDestinations(CENTER, [
    dest({ name: "阳光小区东区", amapId: "poi-1", lng: 120.5 }),
    dest({ name: "阳光小区西区", amapId: "poi-2", lng: 120.5001 }),
  ]);
  assert.equal(differentIds.length, 2);

  const sameStem = dedupeDemandDestinations(CENTER, [
    dest({ name: "杭电绍兴产业学院创新中心", lng: 120.5 }),
    dest({ name: "杭电绍兴产业学院人才公寓", lng: 120.5001 }),
  ]);
  assert.equal(sameStem.length, 2, "仅主体前缀相同不得合并");

  const sameId = dedupeDemandDestinations(CENTER, [
    dest({ name: "名称甲", amapId: "same" }),
    dest({ name: "名称乙", amapId: "same" }),
  ]);
  assert.equal(sameId.length, 1);
});

test("selectDemandDestinations：类型上限和总上限", () => {
  const destinations: DemandDestination[] = [];
  // 60 个居民（上限 50）
  for (let i = 0; i < 60; i++) destinations.push(dest({ name: `小区${i}`, kind: "residents", lng: 120.5 + i * 0.001 }));
  // 25 个学生（上限 20）
  for (let i = 0; i < 25; i++) destinations.push(dest({ name: `大学${i}`, kind: "students", lng: 120.51 + i * 0.001 }));
  const result = selectDemandDestinations(CENTER, destinations);
  assert.equal(result.filter((d) => d.kind === "residents").length, DEMAND_KIND_LIMITS.residents);
  assert.equal(result.filter((d) => d.kind === "students").length, DEMAND_KIND_LIMITS.students);
  assert.equal(result.length, 70, "50 居民 + 20 学生");
  assert.ok(result.length <= DEMAND_MAX);
});

test("destinationSizeWeight：精确 > 大中小 > 默认", () => {
  assert.equal(destinationSizeWeight(dest({ sizeMode: "exact", exactSize: 5000 })), 5000);
  assert.equal(destinationSizeWeight(dest({ sizeMode: "class", sizeClass: "large" })), SIZE_CLASS_WEIGHTS.large);
  assert.equal(destinationSizeWeight(dest({ sizeMode: "class", sizeClass: "small" })), SIZE_CLASS_WEIGHTS.small);
  assert.equal(destinationSizeWeight(dest({ sizeMode: "default" })), 3);
});

test("applyDestinationSizeSelection：精确选项写入 exact 模式", () => {
  const original = dest({ sizeMode: "class", sizeClass: "large", exactSize: 99 });
  assert.deepEqual(applyDestinationSizeSelection(original, "exact"), {
    ...original,
    sizeMode: "exact",
    sizeClass: null,
  });
  assert.deepEqual(applyDestinationSizeSelection(original, "small"), {
    ...original,
    sizeMode: "class",
    sizeClass: "small",
    exactSize: null,
  });
});

test("destinationDistanceWeight：距离增加权重下降", () => {
  assert.equal(destinationDistanceWeight(0), 1);
  assert.ok(destinationDistanceWeight(1) < 1);
  assert.ok(destinationDistanceWeight(2) < destinationDistanceWeight(1));
  assert.ok(destinationDistanceWeight(5) < destinationDistanceWeight(2));
});

test("allocateAudienceDestinations：组内合计 100%、总占比正确", () => {
  const d1 = dest({ name: "大学A", kind: "students", sizeMode: "exact", exactSize: 10000, routeDistanceKm: 1, routeStatus: "ready" });
  const d2 = dest({ name: "大学B", kind: "students", sizeMode: "exact", exactSize: 5000, routeDistanceKm: 3, routeStatus: "ready" });
  const d3 = dest({ name: "小区A", kind: "residents", sizeMode: "class", sizeClass: "large", routeDistanceKm: 2, routeStatus: "ready" });

  const allocs = allocateAudienceDestinations(AUDIENCE, [d1, d2, d3]);

  const studentAllocs = allocs.filter((a) => a.destination.kind === "students");
  assert.equal(studentAllocs.reduce((s, a) => s + a.withinGroupShare, 0), 1, "学生组内合计精确 100%");
  assert.equal(studentAllocs.reduce((s, a) => s + a.totalOrderShare, 0), 0.58, "总占比精确等于客群比例");

  // 大学A 权重 = 10000 × 1/2 = 5000；大学B = 5000 × 1/4 = 1250 → 组内 A=80%、B=20%
  assert.ok(Math.abs(studentAllocs[0].withinGroupShare - 0.8) < 0.01, `A 组内 80%，实际 ${studentAllocs[0].withinGroupShare}`);
  assert.ok(Math.abs(studentAllocs[0].totalOrderShare - 0.58 * 0.8) < 0.02, `A 总占比 58%×80%，实际 ${studentAllocs[0].totalOrderShare}`);
});

test("allocateAudienceDestinations：无某类目的地时该类不分配", () => {
  const onlyResidents = [dest({ name: "小区A", kind: "residents", routeDistanceKm: 1 })];
  const allocs = allocateAudienceDestinations(AUDIENCE, onlyResidents);
  assert.equal(allocs.length, 1, "只有居民目的地");
  assert.equal(allocs[0].destination.kind, "residents");
});

test("allocateAudienceDestinations：四舍五入后仍精确守恒", () => {
  const allocs = allocateAudienceDestinations(AUDIENCE, [
    dest({ kind: "workers", name: "A" }),
    dest({ kind: "workers", name: "B" }),
    dest({ kind: "workers", name: "C" }),
  ]);
  assert.deepEqual(allocs.map((a) => Math.round(a.withinGroupShare * 100)), [33, 33, 34], "展示值四舍五入且余数归末项");
  assert.equal(allocs.reduce((sum, a) => sum + a.withinGroupShare, 0), 1);
  assert.equal(allocs.reduce((sum, a) => sum + a.totalOrderShare, 0), 0.08);
});

test("allocateAudienceDestinations：大量向上取整项不产生负数且精确守恒", () => {
  const destinations = [
    ...Array.from({ length: 51 }, (_, i) => dest({ kind: "residents", name: `大项${i}`, sizeMode: "exact", exactSize: 151 })),
    ...Array.from({ length: 29 }, (_, i) => dest({ kind: "residents", name: `微小项${i}`, sizeMode: "exact", exactSize: 79 })),
  ];
  const allocs = allocateAudienceDestinations(AUDIENCE, destinations).filter((a) => a.destination.kind === "residents");
  assert.ok(allocs.every((a) => a.withinGroupShare >= 0 && a.withinGroupShare <= 1));
  assert.ok(allocs.every((a) => a.totalOrderShare >= 0 && a.totalOrderShare <= 1));
  assert.equal(allocs.reduce((sum, a) => sum + a.withinGroupShare, 0), 1);
  assert.equal(allocs.reduce((sum, a) => sum + a.totalOrderShare, 0), 0.3);
});

test("allocateAudienceDestinations：异常客群比例仍将每项限制在 0..1", () => {
  const audience = { ...AUDIENCE, residents: 150 };
  const allocs = allocateAudienceDestinations(audience, [dest({ kind: "residents" })]);
  assert.equal(allocs[0].withinGroupShare, 1);
  assert.equal(allocs[0].totalOrderShare, 1);
});

test("deriveDistanceMix：按目的地订单权重分配距离档", () => {
  const d1 = dest({ name: "近大学", kind: "students", routeDistanceKm: 0.8 }); // 0-1km
  const d2 = dest({ name: "中小区", kind: "residents", routeDistanceKm: 3.2 }); // 2.5-4km
  const allocs = allocateAudienceDestinations(AUDIENCE, [d1, d2]);
  const mix = deriveDistanceMix(AUDIENCE, allocs, CENTER, undefined);

  const total = mix.within1Km + mix.within2Km + mix.within2_5Km + mix.from2_5To4Km + mix.beyond4Km;
  assert.equal(total, 100, "距离分布合计 100");
  assert.ok(mix.within1Km > 0, "0-1km 有订单");
  assert.ok(mix.from2_5To4Km > 0, "2.5-4km 有订单");
  assert.equal(mix.confirmed, false, "待用户确认");
});

test("deriveDistanceMix：other 客群回退已确认分布", () => {
  const d1 = dest({ name: "大学", kind: "students", routeDistanceKm: 1 });
  const allocs = allocateAudienceDestinations(AUDIENCE_WITH_OTHER, [d1]);
  const fallback: DeliveryDistanceMix = {
    within1Km: 30, within2Km: 30, within2_5Km: 20, from2_5To4Km: 15, beyond4Km: 5, confirmed: true,
  };
  const mix = deriveDistanceMix(AUDIENCE_WITH_OTHER, allocs, CENTER, fallback);
  const total = mix.within1Km + mix.within2Km + mix.within2_5Km + mix.from2_5To4Km + mix.beyond4Km;
  assert.equal(total, 100);
  // other 15% 按回退分布分配：within2Km 应包含 15%×30% = 4.5（约 5）
  assert.ok(mix.within2Km >= 4, `within2Km 应含 other 分配，实际 ${mix.within2Km}`);
});

test("deriveDistanceMix：other 无确认分布时归基础档", () => {
  const d1 = dest({ name: "大学", kind: "students", routeDistanceKm: 1 });
  const allocs = allocateAudienceDestinations(AUDIENCE_WITH_OTHER, [d1]);
  const mix = deriveDistanceMix(AUDIENCE_WITH_OTHER, allocs, CENTER, undefined);
  assert.ok(mix.within2_5Km >= 15, `基础档应含 other 15%，实际 ${mix.within2_5Km}`);
});

test("deriveDistanceMix：路线失败目的地按直线×1.25入档", () => {
  const d1 = dest({ name: "大学", kind: "students", routeDistanceKm: 1, routeStatus: "ready" });
  const d2 = dest({ name: "失败小区", kind: "residents", lng: 120.51, lat: 30.01, routeStatus: "failed" });
  const allocs = allocateAudienceDestinations(AUDIENCE, [d1, d2], CENTER);
  const mix = deriveDistanceMix(AUDIENCE, allocs, CENTER, undefined);
  assert.ok(mix.within2Km > 0, "约 1.8km 的直线估算应进入 1-2km 档");
  assert.equal(mix.within2_5Km, 0);
});

test("extractRoutePath：按高德 Riding rides 路径提取 LngLat 和普通坐标点", () => {
  const points = Array.from({ length: 150 }, (_, i) => `${120 + i / 1000},${30 + i / 1000}`);
  const route = {
    rides: [
      { path: [{ getLng: () => 120, getLat: () => 30 }, { getLng: () => 120, getLat: () => 30 }, ...points.slice(1, 80)] },
      { path: [{ lng: 120.079, lat: 30.079 }, ...points.slice(80)] },
    ],
  };
  const path = extractRoutePath(route);
  assert.equal(path.length, 100);
  assert.deepEqual(path[0], { lng: 120, lat: 30 });
  assert.deepEqual(path.at(-1), { lng: 120.149, lat: 30.149 });
  assert.ok(path.every((p, i) => i === 0 || p.lng !== path[i - 1].lng || p.lat !== path[i - 1].lat));
});

test("extractRoutePath：兼容少量 steps 结构", () => {
  assert.deepEqual(extractRoutePath({ steps: [{ path: [[120.5, 30]] }] }), [{ lng: 120.5, lat: 30 }]);
});

test("createDeliveryAnalysisSignature：地址坐标或半径变化会改变签名", () => {
  const destinations = [dest({ id: "fixed", name: "阳光小区" })];
  const location = { id: "loc", name: "城南店", address: "解放路 1 号", lng: 120.5, lat: 30 };
  const base = createDeliveryAnalysisSignature(location, 4, destinations, AUDIENCE);
  assert.equal(base, createDeliveryAnalysisSignature(location, 4, destinations, AUDIENCE));
  assert.notEqual(base, createDeliveryAnalysisSignature({ ...location, id: "loc-2" }, 4, destinations, AUDIENCE));
  assert.notEqual(base, createDeliveryAnalysisSignature({ ...location, lng: 120.6 }, 4, destinations, AUDIENCE));
  assert.notEqual(base, createDeliveryAnalysisSignature({ ...location, name: "城南新店" }, 4, destinations, AUDIENCE));
  assert.notEqual(base, createDeliveryAnalysisSignature({ ...location, address: "解放路 2 号" }, 4, destinations, AUDIENCE));
  assert.notEqual(base, createDeliveryAnalysisSignature(location, 5, destinations, AUDIENCE));
  for (const key of ["students", "residents", "workers", "shoppers", "other", "confirmed"] as const) {
    assert.notEqual(base, createDeliveryAnalysisSignature(location, 4, destinations, {
      ...AUDIENCE,
      [key]: key === "confirmed" ? false : AUDIENCE[key] + 1,
    }), `客群 ${key} 变化必须使分析失效`);
  }
});

test("invalidateDeliveryModel：清除持久化旧需求与已确认距离分布", () => {
  const store = createEmptyStore("旧分析");
  store.deliveryDemand = { locationId: "old", radiusKm: 4, destinations: [], basketPreferences: null, preferencesConfirmed: false, analyzedAt: null, distanceMix: {
    within1Km: 20, within2Km: 20, within2_5Km: 20, from2_5To4Km: 20, beyond4Km: 20, confirmed: true,
  } };

  const invalidated = invalidateDeliveryModel(store);
  assert.equal(invalidated.deliveryDemand, null);
  assert.equal(invalidateDeliveryModel(invalidated), invalidated, "无旧分析时保持对象身份，避免 effect 循环");
});

test("currentDeliveryDistanceMix：仅消费绑定当前选址 demand 的 mix", () => {
  const store = createEmptyStore("配送距离");
  store.locations = [{
    id: "current", name: "当前店", address: "", lng: 120, lat: 30, deliveryRadius: 4,
    poi: [], poiStats: null, competitors: "", selected: true, competitorList: [], costs: {
      annualRent: 0, rentPaymentMonths: 12, deposit: 0, depositRefundable: true, transferFee: 0, propertyFee: 0,
      agencyFee: 0, renovation: 0, waterPrice: 0, waterUsage: 0, electricityPrice: 0, electricityUsage: 0,
      gasPrice: 0, gasUsage: 0, area: 0, floor: "", pickupConvenience: "", conditions: "",
    },
  }];
  const mix: DeliveryDistanceMix = {
    within1Km: 0, within2Km: 0, within2_5Km: 0, from2_5To4Km: 100, beyond4Km: 0, confirmed: true,
  };
  store.deliveryDemand = { locationId: "old", radiusKm: 4, destinations: [], basketPreferences: null, preferencesConfirmed: false, analyzedAt: null, distanceMix: mix };
  assert.equal(currentDeliveryDistanceMix(store), undefined);
  store.deliveryDemand.locationId = "current";
  assert.equal(currentDeliveryDistanceMix(store), mix);
  store.deliveryDemand = null;
  assert.equal(currentDeliveryDistanceMix(store), undefined);
});

test("invalidateMismatchedDeliveryModel：首次加载明确错配时清除 demand 和 mix", () => {
  const store = createEmptyStore("首次加载");
  store.locations = [{
    id: "current", name: "当前店", address: "", lng: 120, lat: 30, deliveryRadius: 4,
    poi: [], poiStats: null, competitors: "", selected: true, competitorList: [], costs: {
      annualRent: 0, rentPaymentMonths: 12, deposit: 0, depositRefundable: true, transferFee: 0, propertyFee: 0,
      agencyFee: 0, renovation: 0, waterPrice: 0, waterUsage: 0, electricityPrice: 0, electricityUsage: 0,
      gasPrice: 0, gasUsage: 0, area: 0, floor: "", pickupConvenience: "", conditions: "",
    },
  }];
  store.deliveryDemand = { locationId: "old", radiusKm: 4, destinations: [], basketPreferences: null, preferencesConfirmed: false, analyzedAt: null, distanceMix: {
    within1Km: 20, within2Km: 20, within2_5Km: 20, from2_5To4Km: 20, beyond4Km: 20, confirmed: true,
  } };
  const invalidated = invalidateMismatchedDeliveryModel(store);
  assert.equal(invalidated.deliveryDemand, null);
  assert.equal(invalidateMismatchedDeliveryModel(invalidated), invalidated, "清理后保持身份，避免 effect 循环");
});

test("invalidateChangedDeliveryModel：选址事实或客群变化清除旧模型", () => {
  const previous = createEmptyStore("输入变化");
  previous.locations = [{
    id: "loc", name: "旧名", address: "旧址", lng: 120, lat: 30, deliveryRadius: 4,
    poi: [], poiStats: null, competitors: "", selected: true, competitorList: [], costs: previous.locations[0]?.costs ?? {
      annualRent: 0, rentPaymentMonths: 12, deposit: 0, depositRefundable: true, transferFee: 0, propertyFee: 0,
      agencyFee: 0, renovation: 0, waterPrice: 0, waterUsage: 0, electricityPrice: 0, electricityUsage: 0,
      gasPrice: 0, gasUsage: 0, area: 0, floor: "", pickupConvenience: "", conditions: "",
    },
  }];
  previous.deliveryDemand = { locationId: "loc", radiusKm: 4, destinations: [], basketPreferences: null, preferencesConfirmed: false, analyzedAt: null, distanceMix: {
    within1Km: 20, within2Km: 20, within2_5Km: 20, from2_5To4Km: 20, beyond4Km: 20, confirmed: true,
  } };

  for (const next of [
    { ...previous, locations: previous.locations.map((location) => ({ ...location, name: "新名" })) },
    { ...previous, locations: previous.locations.map((location) => ({ ...location, address: "新址" })) },
    { ...previous, locations: previous.locations.map((location) => ({ ...location, id: "new-loc" })) },
    { ...previous, locations: previous.locations.map((location) => ({ ...location, lng: 121 })) },
    { ...previous, locations: previous.locations.map((location) => ({ ...location, lat: 31 })) },
    { ...previous, profile: { ...previous.profile, audience: { ...previous.profile.audience!, students: 1 } } },
  ]) {
    assert.equal(invalidateChangedDeliveryModel(previous, next).deliveryDemand, null);
  }
  assert.equal(invalidateChangedDeliveryModel(previous, { ...previous, profile: { ...previous.profile, name: "无关变化" } }).deliveryDemand, previous.deliveryDemand);
});

test("manualDestinationLocation：手动目的地使用店铺坐标，pending 不预填结果来源", () => {
  assert.deepEqual(manualDestinationLocation(CENTER), CENTER);
});

test("isCurrentGeneration：旧异步请求不能写入新一代状态", () => {
  assert.equal(isCurrentGeneration(3, 3), true);
  assert.equal(isCurrentGeneration(2, 3), false);
});

test("demandCoverage：高/中/低可信度", () => {
  const all = [
    dest({ name: "A", routeStatus: "ready", sizeMode: "class", sizeClass: "large" }),
    dest({ name: "B", routeStatus: "ready", sizeMode: "class", sizeClass: "small" }),
    dest({ name: "C", routeStatus: "ready", sizeMode: "class", sizeClass: "medium" }),
    dest({ name: "D", routeStatus: "ready", sizeMode: "exact", exactSize: 1000 }),
    dest({ name: "E", routeStatus: "ready", sizeMode: "exact", exactSize: 500 }),
    dest({ name: "F", routeStatus: "ready", sizeMode: "class", sizeClass: "medium" }),
    dest({ name: "G", routeStatus: "ready", sizeMode: "class", sizeClass: "large" }),
  ];
  assert.equal(demandCoverage(all).confidence, "high");

  // 5 个中 4 个 ready（80%）+ 3 个有规模（60%）→ medium
  const medium = [
    dest({ name: "A", routeStatus: "ready", sizeMode: "class", sizeClass: "large" }),
    dest({ name: "B", routeStatus: "ready", sizeMode: "class", sizeClass: "small" }),
    dest({ name: "C", routeStatus: "ready", sizeMode: "class", sizeClass: "medium" }),
    dest({ name: "D", routeStatus: "ready", sizeMode: "default" }),
    dest({ name: "E", routeStatus: "failed", sizeMode: "default" }),
  ];
  assert.equal(demandCoverage(medium).confidence, "medium");

  // 只有 1 个且无规模 → low
  const low = [dest({ name: "A", routeStatus: "ready", sizeMode: "default" })];
  assert.equal(demandCoverage(low).confidence, "low");
  assert.equal(demandCoverage([]).confidence, "low");
});

// ── POI 分类过滤（排除中小学/培训/医院等） ──

const { classifyDemandPoi, effectiveDistanceKm } = await import("../merchant-takeout/lib/delivery-demand");

test("classifyDemandPoi：大学/学院归学生，中小学/幼儿园排除", () => {
  assert.equal(classifyDemandPoi("绍兴文理学院", "科教文化服务;学校;高等院校"), "students");
  assert.equal(classifyDemandPoi("某某大学", "科教文化服务;学校;高等院校"), "students");
  assert.equal(classifyDemandPoi("大学城学生公寓", "商务住宅;住宅区;宿舍"), "students");
  assert.equal(classifyDemandPoi("某小学", "科教文化服务;学校;小学"), null, "小学应被排除");
  assert.equal(classifyDemandPoi("某某中学", "科教文化服务;学校;中学"), null, "中学应被排除");
  assert.equal(classifyDemandPoi("某某幼儿园", "科教文化服务;学校;幼儿园"), null, "幼儿园应被排除");
  assert.equal(classifyDemandPoi("某某培训中心", "科教文化服务;培训"), null, "培训机构应被排除");
  assert.equal(classifyDemandPoi("某某高中", "科教文化服务;学校;高中"), null, "高中应被排除");
});

test("classifyDemandPoi：住宅/公寓归居民，普通公寓不算学生", () => {
  assert.equal(classifyDemandPoi("阳光小区", "商务住宅;住宅区;住宅小区"), "residents");
  assert.equal(classifyDemandPoi("某某青年公寓", "商务住宅;住宅区;住宅小区"), "residents", "普通公寓归居民");
  assert.equal(classifyDemandPoi("学生公寓", "商务住宅;住宅区;宿舍"), "students", "学生公寓归大学生");
  assert.equal(classifyDemandPoi("碧桂园", "商务住宅;住宅区;住宅小区"), "residents");
  assert.equal(classifyDemandPoi("绿城桂花园", "商务住宅;住宅小区"), "residents");
  assert.equal(classifyDemandPoi("幸福家园", ""), "residents");
  assert.equal(classifyDemandPoi("万科城", ""), "residents");
  assert.equal(classifyDemandPoi("太阳城", ""), null, "不得把所有以城结尾名称泛化为住宅");
});

test("classifyDemandPoi：医院/诊所默认排除", () => {
  assert.equal(classifyDemandPoi("绍兴人民医院", "医疗保健服务;综合医院"), null);
  assert.equal(classifyDemandPoi("某诊所", "医疗保健服务;诊所"), null);
});

test("classifyDemandPoi：写字楼/商场归对应类型", () => {
  assert.equal(classifyDemandPoi("某某写字楼", "商务住宅;写字楼"), "workers");
  assert.equal(classifyDemandPoi("某某产业园", "商务住宅;产业园区;产业园区"), "workers");
  assert.equal(classifyDemandPoi("万达广场", "购物服务;商场;购物中心"), "shoppers");
  assert.equal(classifyDemandPoi("某某产业园", "商务住宅;住宅区;住宅小区;产业园区"), "workers", "办公/产业园优先于泛住宅");
});

// ── 路线失败距离修正 ──

test("effectiveDistanceKm：路线成功用实际，失败用直线×1.25，无效回退2.5", () => {
  const CENTER = { lng: 120.5, lat: 30.0 };
  // 路线成功
  assert.equal(effectiveDistanceKm(CENTER, { lng: 120.51, lat: 30.01, routeDistanceKm: 3.2, routeStatus: "ready" }), 3.2);
  // 路线失败 → 直线距离（约 1.3km）× 1.25 ≈ 1.66km
  const failed = effectiveDistanceKm(CENTER, { lng: 120.51, lat: 30.01, routeStatus: "failed" });
  assert.ok(failed > 1.0 && failed < 2.2, `失败路线应为直线×1.25≈1.66，实际 ${failed}`);
  // 坐标无效（同点） → 2.5km
  assert.equal(effectiveDistanceKm(CENTER, { lng: 120.5, lat: 30.0 }), 2.5);
});

function fakeTime() {
  let now = 0;
  return {
    now: () => now,
    sleep: async (ms: number) => { now += ms; },
  };
}

test("高德错误分类兼容字符串 result、对象 info/message 和 status", () => {
  assert.equal(classifyAmapError("error", "CUQPS_HAS_EXCEEDED_THE_LIMIT"), "rate-limit");
  assert.equal(classifyAmapError("error", { info: "INVALID_USER_KEY" }), "auth");
  assert.equal(classifyAmapError("error", { message: "DAILY_QUERY_OVER_LIMIT" }), "quota");
  assert.equal(classifyAmapError("no_data", {}), "no-data");
  assert.equal(classifyAmapError("error", { info: "SERVICE_NOT_AVAILABLE" }), "service-unavailable");
  assert.equal(classifyAmapError("timeout", undefined), "timeout");
  assert.equal(classifyAmapError("no_route", undefined), "no-route");
  assert.equal(classifyAmapError("error", "something else"), "unknown");
});

test("高德真实鉴权、限流和配额错误字符串分类", () => {
  for (const error of [
    "INVALID_USER_SCODE", "INVALID_USER_DOMAIN", "INVALID_USER_IP", "INVALID_USER_SIGNATURE",
    "INSUFFICIENT_PRIVILEGES", "USERKEY_PLAT_NOMATCH",
  ]) assert.equal(classifyAmapError("error", error), "auth", error);
  for (const error of [
    "ACCESS_TOO_FREQUENT", "CUQPS_HAS_EXCEEDED_THE_LIMIT", "CKQPS_HAS_EXCEEDED_THE_LIMIT", "QPS_HAS_EXCEEDED_THE_LIMIT",
  ]) assert.equal(classifyAmapError("error", error), "rate-limit", error);
  for (const error of ["DAILY_QUERY_OVER_LIMIT", "QUOTA_PLAN_RUN_OUT"]) {
    assert.equal(classifyAmapError("error", error), "quota", error);
  }
});

test("共享队列请求起始间隔至少 600ms 且最大并发为 1", async () => {
  const time = fakeTime();
  const starts: number[] = [];
  let active = 0;
  let maxActive = 0;
  const queue = createAmapRequestQueue(time);
  const results = await Promise.all(Array.from({ length: 3 }, (_, i) => queue.run(async () => {
      starts.push(time.now());
      active++;
      maxActive = Math.max(maxActive, active);
      await time.sleep(10);
      active--;
      return { ok: true as const, value: i };
    })));
  assert.ok(results.every((result) => result.state === "success"));
  assert.deepEqual(starts, [0, 600, 1200]);
  assert.equal(maxActive, 1);
});

test("共享队列 reset 后跨两组请求仍保持 600ms 起始间隔", async () => {
  const time = fakeTime();
  const starts: number[] = [];
  const queue = createAmapRequestQueue(time);
  await queue.run(async () => {
    starts.push(time.now());
    return { ok: true, value: 1 };
  });
  queue.reset();
  await queue.run(async () => {
    starts.push(time.now());
    return { ok: true, value: 2 };
  });
  assert.deepEqual(starts, [0, 600]);
});

test("generation abort 后旧队列 sleep 结束也不发下一任务", async () => {
  let now = 0;
  let releaseSleep: (() => void) | undefined;
  const queue = createAmapRequestQueue({
    now: () => now,
    sleep: (ms) => new Promise<void>((resolve) => {
      now += ms;
      releaseSleep = resolve;
    }),
  });
  const controller = new AbortController();
  let calls = 0;
  await queue.run(async () => {
    calls++;
    return { ok: true, value: 1 };
  }, { signal: controller.signal });
  const oldRun = queue.run(async () => {
    calls++;
    return { ok: true, value: 2 };
  }, { signal: controller.signal });
  await Promise.resolve();
  controller.abort();
  releaseSleep?.();
  assert.equal((await oldRun).state, "cancelled");
  assert.equal(calls, 1);
});

test("共享队列把 no_data 当正常空结果", async () => {
  const queue = createAmapRequestQueue(fakeTime());
  const result = await queue.run(async () => ({ ok: false as const, kind: "no-data" as const, evidence: "no_data" }));
  assert.equal(result.state, "empty");
  assert.equal(queue.pauseReason, undefined);
});

test("共享队列限流退避 1500ms 后重试一次成功", async () => {
  const time = fakeTime();
  const starts: number[] = [];
  const queue = createAmapRequestQueue(time);
  const result = await queue.run(async () => {
    starts.push(time.now());
    return starts.length === 1
      ? { ok: false as const, kind: "rate-limit" as const, evidence: "CUQPS_HAS_EXCEEDED_THE_LIMIT" }
      : { ok: true as const, value: 42 };
  });
  assert.equal(result.state, "success");
  assert.deepEqual(starts, [0, 1500]);
});

test("共享队列 timeout 重试 start 至少间隔 1500ms", async () => {
  const time = fakeTime();
  const starts: number[] = [];
  const queue = createAmapRequestQueue(time);
  await queue.run(async () => {
    starts.push(time.now());
    return starts.length === 1
      ? { ok: false, kind: "timeout", evidence: "timeout" }
      : { ok: true, value: 1 };
  });
  assert.ok(starts[1] - starts[0] >= 1500, `${starts[1] - starts[0]}ms`);
});

test("共享队列二次限流暂停，auth/quota 首次即暂停", async () => {
  for (const kind of ["rate-limit", "auth", "quota"] as const) {
    const queue = createAmapRequestQueue(fakeTime());
    let calls = 0;
    const result = await queue.run(async () => {
      calls++;
      return { ok: false as const, kind, evidence: kind };
    });
    assert.equal(result.state, "paused");
    assert.equal(calls, kind === "rate-limit" ? 2 : 1);
    assert.equal(queue.pauseReason, kind);
  }
});

test("连续 3 个网络/服务最终失败后暂停", async () => {
  const queue = createAmapRequestQueue(fakeTime());
  for (let i = 0; i < 2; i++) {
    const result = await queue.run(async () => ({ ok: false as const, kind: "service-unavailable" as const, evidence: "busy" }));
    assert.equal(result.state, "failed");
  }
  const third = await queue.run(async () => ({ ok: false as const, kind: "timeout" as const, evidence: "timeout" }));
  assert.equal(third.state, "paused");
  assert.equal(queue.pauseReason, "service-unavailable");
});

test("POI 按类型和页串行，并由 count 控制最多 4 页", async () => {
  const calls: Array<[string, number]> = [];
  const queue = createAmapRequestQueue(fakeTime());
  const result = await searchDemandPoiPages(["students", "residents"], queue, async (kind, page) => {
    calls.push([kind, page]);
    const count = kind === "students" ? 120 : 20;
    return { ok: true, value: { pois: Array.from({ length: page === 3 ? 20 : 50 }, (_, i) => ({ id: `${kind}-${page}-${i}` })), count } };
  });
  assert.deepEqual(calls, [["students", 1], ["students", 2], ["students", 3], ["residents", 1]]);
  assert.equal(result.failedByKind.size, 0);
  assert.equal(result.pages.length, 4);
});

test("POI 非暂停失败记录具体类型和页码，no_data 不记失败", async () => {
  const result = await searchDemandPoiPages(["students", "residents"], createAmapRequestQueue(fakeTime()), async (kind, page) => {
    if (kind === "students") return { ok: false, kind: "unknown", evidence: "bad response" };
    return { ok: false, kind: "no-data", evidence: "no_data" };
  });
  assert.deepEqual(result.failedPages, [{ kind: "students", page: 1, reason: "unknown" }]);
});

test("POI 暂停也记录具体类型和页码", async () => {
  const result = await searchDemandPoiPages(["students"], createAmapRequestQueue(fakeTime()), async () => (
    { ok: false, kind: "auth", evidence: "INVALID_USER_KEY" }
  ));
  assert.equal(result.pauseReason, "auth");
  assert.deepEqual(result.failedPages, [{ kind: "students", page: 1, reason: "auth" }]);
});

test("路线只补算未 ready 项，暂停后剩余保持 pending", async () => {
  const ready = dest({ id: "ready", routeStatus: "ready", routeDistanceKm: 1, routeDistanceSource: "riding", routePath: [CENTER, { lng: 120.51, lat: 30.01 }] });
  const failed = dest({ id: "failed", routeStatus: "failed", lng: 120.51, lat: 30.01 });
  const pending = dest({ id: "pending", routeStatus: "pending", lng: 120.52, lat: 30.02 });
  const untouched = dest({ id: "untouched", routeStatus: "pending", lng: 120.53, lat: 30.03 });
  let calls = 0;
  const result = await calculatePendingRoutes(
    CENTER,
    [ready, failed, pending, untouched],
    createAmapRequestQueue(fakeTime()),
    async (destination) => {
      calls++;
      if (destination.id === "failed") return { ok: true, value: { distance: 2, duration: 12, path: [CENTER, { lng: destination.lng, lat: destination.lat }] } };
      return { ok: false, kind: "auth", evidence: { status: "error", info: "INVALID_USER_KEY" } };
    },
    123,
  );
  assert.equal(calls, 2, "ready 不调用，auth 暂停后不再请求剩余项");
  assert.equal(result.destinations[0], ready, "可复用 ready 项保持原对象");
  assert.equal(result.destinations[1].routeStatus, "ready");
  assert.equal(result.destinations[1].routeErrorKind, null);
  assert.equal(result.destinations[2].routeStatus, "failed");
  assert.equal(result.destinations[2].routeErrorKind, "auth");
  assert.equal(result.destinations[3].routeStatus, "pending");
  assert.deepEqual(result.summary, { reused: 1, succeeded: 1, failed: 1, estimated: 1, pending: 1, pauseReason: "auth" });
});

test("Riding complete 但无有效路径持久化 no-route 分类", async () => {
  const result = await calculatePendingRoutes(
    CENTER,
    [dest({ routeStatus: "pending", lng: 120.51, lat: 30.01 })],
    createAmapRequestQueue(fakeTime()),
    async () => ({ ok: true, value: { distance: 2, duration: 10, path: [] } }),
    123,
  );
  assert.equal(result.destinations[0].routeStatus, "failed");
  assert.equal(result.destinations[0].routeErrorKind, "no-route");
});

test("Riding no_data 标记 no-route、写直线估算并完成进度", async () => {
  const progress: Array<[number, number]> = [];
  const result = await calculatePendingRoutes(
    CENTER,
    [dest({ routeStatus: "pending", lng: 120.51, lat: 30.01 })],
    createAmapRequestQueue(fakeTime()),
    async () => ({ ok: false, kind: "no-data", evidence: "no_data" }),
    123,
    (done, total) => progress.push([done, total]),
  );
  assert.equal(result.destinations[0].routeStatus, "failed");
  assert.equal(result.destinations[0].routeErrorKind, "no-route");
  assert.equal(result.destinations[0].routeDistanceSource, "straight-estimate");
  assert.ok((result.destinations[0].routeDistanceKm ?? 0) > 0);
  assert.deepEqual(result.summary, { reused: 0, succeeded: 0, failed: 1, estimated: 1, pending: 0, pauseReason: undefined });
  assert.deepEqual(progress, [[1, 1]]);
});

test("POI 暂停后路线成功仍保持 editing 且不可生成签名", () => {
  assert.deepEqual(routeAnalysisPhase({ pending: 0, pauseReason: undefined }, true), { phase: "editing", confirmable: false });
});

test("POI 单页 unknown 失败后路线成功仍保持 editing 且不可生成签名", () => {
  assert.deepEqual(routeAnalysisPhase({ pending: 0, pauseReason: undefined, failed: 0 }, true), { phase: "editing", confirmable: false });
});

test("POI 完整搜索且路线成功进入 done", () => {
  assert.deepEqual(routeAnalysisPhase({ pending: 0, pauseReason: undefined }, false), { phase: "done", confirmable: true });
});

test("路线暂停保持 editing，普通路线失败估算仍可确认", () => {
  assert.deepEqual(routeAnalysisPhase({ pending: 2, pauseReason: "auth" }, false), { phase: "editing", confirmable: false });
  assert.deepEqual(routeAnalysisPhase({ pending: 0, pauseReason: undefined, failed: 2 }, false), { phase: "done", confirmable: true });
});
