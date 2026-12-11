import test from "node:test";
import assert from "node:assert/strict";
import { parseCompetitorSample } from "../merchant-takeout/lib/competitor-sample";
import { createEmptyStore } from "../merchant-takeout/lib/defaults";
import { comparableEvidence, DEFAULT_FORECAST_ASSUMPTIONS } from "../merchant-takeout/lib/forecast-evidence";
import { buildAnnualMonths } from "../merchant-takeout/lib/annual-forecast";
import { forecastEvidenceKey } from "../merchant-takeout/lib/forecast-utils";
import { merchantStoreV5Schema } from "../merchant-takeout/lib/schema";
function fullStore() {
  const s=createEmptyStore('证据店');
  const costs={annualRent:0,rentPaymentMonths:12 as const,deposit:0,depositRefundable:true,transferFee:0,propertyFee:0,agencyFee:0,renovation:0,waterPrice:0,waterUsage:0,electricityPrice:0,electricityUsage:0,gasPrice:0,gasUsage:0,area:0,floor:'',pickupConvenience:'',conditions:''};
  s.locations=[{id:'loc',name:'店',address:'',lng:120,lat:30,deliveryRadius:3,poi:[],poiStats:null,competitors:'',competitorList:[],selected:true,costs}];
  s.profile.category='炸鸡汉堡';
  return s;
}

test("视觉模型返回字符串数值时归一化为 number 或 null", () => {
  const base = { name: "店A", category: "炸鸡汉堡", distance: "1.5", monthlyOrders: "2000", orderText: "月售2000+", orderKind: "exact", orderUnit: "orders", avgTicket: "25", rating: "4.8",
    activities: "", hours: "", note: "", hotProducts: [{ name: "套餐", actualPrice: "19.9", monthlySales: "300", priceText: "会员专享9.9", salesText: "", note: "" }], conflicts: [] };
  const result = parseCompetitorSample(JSON.stringify(base));
  assert.equal(result.distance, 1.5);
  assert.equal(result.monthlyOrders, 2000);
  assert.equal(result.avgTicket, 25);
  assert.equal(result.rating, 4.8);
  assert.equal(result.hotProducts[0].actualPrice, 19.9);
  assert.equal(result.hotProducts[0].monthlySales, 300);
  const lower = parseCompetitorSample(JSON.stringify({ ...base, monthlyOrders: "1000+", orderKind: "lower-bound", orderText: "月售1000+", distance: null, hotProducts: [{ ...base.hotProducts[0], monthlySales: "100+" }] }));
  assert.equal(lower.monthlyOrders, null);
  assert.equal(lower.orderKind, "lower-bound");
  assert.equal(lower.orderText, "月售1000+");
  assert.equal(lower.hotProducts[0].monthlySales, null);
});

test("null 字符串字段/缺失字段/非法枚举/超界评分归一化为默认值", () => {
  const r1 = parseCompetitorSample(JSON.stringify({ name: "店", category: null, monthlyOrders: 1000, activities: null, hours: undefined, orderKind: "乱填", orderUnit: 123, rating: 9, hotProducts: null, conflicts: "x" }));
  assert.equal(r1.category, "");
  assert.equal(r1.activities, "");
  assert.equal(r1.hours, "");
  assert.equal(r1.orderKind, "unknown");
  assert.equal(r1.orderUnit, "unknown");
  assert.equal(r1.rating, null);
  assert.deepEqual(r1.hotProducts, []);
  assert.deepEqual(r1.conflicts, []);

  const r2 = parseCompetitorSample(JSON.stringify({ name: "店", hotProducts: [{ name: "套餐", monthlySales: null, priceText: null }] }));
  assert.equal(r2.distance, null);
  assert.equal(r2.monthlyOrders, null);
  assert.equal(r2.avgTicket, null);
  assert.equal(r2.orderText, "");
  assert.equal(r2.note, "");
  assert.equal(r2.hotProducts[0].priceText, "");
  assert.equal(r2.hotProducts[0].monthlySales, null);
});

test("非 JSON 包裹时提取第一个对象，空内容抛明确错误", () => {
  const r = parseCompetitorSample('好的，识别结果如下：\n```json\n{"name":"店","monthlyOrders":900,"orderKind":"lower-bound"}\n```\n以上。');
  assert.equal(r.name, "店");
  assert.equal(r.monthlyOrders, 900);
  assert.equal(r.orderKind, "lower-bound");
  assert.throws(() => parseCompetitorSample("   "), /模型未返回内容/);
  assert.throws(() => parseCompetitorSample("不是 JSON 的纯文本"), /无法解析为 JSON/);
});

test("截图草稿保留未知、下限、单位与价格原文，越界评分与未知字段被归一化", () => {
  const raw = { name: "店A", category: "炸鸡汉堡", distance: null, monthlyOrders: 1000, orderText: "月售1000+", orderKind: "lower-bound", orderUnit: "unknown", avgTicket: null, rating: 4.8,
    activities: "", hours: "", note: "", hotProducts: [{ name: "套餐", actualPrice: null, monthlySales: null, priceText: "会员专享9.9", salesText: "", note: "非普适价" }], conflicts: [] };
  const result = parseCompetitorSample(JSON.stringify(raw));
  assert.equal(result.avgTicket, null);
  assert.equal(result.orderKind, "lower-bound");
  assert.equal(result.hotProducts[0].actualPrice, null);
  assert.equal(parseCompetitorSample(JSON.stringify({ ...raw, rating: 9 })).rating, null);
  const stripped = parseCompetitorSample(JSON.stringify({ ...raw, invented: true })) as unknown as Record<string, unknown>;
  assert.equal("invented" in stripped, false);
});

test("品类模糊匹配：公共关键词即算同类，商品件数仍排除", () => {
  const store = fullStore();
  const loc = store.locations.find(l => l.selected)!;
  loc.deliveryRadius = 3;
  const c1 = { id: 'c1', name: '炸鸡A', distance: 1, category: '炸鸡炸物', monthlyOrders: 900, avgTicket: 0, rating: 4.5, activities: '', hours: '', note: '', hotProducts: [], sample: { platform: '淘宝闪购', sampledAt: '2026-12-11', images: [], observed: { name: '', category: '', distance: 1, monthlyOrders: 900, orderText: '', orderKind: 'lower-bound' as const, orderUnit: 'unknown' as const, avgTicket: 0, rating: 4.5, activities: '', hours: '', note: '', hotProducts: [], conflicts: [] }, confirmed: { name: '', category: '', distance: 1, monthlyOrders: 900, orderText: '', orderKind: 'lower-bound' as const, orderUnit: 'unknown' as const, avgTicket: 0, rating: 4.5, activities: '', hours: '', note: '', hotProducts: [], conflicts: [] } } };
  const c2 = { id: 'c2', name: '炸鸡B', distance: 2, category: '银泰城炸鸡炸物', monthlyOrders: 2000, avgTicket: 0, rating: 4.5, activities: '', hours: '', note: '', hotProducts: [], sample: { platform: '淘宝闪购', sampledAt: '2026-12-11', images: [], observed: { name: '', category: '', distance: 2, monthlyOrders: 2000, orderText: '', orderKind: 'exact' as const, orderUnit: 'orders' as const, avgTicket: 0, rating: 4.5, activities: '', hours: '', note: '', hotProducts: [], conflicts: [] }, confirmed: { name: '', category: '', distance: 2, monthlyOrders: 2000, orderText: '', orderKind: 'exact' as const, orderUnit: 'orders' as const, avgTicket: 0, rating: 4.5, activities: '', hours: '', note: '', hotProducts: [], conflicts: [] } } };
  const cItems = { id: 'c3', name: '炸鸡C', distance: 1, category: '炸鸡汉堡', monthlyOrders: 3000, avgTicket: 0, rating: 4.5, activities: '', hours: '', note: '', hotProducts: [], sample: { platform: '淘宝闪购', sampledAt: '2026-12-11', images: [], observed: { name: '', category: '', distance: 1, monthlyOrders: 3000, orderText: '', orderKind: 'exact' as const, orderUnit: 'items' as const, avgTicket: 0, rating: 4.5, activities: '', hours: '', note: '', hotProducts: [], conflicts: [] }, confirmed: { name: '', category: '', distance: 1, monthlyOrders: 3000, orderText: '', orderKind: 'exact' as const, orderUnit: 'items' as const, avgTicket: 0, rating: 4.5, activities: '', hours: '', note: '', hotProducts: [], conflicts: [] } } };
  loc.competitorList = [c1, c2, cItems];
  const ev = comparableEvidence(store);
  assert.equal(ev.included.length, 2);
  assert.equal(ev.baseline, 2000);
  assert.ok(ev.excluded.some((x) => x.includes('炸鸡C') && x.includes('商品件数')));
  assert.ok(ev.warnings.some((w) => w.includes('下限')));
  assert.ok(ev.basis.some((b) => b.includes('（下限）')));
});

test("无证据不由POI制造订单，竞店同名去重且不同品类排除", () => {
  const store = fullStore();
  store.profile.category = '炸鸡汉堡';
  const loc = store.locations.find(l=>l.selected)!;
  loc.competitorList = [];
  loc.poi = Array.from({length:30},(_,i)=>`大学${i}`);
  assert.equal(comparableEvidence(store).baseline,0);
  const c = {id:'c',name:'炸鸡A',distance:1,category:'炸鸡汉堡',monthlyOrders:1000,avgTicket:20,rating:4.5,activities:'',hours:'',note:'',hotProducts:[]};
  loc.competitorList = [c,{...c,id:'duplicate'},{...c,id:'other',name:'面馆',category:'米粉面馆',monthlyOrders:99999}];
  assert.equal(comparableEvidence(store).included.length,1);
  assert.equal(comparableEvidence(store).baseline,1000);
  const before = forecastEvidenceKey(store);
  loc.competitorList[0].monthlyOrders=1200;
  assert.notEqual(forecastEvidenceKey(store),before);
});

test("推广按显式增量成本计算且总订单不超过月产能，旧店铺仍可读", () => {
  const store = fullStore();
  const loc=store.locations.find(l=>l.selected)!;
  loc.competitorList=[{id:'c',name:'A',category:store.profile.category,distance:0,monthlyOrders:1000,avgTicket:20,rating:4,activities:'',hours:'',note:'',hotProducts:[]}];
  store.profile.promotionBudgetCap=1000;
  store.profile.forecastAssumptions={...DEFAULT_FORECAST_ASSUMPTIONS,promotionBudget:1000,incrementalCostBase:10,dailyCapacity:10,operatingDays:30};
  const months=buildAnnualMonths(store,{openMonth:'2027-03',audience:store.profile.audience,businessHours:['lunch','dinner']});
  for(const m of months) {assert.ok(m.baseline+m.promotionOrders<=300);assert.ok(m.promotionOrders<=100);}
  assert.ok(merchantStoreV5Schema.safeParse(createEmptyStore('旧店铺')).success);
});
