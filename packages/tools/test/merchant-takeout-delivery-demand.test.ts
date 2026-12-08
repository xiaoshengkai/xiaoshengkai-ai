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
} from "../merchant-takeout/lib/delivery-demand";

const CENTER = { lng: 120.5, lat: 30.0 };

function dest(over: Partial<DemandDestination> = {}): DemandDestination {
  return {
    id: `d-${Math.random().toString(36).slice(2, 8)}`,
    name: "测试目的地",
    kind: "residents",
    address: "",
    lng: 120.5,
    lat: 30.0,
    enabled: true,
    sizeMode: "default",
    ...over,
  };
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

test("selectDemandDestinations：类型上限和总上限", () => {
  const destinations: DemandDestination[] = [];
  // 50 个居民（上限 40）
  for (let i = 0; i < 50; i++) destinations.push(dest({ name: `小区${i}`, kind: "residents", lng: 120.5 + i * 0.001 }));
  // 20 个学生（上限 15）
  for (let i = 0; i < 20; i++) destinations.push(dest({ name: `大学${i}`, kind: "students", lng: 120.51 + i * 0.001 }));
  const result = selectDemandDestinations(CENTER, destinations);
  assert.equal(result.filter((d) => d.kind === "residents").length, DEMAND_KIND_LIMITS.residents);
  assert.equal(result.filter((d) => d.kind === "students").length, DEMAND_KIND_LIMITS.students);
  assert.equal(result.length, 55, "40 居民 + 15 学生");
  assert.ok(result.length <= DEMAND_MAX);
});

test("destinationSizeWeight：精确 > 大中小 > 默认", () => {
  assert.equal(destinationSizeWeight(dest({ sizeMode: "exact", exactSize: 5000 })), 5000);
  assert.equal(destinationSizeWeight(dest({ sizeMode: "class", sizeClass: "large" })), SIZE_CLASS_WEIGHTS.large);
  assert.equal(destinationSizeWeight(dest({ sizeMode: "class", sizeClass: "small" })), SIZE_CLASS_WEIGHTS.small);
  assert.equal(destinationSizeWeight(dest({ sizeMode: "default" })), 3);
});

test("destinationDistanceWeight：距离增加权重下降", () => {
  assert.equal(destinationDistanceWeight(0), 1);
  assert.ok(destinationDistanceWeight(1) < 1);
  assert.ok(destinationDistanceWeight(2) < destinationDistanceWeight(1));
  assert.ok(destinationDistanceWeight(5) < destinationDistanceWeight(2));
});

test("allocateAudienceDestinations：组内合计 100%、总占比正确", () => {
  const d1 = dest({ name: "大学A", kind: "students", sizeMode: "exact", exactSize: 10000, routeDistanceKm: 1 });
  const d2 = dest({ name: "大学B", kind: "students", sizeMode: "exact", exactSize: 5000, routeDistanceKm: 3 });
  const d3 = dest({ name: "小区A", kind: "residents", sizeMode: "class", sizeClass: "large", routeDistanceKm: 2 });

  const allocs = allocateAudienceDestinations(AUDIENCE, [d1, d2, d3]);

  const studentAllocs = allocs.filter((a) => a.destination.kind === "students");
  assert.ok(Math.abs(studentAllocs.reduce((s, a) => s + a.withinGroupShare, 0) - 1) < 0.01, "学生组内合计 100%");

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

test("deriveDistanceMix：按目的地订单权重分配距离档", () => {
  const d1 = dest({ name: "近大学", kind: "students", routeDistanceKm: 0.8 }); // 0-1km
  const d2 = dest({ name: "中小区", kind: "residents", routeDistanceKm: 3.2 }); // 2.5-4km
  const allocs = allocateAudienceDestinations(AUDIENCE, [d1, d2]);
  const mix = deriveDistanceMix(AUDIENCE, allocs, undefined);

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
  const mix = deriveDistanceMix(AUDIENCE_WITH_OTHER, allocs, fallback);
  const total = mix.within1Km + mix.within2Km + mix.within2_5Km + mix.from2_5To4Km + mix.beyond4Km;
  assert.equal(total, 100);
  // other 15% 按回退分布分配：within2Km 应包含 15%×30% = 4.5（约 5）
  assert.ok(mix.within2Km >= 4, `within2Km 应含 other 分配，实际 ${mix.within2Km}`);
});

test("deriveDistanceMix：other 无确认分布时归基础档", () => {
  const d1 = dest({ name: "大学", kind: "students", routeDistanceKm: 1 });
  const allocs = allocateAudienceDestinations(AUDIENCE_WITH_OTHER, [d1]);
  const mix = deriveDistanceMix(AUDIENCE_WITH_OTHER, allocs, undefined);
  assert.ok(mix.within2_5Km >= 15, `基础档应含 other 15%，实际 ${mix.within2_5Km}`);
});

test("deriveDistanceMix：路线失败目的地回退基础档", () => {
  const d1 = dest({ name: "大学", kind: "students", routeDistanceKm: 1, routeStatus: "ready" });
  const d2 = dest({ name: "失败小区", kind: "residents", routeStatus: "failed" });
  const allocs = allocateAudienceDestinations(AUDIENCE, [d1, d2]);
  const mix = deriveDistanceMix(AUDIENCE, allocs, undefined);
  assert.ok(mix.within2_5Km > 0, "失败目的地归基础档");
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
