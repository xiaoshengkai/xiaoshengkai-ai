import assert from "node:assert/strict";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { createEmptyStore } from "../merchant-takeout/lib/defaults";
import { merchantStoreV5Schema } from "../merchant-takeout/lib/schema";
import {
  applyMerchantTakeoutMigration,
  checkMerchantTakeoutMigration,
  migrateStoreToV5,
  rollbackMerchantTakeoutMigration,
} from "../merchant-takeout/lib/migrate-v5";

const STORE_ID = "11111111-1111-4111-8111-111111111111";
const SNAPSHOT_ID = "22222222-2222-4222-8222-222222222222";
const AUTHORIZED_LOSS_STORE_ID = "29e313cd-8b00-4733-9ea1-a49d7d83c3be";

function tempRoot() {
  const parent = mkdtempSync(path.join(tmpdir(), "merchant-v5-test-"));
  const root = path.join(parent, "merchant-takeout");
  mkdirSync(root);
  for (const dir of ["stores", "snapshots", "reports", "advisor"]) mkdirSync(path.join(root, dir));
  return root;
}

function currentStore() {
  const store = createEmptyStore("线上已确认店");
  return {
    ...store,
    id: STORE_ID,
    createdAt: 100,
    updatedAt: 200,
    staffing: { base: [{ id: "staff-existing", role: "店长", count: 1, monthlySalary: 6000, salaryConfirmed: true }], tiers: [] },
    platformRules: { ...store.platformRules, commissionRate: 0.08, confirmed: true },
  };
}

function legacyStore(version: 1 | 2 | 3 | 4 = 4) {
  const value: any = structuredClone(currentStore());
  delete value.schemaVersion;
  value.dataVersion = version;
  value.staffing.base = [
    { id: "legacy-staff", role: "店长", count: 1, monthlySalary: 6000 },
    { role: "帮工", count: 1, monthlySalary: 4000 },
  ];
  value.fieldEvidence = {
    "staff:legacy-staff:monthlySalary": { source: "user", status: "confirmed", confirmedAt: 123 },
    "platform:commissionRate": { source: "user", status: "confirmed", confirmedAt: 123 },
  };
  value.products = [{ id: "p1", type: "single", name: "盖饭", price: 20, packagingFee: 1, recipe: [], ingredientCost: 0 }];
  value.platformRules = {
    platform: "taobao-flash",
    commissionRate: 0.08,
    merchantDeliveryFee: 3,
    nightOrderShare: 0.2,
    commissionBase: { includeProduct: true, includePackagingFee: false, includeDeliveryFee: false },
    discountBeforeCommission: false,
    confirmed: true,
    source: {},
  };
  value.sales = value.sales.map((sale: any) => ({ ...sale }));
  value.gameProgress = undefined;
  value.sceneProgress = undefined;
  value.deliveryDemand = undefined;
  value.annualForecast = undefined;
  return value;
}

function writeJson(file: string, value: unknown) {
  writeFileSync(file, JSON.stringify(value, null, 2));
}

function seed(root: string, store: unknown = legacyStore()) {
  writeJson(path.join(root, "stores", `${STORE_ID}.json`), store);
  writeJson(path.join(root, "snapshots", `${SNAPSHOT_ID}.json`), {
    id: SNAPSHOT_ID,
    storeId: STORE_ID,
    createdAt: 300,
    label: "方案",
    input: store,
    scenarios: [],
  });
  writeFileSync(path.join(root, "reports", `${STORE_ID}.json`), "old-report");
  writeJson(path.join(root, "advisor", `${STORE_ID}.json`), {
    storeId: STORE_ID, messages: [], createdAt: 1, updatedAt: 1,
  });
}

const exchange = (left: string, right: string) => {
  const temporary = `${left}.test-exchange`;
  renameSync(left, temporary);
  renameSync(right, left);
  renameSync(temporary, right);
};

test("only the authorized store's exact numeric loss rate 5 is corrected and audited once", () => {
  const raw = legacyStore();
  raw.id = AUTHORIZED_LOSS_STORE_ID;
  raw.loss.orderLossRate = 5;
  const before = structuredClone(raw);
  const result = migrateStoreToV5(raw, "stores/authorized.json");
  assert.equal(result.store.loss.orderLossRate, 0.05);
  assert.deepEqual(result.corrections, [{ sourcePath: "stores/authorized.json", storeId: raw.id, field: "loss.orderLossRate", from: 5, to: 0.05 }]);
  assert.deepEqual(raw, before);
  assert.deepEqual(migrateStoreToV5(result.store, "stores/authorized.json").corrections, []);
});

test("loss correction never guesses percentages for other stores or other original values", () => {
  for (const id of [STORE_ID, AUTHORIZED_LOSS_STORE_ID]) {
    for (const value of [5, 2, 50, "5", null]) {
      if (id === AUTHORIZED_LOSS_STORE_ID && value === 5) continue;
      const raw = legacyStore();
      raw.id = id;
      raw.loss.orderLossRate = value;
      assert.throws(() => migrateStoreToV5(raw, "loss.json"), /orderLossRate/);
    }
    const raw = legacyStore();
    raw.id = id;
    raw.loss.orderLossRate = 0.5;
    const result = migrateStoreToV5(raw, "loss.json");
    assert.equal(result.store.loss.orderLossRate, 0.5);
    assert.deepEqual(result.corrections, []);
  }
});

test("legacy monthlyFixed labor is removed only when exactly numeric zero", () => {
  const raw = legacyStore();
  raw.costs.monthlyFixed.labor = 0;
  const before = structuredClone(raw);
  const result = migrateStoreToV5(raw, "labor.json");
  assert.equal(Object.hasOwn(result.store.costs.monthlyFixed, "labor"), false);
  assert.ok(result.removedFields.includes("costs.monthlyFixed.labor"));
  assert.deepEqual(result.store.staffing.base.map((member) => member.monthlySalary), [6000, 4000]);
  assert.deepEqual(raw, before);
  for (const value of [1, -1, "0", null, false, {}, [], NaN, Infinity]) {
    raw.costs.monthlyFixed.labor = value;
    assert.throws(() => migrateStoreToV5(raw, "labor.json"), /costs\.monthlyFixed\.labor.*cannot be migrated losslessly/);
  }
});

test("legacy top-level scenarios is removed only when an empty array", () => {
  const raw = legacyStore();
  raw.scenarios = [];
  const result = migrateStoreToV5(raw, "scenarios.json");
  assert.equal(Object.hasOwn(result.store, "scenarios"), false);
  assert.ok(result.removedFields.includes("scenarios"));
  for (const value of [[{ profit: 123 }], [null], null, {}, "", 0]) {
    raw.scenarios = value;
    assert.throws(() => migrateStoreToV5(raw, "scenarios.json"), /scenarios.*cannot be migrated losslessly/);
  }
});

test("preflight and persisted manifest audit corrections for stores and snapshot inputs without changing sources", () => {
  const root = tempRoot();
  try {
    const raw = legacyStore();
    raw.id = AUTHORIZED_LOSS_STORE_ID;
    raw.loss.orderLossRate = 5;
    raw.costs.monthlyFixed.labor = 0;
    raw.scenarios = [];
    seed(root, raw);
    const file = path.join(root, "stores", `${STORE_ID}.json`);
    const before = readFileSync(file, "utf8");
    const checked = checkMerchantTakeoutMigration(root);
    assert.deepEqual(checked.errors, []);
    assert.deepEqual(checked.corrections, [
      { sourcePath: `stores/${STORE_ID}.json`, storeId: raw.id, field: "loss.orderLossRate", from: 5, to: 0.05 },
      { sourcePath: `snapshots/${SNAPSHOT_ID}.json`, storeId: raw.id, field: "loss.orderLossRate", from: 5, to: 0.05 },
    ]);
    assert.equal(checked.removedFields["costs.monthlyFixed.labor"], 2);
    assert.equal(checked.removedFields.scenarios, 2);
    assert.equal(readFileSync(file, "utf8"), before);
    const applied = applyMerchantTakeoutMigration(root, { atomicExchange: exchange, timestamp: "corrections" });
    assert.deepEqual(applied.corrections, checked.corrections);
    const saved = JSON.parse(readFileSync(path.join(applied.backupPath!, "migration-manifest.json"), "utf8"));
    assert.deepEqual(saved.corrections, checked.corrections);
    assert.deepEqual(checkMerchantTakeoutMigration(root).corrections, []);
  } finally { rmSync(path.dirname(root), { recursive: true, force: true }); }
});

test("legacy product costs validate original values and abort rather than guess recipe equivalence", () => {
  for (const field of ["ingredientCost", "packagingCost", "lossRate"]) {
    for (const value of [null, "0", "5", -1, NaN, Infinity]) {
      const raw = legacyStore(1);
      raw.products[0][field] = value;
      assert.throws(() => migrateStoreToV5(raw, "stores/v1.json"), new RegExp(`stores/v1.json.*products\\.0\\.${field}.*nonnegative finite number`));
    }
    for (const withRecipe of [false, true]) {
      const raw = legacyStore(1);
      raw.products[0][field] = 5;
      if (withRecipe) {
        raw.materials = [{ id: "m", name: "米", kind: "ingredient", unit: "克", unitCost: 5, lossRate: 0 }];
        raw.products[0].recipe = [{ materialId: "m", quantity: 1 }];
      }
      assert.throws(() => migrateStoreToV5(raw, "stores/v1.json"), new RegExp(`stores/v1.json.*products\\.0\\.${field}.*legacy product cost cannot be migrated losslessly`));
    }
  }
  const raw = legacyStore(1);
  Object.assign(raw.products[0], { ingredientCost: 0, packagingCost: 0, lossRate: 0 });
  assert.deepEqual(migrateStoreToV5(raw, "v1.json").store.products[0].recipe, []);
});

test("nonzero legacy product costs abort the entire store/snapshot batch without writes", () => {
  const root = tempRoot();
  try {
    const raw = legacyStore(1);
    raw.products[0].ingredientCost = 5;
    seed(root, raw);
    const before = readFileSync(path.join(root, "stores", `${STORE_ID}.json`), "utf8");
    const checked = checkMerchantTakeoutMigration(root);
    assert.equal(checked.errors.length, 2);
    assert.ok(checked.errors.every((error) => error.includes("legacy product cost cannot be migrated losslessly")));
    assert.throws(() => applyMerchantTakeoutMigration(root, { atomicExchange: () => assert.fail("must not exchange") }), /legacy product cost cannot be migrated losslessly/);
    assert.equal(readFileSync(path.join(root, "stores", `${STORE_ID}.json`), "utf8"), before);
  } finally { rmSync(path.dirname(root), { recursive: true, force: true }); }
});

test("migration rejects present corrupt numeric values instead of coercing or defaulting", () => {
  for (const bad of [null, "", "12", true, {}, []]) {
    for (const field of ["price", "packagingFee"]) {
      const raw: any = legacyStore();
      raw.products[0][field] = bad;
      assert.throws(() => migrateStoreToV5(raw, "bad.json"), `${field}=${JSON.stringify(bad)}`);
    }
    for (const field of ["count", "monthlySalary"]) {
      const raw: any = legacyStore();
      raw.staffing.base[0][field] = bad;
      assert.throws(() => migrateStoreToV5(raw, "bad.json"), `${field}=${JSON.stringify(bad)}`);
    }
    const raw: any = legacyStore();
    raw.platformRules.merchantDeliveryFee = bad;
    assert.throws(() => migrateStoreToV5(raw, "bad.json"), `merchantDeliveryFee=${JSON.stringify(bad)}`);
  }
});

test("partial v5 only fills known missing legacy fields and never repairs corrupt containers or drops unknowns", () => {
  for (const field of ["staffing", "materials", "products", "baskets", "loss", "gameProgress", "sceneProgress", "activities", "sweep"]) {
    const raw: any = currentStore();
    raw[field] = null;
    assert.throws(() => migrateStoreToV5(raw, "bad.json"), field);
  }
  const unknown: any = currentStore();
  unknown.products = [{ id: "p", name: "饭", price: 10, packagingFee: 1, recipe: [], optionGroups: [], surprise: 12 }];
  assert.throws(() => migrateStoreToV5(unknown, "bad.json"), /surprise|unknown|Unrecognized/);
  const rules: any = currentStore();
  rules.platformRules.platform = "invalid";
  assert.throws(() => migrateStoreToV5(rules, "bad.json"), /platform/);
});

test("migration rejects corrupt legacy distance ratios, pending route values and boolean types", () => {
  for (const bad of [null, "", "12", true]) {
    const raw: any = legacyStore();
    raw.locations = [{ id: "l", name: "", address: "", lng: 120, lat: 30, deliveryRadius: 3, poi: [], competitorList: [], competitors: "", selected: true,
      costs: { annualRent: 0, rentPaymentMonths: 1, deposit: 0, depositRefundable: true, transferFee: 0, propertyFee: 0, agencyFee: 0, renovation: 0, waterPrice: 0, waterUsage: 0, electricityPrice: 0, electricityUsage: 0, gasPrice: 0, gasUsage: 0, area: 0, floor: "", pickupConvenience: "", conditions: "" } }];
    raw.platformRules.deliveryDistanceMix = { within1Km: 20, within2Km: 30, within2_5Km: 20, beyond2_5Km: bad, beyond4Km: 0 };
    raw.deliveryDemand = { locationId: "l", radiusKm: 3, destinations: [], preferencesConfirmed: false };
    assert.throws(() => migrateStoreToV5(raw, "bad.json"));
    delete raw.platformRules.deliveryDistanceMix;
    raw.deliveryDemand.destinations = [{ id: "d", name: "", address: "", kind: "workers", lng: 120, lat: 30, enabled: true, sizeMode: "default", routeStatus: "pending", routeDistanceKm: bad }];
    if (bad !== null) assert.throws(() => migrateStoreToV5(raw, "bad.json"));
  }
  for (const bad of [null, "false", 0]) {
    const raw: any = legacyStore();
    raw.platformRules.confirmed = bad;
    assert.throws(() => migrateStoreToV5(raw, "bad.json"));
  }
});

test("all existing numeric leaves reject wrong source types in legacy and partial v5 stores", () => {
  const base: any = migrateStoreToV5(legacyStore(), "legacy.json").store;
  base.materials = [{ id: "m", name: "米", kind: "ingredient", unit: "克", unitCost: 1, lossRate: 0.1 }];
  base.products[0].recipe = [{ materialId: "m", quantity: 1 }];
  base.baskets = [{ id: "b", name: "篮", items: [{ productId: "p1", quantity: 1 }], orderShare: 100 }];
  const paths: string[][] = [];
  const collect = (value: any, keys: string[]) => {
    if (typeof value === "number" && keys[0] !== "schemaVersion") paths.push(keys);
    else if (value && typeof value === "object") for (const [key, child] of Object.entries(value)) collect(child, [...keys, key]);
  };
  collect(base, []);
  for (const version of [4, 5]) for (const keys of paths) for (const bad of [null, "", "12", true]) {
    const raw = structuredClone(base);
    if (version === 4) { delete raw.schemaVersion; raw.dataVersion = 4; }
    let target = raw;
    for (const key of keys.slice(0, -1)) target = target[key];
    target[keys.at(-1)!] = bad;
    if (bad === null) {
      const current = { ...raw, schemaVersion: 5 };
      delete current.dataVersion;
      if (merchantStoreV5Schema.safeParse(current).success) continue; // Explicit nullable domain fields remain nullable.
    }
    assert.throws(() => migrateStoreToV5(raw, "bad.json"), `${version}:${keys.join(".")}=${JSON.stringify(bad)}`);
  }
});

test("report-only invalidation runs a transaction and only the next apply is noop", () => {
  const root = tempRoot();
  try {
    seed(root, currentStore());
    const checked = checkMerchantTakeoutMigration(root);
    assert.equal(checked.changed, 0);
    assert.equal(checked.reportsInvalidated, 1);
    const applied = applyMerchantTakeoutMigration(root, { atomicExchange: exchange, timestamp: "reports" });
    assert.equal(applied.reportsInvalidated, 1);
    assert.ok(applied.backupPath);
    assert.deepEqual(readdirSync(path.join(root, "reports")), []);
    const repeated = applyMerchantTakeoutMigration(root, { atomicExchange: () => assert.fail("noop must not exchange") });
    assert.equal(repeated.changed, 0);
    assert.equal(repeated.reportsInvalidated, 0);
  } finally { rmSync(path.dirname(root), { recursive: true, force: true }); }
});

test("deterministically migrates representative v1-v4 stores to strict v5", () => {
  for (const version of [1, 2, 3, 4] as const) {
    const first = migrateStoreToV5(legacyStore(version), `stores/${STORE_ID}.json`);
    const second = migrateStoreToV5(legacyStore(version), `stores/${STORE_ID}.json`);
    assert.deepEqual(first, second);
    const migrated = merchantStoreV5Schema.parse(first.store);
    assert.equal(first.sourceVersion, version);
    assert.equal(migrated.schemaVersion, 5);
    assert.equal(migrated.staffing.base[0].id, "legacy-staff");
    assert.equal(migrated.staffing.base[0].salaryConfirmed, true);
    assert.match(migrated.staffing.base[1].id, /^[0-9a-f-]{36}$/);
    assert.equal(migrated.staffing.base[1].salaryConfirmed, false);
    assert.deepEqual(migrated.products[0].optionGroups, []);
    assert.equal("type" in migrated.products[0], false);
    assert.deepEqual(migrated.platformRules.deliveryPricing, { mode: "fixed", feePerOrder: 3 });
    assert.equal(migrated.platformRules.timeChargeBands[0].orderShare, 0.2);
    assert.equal("fieldEvidence" in migrated, false);
  }
});

test("moves matching distance mix into delivery demand and rejects orphaned or dangling data", () => {
  const old: any = legacyStore();
  old.platformRules.deliveryDistanceMix = { within1Km: 20, within2Km: 30, within2_5Km: 20, from2_5To4Km: 20, beyond4Km: 10, confirmed: true };
  old.locations = [{
    id: "loc", name: "店", address: "路", lng: 120, lat: 30, deliveryRadius: 3, poi: [], competitors: "", competitorList: [], selected: true,
    costs: { annualRent: 0, rentPaymentMonths: 1, deposit: 0, depositRefundable: true, transferFee: 0, propertyFee: 0, agencyFee: 0, renovation: 0, waterPrice: 0, waterUsage: 0, electricityPrice: 0, electricityUsage: 0, gasPrice: 0, gasUsage: 0, area: 0, floor: "", pickupConvenience: "", conditions: "" },
  }];
  old.baskets = [{ id: "b1", name: "篮", items: [], orderShare: 100 }];
  old.deliveryDemand = { locationId: "loc", radiusKm: 3, destinations: [], basketPreferences: { workers: { b1: 1 } }, preferencesConfirmed: false };
  const migrated = migrateStoreToV5(old, "store.json").store;
  assert.deepEqual(migrated.deliveryDemand?.distanceMix, { ...old.platformRules.deliveryDistanceMix, confirmed: false });

  const orphan: any = legacyStore();
  orphan.platformRules.deliveryDistanceMix = old.platformRules.deliveryDistanceMix;
  assert.throws(() => migrateStoreToV5(orphan, "store.json"), /distanceMix.*deliveryDemand/i);
  old.deliveryDemand.basketPreferences.workers.missing = 0.2;
  assert.throws(() => migrateStoreToV5(old, "store.json"), /偏好|basket/i);
});

test("normalizes current v4 pending route placeholders to fixed null fields", () => {
  const old: any = legacyStore();
  old.locations = [{
    id: "loc", name: "店", address: "路", lng: 120, lat: 30, deliveryRadius: 3, poi: [], competitors: "", competitorList: [], selected: true,
    costs: { annualRent: 0, rentPaymentMonths: 1, deposit: 0, depositRefundable: true, transferFee: 0, propertyFee: 0, agencyFee: 0, renovation: 0, waterPrice: 0, waterUsage: 0, electricityPrice: 0, electricityUsage: 0, gasPrice: 0, gasUsage: 0, area: 0, floor: "", pickupConvenience: "", conditions: "" },
  }];
  old.deliveryDemand = {
    locationId: "loc", radiusKm: 3, destinations: [{
      id: "d1", name: "手动点", kind: "residents", address: "", lng: 120, lat: 30, enabled: true,
      sizeMode: "default", routeStatus: "pending", routeDistanceSource: "base-fallback",
    }], preferencesConfirmed: false,
  };
  const destination = migrateStoreToV5(old, "store.json").store.deliveryDemand!.destinations[0];
  assert.equal(destination.routeStatus, "pending");
  assert.equal(destination.routeDistanceSource, null);
  assert.equal(destination.routeDistanceKm, null);
});

test("converts applied annual forecast and rejects a lossful draft", () => {
  const old: any = legacyStore();
  const months = Array.from({ length: 12 }, (_, index) => ({
    monthIndex: index + 1,
    calendarMonth: `2027-${String(index + 1).padStart(2, "0")}`,
    conservative: 1, baseline: 2, optimistic: 3, promotionBudget: 0, promotionOrders: 0,
    rampFactor: 1, audienceFactor: 1, categoryFactor: 1, seasonTags: [], reasons: [],
  }));
  old.annualForecast = {
    id: "forecast", createdAt: 1, sourceUpdatedAt: 200, appliedAt: 201,
    config: { openMonth: "2027-01", audience: old.profile.audience, businessHours: [] },
    months, confidence: "high", basis: [], sources: [], assumptions: [], missing: [],
  };
  const forecast = migrateStoreToV5(old, "store.json").store.annualForecast!;
  assert.equal("sourceUpdatedAt" in forecast, false);
  assert.equal(forecast.score, null);
  assert.equal(forecast.suggestions, null);
  delete old.annualForecast.appliedAt;
  assert.throws(() => migrateStoreToV5(old, "store.json"), /annualForecast.*applied/i);
});

test("removes legacy super foodie cards whose subsidy model cannot be converted", () => {
  const old: any = legacyStore(2);
  old.activities = {
    list: [
      { id: "legacy", type: "superFoodieCard", base: 3, boost: 2 },
      { id: "discount", type: "discount", rate: 0.9, merchantShare: 1 },
    ],
    stackOrder: ["legacy", "discount"],
  };
  const migrated = migrateStoreToV5(old, "store.json");
  assert.deepEqual(migrated.store.activities, {
    list: [{ id: "discount", type: "discount", rate: 0.9, merchantShare: 1 }],
    stackOrder: ["discount"],
  });
  assert.ok(migrated.removedFields.includes("activities.list.0"));
});

test("check is read-only and v5 reports changed zero", () => {
  const root = tempRoot();
  seed(root, currentStore());
  const before = readFileSync(path.join(root, "stores", `${STORE_ID}.json`));
  const manifest = checkMerchantTakeoutMigration(root);
  assert.equal(manifest.total, 2);
  assert.equal(manifest.changed, 0);
  assert.deepEqual(readFileSync(path.join(root, "stores", `${STORE_ID}.json`)), before);
  assert.equal(readFileSync(path.join(root, "reports", `${STORE_ID}.json`), "utf8"), "old-report");
});

test("schemaVersion 5 is current only when strict and partial v5 is canonically migrated", () => {
  const partial: any = currentStore();
  partial.dataVersion = 4;
  partial.products = [{ id: "p1", type: "single", name: "饭", price: 10, packagingFee: 1, recipe: [] }];
  const result = migrateStoreToV5(partial, "partial.json");
  assert.equal(result.sourceVersion, 4);
  assert.equal("dataVersion" in result.store, false);
  assert.equal("type" in result.store.products[0], false);
  assert.deepEqual(result.store.products[0].optionGroups, []);
});

test("duplicate distance mixes must be deeply equal", () => {
  const value: any = legacyStore();
  value.locations = [{ id: "loc", name: "店", address: "路", lng: 120, lat: 30, deliveryRadius: 3, poi: [], competitors: "", competitorList: [], selected: true, costs: { annualRent: 0, rentPaymentMonths: 1, deposit: 0, depositRefundable: true, transferFee: 0, propertyFee: 0, agencyFee: 0, renovation: 0, waterPrice: 0, waterUsage: 0, electricityPrice: 0, electricityUsage: 0, gasPrice: 0, gasUsage: 0, area: 0, floor: "", pickupConvenience: "", conditions: "" } }];
  value.deliveryDemand = { locationId: "loc", radiusKm: 3, destinations: [], basketPreferences: null, preferencesConfirmed: false, analyzedAt: null, distanceMix: { ...DEFAULT_MIX } };
  value.platformRules.deliveryDistanceMix = { ...DEFAULT_MIX };
  assert.doesNotThrow(() => migrateStoreToV5(value, "same.json"));
  value.platformRules.deliveryDistanceMix.within1Km = 99;
  assert.throws(() => migrateStoreToV5(value, "different.json"), /distanceMix.*conflict/i);
});

const DEFAULT_MIX = { within1Km: 20, within2Km: 30, within2_5Km: 20, from2_5To4Km: 20, beyond4Km: 10, confirmed: false };

function routeStore() {
  const raw = legacyStore();
  raw.locations = [{ id: "loc", name: "店", address: "路", lng: 120, lat: 30, deliveryRadius: 3, poi: [], competitors: "", competitorList: [], selected: true,
    costs: { annualRent: 0, rentPaymentMonths: 1, deposit: 0, depositRefundable: true, transferFee: 0, propertyFee: 0, agencyFee: 0, renovation: 0, waterPrice: 0, waterUsage: 0, electricityPrice: 0, electricityUsage: 0, gasPrice: 0, gasUsage: 0, area: 0, floor: "", pickupConvenience: "", conditions: "" } }];
  raw.baskets = [{ id: "b1", name: "篮", items: [], orderShare: 100 }];
  raw.deliveryDemand = { locationId: "loc", radiusKm: 3, destinations: [{ id: "d1", amapId: "poi", name: "目的地", kind: "residents", address: "路", lng: 120, lat: 30, enabled: true,
    sizeMode: "exact", exactSize: 123, sizeClass: null, childPois: [{ name: "子点", lng: 120, lat: 30 }],
    routeStatus: "ready", routeDistanceKm: 2, routeDurationMin: 8, routeFetchedAt: 100, routeErrorKind: null, routeError: null,
    routePath: [{ lng: 120, lat: 30 }, { lng: 120.01, lat: 30.01 }], routeDistanceSource: "riding" }],
    basketPreferences: Object.fromEntries(["students", "workers", "residents", "shoppers", "other"].map((kind) => [kind, { b1: 1 }])), preferencesConfirmed: true, analyzedAt: 99, distanceMix: { ...DEFAULT_MIX, confirmed: true } };
  return raw;
}

const ROUTE_RESULTS = ["routeDistanceKm", "routeDurationMin", "routeFetchedAt", "routeErrorKind", "routeError", "routePath", "routeDistanceSource"];

test("incomplete legacy ready and failed routes become pending with every changed field audited", () => {
  for (const missing of ["routePath", "routeDistanceSource", "routeError", "routeErrorKind", "routeFetchedAt"]) {
    const raw = routeStore();
    const destination = raw.deliveryDemand.destinations[0];
    if (missing.startsWith("routeError")) Object.assign(destination, { routeStatus: "failed", routeDurationMin: null, routePath: null, routeDistanceSource: "straight-estimate", routeErrorKind: "timeout", routeError: "超时" });
    delete destination[missing];
    destination.idx = 0;
    const before = structuredClone(raw);
    const result = migrateStoreToV5(raw, "routes.json");
    const output = result.store.deliveryDemand!.destinations[0];
    const expected = { ...destination, routeStatus: "pending", ...Object.fromEntries(ROUTE_RESULTS.map((field) => [field, null])) };
    delete expected.idx;
    assert.deepEqual(output, expected);
    assert.deepEqual(result.store.deliveryDemand?.destinations, [expected]);
    assert.equal(result.store.deliveryDemand?.distanceMix.confirmed, false);
    const changed = [...new Set([...Object.keys(destination), ...Object.keys(expected)])].filter((field) => !Object.hasOwn(destination, field) || !Object.hasOwn(expected, field) || JSON.stringify(destination[field]) !== JSON.stringify(expected[field]));
    assert.deepEqual(result.corrections.filter(c => c.field.startsWith("deliveryDemand.destinations.")), changed.map((field) => ({ sourcePath: "routes.json", storeId: raw.id, field: `deliveryDemand.destinations.0.${field}`, old: destination[field] ?? null, new: expected[field] ?? null })));
    assert.ok(result.removedFields.includes("deliveryDemand.destinations.0.idx"));
    assert.deepEqual(raw, before);
    assert.deepEqual(migrateStoreToV5(result.store, "routes.json").corrections, []);
  }
});

test("route idx is removed only for nonnegative integers and never silently discards corrupt values", () => {
  for (const idx of [-1, 0.5, "0", null, false, {}, [], NaN, Infinity]) {
    const raw = routeStore();
    raw.deliveryDemand.destinations[0].idx = idx;
    assert.throws(() => migrateStoreToV5(raw, "routes.json"), /idx.*nonnegative integer/);
  }
  const raw = routeStore();
  raw.deliveryDemand.destinations[0].idx = 4;
  const result = migrateStoreToV5(raw, "routes.json");
  assert.deepEqual(result.corrections.filter(c => c.field.startsWith("deliveryDemand.destinations.")), [{ sourcePath: "routes.json", storeId: raw.id, field: "deliveryDemand.destinations.0.idx", old: 4, new: null }]);
  assert.equal(result.store.loss.orderLossRate, raw.loss.orderLossRate);
  const current = result.store;
  assert.deepEqual(migrateStoreToV5(current, "routes.json"), { store: current, sourceVersion: 5, removedFields: [], corrections: [] });
});

test("route corrections survive manifest serialization and full original backup for stores and snapshots", () => {
  const root = tempRoot();
  try {
    const raw = routeStore();
    raw.deliveryDemand.destinations[0].idx = 1;
    raw.deliveryDemand.destinations[0].routePath = null;
    seed(root, raw);
    const original = storeBytes(root);
    const checked = checkMerchantTakeoutMigration(root);
    assert.deepEqual(checked.errors, []);
    assert.ok(checked.corrections.length > 2);
    assert.equal(storeBytes(root), original);
    const applied = applyMerchantTakeoutMigration(root, { atomicExchange: exchange, timestamp: "routes" });
    assert.equal(storeBytes(applied.backupPath!), original);
    assert.deepEqual(JSON.parse(readFileSync(path.join(applied.backupPath!, "snapshots", `${SNAPSHOT_ID}.json`), "utf8")).input, JSON.parse(original));
    const saved = JSON.parse(readFileSync(path.join(applied.backupPath!, "migration-manifest.json"), "utf8"));
    assert.deepEqual(saved.corrections, JSON.parse(JSON.stringify(checked.corrections)));
    assert.ok(saved.corrections.some((entry: any) => entry.field.endsWith("routeStatus") && entry.old === "ready" && entry.new === "pending"));
    assert.deepEqual(checkMerchantTakeoutMigration(root).corrections, []);
  } finally { rmSync(path.dirname(root), { recursive: true, force: true }); }
});

test("complete legal v5 ready and failed routes remain unchanged even in a legacy store", () => {
  for (const status of ["ready", "failed"]) {
    const raw = routeStore();
    if (status === "failed") Object.assign(raw.deliveryDemand.destinations[0], { routeStatus: "failed", routeDurationMin: null, routePath: null, routeDistanceSource: "base-fallback", routeErrorKind: "timeout", routeError: "超时" });
    const result = migrateStoreToV5(raw, "routes.json");
    assert.deepEqual(result.store.deliveryDemand?.destinations, raw.deliveryDemand.destinations);
    assert.equal(result.store.deliveryDemand?.distanceMix.confirmed, false);
    assert.ok(result.corrections.some(c => c.field === "deliveryDemand.modelVersion"));
    assert.deepEqual(migrateStoreToV5(result.store, "routes.json").store, result.store);
  }
});

test("changed compares canonical JSON bytes rather than version", () => {
  const root = tempRoot();
  writeFileSync(path.join(root, "stores", `${STORE_ID}.json`), JSON.stringify(currentStore()));
  const result = checkMerchantTakeoutMigration(root);
  assert.equal(result.changed, 1);
});

test("reports are recursively counted and advisor files are strictly validated", () => {
  const root = tempRoot();
  seed(root);
  mkdirSync(path.join(root, "reports", "nested"));
  writeFileSync(path.join(root, "reports", "nested", "asset.bin"), "x");
  writeFileSync(path.join(root, "advisor", `${STORE_ID}.json`), "{}");
  const checked = checkMerchantTakeoutMigration(root);
  assert.ok(checked.errors.some((error) => error.includes("advisor")));
  assert.throws(() => applyMerchantTakeoutMigration(root, { timestamp: "advisor", atomicExchange: exchange }), /advisor/i);
});

test("advisor validation includes nested regular files", () => {
  const root = tempRoot();
  seed(root);
  mkdirSync(path.join(root, "advisor", "nested"));
  writeFileSync(path.join(root, "advisor", "nested", "bad.json"), "{}");
  assert.ok(checkMerchantTakeoutMigration(root).errors.some((error) => error.includes("nested/bad.json")));
});

test("all filesystem entry points reject symlinks without touching external bytes", () => {
  const parent = mkdtempSync(path.join(tmpdir(), "merchant-links-"));
  const outside = path.join(parent, "outside.json");
  writeFileSync(outside, "outside");
  const root = tempRoot();
  symlinkSync(outside, path.join(root, "stores", "linked.json"));
  assert.throws(() => checkMerchantTakeoutMigration(root), /symlink|regular/i);
  assert.equal(readFileSync(outside, "utf8"), "outside");

  const target = tempRoot();
  const linkedRoot = `${target}-link`;
  symlinkSync(target, linkedRoot);
  assert.throws(() => checkMerchantTakeoutMigration(linkedRoot), /symlink|directory/i);
});

test("stores, snapshots, reports, and advisor directory symlinks are rejected", () => {
  for (const directory of ["stores", "snapshots", "reports", "advisor"]) {
    const root = tempRoot();
    const real = path.join(path.dirname(root), `${directory}-real`);
    mkdirSync(real);
    renameSync(path.join(root, directory), `${path.join(root, directory)}-removed`);
    symlinkSync(real, path.join(root, directory));
    assert.throws(() => checkMerchantTakeoutMigration(root), /symlink/i, directory);
  }
});

test("apply detects source writes during copying and always releases its lock", () => {
  const root = tempRoot();
  seed(root);
  assert.throws(() => applyMerchantTakeoutMigration(root, {
    timestamp: "race", atomicExchange: exchange,
    afterCopy: () => writeFileSync(path.join(root, "stores", "new.json"), "{}"),
  }), /changed during copy/i);
  assert.equal(readdirSync(path.dirname(root)).includes(".merchant-takeout-migrate.lock"), false);
});

test("apply rejects a copied tree that differs from the starting source manifest", () => {
  const root = tempRoot();
  seed(root);
  assert.throws(() => applyMerchantTakeoutMigration(root, {
    timestamp: "mixed-copy", atomicExchange: exchange,
    afterCopy: (_root, staging) => writeFileSync(path.join(staging, "mixed-byte"), "x"),
  }), /copy.*source|source.*copy/i);
  assert.equal(existsSync(path.join(root, "mixed-byte")), false);
});

test("apply rechecks the source immediately before exchange", () => {
  const root = tempRoot();
  seed(root);
  assert.throws(() => applyMerchantTakeoutMigration(root, {
    timestamp: "late-write", atomicExchange: exchange,
    beforeStagingValidation: () => writeFileSync(path.join(root, "late-write"), "x"),
  }), /changed before exchange/i);
  assert.equal(readFileSync(path.join(root, "stores", `${STORE_ID}.json`), "utf8").includes("dataVersion"), true);
});

test("exclusive parent lock rejects a second apply", () => {
  const root = tempRoot();
  seed(root);
  writeFileSync(path.join(path.dirname(root), ".merchant-takeout-migrate.lock"), "busy");
  assert.throws(() => applyMerchantTakeoutMigration(root, { atomicExchange: exchange }), /already running|lock/i);
});

test("failure after copy leaves production hash unchanged", () => {
  const root = tempRoot();
  seed(root);
  const before = readFileSync(path.join(root, "stores", `${STORE_ID}.json`));
  assert.throws(() => applyMerchantTakeoutMigration(root, {
    timestamp: "staging-fail", atomicExchange: exchange, beforeStagingValidation: (staging) => writeFileSync(path.join(staging, "snapshots", "bad.json"), "{"),
  }), /bad\.json|JSON/);
  assert.deepEqual(readFileSync(path.join(root, "stores", `${STORE_ID}.json`)), before);
});

test("apply migrates stores and snapshot inputs, invalidates reports, preserves advisor, and backs up atomically", () => {
  const root = tempRoot();
  seed(root);
  const advisor = readFileSync(path.join(root, "advisor", `${STORE_ID}.json`));
  const manifest = applyMerchantTakeoutMigration(root, { timestamp: "20261209T120000", atomicExchange: exchange });
  assert.equal(manifest.changed, 2);
  assert.equal(manifest.reportsInvalidated, 1);
  assert.ok(manifest.backupPath?.endsWith("merchant-v5-" + path.basename(root).split("merchant-v5-").pop() + ".pre-v5-20261209T120000") || manifest.backupPath?.endsWith(`${path.basename(root)}.pre-v5-20261209T120000`));
  assert.equal(readdirSync(path.join(root, "reports")).length, 0);
  assert.deepEqual(readFileSync(path.join(root, "advisor", `${STORE_ID}.json`)), advisor);
  merchantStoreV5Schema.parse(JSON.parse(readFileSync(path.join(root, "stores", `${STORE_ID}.json`), "utf8")));
  merchantStoreV5Schema.parse(JSON.parse(readFileSync(path.join(root, "snapshots", `${SNAPSHOT_ID}.json`), "utf8")).input);
  assert.equal(readFileSync(path.join(manifest.backupPath!, "migration-manifest.json"), "utf8").includes("reportsInvalidated"), true);

  const entries = readdirSync(path.dirname(root));
  const beforeSecond = entries.length;
  const second = applyMerchantTakeoutMigration(root, { timestamp: "20261209T120001", atomicExchange: exchange });
  assert.equal(second.changed, 0);
  assert.equal(second.backupPath, null);
  assert.equal(readdirSync(path.dirname(root)).length, beforeSecond);
});

test("apply counts every nested report entry before invalidating reports", () => {
  const root = tempRoot();
  seed(root);
  mkdirSync(path.join(root, "reports", "nested"));
  writeFileSync(path.join(root, "reports", "nested", "asset.bin"), "x");
  const manifest = applyMerchantTakeoutMigration(root, { timestamp: "reports", atomicExchange: exchange });
  assert.equal(manifest.reportsInvalidated, 2);
  assert.deepEqual(readdirSync(path.join(root, "reports")), []);
});

test("backup rename failure after exchange leaves v5 production and recoverable staging manifest", () => {
  const root = tempRoot();
  seed(root);
  assert.throws(() => applyMerchantTakeoutMigration(root, {
    timestamp: "rename-fail",
    atomicExchange: exchange,
    rename: () => { throw new Error("injected rename failure"); },
  }), /injected rename failure/);
  merchantStoreV5Schema.parse(JSON.parse(readFileSync(path.join(root, "stores", `${STORE_ID}.json`), "utf8")));
  const staging = `${root}.staging-rename-fail`;
  assert.equal(JSON.parse(readFileSync(path.join(staging, "migration-manifest.json"), "utf8")).rootName, path.basename(root));
  assert.equal(readFileSync(path.join(staging, "stores", `${STORE_ID}.json`), "utf8").includes("dataVersion"), true);
});

test("one bad file leaves every production byte unchanged and removes staging", () => {
  const root = tempRoot();
  seed(root);
  writeFileSync(path.join(root, "snapshots", "bad.json"), "{");
  const before = new Map(readdirSync(path.join(root, "stores")).map((name) => [name, readFileSync(path.join(root, "stores", name))]));
  assert.throws(() => applyMerchantTakeoutMigration(root, { timestamp: "bad-run", atomicExchange: exchange }), /bad\.json|JSON/);
  for (const [name, bytes] of before) assert.deepEqual(readFileSync(path.join(root, "stores", name)), bytes);
  assert.equal(readdirSync(path.dirname(root)).some((name) => name.includes("staging-bad-run")), false);
  assert.equal(readdirSync(path.dirname(root)).some((name) => name.includes("pre-v5-bad-run")), false);
});

test("rollback validates paths, moves current aside, and atomically restores backup", () => {
  const root = tempRoot();
  seed(root);
  const applied = applyMerchantTakeoutMigration(root, { timestamp: "apply", atomicExchange: exchange });
  writeFileSync(path.join(root, "marker"), "current");
  const result = rollbackMerchantTakeoutMigration(root, applied.backupPath!, { timestamp: "rollback", atomicExchange: exchange });
  assert.equal(result.restoredPath, root);
  assert.ok(result.failedPath.endsWith(`${path.basename(root)}.failed-rollback`));
  assert.equal(readFileSync(path.join(result.failedPath, "marker"), "utf8"), "current");
  assert.equal(readFileSync(path.join(root, "stores", `${STORE_ID}.json`), "utf8").includes("dataVersion"), true);
  assert.throws(() => rollbackMerchantTakeoutMigration(root, path.join(path.dirname(root), "missing")), /backup/i);
});

test("rollback rejects arbitrary, missing-manifest, and tampered backups", () => {
  const root = tempRoot();
  seed(root);
  const arbitrary = path.join(path.dirname(root), "arbitrary");
  mkdirSync(arbitrary);
  assert.throws(() => rollbackMerchantTakeoutMigration(root, arbitrary, { atomicExchange: exchange }), /backup name/i);

  const named = `${root}.pre-v5-missing`;
  mkdirSync(named);
  assert.throws(() => rollbackMerchantTakeoutMigration(root, named, { atomicExchange: exchange }), /manifest|regular/i);

  const applied = applyMerchantTakeoutMigration(root, { timestamp: "tamper", atomicExchange: exchange });
  writeFileSync(path.join(applied.backupPath!, "tampered"), "x");
  assert.throws(() => rollbackMerchantTakeoutMigration(root, applied.backupPath!, { atomicExchange: exchange }), /manifest.*match/i);
});

test("rollback requires a non-empty pre-v5 suffix", () => {
  const root = tempRoot();
  seed(root);
  const applied = applyMerchantTakeoutMigration(root, { timestamp: "valid", atomicExchange: exchange });
  const emptySuffix = `${root}.pre-v5-`;
  renameSync(applied.backupPath!, emptySuffix);
  assert.throws(() => rollbackMerchantTakeoutMigration(root, emptySuffix, { atomicExchange: exchange }), /backup name/i);
});

test("rollback uses the same exclusive parent lock as apply", () => {
  const root = tempRoot();
  seed(root);
  const applied = applyMerchantTakeoutMigration(root, { timestamp: "locked", atomicExchange: exchange });
  const lock = path.join(path.dirname(root), ".merchant-takeout-migrate.lock");
  writeFileSync(lock, "busy");
  assert.throws(() => rollbackMerchantTakeoutMigration(root, applied.backupPath!, { atomicExchange: exchange }), /already running|lock/i);
  merchantStoreV5Schema.parse(JSON.parse(readFileSync(path.join(root, "stores", `${STORE_ID}.json`), "utf8")));
});

test("rollback rename failure after exchange never removes production root", () => {
  const root = tempRoot();
  seed(root);
  const applied = applyMerchantTakeoutMigration(root, { timestamp: "rollback-source", atomicExchange: exchange });
  assert.throws(() => rollbackMerchantTakeoutMigration(root, applied.backupPath!, {
    timestamp: "rollback-fail",
    atomicExchange: exchange,
    rename: () => { throw new Error("injected rollback rename failure"); },
  }), /injected rollback rename failure/);
  assert.equal(readFileSync(path.join(root, "stores", `${STORE_ID}.json`), "utf8").includes("dataVersion"), true);
  merchantStoreV5Schema.parse(JSON.parse(readFileSync(path.join(applied.backupPath!, "stores", `${STORE_ID}.json`), "utf8")));
});

test("migrates the 42-record partial-v5 fixture shape without loss", () => {
  for (let index = 0; index < 42; index += 1) {
    const partial: any = currentStore();
    partial.dataVersion = 4;
    partial.products = [{ id: `p${index}`, name: `商品${index}`, type: "single", price: 10 + index, packagingFee: 1, recipe: [] }];
    const migrated = migrateStoreToV5(partial, `fixture-${index}.json`).store;
    assert.equal(migrated.products[0].name, `商品${index}`);
    assert.equal(migrated.products[0].price, 10 + index);
    assert.deepEqual(migrated.products[0].optionGroups, []);
    merchantStoreV5Schema.parse(migrated);
  }
});

test("CLI supports read-only check and requires explicit stop confirmation", () => {
  const root = tempRoot();
  seed(root);
  const script = fileURLToPath(new URL("../scripts/migrate-merchant-takeout.ts", import.meta.url));
  const run = (...args: string[]) => spawnSync(process.execPath, ["--import", "tsx", script, ...args], { encoding: "utf8" });

  const checked = run("--check", root);
  assert.equal(checked.status, 0, checked.stderr);
  assert.equal(JSON.parse(checked.stdout).changed, 2);

  const refused = run("--apply", "--dir", root);
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /stopped-confirm/);

  if (process.platform !== "linux") {
    const unsupported = run("--apply", "--dir", root, "--stopped-confirm");
    assert.notEqual(unsupported.status, 0);
    assert.match(unsupported.stderr, /renameat2|atomic exchange/i);
  }
});

test("CLI rollback requires stop confirmation before calling rollback", () => {
  const root = tempRoot();
  const backup = `${root}.pre-v5-cli`;
  const lock = path.join(path.dirname(root), ".merchant-takeout-migrate.lock");
  writeFileSync(lock, `${process.pid}\n`);
  const script = fileURLToPath(new URL("../scripts/migrate-merchant-takeout.ts", import.meta.url));
  const run = (...args: string[]) => spawnSync(process.execPath, ["--import", "tsx", script, "--rollback", backup, "--dir", root, ...args], { encoding: "utf8" });

  const refused = run();
  assert.equal(refused.status, 1);
  assert.equal(refused.stderr.trim(), "--rollback requires explicit --stopped-confirm");
  assert.equal(refused.stdout, "");
  assert.equal(readFileSync(lock, "utf8"), `${process.pid}\n`);

  const confirmed = run("--stopped-confirm");
  assert.equal(confirmed.status, 1);
  assert.match(confirmed.stderr, /already running|lock/i);
  assert.doesNotMatch(confirmed.stderr, /stopped-confirm/);
});

test("CLI apply confirmation is not parsed as the default directory", () => {
  const script = fileURLToPath(new URL("../scripts/migrate-merchant-takeout.ts", import.meta.url));
  const cwd = mkdtempSync(path.join(tmpdir(), "merchant-cli-cwd-"));
  const result = spawnSync(process.execPath, ["--import", import.meta.resolve("tsx"), script, "--apply", "--stopped-confirm"], {
    encoding: "utf8",
    cwd,
  });
  assert.match(result.stderr, new RegExp(`${cwd}/data`));
});

const journalPath = (root: string) => `${root}.migration-journal.json`;
const storeBytes = (root: string) => readFileSync(path.join(root, "stores", `${STORE_ID}.json`), "utf8");

test("exchange completed then threw preserves source and apply recovers before changed-zero", () => {
  const root = tempRoot();
  seed(root);
  const original = storeBytes(root);
  assert.throws(() => applyMerchantTakeoutMigration(root, {
    timestamp: "ambiguous", atomicExchange: (left, right) => {
      if (left === root) {
        const prepared = JSON.parse(readFileSync(journalPath(root), "utf8"));
        assert.equal(prepared.phase, "exchanging");
        assert.equal(prepared.manifest.sourceHash, prepared.sourceHash);
        assert.equal(storeBytes(root), original);
      }
      exchange(left, right);
      if (left === root) throw new Error("exchange completed then threw");
    },
  }), /exchange completed.*recover/i);
  assert.equal(storeBytes(`${root}.staging-ambiguous`), original);
  const journal = JSON.parse(readFileSync(journalPath(root), "utf8"));
  assert.equal(journal.root, root);
  assert.equal(journal.staging, `${root}.staging-ambiguous`);
  assert.equal(journal.backup, `${root}.pre-v5-ambiguous`);
  assert.match(journal.sourceHash, /^[a-f0-9]{64}$/);
  assert.match(journal.targetHash, /^[a-f0-9]{64}$/);
  assert.ok(journal.phase);
  const recovered = applyMerchantTakeoutMigration(root, { atomicExchange: () => assert.fail("must not exchange again") });
  assert.equal(recovered.backupPath, journal.backup);
  assert.equal(storeBytes(journal.backup), original);
  assert.equal(existsSync(journalPath(root)), false);
  assert.equal(applyMerchantTakeoutMigration(root).changed, 0);
});

test("manifest write failure keeps independent journal and both trees for recovery", () => {
  const root = tempRoot();
  seed(root);
  const original = storeBytes(root);
  assert.throws(() => applyMerchantTakeoutMigration(root, {
    timestamp: "manifest", atomicExchange: (left, right) => {
      exchange(left, right);
      if (left === root) mkdirSync(path.join(right, "migration-manifest.json"));
    },
  }), /recover/i);
  assert.equal(storeBytes(`${root}.staging-manifest`), original);
  assert.equal(JSON.parse(readFileSync(journalPath(root), "utf8")).manifest.changed, 2);
  rmSync(path.join(`${root}.staging-manifest`, "migration-manifest.json"), { recursive: true });
  const result = applyMerchantTakeoutMigration(root, { atomicExchange: () => assert.fail("already committed") });
  assert.equal(storeBytes(result.backupPath!), original);
  assert.equal(JSON.parse(readFileSync(path.join(result.backupPath!, "migration-manifest.json"), "utf8")).changed, 2);
});

test("recovery recognizes backup rename completed before throwing", () => {
  const root = tempRoot();
  seed(root);
  assert.throws(() => applyMerchantTakeoutMigration(root, {
    timestamp: "renamed", atomicExchange: exchange,
    rename: (from, to) => { renameSync(from, to); throw new Error("rename completed"); },
  }), /finished.*recover/i);
  const recovered = applyMerchantTakeoutMigration(root, { atomicExchange: () => assert.fail("already finished") });
  assert.equal(recovered.backupPath, `${root}.pre-v5-renamed`);
  assert.equal(existsSync(journalPath(root)), false);
});

test("uncommitted exchange can be retried while unknown hash states retain all files", () => {
  for (const corrupt of [false, true]) {
    const root = tempRoot();
    seed(root);
    assert.throws(() => applyMerchantTakeoutMigration(root, {
      timestamp: "uncommitted", atomicExchange: (left, right) => {
        if (left === root) {
          if (corrupt) writeFileSync(path.join(right, "unknown"), "preserve");
          throw new Error("exchange refused");
        }
        exchange(left, right);
      },
    }), /recover/i);
    assert.equal(existsSync(`${root}.staging-uncommitted`), true);
    if (corrupt) {
      assert.throws(() => applyMerchantTakeoutMigration(root, { atomicExchange: exchange }), /unknown|uncertain/i);
      assert.equal(readFileSync(path.join(`${root}.staging-uncommitted`, "unknown"), "utf8"), "preserve");
      assert.equal(existsSync(journalPath(root)), true);
    } else {
      assert.ok(applyMerchantTakeoutMigration(root, { atomicExchange: exchange }).backupPath);
    }
  }
});

test("dead pid lock is reclaimed, live pid and malformed locks are retained", () => {
  const child = spawnSync(process.execPath, ["-e", ""], { encoding: "utf8" });
  assert.equal(child.status, 0);
  for (const pid of [String(child.pid), String(process.pid), "invalid"]) {
    const root = tempRoot();
    seed(root);
    const lock = path.join(path.dirname(root), ".merchant-takeout-migrate.lock");
    writeFileSync(lock, `${pid}\n`);
    if (pid === String(child.pid)) {
      assert.ok(applyMerchantTakeoutMigration(root, { atomicExchange: exchange }).backupPath);
      assert.equal(existsSync(lock), false);
    } else {
      assert.throws(() => applyMerchantTakeoutMigration(root, { atomicExchange: exchange }), /lock|running/i);
      assert.equal(readFileSync(lock, "utf8"), `${pid}\n`);
    }
  }
});

test("rollback completed exchange then threw retains both trees and recover finishes once", () => {
  const root = tempRoot();
  seed(root);
  const applied = applyMerchantTakeoutMigration(root, { timestamp: "before", atomicExchange: exchange });
  const current = storeBytes(root);
  assert.throws(() => rollbackMerchantTakeoutMigration(root, applied.backupPath!, {
    timestamp: "after", atomicExchange: (left, right) => {
      exchange(left, right);
      if (left === root) throw new Error("rollback exchanged then threw");
    },
  }), /recover/i);
  assert.equal(storeBytes(applied.backupPath!), current);
  assert.ok(storeBytes(root).includes("dataVersion"));
  const script = fileURLToPath(new URL("../scripts/migrate-merchant-takeout.ts", import.meta.url));
  const run = () => spawnSync(process.execPath, ["--import", "tsx", script, "--recover", "--dir", root, "--stopped-confirm"], { encoding: "utf8" });
  const first = run();
  assert.equal(first.status, 0, first.stderr);
  assert.equal(storeBytes(`${root}.failed-after`), current);
  assert.equal(run().status, 0);
});

test("removed fields reflect actual paths and retain material lossRate and activity type", () => {
  const raw = legacyStore();
  raw.materials = [{ id: "m1", name: "米", kind: "ingredient", unit: "kg", unitCost: 2, lossRate: 0.1 }];
  raw.products[0].lossRate = 0;
  raw.activities = { list: [{ id: "discount", type: "discount", rate: 0.9, merchantShare: 1 }], stackOrder: ["discount"] };
  const result = migrateStoreToV5(raw, "paths.json");
  assert.equal(result.store.materials[0].lossRate, 0.1);
  assert.ok(result.removedFields.includes("products.0.lossRate"));
  assert.ok(result.removedFields.includes("products.0.type"));
  assert.equal(result.removedFields.includes("materials.0.lossRate"), false);
  assert.equal(result.removedFields.includes("activities.list.0.type"), false);
});

test("pre-existing staging is never deleted by a failed apply", () => {
  const root = tempRoot();
  seed(root);
  const staging = `${root}.staging-existing`;
  mkdirSync(staging);
  writeFileSync(path.join(staging, "only-copy"), "preserve");
  assert.throws(() => applyMerchantTakeoutMigration(root, { timestamp: "existing", atomicExchange: exchange }), /already exists/);
  assert.equal(readFileSync(path.join(staging, "only-copy"), "utf8"), "preserve");
});
