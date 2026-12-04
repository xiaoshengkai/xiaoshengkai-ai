import test from "node:test";
import assert from "node:assert/strict";
import type { StoreLocation } from "../merchant-takeout/lib/types";
import { createEmptyStore } from "../merchant-takeout/lib/defaults";
import { inferAudienceMix } from "../merchant-takeout/lib/audience";
import type { MerchantStore } from "../merchant-takeout/lib/types";
import {
  buildNeighborhood,
  buildStreetNpcs,
  resolveNpcAudience,
  NEARBY_MAX,
  NEARBY_MIN_SPACING,
  type NearbyPoi,
} from "../merchant-takeout/lib/neighborhood";

/** 中心点（杭州附近），用于经纬度 → 本地平面米换算 */
const CENTER = { lng: 120.0, lat: 30.0 };
const M_PER_LNG = 111320 * Math.cos((CENTER.lat * Math.PI) / 180);
const M_PER_LAT = 110540;

/** 在中心点以东 eastM、以北 northM 处构造 POI */
function poi(id: string, name: string, eastM: number, northM: number, distanceM = 0): NearbyPoi {
  return {
    id,
    name,
    category: "餐饮服务",
    address: "某路",
    lng: CENTER.lng + eastM / M_PER_LNG,
    lat: CENTER.lat + northM / M_PER_LAT,
    distanceM,
  };
}

function loc(poi: string[]): StoreLocation {
  return {
    id: "l1", name: "店", address: "", lng: CENTER.lng, lat: CENTER.lat, deliveryRadius: 3,
    poi, competitors: "", competitorList: [], selected: true,
    costs: { annualRent: 0, rentPaymentMonths: 1, deposit: 0, depositRefundable: true, transferFee: 0, propertyFee: 0, agencyFee: 0, renovation: 0, waterPrice: 0, waterUsage: 0, electricityPrice: 0, electricityUsage: 0, gasPrice: 0, gasUsage: 0, area: 0, floor: "", pickupConvenience: "", conditions: "" },
  };
}

test("buildNeighborhood 过滤无名称/非法坐标/店址自身/超 500 米", () => {
  const shops = buildNeighborhood(CENTER, [
    poi("a", "", 100, 0),
    { ...poi("b", "无坐标", 100, 0), lng: Number.NaN },
    { ...poi("c", "无坐标", 100, 0), lat: Number.NaN },
    poi("d", "店址自身", 0, 0),
    poi("e", "太远", 600, 0),
    poi("f", "有效店", 100, 0),
  ]);
  assert.equal(shops.length, 1);
  assert.equal(shops[0].name, "有效店");
});

test("buildNeighborhood 相同 id 去重", () => {
  const shops = buildNeighborhood(CENTER, [
    poi("x", "店1", 100, 0),
    poi("x", "店1重复", 200, 0),
  ]);
  assert.equal(shops.length, 1);
});

test("buildNeighborhood 最多 12 家且保留最近的", () => {
  const pois: NearbyPoi[] = [];
  for (let i = 0; i < 15; i++) pois.push(poi(`p${i}`, `店${i}`, 50 + i * 30, (i % 2 ? 1 : -1) * 40));
  const shops = buildNeighborhood(CENTER, pois);
  assert.equal(shops.length, NEARBY_MAX);
  const names = new Set(shops.map((s) => s.name));
  assert.ok(!names.has("店14"), "最远的应被排除");
  assert.ok(names.has("店0"), "最近的应保留");
});

test("buildNeighborhood 东西南北方位映射：东 +x、北 -z", () => {
  const shops = buildNeighborhood(CENTER, [
    poi("east", "东店", 200, 0),
    poi("north", "北店", 0, 200),
    poi("west", "西店", -200, 0),
    poi("south", "南店", 0, -200),
  ]);
  const by = (n: string) => shops.find((s) => s.name === n)!;
  assert.ok(by("东店").sceneX > 5, "东店应在 +x");
  assert.ok(by("西店").sceneX < -5, "西店应在 -x");
  assert.ok(by("北店").sceneZ < -5, "北店应在 -z");
  assert.ok(by("南店").sceneZ > 5, "南店应在 +z");
});

test("buildNeighborhood 距离压缩保序：100m 比 400m 更靠近中心", () => {
  const shops = buildNeighborhood(CENTER, [
    poi("near", "近店", 100, 0),
    poi("far", "远店", 400, 0),
  ]);
  const near = shops.find((s) => s.name === "近店")!;
  const far = shops.find((s) => s.name === "远店")!;
  assert.ok(Math.hypot(near.sceneX, near.sceneZ) < Math.hypot(far.sceneX, far.sceneZ));
});

test("buildNeighborhood 所有建筑落在场景边界内且距离按坐标重算", () => {
  const pois: NearbyPoi[] = [];
  for (let i = 0; i < 12; i++) {
    const angle = (i / 12) * Math.PI * 2;
    pois.push(poi(`q${i}`, `环店${i}`, Math.cos(angle) * 450, Math.sin(angle) * 450, 999));
  }
  const shops = buildNeighborhood(CENTER, pois);
  for (const s of shops) {
    assert.ok(Math.abs(s.sceneX) <= 54, `sceneX 越界: ${s.sceneX}`);
    assert.ok(Math.abs(s.sceneZ) <= 54, `sceneZ 越界: ${s.sceneZ}`);
    assert.ok(Math.abs(s.distanceM - 450) < 5, `distanceM 应按坐标重算: ${s.distanceM}`);
  }
});

test("buildNeighborhood 店后河流走廊不落建筑", () => {
  const near = buildNeighborhood(CENTER, [poi("ne", "东北近店", 100, 60)]);
  for (const s of near) {
    assert.ok(!(s.sceneZ < -9.2 && s.sceneZ > -21.6), `建筑落在河带: ${s.sceneZ}`);
  }
  // 正北远店跨河安置
  const far = buildNeighborhood(CENTER, [poi("n", "正北远店", 0, 400)]);
  assert.equal(far.length, 1);
  assert.ok(far[0].sceneZ <= -21.6, "正北远店应跨河（z ≤ -21.6）");
});

test("buildNeighborhood 同位置建筑避让最小间距", () => {
  const shops = buildNeighborhood(CENTER, [
    poi("s1", "重叠店1", 200, 100),
    poi("s2", "重叠店2", 200, 100),
    poi("s3", "重叠店3", 200, 100),
  ]);
  for (let i = 0; i < shops.length; i++) {
    for (let j = i + 1; j < shops.length; j++) {
      const d = Math.hypot(shops[i].sceneX - shops[j].sceneX, shops[i].sceneZ - shops[j].sceneZ);
      assert.ok(d >= NEARBY_MIN_SPACING - 0.01, `间距不足: ${d}`);
    }
  }
});

test("buildNeighborhood 中心坐标非法返回空", () => {
  assert.deepEqual(buildNeighborhood({ lng: Number.NaN, lat: 30 }, [poi("a", "店", 100, 0)]), []);
});

test("resolveNpcAudience 已确认客群原样优先", () => {
  const store = createEmptyStore("测试店");
  store.profile.audience = { students: 60, workers: 40, residents: 0, shoppers: 0, other: 0, confirmed: true };
  const mix = resolveNpcAudience(store, loc(["阳光花园"]));
  assert.equal(mix.students, 60);
  assert.equal(mix.workers, 40);
  assert.equal(mix.confirmed, true);
});

test("resolveNpcAudience 未确认时回退 POI 推断", () => {
  const store: MerchantStore = createEmptyStore("测试店");
  const l = loc(["中山大学", "写字楼A", "阳光花园"]);
  const mix = resolveNpcAudience(store, l);
  const inferred = inferAudienceMix(l).audience;
  assert.deepEqual({ ...mix, confirmed: false }, { ...inferred, confirmed: false });
});

test("buildStreetNpcs 数量钳制 6..10，id 唯一、身份合法", () => {
  const mix = { students: 60, workers: 40, residents: 0, shoppers: 0, other: 0, confirmed: true };
  const few = buildStreetNpcs(mix, 3);
  const many = buildStreetNpcs(mix, 99);
  const def = buildStreetNpcs(mix);
  assert.equal(few.length, 6);
  assert.equal(many.length, 10);
  assert.equal(def.length, 8);
  const ids = new Set(def.map((n) => n.id));
  assert.equal(ids.size, def.length);
  const valid = new Set(["students", "workers", "residents", "shoppers", "other"]);
  for (const n of many) {
    assert.ok(valid.has(n.audience));
    assert.ok(typeof n.label === "string" && n.label.length > 0);
    assert.ok(n.routeIndex >= 0 && n.phase >= 0 && n.phase < 1);
  }
});

test("buildStreetNpcs 权重决定身份分布、零权重全部路人", () => {
  const allStudents = buildStreetNpcs({ students: 100, workers: 0, residents: 0, shoppers: 0, other: 0, confirmed: true });
  assert.ok(allStudents.every((n) => n.audience === "students"));
  const zero = buildStreetNpcs({ students: 0, workers: 0, residents: 0, shoppers: 0, other: 0, confirmed: false });
  assert.ok(zero.every((n) => n.audience === "other"));
});
