/**
 * 外卖开店模拟器 API
 * ============================================================================
 * GET                      → 店铺列表（updatedAt 倒序）
 * POST   { name }          → 创建店铺
 * POST   { name, copyFromId } → 快速店铺（复制 1/3/4/5 关，重置黄金选址与流量决战）
 * GET    ?id=<storeId>     → 读取单个店铺
 * PUT    ?id=<storeId>     → 更新店铺（保留 createdAt，刷新 updatedAt）
 * DELETE ?id=<storeId>     → 单店删除（级联：店铺+报告+快照+助手会话）
 * DELETE { ids: [...] }    → 批量删除（级联同上；返回 deleted/failed 明细）
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { readStore, writeStore, listStores, copyStore, StoreConflictError } from "../lib/store";
import { createEmptyStore } from "../lib/defaults";
import type { MerchantStore } from "../lib/types";
import { parseAnnualForecast } from "../lib/annual-forecast";
import { getActiveEvidenceTargets } from "../lib/reference";
import { deleteStoreData } from "../lib/store-delete";
import { sanitizeBasketPreferences } from "../lib/client-state";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const jsonValue: z.ZodType<unknown> = z.lazy(() => z.union([
  z.string(), z.boolean(), z.number().finite(), z.null(), z.array(jsonValue), z.record(z.string(), jsonValue),
]));
const finite = z.number().finite();
const amount = finite.nonnegative();
const ratio = amount.max(1);
const preferenceBuckets = ["students", "residents", "workers", "shoppers", "other"] as const;
const audienceSchema = z.object({
  students: amount.max(100), workers: amount.max(100), residents: amount.max(100),
  shoppers: amount.max(100), other: amount.max(100), confirmed: z.boolean(),
}).refine((audience) => !audience.confirmed || Math.abs(
  audience.students + audience.workers + audience.residents + audience.shoppers + audience.other - 100,
) < 1e-9, { message: "已确认客群占比合计必须为 100" });
const profileSchema = z.object({
  name: z.string(), stage: z.enum(["first-time", "offline-to-takeout", "already-running"]),
  category: z.string(), tags: z.array(z.string()), city: z.string(), availableCapital: amount,
  workingCapital: amount, targetNetProfit: amount, experience: z.string(), riskNotes: z.string(),
  promotionBudgetCap: amount, openMonth: z.string().optional(), audience: audienceSchema.optional(),
  businessHours: z.array(z.enum(["lunch", "dinner", "lateNight"]))
    .refine((hours) => new Set(hours).size === hours.length).optional(),
});
const locationCostsSchema = z.object({
  annualRent: amount, rentPaymentMonths: z.union([z.literal(1), z.literal(3), z.literal(6), z.literal(12)]),
  deposit: amount, depositRefundable: z.boolean(), transferFee: amount, propertyFee: amount,
  agencyFee: amount, renovation: amount, waterPrice: amount, waterUsage: amount,
  electricityPrice: amount, electricityUsage: amount, gasPrice: amount, gasUsage: amount,
  area: amount, floor: z.string(), pickupConvenience: z.string(), conditions: z.string(),
});
const locationSchema = z.object({
  id: z.string(), name: z.string(), address: z.string(), lng: finite, lat: finite,
  deliveryRadius: amount, poi: z.array(z.string()), competitors: z.string(),
  competitorList: z.array(z.object({
    id: z.string(), name: z.string(), distance: amount, category: z.string(), monthlyOrders: amount,
    avgTicket: amount, rating: amount.max(5), activities: z.string(), hours: z.string(), note: z.string(),
  }).passthrough()), selected: z.boolean(), costs: locationCostsSchema,
}).passthrough();
const staffSchema = z.object({ id: z.string().optional(), role: z.string(), count: amount, monthlySalary: amount });
const recipeSchema = z.object({ materialId: z.string(), quantity: amount });
const activitySchema = z.discriminatedUnion("type", [
  z.object({ id: z.string(), type: z.literal("discount"), rate: ratio, merchantShare: ratio }),
  z.object({ id: z.string(), type: z.literal("fullReduction"), threshold: amount, reduction: amount, merchantShare: ratio }),
  z.object({ id: z.string(), type: z.literal("redPacket"), amount, merchantShare: ratio }),
  z.object({
    id: z.string(), type: z.literal("superFoodieCard"), threshold: amount,
    baseMerchantSubsidy: amount, basePlatformSubsidy: amount, boostMerchantSubsidy: amount,
  }),
]);
const deliveryDistanceMixSchema = z.object({
  within1Km: amount.max(100), within2Km: amount.max(100), within2_5Km: amount.max(100),
  from2_5To4Km: amount.max(100), beyond4Km: amount.max(100), confirmed: z.boolean(),
});
const deliveryPricingSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("fixed"), feePerOrder: amount }),
  z.object({
    mode: z.literal("distance"), baseDistanceKm: amount, baseFee: amount,
    tiers: z.array(z.object({ fromKm: amount, toKm: amount.nullable(), stepKm: amount, feePerStep: amount })),
    maxDistanceKm: amount, roundMode: z.literal("ceil"),
  }),
]);
const pointSchema = z.object({ lng: finite, lat: finite });
const deliveryDemandSchema = z.object({
  locationId: z.string(), radiusKm: amount, preferencesConfirmed: z.boolean(), analyzedAt: finite.optional(),
  destinations: z.array(z.object({
    id: z.string(), amapId: z.string().optional(), name: z.string(),
    kind: z.enum(["students", "residents", "workers", "shoppers"]), address: z.string(),
    lng: finite, lat: finite, enabled: z.boolean(), sizeMode: z.enum(["exact", "class", "default"]),
    exactSize: amount.optional(), sizeClass: z.enum(["small", "medium", "large"]).optional(),
    routeDistanceKm: amount.optional(), routeDurationMin: amount.optional(), routeFetchedAt: finite.optional(),
    routeStatus: z.enum(["pending", "ready", "failed"]).optional(), routePath: z.array(pointSchema).optional(),
    routeErrorKind: z.enum(["rate-limit", "auth", "quota", "no-data", "service-unavailable", "timeout", "no-route", "unknown"]).optional(),
    routeError: z.string().optional(),
    routeDistanceSource: z.enum(["riding", "straight-estimate", "base-fallback"]).optional(),
    childPois: z.array(pointSchema.extend({ name: z.string() })).optional(),
  })),
  basketPreferences: z.partialRecord(
    z.enum(["students", "residents", "workers", "shoppers", "other"]),
    z.record(z.string(), ratio),
  ).optional(),
});
const fieldEvidenceSchema = z.record(z.string(), z.object({
  source: z.enum(["user", "preset", "web", "ai"]), status: z.enum(["suggested", "confirmed"]),
  appliedValue: finite.optional(), confirmedAt: finite.optional(),
  reference: z.object({
    low: finite, mid: finite, high: finite, unit: z.string(), basis: z.string(),
    cityTier: z.enum(["tier-1", "new-tier-1", "tier-2-3", "tier-4-5"]), category: z.string(),
    presetVersion: z.literal("2026-12-v1"), sourceUrls: z.array(z.string()), fetchedAt: finite.optional(),
    locationId: z.string().optional(), area: finite.optional(),
  }).optional(),
}));
const plantSchema = z.object({ level: amount.int(), waterCount: amount.int(), lastWateredAt: finite.optional() });
const sceneProgressSchema = z.object({
  version: z.literal(1), cat: z.object({
    name: z.string().trim().min(1).max(20).nullable().optional(),
    affinity: amount.max(100), lastFedAt: finite.optional(),
  }),
  plants: z.object({ hall: plantSchema, kitchen: plantSchema }),
});
const storeSchema: z.ZodType<MerchantStore> = z.object({
  id: z.string(), createdAt: finite, updatedAt: finite,
  status: z.enum(["simulation", "preparing", "trial", "running", "closed"]),
  profile: profileSchema,
  locations: z.array(locationSchema),
  costs: z.object({
    oneTime: z.object({ renovation: amount, equipment: amount, franchiseFee: amount, transferFee: amount, agencyFee: amount, license: amount, initialInventory: amount, openingPromotion: amount }),
    monthlyFixed: z.object({ rent: amount, utilities: amount, property: amount, network: amount, garbage: amount, other: amount }),
  }),
  staffing: z.object({ base: z.array(staffSchema), tiers: z.array(z.object({ minMonthlyOrders: amount, members: z.array(staffSchema) })) }),
  materials: z.array(z.object({ id: z.string(), name: z.string(), kind: z.enum(["ingredient", "packaging"]), unit: z.string(), unitCost: amount, lossRate: ratio })),
  products: z.array(z.object({
    id: z.string(), type: z.enum(["single", "combo"]), name: z.string(), price: amount, packagingFee: amount,
    recipe: z.array(recipeSchema), optionGroups: z.array(z.object({
      id: z.string(), name: z.string(), selectCount: amount,
      options: z.array(z.object({ id: z.string(), name: z.string(), recipe: z.array(recipeSchema) })),
    })).optional(),
  })),
  baskets: z.array(z.object({ id: z.string(), name: z.string(), items: z.array(z.object({ productId: z.string(), quantity: amount })), orderShare: amount.max(100) })),
  platformRules: z.object({
    platform: z.literal("taobao-flash"), commissionRate: ratio.optional(), fixedServiceFee: amount.optional(),
    merchantDeliveryFee: amount.optional(), customerDeliveryFee: amount.optional(), deliveryFeeCapRate: ratio.optional(),
    minCommission: amount.optional(), commissionBase: z.object({ includeProduct: z.boolean(), includePackagingFee: z.boolean(), includeDeliveryFee: z.boolean() }),
    deliveryPricing: deliveryPricingSchema.optional(), deliveryDistanceMix: deliveryDistanceMixSchema.optional(),
    priceCharge: z.object({ freeBelow: amount, tiers: z.array(z.object({ upTo: amount.nullable(), perAmount: amount, fee: amount })) }).optional(),
    nightOrderShare: ratio.optional(),
    timeChargeBands: z.array(z.object({ startHour: amount.max(24), endHour: amount.max(24), fee: amount, orderShare: ratio })).optional(),
    discountBeforeCommission: z.boolean(), confirmed: z.boolean(), source: z.record(z.string(), jsonValue),
  }).passthrough(),
  activities: z.object({ list: z.array(activitySchema), stackOrder: z.array(z.string()) }),
  loss: z.object({ orderLossRate: ratio, lossAmountPerOrder: amount, confirmed: z.boolean() }),
  tax: z.object({ rate: ratio, base: z.enum(["productRevenue", "platformSettlement", "preTaxProfit", "custom"]), customBase: amount.optional(), confirmed: z.boolean() }),
  sales: z.array(z.object({ monthIndex: finite.int().min(1).max(12), calendarMonth: z.string().optional(), naturalOrders: amount, promotionBudget: amount, promotionOrders: amount }).passthrough()),
  sweep: z.object({ minOrders: amount, maxOrders: amount, step: amount }),
  annualForecast: z.custom<NonNullable<MerchantStore["annualForecast"]>>((value) => parseAnnualForecast(value) !== null).optional(),
  gameProgress: z.object({ completedLevels: z.array(z.union([
    z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5), z.literal(6),
  ])) }),
  sceneProgress: sceneProgressSchema.optional(),
  fieldEvidence: fieldEvidenceSchema.optional(),
  deliveryDemand: deliveryDemandSchema.optional(),
  dataVersion: finite.int().nonnegative(),
}).passthrough();

const putStoreSchema = storeSchema.superRefine((store, ctx) => {
  if (store.sales.length > 0 && (store.sales.length !== 12 || new Set(store.sales.map((sale) => sale.monthIndex)).size !== 12)) {
    ctx.addIssue({ code: "custom", path: ["sales"], message: "sales 必须恰好覆盖 1..12 月" });
  }

  if (store.deliveryDemand?.locationId !== undefined && store.deliveryDemand.locationId !== store.locations.find((location) => location.selected)?.id) {
    ctx.addIssue({ code: "custom", path: ["deliveryDemand", "locationId"], message: "配送需求必须属于当前选址" });
  }

  if (store.platformRules.deliveryDistanceMix && !store.deliveryDemand) {
    ctx.addIssue({ code: "custom", path: ["platformRules", "deliveryDistanceMix"], message: "配送距离分布必须绑定配送需求" });
  }

  const basketIds = new Set(store.baskets.map((basket) => basket.id));
  const preferences = store.deliveryDemand?.basketPreferences;
  const buckets = store.deliveryDemand?.preferencesConfirmed
    ? preferenceBuckets
    : preferenceBuckets.filter((bucket) => preferences?.[bucket]);
  for (const bucket of buckets) {
    const weights = preferences?.[bucket];
    if (!weights) {
      ctx.addIssue({ code: "custom", path: ["deliveryDemand", "basketPreferences", bucket], message: "已确认偏好必须包含全部客群" });
    } else {
      if (Object.keys(weights).some((basketId) => !basketIds.has(basketId))) {
        ctx.addIssue({ code: "custom", path: ["deliveryDemand", "basketPreferences", bucket], message: "购物篮不存在" });
      }
      if (store.deliveryDemand?.preferencesConfirmed) {
        const sum = Object.values(weights).reduce((total, weight) => total + weight, 0);
        if (Math.abs(sum - 1) > 0.005) {
          ctx.addIssue({ code: "custom", path: ["deliveryDemand", "basketPreferences", bucket], message: "已确认偏好权重和必须约等于 1" });
        }
      }
    }
  }

  const activeEvidenceTargets = new Set(getActiveEvidenceTargets(store));
  for (const target of Object.keys(store.fieldEvidence ?? {})) {
    if (!activeEvidenceTargets.has(target as never)) {
      ctx.addIssue({ code: "custom", path: ["fieldEvidence", target], message: "不支持的证据目标" });
    }
  }
});

export async function GET(req: NextRequest) {
  const id = req.nextUrl.searchParams.get("id");
  if (id) {
    const store = readStore(id);
    if (!store) return NextResponse.json({ ok: false, error: "店铺不存在" }, { status: 404 });
    return NextResponse.json({ ok: true, store });
  }
  return NextResponse.json({ ok: true, stores: listStores() });
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const name = String(body?.name || "").trim();
  if (!name) return NextResponse.json({ ok: false, error: "缺少店铺名称" }, { status: 400 });
  if (body?.copyFromId !== undefined) {
    const source = copyStore(String(body.copyFromId), name);
    if (!source) return NextResponse.json({ ok: false, error: "来源店铺不存在" }, { status: 404 });
    return NextResponse.json({ ok: true, store: source });
  }
  const base = createEmptyStore(name);
  const candidate = storeSchema.safeParse({
    ...base,
    profile: { ...base.profile, ...(body?.profile ?? {}), name },
    platformRules: { ...base.platformRules, ...(body?.platformRules ?? {}) },
  });
  if (!candidate.success) return NextResponse.json({ ok: false, error: "店铺数据无效" }, { status: 400 });
  const store = writeStore(candidate.data);
  return NextResponse.json({ ok: true, store });
}

export async function PUT(req: NextRequest) {
  const id = req.nextUrl.searchParams.get("id") || "";
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "JSON 格式无效" }, { status: 400 });
  }
  const parsedBody = z.record(z.string(), jsonValue).safeParse(body);
  if (!parsedBody.success) return NextResponse.json({ ok: false, error: "店铺数据无效" }, { status: 400 });
  const existing = readStore(id);
  if (!existing) return NextResponse.json({ ok: false, error: "店铺不存在" }, { status: 404 });
  const expectedUpdatedAt = parsedBody.data.updatedAt;
  if (typeof expectedUpdatedAt !== "number" || !Number.isFinite(expectedUpdatedAt)) {
    return NextResponse.json({ ok: false, error: "缺少店铺版本" }, { status: 400 });
  }
  let merged = { ...existing, ...parsedBody.data, id } as MerchantStore;
  const existingBasketIds = existing.baskets.map((basket) => basket.id).sort().join("\0");
  const nextBasketIds = merged.baskets.map((basket) => basket.id).sort().join("\0");
  if (existingBasketIds !== nextBasketIds) merged = sanitizeBasketPreferences(merged, merged.baskets);
  const candidate = putStoreSchema.safeParse(merged);
  if (!candidate.success) return NextResponse.json({ ok: false, error: "店铺数据无效" }, { status: 400 });
  try {
    return NextResponse.json({ ok: true, store: writeStore(candidate.data, expectedUpdatedAt) });
  } catch (error) {
    if (error instanceof StoreConflictError) {
      return NextResponse.json({ ok: false, error: error.message }, { status: 409 });
    }
    throw error;
  }
}

export async function DELETE(req: NextRequest) {
  const id = req.nextUrl.searchParams.get("id");
  if (id) {
    // 单店删除：级联清理（店铺/报告/快照/助手会话）
    const r = deleteStoreData(id);
    return NextResponse.json(
      { ok: r.store, deleted: r.store ? [id] : [], failed: r.store ? [] : [id] },
      { status: r.store ? 200 : 404 },
    );
  }

  // 批量删除：body { ids: [...] }，逐店级联；返回明细
  const body = await req.json().catch(() => ({}));
  const ids = Array.isArray((body as Record<string, unknown>)?.ids)
    ? ((body as Record<string, unknown>).ids as unknown[]).map(String).filter((v) => UUID_RE.test(v))
    : [];
  if (ids.length === 0) {
    return NextResponse.json({ ok: false, error: "缺少要删除的店铺 id" }, { status: 400 });
  }
  const deleted: string[] = [];
  const failed: string[] = [];
  for (const sid of new Set(ids)) {
    const r = deleteStoreData(sid);
    (r.store ? deleted : failed).push(sid);
  }
  return NextResponse.json({ ok: deleted.length > 0, deleted, failed }, { status: deleted.length > 0 ? 200 : 404 });
}

export const merchantTakeoutHandlers = { GET, POST, PUT, DELETE };
