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

test("截图草稿保留未知、下限、单位与价格原文，拒绝伪造字段", () => {
  const raw = { name: "店A", category: "炸鸡汉堡", distance: null, monthlyOrders: 1000, orderText: "月售1000+", orderKind: "lower-bound", orderUnit: "unknown", avgTicket: null, rating: 4.8,
    activities: "", hours: "", note: "", hotProducts: [{ name: "套餐", actualPrice: null, monthlySales: null, priceText: "会员专享9.9", salesText: "", note: "非普适价" }], conflicts: [] };
  const result = parseCompetitorSample(JSON.stringify(raw));
  assert.equal(result.avgTicket, null);
  assert.equal(result.orderKind, "lower-bound");
  assert.equal(result.hotProducts[0].actualPrice, null);
  assert.throws(() => parseCompetitorSample(JSON.stringify({ ...raw, rating: 9 })));
  assert.throws(() => parseCompetitorSample(JSON.stringify({ ...raw, invented: true })));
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
