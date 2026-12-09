import test from "node:test";
import assert from "node:assert/strict";
import type { StoreLocation } from "../merchant-takeout/lib/types";
import { canConfirmAudience, inferAudienceMix, classifyPoi, normalizeAudience, normalizeMix, isMixComplete } from "../merchant-takeout/lib/audience";
import { rampFactor, audienceFactor, categoryFactor, hoursFactor, categorySeason } from "../merchant-takeout/lib/seasonality";

function loc(poi: string[], poiStats?: StoreLocation["poiStats"]): StoreLocation {
  return {
    id: "l1", name: "店", address: "", lng: 0, lat: 0, deliveryRadius: 3,
    poi, poiStats, competitors: "", competitorList: [], selected: true,
    costs: { annualRent: 0, rentPaymentMonths: 1, deposit: 0, depositRefundable: true, transferFee: 0, propertyFee: 0, agencyFee: 0, renovation: 0, waterPrice: 0, waterUsage: 0, electricityPrice: 0, electricityUsage: 0, gasPrice: 0, gasUsage: 0, area: 0, floor: "", pickupConvenience: "", conditions: "" },
  };
}

test("classifyPoi 高校命中大学生，普通学校不命中", () => {
  assert.equal(classifyPoi("中山大学"), "students");
  assert.equal(classifyPoi("某写字楼"), "workers");
  assert.equal(classifyPoi("阳光花园小区"), "residents");
  assert.equal(classifyPoi("万达广场"), "shoppers");
  assert.equal(classifyPoi("某中学"), null, "中学不应归为大学生");
});

test("inferAudienceMix 归一化到 100", () => {
  const r = inferAudienceMix(loc(["中山大学", "某学院", "写字楼A", "写字楼B", "阳光小区"]));
  const mix = r.audience;
  assert.ok(isMixComplete(mix), "占比合计应为 100");
  assert.ok(mix.students >= mix.workers, "高校 POI 多应大学生占比高");
});

test("inferAudienceMix 学校 POI 统计不计入大学生", () => {
  const r = inferAudienceMix(loc([], { residential: 2, office: 3, school: 10, mall: 1, restaurant: 5 }));
  assert.equal(r.audience.students, 0, "school 统计不能直接当成大学生");
  assert.ok(r.audience.workers > 0);
  assert.ok(r.audience.residents > 0);
});

test("inferAudienceMix 无数据返回全 0 低可信", () => {
  const r = inferAudienceMix(loc([]));
  assert.equal(r.confidence, "low");
  assert.equal(r.audience.students + r.audience.workers + r.audience.residents + r.audience.shoppers + r.audience.other, 0);
});

test("1 个高校 + 大量住宅/写字楼：大学生占比下限 40%", () => {
  const r = inferAudienceMix(loc(["学校·中山大学"], { residential: 20, office: 10, school: 1, mall: 0, restaurant: 5 }));
  assert.ok(isMixComplete(r.audience), "占比合计应为 100");
  assert.ok(r.audience.students >= 40, `大学生占比应不低于 40，实际 ${r.audience.students}`);
});

test("学生偏好品类 +8，非偏好品类不加成", () => {
  const poi = loc(["学校·中山大学"], { residential: 20, office: 10, school: 1, mall: 0, restaurant: 5 });
  const foodie = inferAudienceMix(poi, "炸鸡汉堡").audience;
  const coffee = inferAudienceMix(poi, "咖啡烘焙").audience;
  assert.equal(foodie.students - coffee.students, 8, "学生偏好品类应比非偏好品类高 8 个百分点");
  assert.ok(isMixComplete(foodie) && isMixComplete(coffee));
});

test("2 个高校或大学城：大学生占比下限 50%", () => {
  const two = inferAudienceMix(loc(["学校·中山大学", "学校·杭州电子科技大学"], { residential: 20, office: 10, school: 2, mall: 0, restaurant: 5 }));
  assert.ok(two.audience.students >= 50, `两所高校应不低于 50，实际 ${two.audience.students}`);

  const town = inferAudienceMix(loc(["学校·某某大学城"], { residential: 20, office: 10, school: 2, mall: 0, restaurant: 5 }));
  assert.ok(town.audience.students >= 50, `大学城应不低于 50，实际 ${town.audience.students}`);
});

test("品类加成上限 65%，原始信号高于 65% 不降低", () => {
  // 原始信号 60% 学生（3 学生 vs 2 上班族），+8 应被钳到 65
  const capped = inferAudienceMix(loc(["大学A", "大学B", "大学C", "写字楼A", "写字楼B"]), "炸鸡汉堡");
  assert.equal(capped.audience.students, 65, `加成后应钳制在 65，实际 ${capped.audience.students}`);

  // 原始信号 100% 学生（仅高校 POI），不因规则降低
  const raw = inferAudienceMix(loc(["大学A", "大学B", "大学C"]), "炸鸡汉堡");
  assert.equal(raw.audience.students, 100);
});

test("中小学不触发大学生下限", () => {
  const r = inferAudienceMix(loc(["学校·某中学"], { residential: 3, office: 3, school: 2, mall: 0, restaurant: 0 }));
  assert.equal(r.audience.students, 0, "中学不应触发大学生占比");
});

test("有 poiStats 时名称样本不重复计数（住宅/写字楼/商场）", () => {
  // 名称含住宅，但 stats 住宅=0：不应再计入住民
  const r = inferAudienceMix(loc(["住宅·阳光小区"], { residential: 0, office: 4, school: 0, mall: 0, restaurant: 0 }));
  assert.equal(r.audience.residents, 0, "名称样本不应与分类统计重复累计");
  assert.ok(r.audience.workers > 0);
});

test("无 poiStats 时名称分类仍可用（兼容旧数据）", () => {
  const r = inferAudienceMix(loc(["住宅·阳光小区", "写字楼A", "大学A", "大学B"]));
  assert.ok(r.audience.residents > 0);
  assert.ok(r.audience.workers > 0);
  assert.ok(r.audience.students >= 40);
  assert.ok(isMixComplete(r.audience));
});

test("normalizeMix 余数归给最大项", () => {
  const m = normalizeMix({ students: 1, workers: 1, residents: 1, shoppers: 0, other: 0 });
  assert.equal(isMixComplete({ ...m, confirmed: false }), true);
});

test("客群仅合计 100 时可确认，编辑失效后自动取消确认", () => {
  const complete = { students: 20, workers: 20, residents: 20, shoppers: 20, other: 20, confirmed: true };
  assert.equal(canConfirmAudience(complete), true);
  assert.equal(canConfirmAudience({ ...complete, other: 19.999 }), false);
  assert.deepEqual(normalizeAudience(complete), complete);
  assert.equal(normalizeAudience({ ...complete, other: 19 }).confirmed, false);
});

test("rampFactor 第 1 月 0.45、稳定后 1.0", () => {
  assert.equal(rampFactor(1), 0.45);
  assert.equal(rampFactor(5), 1);
  assert.equal(rampFactor(12), 1);
});

test("audienceFactor 大学生寒暑假低、开学季高", () => {
  assert.ok(audienceFactor("students", 7) < 0.6);
  assert.ok(audienceFactor("students", 2) < 0.6);
  assert.ok(audienceFactor("students", 9) > 1.1);
});

test("categoryFactor 饮品夏季高、热食冬季高", () => {
  assert.ok(categoryFactor("奶茶饮品", 7) > 1);
  assert.ok(categoryFactor("麻辣烫冒菜", 12) > 1);
  assert.ok(categoryFactor("麻辣烫冒菜", 7) < 1);
});

test("categorySeason 归类正确", () => {
  assert.equal(categorySeason("奶茶饮品"), "drink");
  assert.equal(categorySeason("烧烤夜宵"), "hot");
  assert.equal(categorySeason("轻食沙拉"), "light");
  assert.equal(categorySeason("快餐便当"), "stable");
});

test("hoursFactor 三段 1.1，未选 1.0", () => {
  assert.equal(hoursFactor([]), 1);
  assert.equal(hoursFactor(["lunch", "dinner", "lateNight"]), 1.1);
  assert.equal(hoursFactor(["lunch"]), 0.8);
});
