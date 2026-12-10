import { createHash } from "node:crypto";
import { closeSync, constants, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { isDeepStrictEqual } from "node:util";
import path from "node:path";
import { advisorConversationSchema, demandDestinationSchema, merchantStoreV5Schema, storeSnapshotSchema, type V5MerchantStore } from "./schema";

type Json = Record<string, any>;

type MigrationCorrection = {
  sourcePath: string;
  storeId: string;
} & ({ field: "loss.orderLossRate"; from: number; to: number }
  | { field: `deliveryDemand.destinations.${number}.${string}` | "deliveryDemand.modelVersion" | "deliveryDemand.analyzedAt" | "deliveryDemand.distanceMix.confirmed"; old: unknown; new: unknown });

export interface MigrationManifest {
  total: number;
  changed: number;
  sourceVersions: Record<string, number>;
  removedFields: Record<string, number>;
  corrections: MigrationCorrection[];
  reportsInvalidated: number;
  errors: string[];
  backupPath: string | null;
  rootName?: string;
  sourceHash?: string;
  targetSchemaVersion?: 5;
}

export type AtomicExchange = (left: string, right: string) => void;

export interface MigrationOptions {
  scope?: "v5" | "demand-v2";
  timestamp?: string;
  atomicExchange?: AtomicExchange;
  afterCopy?: (root: string, staging: string) => void;
  beforeStagingValidation?: (staging: string) => void;
  rename?: typeof renameSync;
}

export interface MigratedStore {
  store: V5MerchantStore;
  sourceVersion: number;
  removedFields: string[];
  corrections: MigrationCorrection[];
}

/** Demand-only projection: never run the historical route/field normalization. */
export function migrateDemandToV2(input: unknown, sourcePath: string): MigratedStore {
  const current = merchantStoreV5Schema.safeParse(input);
  if (current.success) return { store: current.data, sourceVersion: 5, removedFields: [], corrections: [] };
  const raw = structuredClone(input) as Json;
  if (!raw || raw.schemaVersion !== 5 || !raw.deliveryDemand || "modelVersion" in raw.deliveryDemand || "subjects" in raw.deliveryDemand) {
    throw new Error(`${sourcePath}: demand-v2 requires strict v5 legacy demand`);
  }
  const d = raw.deliveryDemand;
  // Validate fields that projection resets, before replacing their original values.
  merchantStoreV5Schema.shape.deliveryDemand.unwrap().omit({ modelVersion: true, subjects: true }).parse(d);
  if (d.destinations?.some((p: Json) => p.kind === "shoppers" && p.sizeMode === "exact")) throw new Error(`${sourcePath}: shoppers exact cannot be migrated losslessly`);
  // All original fields remain in place for strict target validation; invalid route facts abort.
  const store = merchantStoreV5Schema.parse({ ...raw, deliveryDemand: {
    ...d, modelVersion: 2,
    subjects: d.destinations.map((p: Json) => ({ id: `subject:${p.id}`, name: p.name, kind: p.kind,
      destinationIds: [p.id], representativeDestinationId: p.id,
      scale: { mode: p.sizeMode, sizeClass: p.sizeClass, value: p.exactSize,
        unit: p.kind === "residents" ? "households" : p.kind === "shoppers" ? "class" : "people", basis: p.sizeMode === "default" ? "default" : "estimated" } })),
    analyzedAt: null, distanceMix: { ...d.distanceMix, confirmed: false },
  } });
  return { store, sourceVersion: 5, removedFields: [], corrections: [
    { sourcePath, storeId: store.id, field: "deliveryDemand.modelVersion", old: null, new: 2 },
    { sourcePath, storeId: store.id, field: "deliveryDemand.analyzedAt", old: d.analyzedAt, new: null },
    { sourcePath, storeId: store.id, field: "deliveryDemand.distanceMix.confirmed", old: d.distanceMix.confirmed, new: false },
  ] };
}

const DEFAULT_DISTANCE_MIX = {
  within1Km: 20, within2Km: 30, within2_5Km: 20, from2_5To4Km: 20, beyond4Km: 10, confirmed: false,
};

function deterministicUuid(seed: string): string {
  const hex = createHash("sha256").update(seed).digest("hex").slice(0, 32).split("");
  hex[12] = "5";
  hex[16] = ((parseInt(hex[16], 16) & 3) | 8).toString(16);
  return `${hex.slice(0, 8).join("")}-${hex.slice(8, 12).join("")}-${hex.slice(12, 16).join("")}-${hex.slice(16, 20).join("")}-${hex.slice(20).join("")}`;
}

function nullable<T>(value: T | undefined): T | null {
  return value === undefined ? null : value;
}

function missing<T>(value: T | undefined, fallback: T): T {
  return value === undefined ? fallback : value;
}

// Validate source types before legacy transforms can discard or replace values.
function assertSourceNumbers(raw: Json, candidate: Json, sourcePath: string): void {
  const visit = (source: any, target: any, field: string) => {
    if (source === undefined) return;
    if (typeof target === "number") {
      if (typeof source !== "number" || !Number.isFinite(source)) throw new Error(`${sourcePath}: ${field} must be a finite number`);
    } else if (target && typeof target === "object" && source && typeof source === "object") {
      if (Array.isArray(target) !== Array.isArray(source)) throw new Error(`${sourcePath}: ${field} has invalid container type`);
      for (const key of Object.keys(target)) visit(source[key], target[key], `${field}.${key}`);
    } else if (target && typeof target === "object") {
      throw new Error(`${sourcePath}: ${field} has invalid container type`);
    }
  };
  visit(raw, candidate, "store");
  const rules = raw.platformRules;
  for (const key of ["merchantDeliveryFee", "nightOrderShare"]) {
    if (rules?.[key] !== undefined && (typeof rules[key] !== "number" || !Number.isFinite(rules[key]))) throw new Error(`${sourcePath}: platformRules.${key} must be a finite number`);
  }
  for (const key of ["extraStepKm", "extraFeePerStep"]) {
    if (rules?.deliveryPricing?.[key] !== undefined && (typeof rules.deliveryPricing[key] !== "number" || !Number.isFinite(rules.deliveryPricing[key]))) throw new Error(`${sourcePath}: deliveryPricing.${key} must be a finite number`);
  }
}

function countRemoved(value: unknown, output: any, prefix = "", result: string[] = []): string[] {
  if (!value || typeof value !== "object") return result;
  for (const [key, child] of Object.entries(value)) {
    const field = prefix ? `${prefix}.${key}` : key;
    // Match array records by identity so removing an earlier item cannot shift paths.
    const targetKey = Array.isArray(value) && child && typeof child === "object" && "id" in child
      ? (Array.isArray(output) ? output.findIndex((item: any) => item?.id === child.id) : -1) : key;
    if (!output || !Object.hasOwn(output, targetKey)) result.push(field);
    else countRemoved(child, output[targetKey], field, result);
  }
  return result;
}

function normalizeDistanceMix(mix: Json): Json {
  return {
    within1Km: missing(mix.within1Km, 0),
    within2Km: missing(mix.within2Km, 0),
    within2_5Km: missing(mix.within2_5Km, 0),
    from2_5To4Km: missing(mix.from2_5To4Km, missing(mix.beyond2_5Km, 0)),
    beyond4Km: missing(mix.beyond4Km, 0),
    confirmed: "from2_5To4Km" in mix ? missing(mix.confirmed, false) : false,
  };
}

function normalizeRoute(destination: Json): Json {
  if (Object.hasOwn(destination, "idx") && (!Number.isInteger(destination.idx) || destination.idx < 0)) throw new Error("idx must be a nonnegative integer");
  for (const field of ["routeDistanceKm", "routeDurationMin", "routeFetchedAt"]) {
    const value = destination[field];
    if (value !== undefined && value !== null && (typeof value !== "number" || !Number.isFinite(value) || value < 0)) throw new Error(`${field} must be a nonnegative finite number`);
  }
  const status = destination.routeStatus ?? null;
  const result = {
    ...Object.fromEntries(Object.entries(destination).filter(([key]) => key !== "idx")),
    amapId: nullable(destination.amapId),
    exactSize: nullable(destination.exactSize),
    sizeClass: nullable(destination.sizeClass),
    childPois: nullable(destination.childPois),
    routeStatus: status,
    routeDistanceKm: status === null || status === "pending" ? null : nullable(destination.routeDistanceKm),
    routeDurationMin: status === null || status === "pending" ? null : nullable(destination.routeDurationMin),
    routeFetchedAt: status === null || status === "pending" ? null : nullable(destination.routeFetchedAt),
    routeErrorKind: status === null || status === "pending" ? null : nullable(destination.routeErrorKind),
    routeError: status === null || status === "pending" ? null : nullable(destination.routeError),
    routePath: status === null || status === "pending" ? null : nullable(destination.routePath),
    routeDistanceSource: status === null || status === "pending" ? null : nullable(destination.routeDistanceSource),
  };
  if ((status === "ready" || status === "failed") && !demandDestinationSchema.safeParse(result).success) {
    result.routeStatus = "pending";
    for (const field of ["routeDistanceKm", "routeDurationMin", "routeFetchedAt", "routeErrorKind", "routeError", "routePath", "routeDistanceSource"] as const) result[field] = null;
  }
  return result;
}

function normalizeForecast(forecast: Json | null | undefined): Json | null {
  if (!forecast) return null;
  if (!Number.isFinite(forecast.appliedAt)) throw new Error("annualForecast appliedAt is required; draft cannot be migrated losslessly");
  const { sourceUpdatedAt: _sourceUpdatedAt, ...rest } = forecast;
  return { ...rest, score: nullable(rest.score), suggestions: nullable(rest.suggestions) };
}

export function migrateStoreToV5(input: unknown, sourcePath: string): MigratedStore {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error(`${sourcePath}: store must be an object`);
  const raw = structuredClone(input) as Json;
  const strict = merchantStoreV5Schema.safeParse(raw);
  if (strict.success) return { store: strict.data, sourceVersion: 5, removedFields: [], corrections: [] };
  if (raw.deliveryDemand?.modelVersion !== undefined && raw.deliveryDemand.modelVersion !== 2) throw new Error(`${sourcePath}: unsupported demand modelVersion`);
  if (raw.deliveryDemand?.modelVersion !== 2 && raw.deliveryDemand?.destinations?.some((d: Json) => d.kind === "shoppers" && d.sizeMode === "exact")) throw new Error(`${sourcePath}: shoppers exact cannot be migrated losslessly; choose a relative class offline`);
  for (const key of Object.keys(raw)) {
    if (!(key in merchantStoreV5Schema.shape) && !["dataVersion", "fieldEvidence", "scenarios"].includes(key)) throw new Error(`${sourcePath}: unknown field ${key}`);
  }
  const sourceVersion = Number(raw.dataVersion ?? raw.schemaVersion ?? 1);
  if (![1, 2, 3, 4, 5].includes(sourceVersion)) throw new Error(`${sourcePath}: unsupported source version ${sourceVersion}`);
  if (Object.hasOwn(raw, "scenarios") && (!Array.isArray(raw.scenarios) || raw.scenarios.length !== 0)) {
    throw new Error(`${sourcePath}: scenarios cannot be migrated losslessly; only an empty array can be removed`);
  }
  const hasLegacyLabor = raw.costs?.monthlyFixed && Object.hasOwn(raw.costs.monthlyFixed, "labor");
  if (hasLegacyLabor && raw.costs.monthlyFixed.labor !== 0) {
    throw new Error(`${sourcePath}: costs.monthlyFixed.labor cannot be migrated losslessly; only numeric zero can be removed`);
  }
  const corrections: MigrationCorrection[] = [];
  // One-time user-authorized correction; never infer percentage units for other values or stores.
  if (raw.id === "29e313cd-8b00-4733-9ea1-a49d7d83c3be" && raw.loss?.orderLossRate === 5) {
    corrections.push({ sourcePath, storeId: raw.id, field: "loss.orderLossRate", from: 5, to: 0.05 });
  }
  // Validate every legacy leaf before deciding whether any cost would be lost.
  for (const [index, product] of (raw.products ?? []).entries()) {
    const fields = ["ingredientCost", "packagingCost", "lossRate"].filter((field) => Object.hasOwn(product, field));
    for (const field of fields) {
      if (typeof product[field] !== "number" || !Number.isFinite(product[field]) || product[field] < 0) {
        throw new Error(`${sourcePath}: products.${index}.${field} must be a nonnegative finite number`);
      }
    }
  }
  for (const [index, product] of (raw.products ?? []).entries()) {
    for (const field of ["ingredientCost", "packagingCost", "lossRate"]) {
      if (product[field] > 0) throw new Error(`${sourcePath}: products.${index}.${field}: legacy product cost cannot be migrated losslessly`);
    }
  }
  const evidence = raw.fieldEvidence ?? {};
  const staffConfirmed = (member: Json) => Boolean(member.id && evidence[`staff:${member.id}:monthlySalary`]?.status === "confirmed");
  const staffing = raw.staffing ?? { base: [], tiers: [] };
  const normalizeStaff = (member: Json, indexPath: string) => ({
    id: member.id || deterministicUuid(`${sourcePath}:${raw.id}:staff:${indexPath}`),
    role: member.role ?? "",
    count: missing(member.count, 0),
    monthlySalary: missing(member.monthlySalary, 0),
    salaryConfirmed: missing(member.salaryConfirmed, staffConfirmed(member)),
  });

  const rules = raw.platformRules ?? {};
  const legacyMix = rules.deliveryDistanceMix;
  if (legacyMix && raw.deliveryDemand?.distanceMix && !isDeepStrictEqual(legacyMix, raw.deliveryDemand.distanceMix)) {
    throw new Error(`${sourcePath}: distanceMix conflict between platformRules and deliveryDemand`);
  }
  if (legacyMix && !raw.deliveryDemand) throw new Error(`${sourcePath}: distanceMix has no matching deliveryDemand`);
  const baskets = raw.baskets ?? [];
  const basketIds = new Set(baskets.map((basket: Json) => basket.id));
  const preferences = raw.deliveryDemand?.basketPreferences;
  for (const weights of Object.values(preferences ?? {}) as Json[]) {
    if (Object.keys(weights ?? {}).some((id) => !basketIds.has(id))) throw new Error(`${sourcePath}: basket preference references missing basket`);
  }
  if (raw.deliveryDemand) {
    const selected = (raw.locations ?? []).find((location: Json) => location.selected);
    if (!selected || selected.id !== raw.deliveryDemand.locationId) throw new Error(`${sourcePath}: deliveryDemand does not match selected location`);
  }

  const deliveryPricing = rules.deliveryPricing === undefined ? (rules.merchantDeliveryFee !== undefined
    ? { mode: "fixed", feePerOrder: rules.merchantDeliveryFee }
    : null) : rules.deliveryPricing;
  const normalizedPricing = deliveryPricing?.mode === "distance" && deliveryPricing.tiers === undefined ? {
    mode: "distance",
    baseDistanceKm: missing(deliveryPricing.baseDistanceKm, 2.5),
    baseFee: missing(deliveryPricing.baseFee, 0),
    tiers: [{ fromKm: missing(deliveryPricing.baseDistanceKm, 2.5), toKm: null, stepKm: missing(deliveryPricing.extraStepKm, 0.1), feePerStep: missing(deliveryPricing.extraFeePerStep, 0.16) }],
    maxDistanceKm: missing(deliveryPricing.maxDistanceKm, 3),
    roundMode: "ceil",
  } : deliveryPricing;
  const timeChargeBands = rules.timeChargeBands ?? [
    { startHour: 21, endHour: 24, fee: 0.5, orderShare: missing(rules.nightOrderShare, 0) },
    { startHour: 0, endHour: 3, fee: 1, orderShare: 0 },
    { startHour: 3, endHour: 6, fee: 1.5, orderShare: 0 },
  ];
  const source = rules.source ?? {};
  const activities = raw.activities ?? { list: [], stackOrder: [] };
  const legacyActivityIds = new Set((activities.list ?? [])
    .filter((activity: Json) => activity.type === "superFoodieCard" && !("baseMerchantSubsidy" in activity))
    .map((activity: Json) => activity.id));
  const migratedActivities = {
    list: (activities.list ?? []).filter((activity: Json) => !legacyActivityIds.has(activity.id)),
    stackOrder: (activities.stackOrder ?? []).filter((id: string) => !legacyActivityIds.has(id)),
  };

  const candidate = {
    schemaVersion: 5,
    id: raw.id,
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
    status: raw.status,
    profile: {
      ...raw.profile,
      openMonth: raw.profile?.openMonth ?? "",
      audience: raw.profile?.audience ?? { students: 0, workers: 0, residents: 0, shoppers: 0, other: 0, confirmed: false },
      businessHours: raw.profile?.businessHours ?? [],
    },
    locations: (raw.locations ?? []).map((location: Json) => ({
      ...location,
      poiStats: nullable(location.poiStats && { ...location.poiStats, fetchedAt: nullable(location.poiStats.fetchedAt) }),
      competitorList: (location.competitorList ?? []).map((competitor: Json) => ({ ...competitor, hotProducts: competitor.hotProducts ?? [] })),
    })),
    costs: hasLegacyLabor ? { ...raw.costs, monthlyFixed: Object.fromEntries(Object.entries(raw.costs.monthlyFixed).filter(([key]) => key !== "labor")) } : raw.costs,
    staffing: {
      base: (staffing.base ?? []).map((member: Json, index: number) => normalizeStaff(member, `base.${index}`)),
      tiers: (staffing.tiers ?? []).map((tier: Json, tierIndex: number) => ({
        ...tier,
        members: (tier.members ?? []).map((member: Json, index: number) => normalizeStaff(member, `tiers.${tierIndex}.${index}`)),
      })),
    },
    materials: raw.materials ?? [],
    products: (raw.products ?? []).map((product: Json) => ({
      ...Object.fromEntries(Object.entries(product).filter(([key]) => !["type", "ingredientCost", "packagingCost", "lossRate"].includes(key))),
      id: product.id, name: product.name ?? "", price: missing(product.price, 0), packagingFee: missing(product.packagingFee, 0),
      recipe: product.recipe ?? [], optionGroups: product.optionGroups ?? [],
    })),
    baskets,
    platformRules: {
      ...Object.fromEntries(Object.entries(rules).filter(([key]) => !["merchantDeliveryFee", "nightOrderShare", "deliveryDistanceMix"].includes(key))),
      platform: missing(rules.platform, "taobao-flash"),
      commissionRate: nullable(rules.commissionRate),
      fixedServiceFee: nullable(rules.fixedServiceFee),
      customerDeliveryFee: nullable(rules.customerDeliveryFee),
      deliveryPricing: normalizedPricing,
      priceCharge: nullable(rules.priceCharge),
      timeChargeBands,
      deliveryFeeCapRate: nullable(rules.deliveryFeeCapRate),
      minCommission: nullable(rules.minCommission),
      commissionBase: rules.commissionBase ?? { includeProduct: true, includePackagingFee: false, includeDeliveryFee: false },
      discountBeforeCommission: missing(rules.discountBeforeCommission, false),
      confirmed: missing(rules.confirmed, false),
      source: {
        sourceUrl: nullable(source.sourceUrl), publishedAt: nullable(source.publishedAt), fetchedAt: nullable(source.fetchedAt),
        region: nullable(source.region), confidence: nullable(source.confidence), conflictNote: nullable(source.conflictNote),
      },
    },
    activities: migratedActivities,
    loss: corrections.some((correction) => correction.field === "loss.orderLossRate") ? { ...raw.loss, orderLossRate: 0.05 } : raw.loss ?? { orderLossRate: 0, lossAmountPerOrder: 0, confirmed: false },
    tax: { ...(raw.tax ?? { rate: 0, base: "preTaxProfit", confirmed: false }), customBase: nullable(raw.tax?.customBase) },
    sales: (raw.sales ?? []).map((sale: Json) => ({
      ...sale, calendarMonth: nullable(sale.calendarMonth), activities: nullable(sale.activities), naturalOrdersReference: nullable(sale.naturalOrdersReference),
    })),
    sweep: raw.sweep ?? { minOrders: 500, maxOrders: 3000, step: 100 },
    annualForecast: normalizeForecast(raw.annualForecast),
    gameProgress: raw.gameProgress ?? { completedLevels: [] },
    sceneProgress: raw.sceneProgress ? {
      ...raw.sceneProgress,
      cat: { ...raw.sceneProgress.cat, name: nullable(raw.sceneProgress.cat?.name), lastFedAt: nullable(raw.sceneProgress.cat?.lastFedAt) },
      plants: {
        hall: { ...raw.sceneProgress.plants?.hall, lastWateredAt: nullable(raw.sceneProgress.plants?.hall?.lastWateredAt) },
        kitchen: { ...raw.sceneProgress.plants?.kitchen, lastWateredAt: nullable(raw.sceneProgress.plants?.kitchen?.lastWateredAt) },
      },
    } : { version: 1, cat: { name: null, affinity: 0, lastFedAt: null }, plants: { hall: { level: 0, waterCount: 0, lastWateredAt: null }, kitchen: { level: 0, waterCount: 0, lastWateredAt: null } } },
    deliveryDemand: raw.deliveryDemand ? {
      ...raw.deliveryDemand,
      modelVersion: 2,
      subjects: raw.deliveryDemand.modelVersion === 2 ? raw.deliveryDemand.subjects : raw.deliveryDemand.destinations.map((d: Json) => ({
        id: `subject:${d.id}`, name: d.name, kind: d.kind, destinationIds: [d.id], representativeDestinationId: d.id,
        scale: { mode: d.kind === "shoppers" && d.sizeMode === "exact" ? "default" : d.sizeMode,
          sizeClass: nullable(d.sizeClass), value: d.kind === "shoppers" ? null : nullable(d.exactSize),
          unit: d.kind === "residents" ? "households" : d.kind === "shoppers" ? "class" : "people", basis: d.sizeMode === "default" ? "default" : "estimated" },
      })),
      destinations: (raw.deliveryDemand.destinations ?? []).map((destination: Json, index: number) => {
        const output = normalizeRoute(destination);
        for (const field of new Set([...Object.keys(destination), ...Object.keys(output)])) {
          if (!Object.hasOwn(destination, field) || !Object.hasOwn(output, field) || !isDeepStrictEqual(destination[field], output[field])) {
            corrections.push({ sourcePath, storeId: raw.id, field: `deliveryDemand.destinations.${index}.${field}`, old: nullable(destination[field]), new: nullable(output[field]) });
          }
        }
        return output;
      }),
      basketPreferences: nullable(raw.deliveryDemand.basketPreferences),
      analyzedAt: raw.deliveryDemand.modelVersion === 2 ? nullable(raw.deliveryDemand.analyzedAt) : null,
      distanceMix: { ...normalizeDistanceMix(legacyMix ?? raw.deliveryDemand.distanceMix ?? DEFAULT_DISTANCE_MIX), ...(raw.deliveryDemand.modelVersion === 2 ? {} : { confirmed: false }) },
    } : null,
  };
  try {
    assertSourceNumbers(raw, candidate, sourcePath);
  const store = merchantStoreV5Schema.parse(candidate);
    if (raw.deliveryDemand && raw.deliveryDemand.modelVersion !== 2) {
      for (const [field, old, value] of [
        ["deliveryDemand.modelVersion", raw.deliveryDemand.modelVersion ?? null, 2],
        ["deliveryDemand.analyzedAt", raw.deliveryDemand.analyzedAt ?? null, null],
        ["deliveryDemand.distanceMix.confirmed", raw.deliveryDemand.distanceMix?.confirmed ?? null, false],
      ] as const) corrections.push({ sourcePath, storeId: raw.id, field, old, new: value });
    }
    return { store, sourceVersion, removedFields: countRemoved(raw, store), corrections };
  } catch (error) {
    throw new Error(`${sourcePath}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function jsonFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  assertDirectory(dir);
  return readdirSync(dir).filter((name) => name.endsWith(".json")).sort().map((name) => {
    const file = path.join(dir, name);
    assertRegularFile(file);
    return file;
  });
}

function recursiveFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return walk(dir).filter((name) => !name.endsWith("/")).map((name) => path.join(dir, name));
}

function assertDirectory(target: string): void {
  const stat = lstatSync(target);
  if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error(`directory must not be a symlink: ${target}`);
}

function assertRegularFile(target: string): void {
  const stat = lstatSync(target);
  if (stat.isSymbolicLink() || !stat.isFile()) throw new Error(`entry must be a regular file: ${target}`);
}

function walk(root: string, relative = ""): string[] {
  const dir = relative ? path.join(root, relative) : root;
  assertDirectory(dir);
  const result: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const childRelative = path.join(relative, name);
    const child = path.join(root, childRelative);
    const stat = lstatSync(child);
    if (stat.isSymbolicLink()) throw new Error(`symlink is not allowed: ${childRelative}`);
    if (stat.isDirectory()) result.push(`${childRelative}/`, ...walk(root, childRelative));
    else if (stat.isFile()) result.push(childRelative);
    else throw new Error(`entry must be a regular file or directory: ${childRelative}`);
  }
  return result;
}

function directoryHash(root: string): string {
  const hash = createHash("sha256");
  for (const relative of walk(root)) {
    if (relative === "migration-manifest.json") continue;
    hash.update(relative).update("\0");
    if (!relative.endsWith("/")) hash.update(readFileSync(path.join(root, relative))).update("\0");
  }
  return hash.digest("hex");
}

function copyTree(source: string, destination: string): void {
  assertDirectory(source);
  mkdirSync(destination, { mode: lstatSync(source).mode });
  for (const relative of walk(source)) {
    const from = path.join(source, relative);
    const to = path.join(destination, relative);
    if (relative.endsWith("/")) mkdirSync(to, { mode: lstatSync(from).mode });
    else {
      const sourceFd = openSync(from, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
      try {
        writeFileSync(to, readFileSync(sourceFd), { flag: "wx", mode: lstatSync(from).mode });
      } finally {
        closeSync(sourceFd);
      }
    }
  }
}

function recursiveFileCount(dir: string): number {
  if (!existsSync(dir)) return 0;
  return walk(dir).filter((entry) => !entry.endsWith("/")).length;
}

function inspect(root: string, write: boolean, scope: MigrationOptions["scope"] = "v5"): MigrationManifest {
  const manifest: MigrationManifest = { total: 0, changed: 0, sourceVersions: {}, removedFields: {}, corrections: [], reportsInvalidated: 0, errors: [], backupPath: null };
  const processStore = (file: string, snapshot: boolean) => {
    manifest.total += 1;
    try {
      const text = readFileSync(file, "utf8");
      const record = JSON.parse(text);
      const migrate = scope === "demand-v2" ? migrateDemandToV2 : migrateStoreToV5;
      const migrated = migrate(snapshot ? record.input : record, path.relative(root, file));
      manifest.sourceVersions[String(migrated.sourceVersion)] = (manifest.sourceVersions[String(migrated.sourceVersion)] ?? 0) + 1;
      for (const field of migrated.removedFields) manifest.removedFields[field] = (manifest.removedFields[field] ?? 0) + 1;
      const output = snapshot ? storeSnapshotSchema.parse({ ...record, input: migrated.store }) : migrated.store;
      manifest.corrections.push(...migrated.corrections);
      const changed = text !== JSON.stringify(output, null, 2);
      if (changed) manifest.changed += 1;
      if (write && changed) writeFileSync(file, JSON.stringify(output, null, 2));
    } catch (error) {
      manifest.errors.push(`${path.relative(root, file)}: ${error instanceof Error ? error.message : String(error)}`);
    }
  };
  for (const file of jsonFiles(path.join(root, "stores"))) processStore(file, false);
  for (const file of jsonFiles(path.join(root, "snapshots"))) processStore(file, true);
  for (const file of recursiveFiles(path.join(root, "advisor"))) {
    try {
      advisorConversationSchema.parse(JSON.parse(readFileSync(file, "utf8")));
    } catch (error) {
      manifest.errors.push(`${path.relative(root, file)}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  manifest.reportsInvalidated = recursiveFileCount(path.join(root, "reports"));
  return manifest;
}

export function checkMerchantTakeoutMigration(root: string, options: Pick<MigrationOptions, "scope"> = {}): MigrationManifest {
  if (!existsSync(root)) throw new Error(`merchant-takeout directory not found: ${root}`);
  walk(root);
  return inspect(root, false, options.scope);
}

const PYTHON_EXCHANGE = `import ctypes, os, sys
libc=ctypes.CDLL(None, use_errno=True)
fn=getattr(libc, "renameat2", None)
if fn is None: raise OSError("renameat2 unavailable")
if fn(-100, os.fsencode(sys.argv[1]), -100, os.fsencode(sys.argv[2]), 2) != 0:
 e=ctypes.get_errno(); raise OSError(e, os.strerror(e))`;

export const atomicExchange: AtomicExchange = (left, right) => {
  if (process.platform !== "linux") throw new Error("atomic exchange requires Linux renameat2(RENAME_EXCHANGE)");
  const result = spawnSync("python3", ["-c", PYTHON_EXCHANGE, left, right], { encoding: "utf8" });
  if (result.status !== 0) throw new Error(`atomic exchange unavailable: ${(result.stderr || result.error?.message || "renameat2 failed").trim()}`);
};

function probeAtomicExchange(parent: string, exchange: AtomicExchange): void {
  const probe = `.merchant-takeout-exchange-probe-${process.pid}-${Date.now()}`;
  const left = path.join(parent, `${probe}-a`);
  const right = path.join(parent, `${probe}-b`);
  mkdirSync(left);
  mkdirSync(right);
  try {
    exchange(left, right);
  } finally {
    rmSync(left, { recursive: true, force: true });
    rmSync(right, { recursive: true, force: true });
  }
}

function acquireLock(parent: string): () => void {
  const lock = path.join(parent, ".merchant-takeout-migrate.lock");
  let fd: number;
  try {
    fd = openSync(lock, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY, 0o600);
  } catch (error: any) {
    if (error?.code !== "EEXIST") throw error;
    // Serialize stale-lock takeover; another contender must never unlink our new lock.
    const reclaim = `${lock}.reclaim`;
    try { mkdirSync(reclaim); } catch { throw new Error(`migration lock takeover busy: ${lock}`); }
    try {
      assertRegularFile(lock);
      const pidText = readFileSync(lock, "utf8").trim();
      if (!/^[1-9]\d*$/.test(pidText) || !Number.isSafeInteger(Number(pidText))) throw new Error(`invalid migration lock: ${lock}`);
      try {
        process.kill(Number(pidText), 0);
        throw new Error(`migration already running: ${lock}`);
      } catch (probeError: any) {
        if (probeError?.code !== "ESRCH") throw probeError;
      }
      unlinkSync(lock);
      fd = openSync(lock, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY, 0o600);
    } finally {
      rmSync(reclaim, { recursive: true });
    }
  }
  try {
    writeFileSync(fd, `${process.pid}\n`);
    fsyncSync(fd);
  } finally { closeSync(fd); }
  const owned = lstatSync(lock);
  return () => {
    if (existsSync(lock) && lstatSync(lock).ino === owned.ino && lstatSync(lock).dev === owned.dev) unlinkSync(lock);
  };
}

interface MigrationJournal {
  operation: "apply" | "rollback";
  root: string;
  staging: string;
  backup: string;
  sourceHash: string;
  targetHash: string;
  phase: "prepared" | "exchanging" | "committed";
  manifest: MigrationManifest;
}

const journalPath = (root: string) => `${root}.migration-journal.json`;

function syncPath(target: string): void {
  const fd = openSync(target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

function writeDurableJson(file: string, value: unknown): void {
  if (existsSync(file)) assertRegularFile(file);
  const temporary = `${file}.tmp`;
  const fd = openSync(temporary, constants.O_CREAT | constants.O_TRUNC | constants.O_WRONLY | (constants.O_NOFOLLOW ?? 0), 0o600);
  try {
    writeFileSync(fd, JSON.stringify(value, null, 2));
    fsyncSync(fd);
  } finally { closeSync(fd); }
  renameSync(temporary, file);
  syncPath(path.dirname(file));
}

function readJournal(root: string): MigrationJournal | null {
  const file = journalPath(root);
  if (!existsSync(file)) return null;
  assertRegularFile(file);
  const journal = JSON.parse(readFileSync(file, "utf8")) as MigrationJournal;
  const sibling = (target: unknown, suffix: string) => typeof target === "string"
    && path.dirname(target) === path.dirname(root) && target.startsWith(`${root}.${suffix}-`) && target.length > `${root}.${suffix}-`.length;
  if (journal.root !== root || !["apply", "rollback"].includes(journal.operation)
    || !["prepared", "exchanging", "committed"].includes(journal.phase)
    || !/^[a-f0-9]{64}$/.test(journal.sourceHash) || !/^[a-f0-9]{64}$/.test(journal.targetHash)
    || !sibling(journal.staging, journal.operation === "apply" ? "staging" : "pre-v5")
    || !sibling(journal.backup, journal.operation === "apply" ? "pre-v5" : "failed")
    || !journal.manifest || journal.manifest.rootName !== path.basename(root)
    || journal.manifest.targetSchemaVersion !== 5
    || (journal.operation === "apply" && (journal.manifest.sourceHash !== journal.sourceHash || journal.manifest.backupPath !== journal.backup))) {
    throw new Error(`invalid migration journal; preserve all files and inspect ${file}`);
  }
  return journal;
}

function transactionState(journal: MigrationJournal): "uncommitted" | "committed" | "finished" | "unknown" {
  const hash = (dir: string) => existsSync(dir) ? directoryHash(dir) : null;
  const current = hash(journal.root);
  const staging = hash(journal.staging);
  const backup = hash(journal.backup);
  if (current === journal.targetHash && staging === journal.sourceHash && backup === null) return "committed";
  if (current === journal.sourceHash && staging === journal.targetHash && backup === null) return "uncommitted";
  if (current === journal.targetHash && staging === null && backup === journal.sourceHash) return "finished";
  return "unknown";
}

function recoveryError(journal: MigrationJournal, error: unknown): Error {
  let state: string;
  try { state = transactionState(journal); } catch { state = "unknown"; }
  return new Error(`${error instanceof Error ? error.message : String(error)}; transaction ${state}. Preserve root=${journal.root}, staging=${journal.staging}, backup=${journal.backup}, journal=${journalPath(journal.root)}. Recover: --recover --dir ${JSON.stringify(journal.root)} --stopped-confirm; unknown states require manual inspection before retry.`);
}

function completeTransaction(journal: MigrationJournal, options: MigrationOptions) {
  try {
    let state = transactionState(journal);
    if (state === "unknown") throw new Error("unknown/uncertain directory hashes; no files changed");
    if (state === "uncommitted") {
      journal.phase = "exchanging";
      writeDurableJson(journalPath(journal.root), journal);
      (options.atomicExchange ?? atomicExchange)(journal.root, journal.staging);
      state = transactionState(journal);
      if (state !== "committed") throw new Error("exchange did not produce committed hashes");
    }
    if (state === "committed") {
      journal.phase = "committed";
      writeDurableJson(journalPath(journal.root), journal);
      if (journal.operation === "apply") writeDurableJson(path.join(journal.staging, "migration-manifest.json"), journal.manifest);
      (options.rename ?? renameSync)(journal.staging, journal.backup);
      syncPath(path.dirname(journal.root));
    }
    if (transactionState(journal) !== "finished") throw new Error("unexpected directory hashes after finalization");
    unlinkSync(journalPath(journal.root));
    syncPath(path.dirname(journal.root));
    return journal.operation === "apply" ? journal.manifest : { restoredPath: journal.root, failedPath: journal.backup };
  } catch (error) {
    throw recoveryError(journal, error);
  }
}

export function recoverMerchantTakeoutMigration(root: string, options: MigrationOptions = {}) {
  root = path.resolve(root);
  const releaseLock = acquireLock(path.dirname(root));
  try {
    const journal = readJournal(root);
    return journal ? completeTransaction(journal, options) : { recovered: false };
  } finally { releaseLock(); }
}

export function applyMerchantTakeoutMigration(root: string, options: MigrationOptions = {}): MigrationManifest {
  root = path.resolve(root);
  const parent = path.dirname(root);
  assertDirectory(parent);
  const releaseLock = acquireLock(parent);
  let staging = "";
  let journal: MigrationJournal | null = null;
  try {
    const pending = readJournal(root);
    if (pending) {
      if (pending.operation !== "apply") throw recoveryError(pending, "unfinished rollback; run recovery first");
      return completeTransaction(pending, options) as MigrationManifest;
    }
    const checked = checkMerchantTakeoutMigration(root, options);
    if (checked.errors.length) throw new Error(checked.errors.join("\n"));
    if (checked.changed === 0 && checked.reportsInvalidated === 0) return checked;
    const exchange = options.atomicExchange ?? atomicExchange;
    probeAtomicExchange(parent, exchange);
    const sourceHash = directoryHash(root);
    const timestamp = options.timestamp ?? new Date().toISOString().replace(/[-:.]/g, "");
    const stagingPath = `${root}.staging-${timestamp}`;
    const backup = `${root}.pre-v5-${timestamp}`;
    if (existsSync(stagingPath) || existsSync(backup)) throw new Error("staging or backup target already exists");
    staging = stagingPath;
    copyTree(root, staging);
    options.afterCopy?.(root, staging);
    if (directoryHash(root) !== sourceHash) throw new Error("source changed during copy");
    if (directoryHash(staging) !== sourceHash) throw new Error("copy does not match source manifest");
    options.beforeStagingValidation?.(staging);
    const manifest = inspect(staging, true, options.scope);
    if (manifest.errors.length) throw new Error(manifest.errors.join("\n"));
    const reports = path.join(staging, "reports");
    manifest.reportsInvalidated = recursiveFileCount(reports);
    rmSync(reports, { recursive: true, force: true });
    mkdirSync(reports, { recursive: true });
    const strict = inspect(staging, false, options.scope);
    if (strict.errors.length || strict.changed !== 0) throw new Error(`strict validation failed: ${strict.errors.join("\n")}`);
    manifest.backupPath = backup;
    manifest.rootName = path.basename(root);
    manifest.sourceHash = sourceHash;
    manifest.targetSchemaVersion = 5;
    if (directoryHash(root) !== sourceHash) throw new Error("source changed before exchange");
    for (const relative of walk(staging).reverse()) syncPath(path.join(staging, relative));
    syncPath(staging);
    syncPath(parent);
    journal = { operation: "apply", root, staging, backup, sourceHash, targetHash: directoryHash(staging), phase: "prepared", manifest };
    writeDurableJson(journalPath(root), journal);
    return completeTransaction(journal, options) as MigrationManifest;
  } catch (error) {
    if (staging && !journal) rmSync(staging, { recursive: true, force: true });
    throw error;
  } finally {
    releaseLock();
  }
}

export function rollbackMerchantTakeoutMigration(root: string, backup: string, options: MigrationOptions = {}) {
  root = path.resolve(root);
  backup = path.resolve(backup);
  const parent = path.dirname(root);
  assertDirectory(parent);
  const releaseLock = acquireLock(parent);
  try {
    const pending = readJournal(root);
    if (pending) {
      if (pending.operation !== "rollback" || pending.staging !== backup) throw recoveryError(pending, "unfinished transaction; run recovery first");
      return completeTransaction(pending, options) as { restoredPath: string; failedPath: string };
    }
    if (!existsSync(backup)) throw new Error(`backup directory not found: ${backup}`);
    assertDirectory(backup);
    if (!existsSync(root)) throw new Error(`current directory not found: ${root}`);
    assertDirectory(root);
    if (parent !== path.dirname(backup)) throw new Error("backup must have the same parent as current directory");
    if (!new RegExp(`^${escapeRegExp(path.basename(root))}\\.pre-v5-.+$`).test(path.basename(backup))) throw new Error("invalid backup name");
    const manifestPath = path.join(backup, "migration-manifest.json");
    assertRegularFile(manifestPath);
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as MigrationManifest;
    if (manifest.rootName !== path.basename(root) || manifest.targetSchemaVersion !== 5 || manifest.sourceHash !== directoryHash(backup)) {
      throw new Error("backup manifest does not match root, schema, or source hash");
    }
    const checked = checkMerchantTakeoutMigration(backup);
    if (checked.errors.length) throw new Error(`backup cannot be migrated: ${checked.errors.join("\n")}`);
    const timestamp = options.timestamp ?? new Date().toISOString().replace(/[-:.]/g, "");
    const failedPath = `${root}.failed-${timestamp}`;
    if (existsSync(failedPath)) throw new Error(`rollback target already exists: ${failedPath}`);
    const exchange = options.atomicExchange ?? atomicExchange;
    probeAtomicExchange(parent, exchange);
    const journal: MigrationJournal = { operation: "rollback", root, staging: backup, backup: failedPath,
      sourceHash: directoryHash(root), targetHash: directoryHash(backup), phase: "prepared", manifest };
    writeDurableJson(journalPath(root), journal);
    return completeTransaction(journal, options) as { restoredPath: string; failedPath: string };
  } finally {
    releaseLock();
  }
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
