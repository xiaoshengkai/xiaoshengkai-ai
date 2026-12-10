import assert from "node:assert/strict";
import * as delivery from "../merchant-takeout/lib/delivery-demand";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { createEmptyStore } from "../merchant-takeout/lib/defaults";
import { merchantStoreV5Schema } from "../merchant-takeout/lib/schema";
import { createLocationDraft } from "../merchant-takeout/client/components/location-editor";
import { emptyProduct } from "../merchant-takeout/client/components/product-editor";
import { emptyCompetitor } from "../merchant-takeout/client/components/competitor-editor";
import { applyDeliveryAnalysis, finalizeRouteResult, patchDemandDestination } from "../merchant-takeout/lib/delivery-demand";
import { applyRuleSearchResult } from "../merchant-takeout/lib/client-state";
import { SHAOXING_CONTRACT } from "../merchant-takeout/lib/platform";
import { annualForecastDraftSchema } from "../merchant-takeout/lib/schema";
import { applyAnnualForecast, buildAnnualMonths } from "../merchant-takeout/lib/annual-forecast";
import { NextRequest } from "next/server";
import { hasCompleteMenu, validateProductRecipe } from "../merchant-takeout/lib/materials";
import { applyDestinationSizeSelection, routeAnalysisPhase } from "../merchant-takeout/lib/delivery-demand";

process.env.MERCHANT_TAKEOUT_DIR = mkdtempSync(path.join(tmpdir(), "mt-v5-producers-"));
process.env.MERCHANT_TAKEOUT_SNAPSHOTS_DIR = mkdtempSync(path.join(tmpdir(), "mt-v5-producer-snapshots-"));
const { copyStore, readStore, writeStore } = await import("../merchant-takeout/lib/store");
const { PUT, GET } = await import("../merchant-takeout/server/route");

async function persist(candidate: ReturnType<typeof createEmptyStore>) {
  const url = `http://localhost/api/tools/merchant-takeout?id=${candidate.id}`;
  const response = await PUT(new NextRequest(url, { method: "PUT", body: JSON.stringify(candidate) }));
  const body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  const loaded = await (await GET(new NextRequest(url))).json();
  assert.deepEqual(loaded.store, body.store);
  return loaded.store as typeof candidate;
}
const { copySnapshotToDraft, createSnapshot, readSnapshot } = await import("../merchant-takeout/lib/snapshots");

test.after(() => {
  rmSync(process.env.MERCHANT_TAKEOUT_DIR!, { recursive: true, force: true });
  rmSync(process.env.MERCHANT_TAKEOUT_SNAPSHOTS_DIR!, { recursive: true, force: true });
});

const mix = { within1Km: 0, within2Km: 0, within2_5Km: 100, from2_5To4Km: 0, beyond4Km: 0, confirmed: true };

test("basket editing and deleting can PUT every intermediate share total", async () => {
  let store = writeStore(createEmptyStore("购物篮草稿"));
  store.baskets = [{ id: "b1", name: "", items: [], orderShare: 0 }];
  store = await persist(store);
  store.baskets.push({ id: "b2", name: "", items: [], orderShare: 0 });
  store = await persist(store);
  store.baskets[0].orderShare = 60;
  store = await persist(store);
  assert.equal((await import("../merchant-takeout/lib/game")).getLevelReadiness(store, 4).ready, false);
  store.baskets[1].orderShare = 40;
  store = await persist(store);
  store.baskets = store.baskets.slice(1);
  await persist(store);
});

test("option group, option, quantity and selectCount drafts PUT without completing the menu", async () => {
  let store = writeStore(createEmptyStore("菜单草稿"));
  store.materials = [{ id: "m", name: "米", kind: "ingredient", unit: "克", unitCost: 1, lossRate: 0 }];
  store.products = [{ ...emptyProduct(), optionGroups: [{ id: "g", name: "", selectCount: 1, options: [] }] }];
  store = await persist(store);
  assert.equal(hasCompleteMenu(store), false);
  store.products[0].optionGroups[0].options.push({ id: "o", name: "", recipe: [] });
  store = await persist(store);
  store.products[0].optionGroups[0].options[0].recipe = [{ materialId: "m", quantity: 0 }];
  store = await persist(store);
  assert.equal(hasCompleteMenu(store), false);
  store.products[0].optionGroups[0].options[0].recipe[0].quantity = 1;
  store.products[0].optionGroups[0].selectCount = 0;
  store = await persist(store);
  assert.equal(hasCompleteMenu(store), false);
  store.products[0].optionGroups[0].selectCount = 1;
  store = await persist(store);
  assert.equal(hasCompleteMenu(store), true);
  store.products[0].optionGroups[0].options = [];
  await persist(store);
});

test("exact size selection, input and clearing persist but confirmation requires positive size", async () => {
  let store = writeStore(createEmptyStore("规模草稿"));
  const location = createLocationDraft({ name: "地址", address: "", lng: 120, lat: 30 }, true, "l");
  store.locations = [location];
  store.profile.audience = { students: 0, residents: 0, workers: 100, shoppers: 0, other: 0, confirmed: true };
  const destination = {
    id: "d", amapId: null, name: "园区", kind: "workers" as const, address: "",
    lng: 120, lat: 30, enabled: true, sizeMode: "default" as const, exactSize: null, sizeClass: null,
    routeDistanceKm: null, routeDurationMin: null, routeFetchedAt: null, routeStatus: null,
    routeErrorKind: null, routeError: null, routePath: null, routeDistanceSource: null, childPois: null,
  };
  store.deliveryDemand = { modelVersion: 2, subjects: [{ id: "s", name: "园区", kind: "workers", destinationIds: ["d"], representativeDestinationId: "d", scale: { mode: "exact", value: null, sizeClass: null, unit: "people", basis: "estimated" } }], locationId: "l", radiusKm: 3, destinations: [destination], basketPreferences: null, preferencesConfirmed: false, analyzedAt: null, distanceMix: { ...mix, confirmed: false } };
  store = await persist(store);
  assert.throws(() => applyDeliveryAnalysis(store, "l", 3, store.deliveryDemand!.destinations, mix), /规模/);
  const summary = { reused: 0, succeeded: 1, failed: 0, estimated: 0, pending: 0 };
  assert.equal(routeAnalysisPhase(summary, false, store.deliveryDemand!.destinations, store.deliveryDemand!.subjects).confirmable, false);
  store.deliveryDemand!.subjects[0].scale.value = 100;
  store = await persist(store);
  assert.doesNotThrow(() => applyDeliveryAnalysis(store, "l", 3, store.deliveryDemand!.destinations, mix));
  assert.equal(routeAnalysisPhase(summary, false, store.deliveryDemand!.destinations, store.deliveryDemand!.subjects).confirmable, true);
  for (const exactSize of [0, null]) {
    store.deliveryDemand!.subjects[0].scale.value = exactSize;
    store = await persist(store);
    assert.throws(() => applyDeliveryAnalysis(store, "l", 3, store.deliveryDemand!.destinations, mix), /规模/);
  }
});

test("shared recipe completion rejects duplicate material references in fixed and option recipes", () => {
  const store = createEmptyStore("重复配方");
  store.materials = [{ id: "m", name: "米", kind: "ingredient", unit: "克", unitCost: 1, lossRate: 0 }];
  const recipe = [{ materialId: "m", quantity: 1 }, { materialId: "m", quantity: 2 }];
  assert.equal(validateProductRecipe({ ...emptyProduct(), recipe }, store.materials).valid, false);
  assert.equal(validateProductRecipe({ ...emptyProduct(), optionGroups: [{ id: "g", name: "", selectCount: 1, options: [{ id: "o", name: "", recipe }] }] }, store.materials).valid, false);
});

test("address, product, and competitor producers merge into a valid v5 store", () => {
  const store = createEmptyStore("生产者");
  const location = createLocationDraft({ name: "地址", address: "路 1 号", lng: 120, lat: 30 }, true, "location-1");
  location.competitorList = [{ ...emptyCompetitor(), id: "competitor-1" }];
  store.locations = [location];
  store.products = [{ ...emptyProduct(), id: "product-1" }];

  assert.doesNotThrow(() => merchantStoreV5Schema.parse(store));
  assert.equal("type" in store.products[0], false);
  assert.deepEqual(store.locations[0].competitorList[0].hotProducts, []);
});

test("delivery confirmation and ready/failed route producers merge into v5", () => {
  const store = createEmptyStore("配送生产者");
  const location = createLocationDraft({ name: "地址", address: "路 1 号", lng: 120, lat: 30 }, true, "location-1");
  store.locations = [location];
  store.profile.audience = { students: 0, residents: 0, workers: 100, shoppers: 0, other: 0, confirmed: true };
  const base = {
    id: "destination-1", amapId: null, name: "园区", kind: "workers" as const, address: "路 2 号",
    lng: 120.01, lat: 30.01, enabled: true, sizeMode: "default" as const, exactSize: null, sizeClass: null,
    routeDistanceKm: null, routeDurationMin: null, routeFetchedAt: null, routeStatus: null,
    routeErrorKind: null, routeError: null, routePath: null, routeDistanceSource: null, childPois: null,
  };
  const path = [{ lng: location.lng, lat: location.lat }, { lng: base.lng, lat: base.lat }];
  const ready = patchDemandDestination(base, finalizeRouteResult(location, base, { distance: 2, duration: 10, path }, 1));
  const failedBase = { ...base, id: "destination-2", lng: 120.02 };
  const failed = patchDemandDestination(failedBase, finalizeRouteResult(location, failedBase, { distance: 0, duration: 0, path: [] }, 1));
  const { createDemandSubjects } = delivery;
  const next = applyDeliveryAnalysis(store, location.id, 3, [ready, failed], mix, 1, createDemandSubjects([ready, failed]));

  assert.doesNotThrow(() => merchantStoreV5Schema.parse(next));
  assert.equal(next.deliveryDemand?.distanceMix.confirmed, true);
});

test("fixed search result and Shaoxing distance template stay pure v5", () => {
  const store = createEmptyStore("平台生产者");
  const fixed = applyRuleSearchResult(store, { deliveryPricing: { mode: "fixed", feePerOrder: 3 } });
  const distance = applyRuleSearchResult(store, SHAOXING_CONTRACT);

  assert.equal(merchantStoreV5Schema.parse(fixed).platformRules.deliveryPricing?.mode, "fixed");
  assert.equal(merchantStoreV5Schema.parse(distance).platformRules.deliveryPricing?.mode, "distance");
  assert.equal("merchantDeliveryFee" in distance.platformRules, false);
});

test("material, basket, applied forecast, progress, store, snapshot, and copies persist as v5", () => {
  let store = createEmptyStore("完整生产者");
  store.materials = [{ id: "material-1", name: "米", kind: "ingredient", unit: "克", unitCost: 0.01, lossRate: 0 }];
  store.products = [{ id: "product-1", name: "米饭", price: 10, packagingFee: 1, recipe: [{ materialId: "material-1", quantity: 100 }], optionGroups: [] }];
  store.baskets = [{ id: "basket-1", name: "一份", items: [{ productId: "product-1", quantity: 1 }], orderShare: 100 }];
  store.profile = {
    ...store.profile,
    openMonth: "2027-01",
    audience: { students: 20, workers: 20, residents: 20, shoppers: 20, other: 20, confirmed: true },
    businessHours: ["lunch"],
  };
  const config = { openMonth: store.profile.openMonth, audience: store.profile.audience, businessHours: store.profile.businessHours };
  const draft = annualForecastDraftSchema.parse({
    id: "forecast-1", createdAt: 1, sourceUpdatedAt: store.updatedAt, config,
    months: buildAnnualMonths(store, config), confidence: "medium", basis: [], sources: [], assumptions: [], missing: [],
    score: null, suggestions: null,
  });
  store = applyAnnualForecast(store, draft);
  store.gameProgress = { completedLevels: [1] };
  store.sceneProgress = {
    version: 1, cat: { name: "咪咪", affinity: 10, lastFedAt: 1 },
    plants: { hall: { level: 1, waterCount: 1, lastWateredAt: 1 }, kitchen: { level: 0, waterCount: 0, lastWateredAt: null } },
  };

  const written = writeStore(store);
  const snapshotId = randomUUID();
  createSnapshot({ id: snapshotId, storeId: written.id, createdAt: 1, label: "v5", input: written, scenarios: [] });
  const snapshotCopy = copySnapshotToDraft(snapshotId, "快照副本")!;
  const storeCopy = copyStore(written.id, "店铺副本")!;

  for (const candidate of [written, readStore(written.id), readSnapshot(snapshotId)?.input, snapshotCopy, readStore(snapshotCopy.id), storeCopy, readStore(storeCopy.id)]) {
    assert.doesNotThrow(() => merchantStoreV5Schema.parse(candidate));
  }
  assert.ok(written.annualForecast);
  assert.equal(written.annualForecast.appliedAt > 0, true);
  assert.deepEqual(written.gameProgress.completedLevels, [1]);
  assert.equal(written.sceneProgress.cat.name, "咪咪");
});
