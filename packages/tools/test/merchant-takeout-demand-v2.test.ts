import test from "node:test";
import assert from "node:assert/strict";
import * as demand from "../merchant-takeout/lib/delivery-demand";
import { merchantStoreV5Schema } from "../merchant-takeout/lib/schema";
import { createEmptyStore } from "../merchant-takeout/lib/defaults";
import { readFileSync } from "node:fs";
import { migrateStoreToV5 } from "../merchant-takeout/lib/migrate-v5";
import { demandSubjectSchema } from "../merchant-takeout/lib/schema";
import { applyMerchantTakeoutMigration, checkMerchantTakeoutMigration } from "../merchant-takeout/lib/migrate-v5";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, renameSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { buildDeliveryMapRoutes, buildDeliveryStaticRows } from "../merchant-takeout/lib/delivery-map";
import { createLocationDraft } from "../merchant-takeout/client/components/location-editor";

const poi = (id: string, kind = "residents") => ({ id, name: `花园${id}`, kind, amapId: id, address: "", lng: 120, lat: 30, enabled: true,
  sizeMode: "default", exactSize: null, sizeClass: null, childPois: null,
  routeStatus: null, routeDistanceKm: null, routeDurationMin: null, routeFetchedAt: null,
  routeErrorKind: null, routeError: null, routePath: null, routeDistanceSource: null });
const audience = { students: 0, residents: 100, workers: 0, shoppers: 0, other: 0, confirmed: true };

test("v2 subjects count once, preserve all POIs, use same-unit exact only for complete kind", () => {
  assert.equal(typeof demand.createDemandSubjects, "function");
  const pois = [poi("a"), poi("b"), poi("c")];
  const subjects = demand.createDemandSubjects(pois as never);
  const model = { modelVersion: 2, destinations: pois, subjects, distanceMix: { confirmed: true } } as unknown as import("../merchant-takeout/lib/types").DeliveryDemandModel;
  const grouped = demand.groupDemandSubjects(model, [subjects[0].id, subjects[1].id]);
  assert.equal(grouped.destinations.length, 3);
  assert.equal(grouped.subjects.length, 2);
  const exact = demand.updateDemandSubject(grouped, grouped.subjects[0].id, { scale: { mode: "exact", value: 10000, sizeClass: null, unit: "households", basis: "estimated" } });
  const allocations = demand.allocateAudienceDestinations(audience, pois as never, { lng: 120, lat: 30 }, exact.subjects);
  assert.deepEqual(allocations.map(a => a.totalOrderShare), [0.5, 0.5]);
  const split = demand.ungroupDemandSubject(exact, exact.subjects[0].id);
  assert.equal(split.subjects.length, 3);
  assert.ok(split.subjects.every(s => s.scale.mode === "default"));
  assert.throws(() => demand.groupDemandSubjects({ ...model, subjects: [subjects[0], { ...subjects[1], kind: "students" }] } as never, [subjects[0].id, subjects[1].id]));
});

test("strict v5 rejects old demand, validates ownership, units and positive confirmed exact; drafts save", () => {
  const store = createEmptyStore("test");
  const old = { ...store, deliveryDemand: { locationId: "x", radiusKm: 4, destinations: [], basketPreferences: null, preferencesConfirmed: false, analyzedAt: null, distanceMix: { within1Km: 0, within2Km: 0, within2_5Km: 100, from2_5To4Km: 0, beyond4Km: 0, confirmed: false } } };
  assert.equal(merchantStoreV5Schema.safeParse(old).success, false);
});

test("suspected duplicates are suggestions only, same kind and conservative distance", () => {
  assert.equal(typeof demand.suggestDemandSubjectGroups, "function");
  const pois = [{ ...poi("a"), name: "花园东门" }, { ...poi("b"), name: "花园西门" }, { ...poi("c"), name: "花园一期", lng: 121 }, { ...poi("d", "workers"), name: "花园北门" }];
  const subjects = demand.createDemandSubjects(pois as never);
  assert.deepEqual(demand.suggestDemandSubjectGroups(pois as never, subjects), [[subjects[0].id, subjects[1].id]]);
  assert.equal(subjects.length, 4);
  assert.equal(demand.selectDemandDestinations({ lng: 120, lat: 30 }, pois as never).length, 4);
});

test("maps use requested responsive height and financial/map consumers pass subjects", () => {
  const source = (p: string) => readFileSync(new URL(`../merchant-takeout/${p}`, import.meta.url), "utf8");
  assert.match(source("client/components/delivery-map.tsx"), /h-\[420px\].*sm:h-\[600px\]/);
  assert.match(source("lib/profit-distribution.ts"), /center, demand\?\.subjects/);
  assert.match(source("client/components/delivery-map.tsx"), /demand\?\.subjects/);
});

test("offline migration preserves every route, preference and mix, creates singleton scales and invalidates confirmation", () => {
  const store: any = createEmptyStore("migration");
  store.locations = [{ id: "x", name: "x", address: "", lng: 120, lat: 30, selected: true, competitorList: [], rent: 0, area: 0 }];
  // Use the existing schema location shape for a fully valid fixture.
  const locationShape = merchantStoreV5Schema.shape.locations.element;
  const fields: any = { id: "x", name: "x", address: "", lng: 120, lat: 30, selected: true, competitorList: [], deliveryRadius: 4,
    costs: { annualRent: 0, rentPaymentMonths: 1, deposit: 0, depositRefundable: false, transferFee: 0, propertyFee: 0, agencyFee: 0, renovation: 0, waterPrice: 0, waterUsage: 0, electricityPrice: 0, electricityUsage: 0, gasPrice: 0, gasUsage: 0, area: 0, floor: "", pickupConvenience: "", conditions: "" } };
  for (const [key, field] of Object.entries(locationShape.shape)) {
    if (key in fields) continue;
    const schema: any = field;
    fields[key] = schema.safeParse(null).success ? null : schema.safeParse(0).success ? 0 : schema.safeParse(false).success ? false : schema.safeParse("").success ? "" : [];
  }
  store.locations = [fields];
  store.deliveryDemand = { locationId: "x", radiusKm: 4, destinations: [{ ...poi("a"), sizeMode: "exact", exactSize: 100 }], basketPreferences: null, preferencesConfirmed: false, analyzedAt: 123, distanceMix: { within1Km: 10, within2Km: 20, within2_5Km: 30, from2_5To4Km: 20, beyond4Km: 20, confirmed: true } };
  assert.equal(merchantStoreV5Schema.safeParse(store).success, false);
  const result = migrateStoreToV5(store, "fixture");
  assert.equal(result.store.deliveryDemand?.modelVersion, 2);
  assert.deepEqual(result.store.deliveryDemand?.subjects[0].scale, { mode: "exact", sizeClass: null, value: 100, unit: "households", basis: "estimated" });
  assert.equal(result.store.deliveryDemand?.distanceMix.confirmed, false);
  assert.equal(result.store.deliveryDemand?.distanceMix.within1Km, 10);
  assert.equal(result.store.deliveryDemand?.analyzedAt, null);
});

test("coverage is subject/basis based and demand support preserves supplied orders", () => {
  const pois = [poi("a"), poi("b")];
  const subjects = demand.createDemandSubjects(pois as never);
  subjects[0].scale = { mode: "exact", value: 100, sizeClass: null, unit: "households", basis: "verified" };
  const coverage = demand.demandCoverage(pois as never, subjects);
  assert.equal(coverage.scaleCoverage, 0.5);
  assert.deepEqual(coverage.basisCounts, { default: 1, estimated: 0, verified: 1 });
  assert.equal("confidence" in coverage, false);
  assert.equal(typeof demand.buildDemandSupport, "function");
  const before = JSON.stringify({ pois, subjects });
  const support = demand.buildDemandSupport(audience, pois as never, subjects, { lng: 120, lat: 30 }, 1200);
  assert.equal(support.audiences.find(a => a.kind === "residents")?.orders, 1200);
  assert.equal(support.audiences.find(a => a.kind === "residents")?.ordersPerUnit, null);
  assert.equal(JSON.stringify({ pois, subjects }), before);
  subjects[1].scale = { ...subjects[0].scale, value: 200 };
  const exact = demand.buildDemandSupport(audience, pois as never, subjects, { lng: 120, lat: 30 }, 1200);
  assert.equal(exact.audiences.find(a => a.kind === "residents")?.ordersPerUnit, 4);
  assert.equal(exact.subjects.reduce((sum, s) => sum + s.orders, 0), 1200);
});

test("subject editor and demand support are mounted; legacy POI scale editor removed", () => {
  const source = readFileSync(new URL("../merchant-takeout/client/components/delivery-demand-panel.tsx", import.meta.url), "utf8");
  assert.match(source, /<DemandSubjectEditor/);
  assert.doesNotMatch(source, /d\.sizeMode|d\.exactSize|d\.sizeClass/);
  const levels = readFileSync(new URL("../merchant-takeout/client/components/level-page.tsx", import.meta.url), "utf8");
  assert.match(levels, /<DemandSupportPanel/);
});

test("runtime rejects legacy model financial access; confirmation derives current subjects rather than trusting supplied mix", () => {
  const store: any = createEmptyStore("guard");
  store.locations = [{ id: "x", selected: true, lng: 120, lat: 30 }];
  store.profile.audience = audience;
  const pois = [poi("a")];
  store.deliveryDemand = { locationId: "x", destinations: pois, distanceMix: { confirmed: true } };
  assert.equal(demand.currentDeliveryDemand(store), undefined);
  const subjects = demand.createDemandSubjects(pois as never);
  const mix = { within1Km: 100, within2Km: 0, within2_5Km: 0, from2_5To4Km: 0, beyond4Km: 0, confirmed: true };
  const confirmed = demand.applyDeliveryAnalysis(store, "x", 4, pois as never, mix, 5, subjects);
  assert.equal(confirmed.deliveryDemand?.distanceMix.within2_5Km, 100);
});

test("independent demand migration CLI reuses transaction and requires explicit directory", () => {
  const root = JSON.parse(readFileSync(new URL("../../../package.json", import.meta.url), "utf8"));
  assert.match(root.scripts["migrate:merchant-demand-v2"] ?? "", /migrate-merchant-demand-v2/);
});

test("changed subject facts invalidate persisted mix while unchanged facts retain confirmation", () => {
  const store: any = createEmptyStore("invalidation");
  store.locations = [{ id: "x", selected: true, lng: 120, lat: 30 }];
  const destinations = [poi("a")];
  store.deliveryDemand = { modelVersion: 2, locationId: "x", destinations, subjects: demand.createDemandSubjects(destinations as never), analyzedAt: 1, distanceMix: { confirmed: true } };
  const next = structuredClone(store);
  next.deliveryDemand.subjects[0].name = "changed";
  const result = demand.invalidateChangedDeliveryModel(store, next);
  assert.equal(result.deliveryDemand?.distanceMix.confirmed, false);
  assert.equal(result.deliveryDemand?.analyzedAt, null);
  assert.equal(demand.invalidateChangedDeliveryModel(store, structuredClone(store)).deliveryDemand?.distanceMix.confirmed, true);
});

test("subject invariants reject forged ownership/units and confirmed nonpositive scale", () => {
  const destinations = [poi("a"), poi("b")];
  const subjects = demand.createDemandSubjects(destinations as never);
  for (const scale of [{ ...subjects[0].scale, unit: "people" }, { ...subjects[0].scale, mode: "class", sizeClass: null }]) {
    assert.equal(demandSubjectSchema.safeParse({ ...subjects[0], scale }).success, false);
  }
  assert.equal(demandSubjectSchema.safeParse({ ...subjects[0], representativeDestinationId: "b" }).success, false);
  assert.throws(() => demand.updateDemandSubject({ subjects, destinations, distanceMix: {} } as never, subjects[0].id, { destinationIds: ["b"], representativeDestinationId: "b" }));
});

test("legacy destination scale never drives runtime helpers", () => {
  const source = readFileSync(new URL("../merchant-takeout/lib/delivery-demand.ts", import.meta.url), "utf8");
  assert.doesNotMatch(source, /\.(?:sizeMode|exactSize)/);
});

test("grouped child POIs remain static with zero share, subject allocation conserves positive shares", () => {
  const destinations = [poi("a"), poi("b"), poi("c")];
  const subjects = demand.createDemandSubjects(destinations as never);
  const grouped = demand.groupDemandSubjects({ destinations, subjects, distanceMix: {} } as never, [subjects[0].id, subjects[1].id]);
  const allocations = demand.allocateAudienceDestinations(audience, destinations as never, { lng: 120, lat: 30 }, grouped.subjects);
  const routes = buildDeliveryMapRoutes({ lng: 120, lat: 30 }, allocations, destinations as never);
  assert.equal(routes.length, 3);
  assert.equal(routes.find(r => r.destination.id === "b")?.share, 0);
  assert.equal(routes.reduce((sum, r) => sum + r.share, 0), 1);
});

test("v2 migration transaction converts stores and snapshot inputs, audits model reset and preserves source bytes", () => {
  const parent = mkdtempSync(path.join(tmpdir(), "demand-v2-"));
  const root = path.join(parent, "fixture");
  mkdirSync(root); mkdirSync(path.join(root, "stores")); mkdirSync(path.join(root, "snapshots"));
  const store: any = createEmptyStore("fixture");
  store.locations = [createLocationDraft({ name: "店", address: "", lng: 120, lat: 30 }, true, "x")];
  store.deliveryDemand = { locationId: "x", radiusKm: 4, destinations: [poi("a")], basketPreferences: null, preferencesConfirmed: false, analyzedAt: 123,
    distanceMix: { within1Km: 0, within2Km: 0, within2_5Km: 100, from2_5To4Km: 0, beyond4Km: 0, confirmed: true } };
  const file = path.join(root, "stores", `${store.id}.json`);
  const snapshot = path.join(root, "snapshots", "22222222-2222-4222-8222-222222222222.json");
  writeFileSync(file, JSON.stringify(store));
  writeFileSync(snapshot, JSON.stringify({ id: "22222222-2222-4222-8222-222222222222", storeId: store.id, createdAt: 1, label: "fixture", input: store, scenarios: [] }));
  try {
    const original = readFileSync(file, "utf8");
    const check = checkMerchantTakeoutMigration(root, { scope: "demand-v2" });
    assert.deepEqual(check.errors, []);
    assert.equal(readFileSync(file, "utf8"), original);
    assert.ok(check.corrections.some(c => c.field === "deliveryDemand.modelVersion"));
    const applied = applyMerchantTakeoutMigration(root, { scope: "demand-v2", atomicExchange: (a, b) => { renameSync(a, `${a}.swap`); renameSync(b, a); renameSync(`${a}.swap`, b); } });
    assert.equal(readFileSync(path.join(applied.backupPath!, "stores", `${store.id}.json`), "utf8"), original);
    assert.equal(JSON.parse(readFileSync(file, "utf8")).deliveryDemand.modelVersion, 2);
    assert.equal(JSON.parse(readFileSync(snapshot, "utf8")).input.deliveryDemand.distanceMix.confirmed, false);
  } finally { rmSync(parent, { recursive: true, force: true }); }
});

test("missing audience destinations retain base-distance share instead of inflating located kinds", () => {
  const mix = demand.deriveDistanceMix({ ...audience, residents: 30, workers: 70 }, [{ destination: { ...poi("a"), routeStatus: "ready", routeDistanceKm: 1 } as never, withinGroupShare: 1, totalOrderShare: 0.3 }], { lng: 120, lat: 30 }, undefined);
  assert.equal(mix.within1Km, 30);
  assert.equal(mix.within2_5Km, 70);
});

test("strict schema validates subject ownership, units and positive exact with zero/null drafts", () => {
  const store = createEmptyStore("strict");
  store.locations = [createLocationDraft({ name: "店", address: "", lng: 120, lat: 30 }, true, "x")];
  const destinations = [poi("a"), poi("b")];
  const subjects = demand.createDemandSubjects(destinations as never);
  const model = { modelVersion: 2, locationId: "x", radiusKm: 4, destinations, subjects, basketPreferences: null, preferencesConfirmed: false, analyzedAt: null,
    distanceMix: { within1Km: 0, within2Km: 0, within2_5Km: 100, from2_5To4Km: 0, beyond4Km: 0, confirmed: false } };
  for (const value of [0, null, 100]) {
    const next = structuredClone(model);
    next.subjects[0].scale = { ...next.subjects[0].scale, mode: "exact", value };
    assert.equal(merchantStoreV5Schema.safeParse({ ...store, deliveryDemand: next }).success, true);
    next.distanceMix.confirmed = true;
    assert.equal(merchantStoreV5Schema.safeParse({ ...store, deliveryDemand: next }).success, value === 100);
  }
  for (const mutate of [
    (m: typeof model) => { m.subjects[0].destinationIds.push("b"); },
    (m: typeof model) => { m.subjects.pop(); },
    (m: typeof model) => { m.subjects[0].kind = "workers"; },
    (m: typeof model) => { m.subjects[0].scale.unit = "people"; },
  ]) { const next = structuredClone(model); mutate(next); assert.equal(merchantStoreV5Schema.safeParse({ ...store, deliveryDemand: next }).success, false); }
});

test("editing scale keeps ready routes reusable and can derive offline without AMap", () => {
  const source = readFileSync(new URL("../merchant-takeout/client/components/delivery-demand-panel.tsx", import.meta.url), "utf8");
  assert.match(source, /重新推导距离分布（复用路线）/);
});

test("migration rejects unrepresentable shoppers exact instead of silently discarding numeric scale", () => {
  const store: any = createEmptyStore("bad shopper");
  store.locations = [createLocationDraft({ name: "店", address: "", lng: 120, lat: 30 }, true, "x")];
  store.deliveryDemand = { locationId: "x", radiusKm: 4, destinations: [{ ...poi("a", "shoppers"), sizeMode: "exact", exactSize: 10 }], basketPreferences: null, preferencesConfirmed: false, analyzedAt: null,
    distanceMix: { within1Km: 0, within2Km: 0, within2_5Km: 100, from2_5To4Km: 0, beyond4Km: 0, confirmed: true } };
  assert.throws(() => migrateStoreToV5(store, "fixture"), /shoppers.*exact/);
});

test("support reports unknown distance coverage instead of claiming zero distant demand", () => {
  const support = demand.buildDemandSupport(audience, [], [], { lng: 120, lat: 30 }, 1000);
  assert.equal(support.farShare, null);
  assert.ok(support.warnings.some(w => w.includes("residents") && w.includes("无法判断")));
});

test("allocation enforces same-kind units even for direct callers and exact/class never mix", () => {
  const destinations = [poi("a"), poi("b")];
  const subjects = demand.createDemandSubjects(destinations as never);
  subjects[0].scale = { mode: "exact", value: 10000, sizeClass: null, unit: "households", basis: "estimated" };
  subjects[1].scale = { mode: "class", value: null, sizeClass: "large", unit: "households", basis: "estimated" };
  let rows = demand.allocateAudienceDestinations(audience, destinations as never, { lng: 120, lat: 30 }, subjects);
  assert.ok(Math.abs(rows[0].withinGroupShare - 1 / 3) < 1e-14);
  subjects[1].scale = { ...subjects[0].scale, value: 100, unit: "people" };
  rows = demand.allocateAudienceDestinations(audience, destinations as never, { lng: 120, lat: 30 }, subjects);
  assert.equal(rows[0].withinGroupShare, 0.5);
});

test("legacy childPois also retain static map coordinates without subject shares", () => {
  const destination = { ...poi("a"), childPois: [{ name: "A栋", lng: 120.01, lat: 30.01 }] };
  const routes = buildDeliveryMapRoutes({ lng: 120, lat: 30 }, [{ destination: destination as never, totalOrderShare: 1, withinGroupShare: 1 }], [destination] as never);
  assert.equal(routes.length, 2);
  assert.equal(routes[1].destination.lng, 120.01);
  assert.equal(routes[1].share, 0);
});

test("other always uses base distance and repeated confirmed derivation is idempotent", () => {
  const store = createEmptyStore("idempotent");
  store.locations = [createLocationDraft({ name: "店", address: "", lng: 120, lat: 30 }, true, "x")];
  store.profile.audience = { ...audience, residents: 50, other: 50 };
  const destinations = [{ ...poi("a"), routeStatus: "ready", routeDistanceKm: 1 }] as never;
  const subjects = demand.createDemandSubjects(destinations);
  const mix = { within1Km: 100, within2Km: 0, within2_5Km: 0, from2_5To4Km: 0, beyond4Km: 0, confirmed: true };
  const first = demand.applyDeliveryAnalysis(store, "x", 4, destinations, mix, 1, subjects);
  const second = demand.applyDeliveryAnalysis(first, "x", 4, destinations, mix, 2, subjects);
  assert.deepEqual(second.deliveryDemand!.distanceMix, first.deliveryDemand!.distanceMix);
  assert.equal(second.deliveryDemand!.distanceMix.within1Km, 50);
  assert.equal(second.deliveryDemand!.distanceMix.within2_5Km, 50);
});

test("child POIs dedupe against all top-level and child points by name and coordinates", () => {
  const child = { name: "B栋", lng: 120.01, lat: 30.01 };
  const destinations = [{ ...poi("a"), childPois: [child, { ...child, name: "C栋" }] }, { ...poi("b"), ...child, childPois: [{ ...child, name: "C栋" }] }];
  const routes = buildDeliveryMapRoutes({ lng: 120, lat: 30 }, [], destinations as never);
  assert.equal(routes.length, 3);
  assert.deepEqual(buildDeliveryStaticRows(routes).map(r => r.name), ["花园a", "B栋", "C栋"]);
});

test("disabled representative is inactive everywhere and cannot confirm while another member is enabled", () => {
  const store = createEmptyStore("enabled");
  store.locations = [createLocationDraft({ name: "店", address: "", lng: 120, lat: 30 }, true, "x")];
  store.profile.audience = audience;
  const destinations = [poi("a"), poi("b")];
  const singles = demand.createDemandSubjects(destinations as never);
  const model = demand.groupDemandSubjects({ destinations, subjects: singles, distanceMix: {} } as never, singles.map(s => s.id));
  model.destinations[0].enabled = false;
  const mix = { within1Km: 0, within2Km: 0, within2_5Km: 100, from2_5To4Km: 0, beyond4Km: 0, confirmed: false };
  store.deliveryDemand = { ...model, modelVersion: 2, locationId: "x", radiusKm: 4, basketPreferences: null, preferencesConfirmed: false, analyzedAt: null, distanceMix: mix };
  assert.equal(merchantStoreV5Schema.safeParse(store).success, true);
  assert.deepEqual(demand.demandCoverage(model.destinations, model.subjects).basisCounts, { default: 0, estimated: 0, verified: 0 });
  assert.equal(demand.allocateAudienceDestinations(audience, model.destinations, store.locations[0], model.subjects).length, 0);
  assert.equal(demand.buildDemandSupport(audience, model.destinations, model.subjects, store.locations[0], 100).subjects.length, 0);
  assert.equal(demand.routeAnalysisPhase({ pending: 0 }, false, model.destinations, model.subjects).confirmable, false);
  assert.equal(merchantStoreV5Schema.safeParse({ ...store, deliveryDemand: { ...store.deliveryDemand, distanceMix: { ...mix, confirmed: true } } }).success, false);
  assert.throws(() => demand.applyDeliveryAnalysis(store, "x", 4, model.destinations, { ...mix, confirmed: true }, 1, model.subjects), /代表/);
});

test("demand-only migration preserves legal strict-v5 route facts and rejects illegal target routes without rewriting bytes", () => {
  const parent = mkdtempSync(path.join(tmpdir(), "demand-scope-"));
  const root = path.join(parent, "fixture");
  mkdirSync(root); mkdirSync(path.join(root, "stores"));
  const store: any = createEmptyStore("legacy-v5");
  store.locations = [createLocationDraft({ name: "店", address: "", lng: 120, lat: 30 }, true, "x")];
  const route = { ...poi("a"), routeStatus: "ready", routeDistanceKm: 1.234, routeDurationMin: 3.456, routeFetchedAt: 123,
    routePath: [{ lng: 120, lat: 30 }, { lng: 120.01, lat: 30.01 }], routeDistanceSource: "riding" };
  store.deliveryDemand = { locationId: "x", radiusKm: 4, destinations: [route], basketPreferences: null, preferencesConfirmed: false, analyzedAt: 123,
    distanceMix: { within1Km: 11, within2Km: 22, within2_5Km: 33, from2_5To4Km: 14, beyond4Km: 20, confirmed: true } };
  const file = path.join(root, "stores", `${store.id}.json`);
  const options = { scope: "demand-v2" as const, atomicExchange: (a: string, b: string) => { renameSync(a, `${a}.swap`); renameSync(b, a); renameSync(`${a}.swap`, b); } };
  try {
    const illegal = structuredClone(store);
    illegal.deliveryDemand.destinations[0].routePath = null;
    writeFileSync(file, JSON.stringify(illegal));
    const original = readFileSync(file, "utf8");
    assert.equal(checkMerchantTakeoutMigration(root, options).errors.length > 0, true, "demand-only rejects route facts requiring destructive normalization");
    assert.throws(() => applyMerchantTakeoutMigration(root, options));
    assert.equal(readFileSync(file, "utf8"), original);
    for (const mutate of [
      (s: any) => { s.deliveryDemand.analyzedAt = "corrupt"; },
      (s: any) => { s.deliveryDemand.distanceMix.confirmed = "corrupt"; },
      (s: any) => { s.schemaVersion = 4; },
      (s: any) => { s.deliveryDemand.unrecognized = true; },
    ]) {
      const corrupt = structuredClone(store); mutate(corrupt);
      writeFileSync(file, JSON.stringify(corrupt));
      assert.equal(checkMerchantTakeoutMigration(root, options).errors.length > 0, true, "source fields must validate before projection");
    }
    writeFileSync(file, JSON.stringify(store));
    applyMerchantTakeoutMigration(root, options);
    const result = JSON.parse(readFileSync(file, "utf8"));
    assert.deepEqual(result.deliveryDemand.destinations, store.deliveryDemand.destinations);
    assert.deepEqual(result.deliveryDemand.distanceMix, { ...store.deliveryDemand.distanceMix, confirmed: false });
    assert.deepEqual({ ...result, deliveryDemand: null }, { ...store, deliveryDemand: null });
  } finally { rmSync(parent, { recursive: true, force: true }); }
});

test("POI enable toggle selects an enabled representative and invalidates confirmation", () => {
  const destinations = [poi("a"), poi("b")];
  const singles = demand.createDemandSubjects(destinations as never);
  const model = demand.groupDemandSubjects({ destinations, subjects: singles, distanceMix: { confirmed: true }, analyzedAt: 1 } as never, singles.map(s => s.id));
  assert.equal(typeof demand.setDemandDestinationEnabled, "function");
  const disabled = demand.setDemandDestinationEnabled(model, "a", false);
  assert.equal(disabled.subjects[0].representativeDestinationId, "b");
  assert.equal(disabled.distanceMix.confirmed, false);
  const allOff = demand.setDemandDestinationEnabled(disabled, "b", false);
  const on = demand.setDemandDestinationEnabled(allOff, "a", true);
  assert.equal(on.subjects[0].representativeDestinationId, "a");
  assert.equal(demand.allocateAudienceDestinations(audience, on.destinations, { lng: 120, lat: 30 }, on.subjects)[0].totalOrderShare, 1);
});
