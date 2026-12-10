import assert from "node:assert/strict";
import test from "node:test";
import { annualForecastDraftSchema, merchantStoreV5Schema } from "../merchant-takeout/lib/schema";
import { createEmptyStore } from "../merchant-takeout/lib/defaults";
import { applyAnnualForecast, buildAnnualMonths } from "../merchant-takeout/lib/annual-forecast";

function validStore(): any {
  const store = structuredClone(createEmptyStore("测试店")) as any;
  delete store.dataVersion;
  return {
    ...store,
    schemaVersion: 5,
    annualForecast: null,
    deliveryDemand: null,
  };
}

function storeWithRelations(): any {
  const store = validStore();
  return {
    ...store,
    locations: [{
      id: "location-1", name: "地址", address: "路 1 号", lng: 120, lat: 30,
      deliveryRadius: 3, poi: [], poiStats: null, competitors: "", competitorList: [], selected: true,
      costs: {
        annualRent: 0, rentPaymentMonths: 1, deposit: 0, depositRefundable: true,
        transferFee: 0, propertyFee: 0, agencyFee: 0, renovation: 0,
        waterPrice: 0, waterUsage: 0, electricityPrice: 0, electricityUsage: 0,
        gasPrice: 0, gasUsage: 0, area: 1, floor: "1", pickupConvenience: "", conditions: "",
      },
    }],
    materials: [{ id: "material-1", name: "米", kind: "ingredient", unit: "克", unitCost: 0.01, lossRate: 0 }],
    products: [{
      id: "product-1", name: "米饭套餐", price: 20, packagingFee: 1,
      recipe: [{ materialId: "material-1", quantity: 100 }],
      optionGroups: [{
        id: "group-1", name: "加料", selectCount: 1,
        options: [{ id: "option-1", name: "加饭", recipe: [{ materialId: "material-1", quantity: 50 }] }],
      }],
    }],
    baskets: [{ id: "basket-1", name: "单品", items: [{ productId: "product-1", quantity: 1 }], orderShare: 100 }],
    activities: {
      list: [{ id: "activity-1", type: "discount", rate: 0.9, merchantShare: 1 }],
      stackOrder: ["activity-1"],
    },
    deliveryDemand: {
      modelVersion: 2,
      subjects: [{ id: "s1", name: "园区", kind: "workers", destinationIds: ["destination-1"], representativeDestinationId: "destination-1", scale: { mode: "class", sizeClass: "medium", value: null, unit: "people", basis: "estimated" } }],
      locationId: "location-1", radiusKm: 3,
      destinations: [{
        id: "destination-1", amapId: "amap-1", name: "园区", kind: "workers", address: "路 2 号",
        lng: 120.01, lat: 30.01, enabled: true, sizeMode: "class", exactSize: null, sizeClass: "medium",
        routeDistanceKm: 2, routeDurationMin: 10, routeFetchedAt: 1, routeStatus: "ready",
        routeErrorKind: null, routeError: null, routePath: [{ lng: 120, lat: 30 }, { lng: 120.01, lat: 30.01 }],
        routeDistanceSource: "riding", childPois: [{ name: "A座", lng: 120.01, lat: 30.01 }],
      }],
      basketPreferences: null,
      preferencesConfirmed: false, analyzedAt: null,
      distanceMix: {
        within1Km: 20, within2Km: 20, within2_5Km: 20,
        from2_5To4Km: 20, beyond4Km: 20, confirmed: true,
      },
    },
  };
}

function storeWithForecast(): any {
  const store = storeWithRelations();
  const config = {
    openMonth: "2027-01",
    audience: { students: 20, workers: 20, residents: 20, shoppers: 20, other: 20, confirmed: true },
    businessHours: ["lunch" as const],
  };
  const draft = annualForecastDraftSchema.parse({
    id: "forecast-1", createdAt: 1, sourceUpdatedAt: store.updatedAt, config,
    months: buildAnnualMonths(store, config), confidence: "medium",
    basis: ["竞店"], sources: ["https://example.com"], assumptions: ["正常营业"], missing: [],
    score: 80, suggestions: ["观察首月"],
  });
  return applyAnnualForecast(store, draft);
}

test("exports the v5 merchant store schema", () => {
  assert.equal(typeof merchantStoreV5Schema.parse, "function");
});

test("accepts a complete v5 empty store", () => {
  assert.equal(merchantStoreV5Schema.parse(validStore()).schemaVersion, 5);
});

test("accepts real non-empty forecast, demand, product, recipe, and option groups", () => {
  const parsed = merchantStoreV5Schema.parse(storeWithForecast());
  assert.equal(parsed.annualForecast?.appliedAt > 0, true);
  assert.equal("sourceUpdatedAt" in parsed.annualForecast!, false);
  assert.equal(parsed.deliveryDemand?.distanceMix.confirmed, true);
  assert.equal(parsed.products[0].optionGroups[0].options[0].recipe[0].materialId, "material-1");
  assert.equal("type" in parsed.products[0], false);
});

test("draft carries source version while persisted applied forecast does not", () => {
  const draft = annualForecastDraftSchema.parse({
    id: "draft", createdAt: 1, sourceUpdatedAt: 2,
    config: { openMonth: "2027-01", audience: { students: 20, workers: 20, residents: 20, shoppers: 20, other: 20, confirmed: true }, businessHours: ["lunch"] },
    months: buildAnnualMonths(validStore(), { openMonth: "2027-01", audience: { students: 20, workers: 20, residents: 20, shoppers: 20, other: 20, confirmed: true }, businessHours: ["lunch"] }),
    confidence: "low", basis: [], sources: [], assumptions: [], missing: [], score: null, suggestions: null,
  });
  const applied = applyAnnualForecast(validStore(), draft).annualForecast!;
  assert.equal(draft.sourceUpdatedAt, 2);
  assert.equal("sourceUpdatedAt" in applied, false);
  assert.equal(typeof applied.appliedAt, "number");
  assert.doesNotThrow(() => merchantStoreV5Schema.parse({ ...validStore(), annualForecast: applied }));
});

test("annual forecast draft rejects persisted appliedAt", () => {
  const store = storeWithForecast();
  assert.throws(() => annualForecastDraftSchema.parse({
    ...store.annualForecast,
    sourceUpdatedAt: store.updatedAt,
  }), /appliedAt/);
});

test("accepts zero area for a new empty location draft", () => {
  const store = storeWithRelations();
  store.locations[0].costs.area = 0;
  assert.doesNotThrow(() => merchantStoreV5Schema.parse(store));
});

test("route states are mutually exclusive", () => {
  const cases = [
    { routeStatus: "pending", routeDistanceKm: 1 },
    { routeStatus: "pending", routeErrorKind: "timeout", routeError: "超时" },
    { routeStatus: "ready", routePath: null },
    { routeStatus: "ready", routeDistanceSource: "straight-estimate" },
    { routeStatus: "failed", routePath: [{ lng: 120, lat: 30 }, { lng: 121, lat: 31 }] },
    { routeStatus: "failed", routeDurationMin: 10 },
    { routeStatus: "failed", routeDistanceSource: "riding" },
    { routeStatus: null, routeDistanceKm: 1 },
  ];
  for (const patch of cases) {
    const store = storeWithRelations();
    Object.assign(store.deliveryDemand.destinations[0], patch);
    assert.throws(() => merchantStoreV5Schema.parse(store), JSON.stringify(patch));
  }

  const failed = storeWithRelations();
  Object.assign(failed.deliveryDemand.destinations[0], {
    routeStatus: "failed", routeDistanceKm: 1, routeDurationMin: null, routePath: null,
    routeDistanceSource: "straight-estimate", routeErrorKind: "timeout", routeError: "超时",
  });
  assert.doesNotThrow(() => merchantStoreV5Schema.parse(failed));
});

test("rejects legacy and unknown fields at every object level", () => {
  assert.throws(() => merchantStoreV5Schema.parse({ ...validStore(), dataVersion: 4 }));
  assert.throws(() => merchantStoreV5Schema.parse({ ...validStore(), fieldEvidence: {} }));
  assert.throws(() => merchantStoreV5Schema.parse({ ...validStore(), extra: true }));
  const nested = validStore();
  nested.profile = { ...(nested.profile as object), extra: true };
  assert.throws(() => merchantStoreV5Schema.parse(nested));
});

test("requires fixed persisted shapes and excludes derived product type", () => {
  for (const key of ["schemaVersion", "annualForecast", "deliveryDemand", "gameProgress", "sceneProgress"]) {
    const store = validStore();
    delete store[key];
    assert.throws(() => merchantStoreV5Schema.parse(store), key);
  }
  for (const key of ["openMonth", "audience", "businessHours"]) {
    const store = validStore();
    delete (store.profile as Record<string, unknown>)[key];
    assert.throws(() => merchantStoreV5Schema.parse(store), key);
  }
  const store = storeWithRelations();
  (store.products[0] as Record<string, unknown>).type = "single";
  assert.throws(() => merchantStoreV5Schema.parse(store));
});

test("enforces unique ids, references, selections, and activity stack", () => {
  const duplicate = storeWithRelations();
  duplicate.materials.push({ ...duplicate.materials[0] });
  assert.throws(() => merchantStoreV5Schema.parse(duplicate));

  const badRefs = storeWithRelations();
  badRefs.products[0].recipe[0].materialId = "missing";
  assert.throws(() => merchantStoreV5Schema.parse(badRefs));

  const selected = storeWithRelations();
  selected.locations.push({ ...selected.locations[0], id: "location-2" });
  assert.throws(() => merchantStoreV5Schema.parse(selected));

  const stack = storeWithRelations();
  stack.activities.stackOrder = ["missing"];
  assert.throws(() => merchantStoreV5Schema.parse(stack));
});

test("enforces unique nested option ids", () => {
  const store = storeWithRelations();
  store.products[0].optionGroups = [{
    id: "group-1", name: "配菜", selectCount: 1,
    options: [
      { id: "option-1", name: "A", recipe: [{ materialId: "material-1", quantity: 1 }] },
      { id: "option-1", name: "B", recipe: [{ materialId: "material-1", quantity: 1 }] },
    ],
  }];
  assert.throws(() => merchantStoreV5Schema.parse(store));
});

test("allows draft basket totals and enforces nested business collection uniqueness", () => {
  const baskets = storeWithRelations();
  baskets.baskets[0].orderShare = 99;
  assert.doesNotThrow(() => merchantStoreV5Schema.parse(baskets));

  const competitors = storeWithRelations();
  const competitor = {
    id: "competitor-1", name: "竞店", distance: 1, category: "快餐", monthlyOrders: 100,
    avgTicket: 20, rating: 4, activities: "", hours: "", note: "",
    hotProducts: [{ id: "hot-1", name: "套餐", actualPrice: 18, monthlySales: 50, note: "" }],
  };
  competitors.locations[0].competitorList = [competitor, { ...competitor }];
  assert.throws(() => merchantStoreV5Schema.parse(competitors), /id/);

  const hotProducts = storeWithRelations();
  hotProducts.locations[0].competitorList = [{ ...competitor, hotProducts: [competitor.hotProducts[0], { ...competitor.hotProducts[0] }] }];
  assert.throws(() => merchantStoreV5Schema.parse(hotProducts), /id/);

  const recipe = storeWithRelations();
  recipe.products[0].recipe.push({ ...recipe.products[0].recipe[0] });
  assert.throws(() => merchantStoreV5Schema.parse(recipe), /materialId/);
});

test("requires unique strictly ascending staffing tier thresholds", () => {
  const duplicate = storeWithRelations();
  duplicate.staffing.tiers = [
    { minMonthlyOrders: 2000, members: [] },
    { minMonthlyOrders: 2000, members: [] },
  ];
  assert.throws(() => merchantStoreV5Schema.parse(duplicate), /升序/);

  const descending = storeWithRelations();
  descending.staffing.tiers = [
    { minMonthlyOrders: 3000, members: [] },
    { minMonthlyOrders: 2000, members: [] },
  ];
  assert.throws(() => merchantStoreV5Schema.parse(descending), /升序/);
});

test("rejects unknown fields in deep location, product option, forecast, and demand objects", () => {
  for (const mutate of [
    (store: any) => { store.locations[0].costs.extra = true; },
    (store: any) => { store.products[0].optionGroups[0].options[0].extra = true; },
    (store: any) => { store.annualForecast.months[0].extra = true; },
    (store: any) => { store.deliveryDemand.destinations[0].extra = true; },
  ]) {
    const store = storeWithForecast();
    mutate(store);
    assert.throws(() => merchantStoreV5Schema.parse(store));
  }
});

test("enforces complete sales and confirmed percentage totals", () => {
  const sales = validStore();
  sales.sales = [{ monthIndex: 1, calendarMonth: null, naturalOrders: 0, promotionBudget: 0, promotionOrders: 0, activities: null, naturalOrdersReference: null }];
  assert.throws(() => merchantStoreV5Schema.parse(sales));

  const audience = validStore();
  audience.profile = {
    ...(audience.profile as object),
    audience: { students: 50, workers: 0, residents: 0, shoppers: 0, other: 0, confirmed: true },
  };
  assert.throws(() => merchantStoreV5Schema.parse(audience));

  const distance = storeWithRelations();
  distance.deliveryDemand.distanceMix.beyond4Km = 10;
  assert.throws(() => merchantStoreV5Schema.parse(distance));
});

test("enforces delivery binding and confirmed basket preferences", () => {
  const location = storeWithRelations();
  location.deliveryDemand.locationId = "missing";
  assert.throws(() => merchantStoreV5Schema.parse(location));

  const preferences = storeWithRelations();
  preferences.deliveryDemand.preferencesConfirmed = true;
  preferences.deliveryDemand.basketPreferences = {
    students: { "basket-1": 1 }, workers: { "basket-1": 1 }, residents: { "basket-1": 1 },
    shoppers: { "basket-1": 1 }, other: { missing: 1 },
  };
  assert.throws(() => merchantStoreV5Schema.parse(preferences));
});

test("enforces coordinate ranges and positive physical quantities", () => {
  const coordinates = storeWithRelations();
  coordinates.locations[0].lng = 181;
  assert.throws(() => merchantStoreV5Schema.parse(coordinates));

  const quantity = storeWithRelations();
  quantity.products[0].recipe[0].quantity = -1;
  assert.throws(() => merchantStoreV5Schema.parse(quantity));
});
