import test from "node:test";
import assert from "node:assert/strict";
import type { StoreLocation } from "../merchant-takeout/lib/types";
import { inferAudienceMix, classifyPoi, normalizeMix, isMixComplete } from "../merchant-takeout/lib/audience";
import { rampFactor, audienceFactor, categoryFactor, hoursFactor, categorySeason } from "../merchant-takeout/lib/seasonality";

function loc(poi: string[], poiStats?: StoreLocation["poiStats"]): StoreLocation {
  return {
    id: "l1", name: "店", address: "", lng: 0, lat: 0, deliveryRadius: 3,
    poi, poiStats, competitors: "", competitorList: [], selected: true,
    costs: { annualRent: 0, deposit: 0, depositRefundable: true, transferFee: 0, propertyFee: 0, agencyFee: 0, renovation: 0, waterPrice: 0, waterUsage: 0, electricityPrice: 0, electricityUsage: 0, gasPrice: 0, gasUsage: 0, area: 0, floor: "", pickupConvenience: "", conditions: "" },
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

test("normalizeMix 余数归给最大项", () => {
  const m = normalizeMix({ students: 1, workers: 1, residents: 1, shoppers: 0, other: 0 });
  assert.equal(isMixComplete({ ...m, confirmed: false }), true);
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
