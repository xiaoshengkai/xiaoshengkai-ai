import test from "node:test";
import assert from "node:assert/strict";
import { createEmptyStore } from "../merchant-takeout/lib/defaults";
import type { MerchantStore, StoreLocation, FieldEvidence } from "../merchant-takeout/lib/types";
import {
  inferCityTier,
  resolveReference,
  applyReference,
  updateByUser,
  isEvidenceStale,
  getEvidenceSummary,
  getActiveEvidenceTargets,
  applySalesAiEvidence,
  getComparableReferenceValue,
  confirmEvidenceTargets,
} from "../merchant-takeout/lib/reference";

function loc(over: Partial<StoreLocation> = {}): StoreLocation {
  return {
    id: "loc-1",
    name: "中山店",
    address: "某路 1 号",
    lng: 120,
    lat: 30,
    deliveryRadius: 3,
    poi: [],
    competitors: "",
    competitorList: [],
    selected: true,
    costs: {
      annualRent: 0,
      deposit: 0,
      depositRefundable: true,
      transferFee: 0,
      propertyFee: 0,
      agencyFee: 0,
      renovation: 0,
      waterPrice: 0,
      waterUsage: 0,
      electricityPrice: 0,
      electricityUsage: 0,
      gasPrice: 0,
      gasUsage: 0,
      area: 40,
      floor: "",
      pickupConvenience: "",
      conditions: "",
    },
    ...over,
  };
}

function baseStore(): MerchantStore {
  const store = createEmptyStore("参考店");
  store.profile = { ...store.profile, category: "快餐便当", city: "杭州" };
  store.locations = [loc()];
  store.products = [
    { id: "p1", name: "招牌饭", price: 30, ingredientCost: 0, lossRate: 0, packagingCost: 1, packagingFee: 1 },
  ];
  store.staffing = {
    base: [{ id: "s1", role: "老板", count: 1, monthlySalary: 0 }],
    tiers: [],
  };
  return store;
}

test("inferCityTier 识别一线/新一线/默认二三线", () => {
  assert.equal(inferCityTier("北京"), "tier-1");
  assert.equal(inferCityTier("杭州"), "new-tier-1");
  assert.equal(inferCityTier("绍兴"), "tier-2-3");
});

test("resolveReference 平台扣点返回百分比区间", () => {
  const r = resolveReference(baseStore(), "platform:commissionRate");
  assert.ok(r);
  assert.equal(r.unit, "%");
  assert.equal(r.low, 5);
  assert.equal(r.mid, 8);
  assert.equal(r.high, 12);
});

test("applyReference 采用租金中位值写入年租金（×12×面积）", () => {
  const store = baseStore();
  const r = resolveReference(store, "location:loc-1:annualRent");
  assert.ok(r);
  const next = applyReference(store, "location:loc-1:annualRent", r)!;
  assert.equal(next.locations[0].costs.annualRent, 65 * 1.15 * 12 * 40);
  assert.equal(next.fieldEvidence!["location:loc-1:annualRent"]!.source, "preset");
  assert.equal(next.fieldEvidence!["location:loc-1:annualRent"]!.status, "confirmed");
});

test("applyReference 水电写月水电气（×面积）", () => {
  const store = baseStore();
  const r = resolveReference(store, "costs:monthlyFixed:utilities")!;
  const next = applyReference(store, "costs:monthlyFixed:utilities", r)!;
  assert.equal(next.costs.monthlyFixed.utilities, 40 * 40);
});

test("applyReference 装修/设备/扣点/损耗/食材成本/工资 换算正确", () => {
  const store = baseStore();
  const ren = applyReference(store, "costs:oneTime:renovation", resolveReference(store, "costs:oneTime:renovation")!)!;
  assert.equal(ren.costs.oneTime.renovation, 59800); // round(1300*1.15)*40

  const eq = applyReference(store, "costs:oneTime:equipment", resolveReference(store, "costs:oneTime:equipment")!)!;
  assert.equal(eq.costs.oneTime.equipment, 100000);

  const com = applyReference(store, "platform:commissionRate", resolveReference(store, "platform:commissionRate")!)!;
  assert.equal(com.platformRules.commissionRate, 0.08);

  const loss = applyReference(store, "product:p1:lossRate", resolveReference(store, "product:p1:lossRate")!)!;
  assert.equal(loss.products[0].lossRate, 0.05);

  const ing = applyReference(store, "product:p1:ingredientCost", resolveReference(store, "product:p1:ingredientCost")!)!;
  assert.equal(ing.products[0].ingredientCost, 30 * 0.35);

  const sal = applyReference(store, "staff:s1:monthlySalary", resolveReference(store, "staff:s1:monthlySalary")!)!;
  assert.equal(sal.staffing.base[0].monthlySalary, 6325); // round(5500*1.15)
});

test("applyReference 无面积时采用总额返回 null", () => {
  const store = baseStore();
  store.locations[0].costs.area = 0;
  const r = resolveReference(store, "costs:monthlyFixed:utilities")!;
  assert.equal(applyReference(store, "costs:monthlyFixed:utilities", r), null);
});

test("updateByUser 写值并标为用户实填", () => {
  const store = baseStore();
  const next = updateByUser(store, "costs:monthlyFixed:utilities", 3000);
  assert.equal(next.costs.monthlyFixed.utilities, 3000);
  assert.equal(next.fieldEvidence!["costs:monthlyFixed:utilities"]!.source, "user");
  assert.equal(next.fieldEvidence!["costs:monthlyFixed:utilities"]!.status, "confirmed");
});

test("isEvidenceStale 城市变化后过期，面积变化后过期，用户实填不过期", () => {
  const store = baseStore();
  const r = resolveReference(store, "location:loc-1:annualRent")!;
  const applied = applyReference(store, "location:loc-1:annualRent", r)!;
  const ev = applied.fieldEvidence!["location:loc-1:annualRent"]!;
  assert.equal(isEvidenceStale(applied, "location:loc-1:annualRent", ev), false);

  const cityChanged = { ...applied, profile: { ...applied.profile, city: "北京" } };
  assert.equal(isEvidenceStale(cityChanged, "location:loc-1:annualRent", ev), true);

  const areaChanged = { ...applied, locations: [{ ...loc(), costs: { ...loc().costs, area: 50 } }] };
  assert.equal(isEvidenceStale(areaChanged, "location:loc-1:annualRent", ev), true);

  const user = updateByUser(applied, "costs:monthlyFixed:utilities", 3000);
  assert.equal(isEvidenceStale(user, "costs:monthlyFixed:utilities", user.fieldEvidence!["costs:monthlyFixed:utilities"]!), false);
});

test("getActiveEvidenceTargets 动态枚举实体，忽略孤儿证据", () => {
  const store = baseStore();
  const active = getActiveEvidenceTargets(store);
  assert.ok(active.includes("costs:monthlyFixed:utilities"));
  assert.ok(active.includes("location:loc-1:annualRent"));
  assert.ok(active.includes("staff:s1:monthlySalary"));
  assert.ok(active.includes("product:p1:ingredientCost"));
  assert.ok(active.includes("product:p1:lossRate"));
});

test("getEvidenceSummary 可信度分级：空=低，全预设=中，全实填=高", () => {
  const store = baseStore();
  const empty = getEvidenceSummary(store);
  assert.equal(empty.trust, "low");
  assert.ok(empty.unmarked > 0);

  const next = applyReference(store, "location:loc-1:annualRent", resolveReference(store, "location:loc-1:annualRent")!)!;
  const afterPreset = getEvidenceSummary(next);
  assert.equal(afterPreset.trust, "low", "仍有未标记项应为低可信");
  assert.equal(afterPreset.preset, 1);

  const allPreset = getEvidenceSummary(confirmAll(next));
  assert.equal(allPreset.trust, "medium", "全预设来源确认后应为中可信");

  const fe: Record<string, FieldEvidence> = {};
  for (const t of getActiveEvidenceTargets(store)) {
    fe[t] = { source: "user", status: "confirmed", appliedValue: 0, confirmedAt: Date.now() };
  }
  const allUser: MerchantStore = { ...store, fieldEvidence: fe as MerchantStore["fieldEvidence"] };
  assert.equal(getEvidenceSummary(allUser).trust, "high");
});

test("getComparableReferenceValue 把业务值换算回参考单位", () => {
  const store = baseStore();
  store.locations[0].costs.annualRent = 65 * 12 * 40; // 65 元/㎡/月
  store.costs.monthlyFixed.utilities = 40 * 40; // 40 元/㎡/月
  store.products[0].ingredientCost = 30 * 0.35; // 35%
  store.products[0].lossRate = 0.05; // 5%

  assert.equal(getComparableReferenceValue(store, "location:loc-1:annualRent"), 65);
  assert.equal(getComparableReferenceValue(store, "costs:monthlyFixed:utilities"), 40);
  assert.ok(Math.abs(getComparableReferenceValue(store, "product:p1:ingredientCost")! - 35) < 1e-9);
  assert.ok(Math.abs(getComparableReferenceValue(store, "product:p1:lossRate")! - 5) < 1e-9);

  store.locations[0].costs.area = 0;
  assert.equal(getComparableReferenceValue(store, "location:loc-1:annualRent"), null);
});

test("applySalesAiEvidence 写四阶段销量/推广/获客成本为 ai", () => {
  const store = baseStore();
  store.sales = [1, 2, 3, 4].map((m) => ({
    monthIndex: m,
    naturalOrders: 100,
    promotionBudget: 200,
    promotionOrders: 40,
  }));
  const next = applySalesAiEvidence(store);
  assert.equal(next.fieldEvidence!["sales:1:naturalOrders"]!.source, "ai");
  assert.equal(next.fieldEvidence!["sales:4:promotionBudget"]!.source, "ai");
  assert.equal(next.fieldEvidence!["sales:4:promotionCostPerOrder"]!.appliedValue, 5); // 200/40
});

test("confirmEvidenceTargets 保留业务值、来源改 user", () => {
  const store = baseStore();
  store.sales = [1, 2, 3, 4].map((m) => ({ monthIndex: m, naturalOrders: 500, promotionBudget: 0, promotionOrders: 0 }));
  const ai = applySalesAiEvidence(store);
  assert.equal(ai.fieldEvidence!["sales:1:naturalOrders"]!.source, "ai");

  const next = confirmEvidenceTargets(ai, ["sales:1:naturalOrders", "sales:1:promotionBudget"]);
  assert.equal(next.fieldEvidence!["sales:1:naturalOrders"]!.source, "user");
  assert.equal(next.fieldEvidence!["sales:1:naturalOrders"]!.status, "confirmed");
  assert.equal(next.sales[0].naturalOrders, 500, "业务值不变");
});

function confirmAll(store: MerchantStore): MerchantStore {
  const targets = getActiveEvidenceTargets(store);
  let cur = store;
  for (const t of targets) {
    const r = resolveReference(cur, t);
    if (r) {
      const applied = applyReference(cur, t, r);
      if (applied) cur = applied;
    } else {
      cur = updateByUser(cur, t, t === "platform:commissionRate" ? 0.08 : t.endsWith(":lossRate") ? 0.05 : 1);
    }
  }
  return cur;
}
