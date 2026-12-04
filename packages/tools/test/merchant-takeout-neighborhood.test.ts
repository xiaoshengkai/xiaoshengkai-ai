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
  classifyKind,
  selectBalancedPois,
  NEARBY_MAX,
  NEARBY_MIN_SPACING,
  type NearbyPoi,
  type NeighborhoodKind,
} from "../merchant-takeout/lib/neighborhood";

/** 中心点（杭州附近），用于经纬度 → 本地平面米换算 */
const CENTER = { lng: 120.0, lat: 30.0 };
const M_PER_LNG = 111320 * Math.cos((CENTER.lat * Math.PI) / 180);
const M_PER_LAT = 110540;

/** 在中心点以东 eastM、以北 northM 处构造 POI */
function poi(id: string, name: string, eastM: number, northM: number, distanceM = 0, kind: NeighborhoodKind = "food"): NearbyPoi {
  return {
    id,
    name,
    category: "餐饮服务",
    address: "某路",
    lng: CENTER.lng + eastM / M_PER_LNG,
    lat: CENTER.lat + northM / M_PER_LAT,
    distanceM,
    kind,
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

test("buildNeighborhood 最多 24 家且保留最近的", () => {
  const pois: NearbyPoi[] = [];
  for (let i = 0; i < 30; i++) {
    const angle = (i / 30) * Math.PI * 2;
    const dist = 100 + (i % 3) * 100; // 100/200/300 米三圈
    pois.push(poi(`p${i}`, `店${i}`, Math.cos(angle) * dist, Math.sin(angle) * dist));
  }
  const shops = buildNeighborhood(CENTER, pois);
  assert.equal(shops.length, NEARBY_MAX);
  const nearest = shops.reduce((a, b) => (a.distanceM <= b.distanceM ? a : b));
  assert.ok(nearest.distanceM <= 110, `最近的店应保留（实际 ${nearest.distanceM}m）`);
});

test("classifyKind 按类型字符串归类，未命中回退", () => {
  assert.equal(classifyKind("生活服务;美容美发店;美发", "service"), "beauty");
  assert.equal(classifyKind("生活服务;理发店", "service"), "beauty");
  assert.equal(classifyKind("医疗保健服务;药店", "service"), "health");
  assert.equal(classifyKind("购物服务;超级市场;便利店", "retail"), "retail");
  assert.equal(classifyKind("购物服务;宠物店", "retail"), "pet-flower-stationery");
  assert.equal(classifyKind("购物服务;花店", "retail"), "pet-flower-stationery");
  assert.equal(classifyKind("购物服务;文化用品店;文具", "retail"), "pet-flower-stationery");
  assert.equal(classifyKind("金融保险服务;银行", "service"), "finance");
  assert.equal(classifyKind("生活服务;洗衣店", "service"), "service");
  assert.equal(classifyKind("", "food"), "food");
});

test("selectBalancedPois 每类优先 2 家、单类最多 6 家、总数封顶 24", () => {
  const pois: NearbyPoi[] = [];
  for (let i = 0; i < 20; i++) pois.push(poi(`f${i}`, `餐馆${i}`, 50 + i * 20, (i % 2 ? 1 : -1) * 40));
  for (let i = 0; i < 5; i++) pois.push(poi(`r${i}`, `便利${i}`, 60 + i * 20, (i % 2 ? 1 : -1) * 60, 0, "retail"));
  for (let i = 0; i < 3; i++) pois.push(poi(`b${i}`, `美发${i}`, 70 + i * 20, (i % 2 ? 1 : -1) * 50, 0, "beauty"));
  for (let i = 0; i < 2; i++) pois.push(poi(`h${i}`, `药店${i}`, 80 + i * 20, (i % 2 ? 1 : -1) * 30, 0, "health"));
  const selected = selectBalancedPois(CENTER, pois);
  // 6 食 + 5 零售 + 3 美发 + 2 药 = 16（不足 24 全保留，但单类封顶）
  assert.equal(selected.length, 16);
  const kindCount = (k: NeighborhoodKind) => selected.filter((p) => p.kind === k).length;
  assert.equal(kindCount("food"), 6, "餐饮应封顶 6 家");
  assert.equal(kindCount("retail"), 5);
  assert.ok(kindCount("beauty") >= 2, "美发应至少 2 家");
  assert.equal(kindCount("health"), 2, "药店应保留 2 家");
});

test("selectBalancedPois 总数达 24 封顶且轮询取各类", () => {
  const pois: NearbyPoi[] = [];
  for (let i = 0; i < 30; i++) pois.push(poi(`f${i}`, `餐馆${i}`, 50 + (i % 15) * 20, (i % 2 ? 1 : -1) * 40 * (1 + Math.floor(i / 15))));
  for (let i = 0; i < 12; i++) pois.push(poi(`r${i}`, `便利${i}`, 55 + i * 25, (i % 2 ? 1 : -1) * 70, 0, "retail"));
  for (let i = 0; i < 8; i++) pois.push(poi(`b${i}`, `美发${i}`, 65 + i * 30, (i % 2 ? 1 : -1) * 55, 0, "beauty"));
  for (let i = 0; i < 6; i++) pois.push(poi(`h${i}`, `药店${i}`, 75 + i * 35, (i % 2 ? 1 : -1) * 35, 0, "health"));
  const selected = selectBalancedPois(CENTER, pois);
  // 6+6+6+6 = 24（单类封顶后恰好填满）
  assert.equal(selected.length, NEARBY_MAX);
  const kindCount = (k: NeighborhoodKind) => selected.filter((p) => p.kind === k).length;
  assert.equal(kindCount("food"), 6);
  assert.equal(kindCount("retail"), 6);
  assert.equal(kindCount("beauty"), 6);
  assert.equal(kindCount("health"), 6);
  // 同类内按距离从近到远（餐馆0 应入选，最远的未必）
  assert.ok(selected.some((p) => p.name === "餐馆0"));
  assert.ok(selected.some((p) => p.name === "药店0"));
});

test("selectBalancedPois 跨类别相同 id 去重（保留首个分类）", () => {
  const a = poi("dup", "全家便利店", 100, 0, 0, "retail");
  const b = poi("dup", "全家便利店", 100, 0, 0, "service");
  const selected = selectBalancedPois(CENTER, [a, b]);
  assert.equal(selected.length, 1);
  assert.equal(selected[0].kind, "retail");
});

test("selectBalancedPois 空/缺 id 按名称坐标去重", () => {
  const a = { ...poi("", "无名", 100, 0, 0, "retail"), id: "" };
  const b = { ...poi("", "无名", 100, 0, 0, "food"), id: "" };
  assert.equal(selectBalancedPois(CENTER, [a, b]).length, 1);
  assert.deepEqual(selectBalancedPois(CENTER, []), []);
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
