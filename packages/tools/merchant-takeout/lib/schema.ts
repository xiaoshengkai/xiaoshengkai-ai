import { z } from "zod";
import { competitorSampleSchema, sampleProductSchema } from "./competitor-sample";
import { subjectEvidenceSchema } from "./subject-evidence";
import { audiencePotentialSchema } from "./audience-assumptions";

const finite = z.number().finite();
const nonnegative = finite.nonnegative();
const positive = finite.positive();
const ratio = nonnegative.max(1);
const percent = nonnegative.max(100);
const id = z.string().min(1);
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const nullable = <T extends z.ZodType>(schema: T) => schema.nullable();
const unique = <T>(items: T[], pick: (item: T) => string) => new Set(items.map(pick)).size === items.length;
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
const isTotal = (values: number[], total: number, tolerance = 1e-9) => Math.abs(sum(values) - total) <= tolerance;

const audienceSchema = z.strictObject({
  students: percent,
  workers: percent,
  residents: percent,
  shoppers: percent,
  other: percent,
  confirmed: z.boolean(),
}).refine((value) => !value.confirmed || isTotal([
  value.students, value.workers, value.residents, value.shoppers, value.other,
], 100), { message: "已确认客群占比合计必须为 100" });

const activitiesSchema = z.strictObject({
  list: z.array(z.discriminatedUnion("type", [
    z.strictObject({ id, type: z.literal("discount"), rate: ratio, merchantShare: ratio }),
    z.strictObject({ id, type: z.literal("fullReduction"), threshold: nonnegative, reduction: nonnegative, merchantShare: ratio }),
    z.strictObject({ id, type: z.literal("redPacket"), amount: nonnegative, merchantShare: ratio }),
    z.strictObject({
      id,
      type: z.literal("superFoodieCard"),
      threshold: positive,
      baseMerchantSubsidy: nonnegative,
      basePlatformSubsidy: nonnegative,
      boostMerchantSubsidy: nonnegative,
    }),
  ])),
  stackOrder: z.array(id),
});

const distanceMixSchema = z.strictObject({
  within1Km: percent,
  within2Km: percent,
  within2_5Km: percent,
  from2_5To4Km: percent,
  beyond4Km: percent,
  confirmed: z.boolean(),
}).refine((value) => isTotal([
  value.within1Km, value.within2Km, value.within2_5Km, value.from2_5To4Km, value.beyond4Km,
], 100), { message: "配送距离占比合计必须为 100" });

const recipeSchema = z.strictObject({ materialId: id, quantity: nonnegative });
const optionSchema = z.strictObject({ id, name: z.string(), recipe: z.array(recipeSchema) });
const optionGroupSchema = z.strictObject({
  id,
  name: z.string(),
  selectCount: z.number().int().nonnegative(),
  options: z.array(optionSchema),
});

const pointSchema = z.strictObject({ lng: finite.min(-180).max(180), lat: finite.min(-90).max(90) });
export const demandSubjectSchema = z.strictObject({
  id, name: z.string(), kind: z.enum(["students", "residents", "workers", "shoppers"]),
  destinationIds: z.array(id).min(1), representativeDestinationId: id,
  scale: z.strictObject({ mode: z.enum(["default", "class", "exact"]),
    sizeClass: nullable(z.enum(["small", "medium", "large"])), value: nullable(nonnegative),
    unit: z.enum(["households", "people", "class"]), basis: z.enum(["default", "estimated", "verified"]),
  }),
  affiliation: z.strictObject({
    university: z.string().min(1).optional(),
    campus: z.string().nullable().optional(),
    studentExcluded: z.boolean().optional(),
    confirmed: z.boolean().optional(),
  }).optional(),
  evidence: z.array(subjectEvidenceSchema).max(12).optional(),
  pickupDestinationId: id.optional(),
}).superRefine((s, ctx) => {
  if (!s.destinationIds.includes(s.representativeDestinationId) || new Set(s.destinationIds).size !== s.destinationIds.length)
    ctx.addIssue({ code: "custom", message: "代表点必须为成员，成员不能重复" });
  if (s.pickupDestinationId && !s.destinationIds.includes(s.pickupDestinationId)) ctx.addIssue({ code: 'custom', message: '取餐点必须为主体成员' });
  const unit = s.kind === "residents" ? "households" : s.kind === "shoppers" ? "class" : "people";
  if (s.scale.unit !== unit || (s.kind === "shoppers" && s.scale.mode === "exact")) ctx.addIssue({ code: "custom", message: "主体规模单位无效" });
  if (s.scale.mode === "class" && s.scale.sizeClass === null) ctx.addIssue({ code: "custom", message: "规模档必填" });
});
const destinationBase = {
  id,
  amapId: nullable(z.string()),
  name: z.string(),
  kind: z.enum(["students", "residents", "workers", "shoppers"]),
  address: z.string(),
  lng: finite.min(-180).max(180),
  lat: finite.min(-90).max(90),
  enabled: z.boolean(),
  sizeMode: z.enum(["exact", "class", "default"]),
  exactSize: nullable(nonnegative),
  sizeClass: nullable(z.enum(["small", "medium", "large"])),
  childPois: nullable(z.array(pointSchema.extend({ name: z.string() }).strict())),
};
const emptyRoute = {
  routeDistanceKm: z.null(), routeDurationMin: z.null(), routeFetchedAt: z.null(), routeErrorKind: z.null(),
  routeError: z.null(), routePath: z.null(), routeDistanceSource: z.null(),
};
export const demandDestinationSchema = z.discriminatedUnion("routeStatus", [
  z.strictObject({ ...destinationBase, routeStatus: z.null(), ...emptyRoute }),
  z.strictObject({ ...destinationBase, routeStatus: z.literal("pending"), ...emptyRoute }),
  z.strictObject({
    ...destinationBase, routeStatus: z.literal("ready"), routeDistanceKm: positive, routeDurationMin: positive,
    routeFetchedAt: nonnegative, routeErrorKind: z.null(), routeError: z.null(), routePath: z.array(pointSchema).min(2),
    routeDistanceSource: z.literal("riding"),
  }),
  z.strictObject({
    ...destinationBase, routeStatus: z.literal("failed"), routeDistanceKm: positive, routeDurationMin: z.null(),
    routeFetchedAt: nonnegative,
    routeErrorKind: z.enum(["rate-limit", "auth", "quota", "no-data", "service-unavailable", "timeout", "no-route", "unknown"]),
    routeError: z.string().min(1), routePath: z.null(), routeDistanceSource: z.enum(["straight-estimate", "base-fallback"]),
  }),
]).superRefine((value, ctx) => {
  if (value.sizeMode === "class" && value.sizeClass === null) ctx.addIssue({ code: "custom", path: ["sizeClass"], message: "规模档必填" });
});

export function canAcceptPoiSample(record: { complete: boolean; pauseReason: string | null; failedPages: Array<{ reason: string }> }): boolean {
  return !record.complete && record.pauseReason === null
    && record.failedPages.every(p => p.reason === "incomplete" || p.reason === "repeated-page");
}

export const poiSearchRecordSchema = z.strictObject({
  kinds: z.array(z.strictObject({
    kind: z.enum(["students", "residents", "workers", "shoppers"]),
    declared: nullable(nonnegative),
    fetched: nonnegative,
  })),
  complete: z.boolean(),
  failedPages: z.array(z.strictObject({
    kind: z.enum(["students", "residents", "workers", "shoppers"]),
    page: z.number().int().positive(),
    reason: z.string().min(1),
  })),
  pauseReason: nullable(z.string()),
  acceptedSampleAt: nullable(nonnegative),
}).superRefine((record, ctx) => {
  if (record.complete && (record.pauseReason !== null || record.failedPages.length > 0))
    ctx.addIssue({ code: "custom", message: "搜索完成标记与失败记录冲突" });
  if (record.acceptedSampleAt !== null && !canAcceptPoiSample(record))
    ctx.addIssue({ code: "custom", message: "API 错误或暂停不能接受为样本" });
});

const forecastMonthSchema = z.strictObject({
  monthIndex: z.number().int().min(1).max(12),
  calendarMonth: month,
  conservative: nonnegative,
  baseline: nonnegative,
  optimistic: nonnegative,
  promotionBudget: nonnegative,
  promotionOrders: nonnegative,
  rampFactor: nonnegative,
  audienceFactor: nonnegative,
  categoryFactor: nonnegative,
  seasonTags: z.array(z.string()),
  reasons: z.array(z.string()),
  demandWeights: z.strictObject({ audience: audienceSchema, shares: z.array(ratio) }).refine(v => isTotal(v.shares, 1), { message: '月度主体份额须合计1' }).optional(),
  demandFlow: z.strictObject({
    audience: audienceSchema,
    allocations: z.array(z.strictObject({
      destination: demandDestinationSchema,
      subject: demandSubjectSchema.optional(),
      distanceKm: nonnegative.optional(),
      withinGroupShare: ratio,
      totalOrderShare: ratio,
    })),
  }).refine(flow => isTotal(flow.allocations.map(a => a.totalOrderShare), 1), { message: '主体分配快照份额须合计100%' }).optional(),
}).refine((value) => value.conservative <= value.baseline && value.baseline <= value.optimistic, {
  message: "预测区间顺序无效",
});

const annualForecastBaseSchema = z.strictObject({
  evidenceKey: z.string().optional(),
  id,
  createdAt: nonnegative,
  config: z.strictObject({
    openMonth: month,
    audience: audienceSchema,
    businessHours: z.array(z.enum(["lunch", "dinner", "lateNight"]))
      .refine((hours) => new Set(hours).size === hours.length, { message: "营业时段不能重复" }),
  }),
  months: z.array(forecastMonthSchema).length(12),
  demandSnapshot: z.array(z.strictObject({
    destination: z.strictObject({ id, name: z.string(), kind: z.enum(['students', 'residents', 'workers', 'shoppers']) }),
    subject: demandSubjectSchema.optional(),
    distanceKm: nonnegative,
  })).optional(),
  confidence: z.enum(["low", "medium", "high"]),
  basis: z.array(z.string()),
  sources: z.array(z.string()),
  assumptions: z.array(z.string()),
  missing: z.array(z.string()),
}).refine((value) => value.months.every((entry, index) => entry.monthIndex === index + 1), {
  message: "年度预测必须按 1..12 月排列",
}).refine(value => !value.demandSnapshot || value.months.every(m => !!m.demandWeights && m.demandWeights.shares.length === value.demandSnapshot!.length), {
  message: '快照主体与月度权重长度必须一致',
}).refine((value) => value.months.every((entry, index) => {
  const [year, monthValue] = value.config.openMonth.split("-").map(Number);
  const date = new Date(Date.UTC(year, monthValue - 1 + index, 1));
  return entry.calendarMonth === `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}), {
  message: "年度预测自然月必须连续",
});

export const annualForecastDraftSchema = annualForecastBaseSchema.safeExtend({
  sourceUpdatedAt: nonnegative,
  score: nullable(finite).optional(),
  suggestions: nullable(z.array(z.string())).optional(),
}).strict();

const annualForecastSchema = annualForecastBaseSchema.extend({
  appliedAt: nonnegative,
  score: nullable(finite),
  suggestions: nullable(z.array(z.string())),
}).strict();

const staffSchema = z.strictObject({ id, role: z.string(), count: positive, monthlySalary: nonnegative, salaryConfirmed: z.boolean() });
const plantSchema = z.strictObject({
  level: z.number().int().nonnegative(),
  waterCount: z.number().int().nonnegative(),
  lastWateredAt: nullable(nonnegative),
});

export const merchantStoreV5Schema = z.strictObject({
  schemaVersion: z.literal(5),
  id,
  createdAt: nonnegative,
  updatedAt: nonnegative,
  status: z.enum(["simulation", "preparing", "trial", "running", "closed"]),
  profile: z.strictObject({
    name: z.string(),
    stage: z.enum(["first-time", "offline-to-takeout", "already-running"]),
    category: z.string(),
    tags: z.array(z.string()),
    city: z.string(),
    availableCapital: nonnegative,
    workingCapital: nonnegative,
    targetNetProfit: nonnegative,
    experience: z.string(),
    riskNotes: z.string(),
    promotionBudgetCap: nonnegative,
    forecastAssumptions: z.strictObject({
      captureLow: ratio, captureBase: ratio, captureHigh: ratio,
      promotionBudget: nonnegative,
      incrementalCostLow: nullable(positive), incrementalCostBase: nullable(positive), incrementalCostHigh: nullable(positive),
      dailyCapacity: nullable(positive), operatingDays: positive.max(31),
    }).refine(a => a.captureLow <= a.captureBase && a.captureBase <= a.captureHigh, { message: "获客水平情景必须递增" })
      .refine(a => !a.incrementalCostLow || !a.incrementalCostBase || !a.incrementalCostHigh || (a.incrementalCostLow <= a.incrementalCostBase && a.incrementalCostBase <= a.incrementalCostHigh), { message: "增量获客成本区间必须递增" }).optional(),
    openMonth: z.union([month, z.literal("")]),
    audience: audienceSchema,
    audiencePotential: audiencePotentialSchema.optional(),
    shareCalibration: z.strictObject({ calendarMonth: month, operatingMonth: z.number().int().min(1).max(12), orders: nonnegative, operatingDays: positive.max(31), source: z.string().trim().min(1).max(500), evidenceKey: z.string(), share: ratio }).optional(),
    marketCapacity: z.strictObject({
      mode: z.enum(['competitor', 'capacity']),
      shareLow: nullable(ratio), shareBase: nullable(ratio), shareHigh: nullable(ratio),
      confirmed: z.boolean(),
      reviewedKey: z.string().optional(),
    }).refine(a => !a.confirmed || (a.shareLow !== null && a.shareBase !== null && a.shareHigh !== null && a.shareLow <= a.shareBase && a.shareBase <= a.shareHigh), { message: '确认容量预测须填写递增的三档本店获取份额' }).optional(),
    businessHours: z.array(z.enum(["lunch", "dinner", "lateNight"]))
      .refine((hours) => new Set(hours).size === hours.length, { message: "营业时段不能重复" }),
  }),
  locations: z.array(z.strictObject({
    id,
    name: z.string(),
    address: z.string(),
    lng: finite.min(-180).max(180),
    lat: finite.min(-90).max(90),
    deliveryRadius: positive,
    poi: z.array(z.string()),
    poiStats: nullable(z.strictObject({
      residential: z.number().int().nonnegative(),
      office: z.number().int().nonnegative(),
      school: z.number().int().nonnegative(),
      mall: z.number().int().nonnegative(),
      restaurant: z.number().int().nonnegative(),
      fetchedAt: nullable(nonnegative),
    })),
    competitors: z.string(),
    competitorList: z.array(z.strictObject({
      id,
      name: z.string(),
      distance: nonnegative,
      category: z.string(),
      monthlyOrders: nonnegative,
      avgTicket: nonnegative,
      rating: nonnegative.max(5),
      activities: z.string(),
      hours: z.string(),
      note: z.string(),
      sample: z.strictObject({
        platform: z.string().max(80), sampledAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        images: z.array(z.string().regex(/^[A-Za-z0-9_-]{16,64}$/)).max(12),
        observed: competitorSampleSchema,
        confirmed: competitorSampleSchema,
        sources: z.array(z.strictObject({
          images: z.array(z.string().regex(/^[A-Za-z0-9_-]{16,64}$/)).max(12),
          draft: competitorSampleSchema,
        })).max(720).optional(),
      }).optional(),
      menuSamples: z.array(z.strictObject({
        platform: z.string().trim().min(1).max(80),
        sampledAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        images: z.array(z.string().regex(/^[A-Za-z0-9_-]{16,64}$/)).max(12),
        observed: z.array(sampleProductSchema).max(360),
        confirmed: z.array(sampleProductSchema).max(360),
      })).optional(),
      hotProducts: z.array(z.strictObject({
        id, name: z.string(), actualPrice: nonnegative, monthlySales: nonnegative, note: z.string(),
      })),
    })),
    selected: z.boolean(),
    costs: z.strictObject({
      annualRent: nonnegative,
      rentPaymentMonths: z.union([z.literal(1), z.literal(3), z.literal(6), z.literal(12)]),
      deposit: nonnegative,
      depositRefundable: z.boolean(),
      transferFee: nonnegative,
      propertyFee: nonnegative,
      agencyFee: nonnegative,
      renovation: nonnegative,
      waterPrice: nonnegative,
      waterUsage: nonnegative,
      electricityPrice: nonnegative,
      electricityUsage: nonnegative,
      gasPrice: nonnegative,
      gasUsage: nonnegative,
      area: nonnegative,
      floor: z.string(),
      pickupConvenience: z.string(),
      conditions: z.string(),
    }),
  })),
  costs: z.strictObject({
    oneTime: z.strictObject({
      renovation: nonnegative, equipment: nonnegative, franchiseFee: nonnegative, transferFee: nonnegative,
      agencyFee: nonnegative, license: nonnegative, initialInventory: nonnegative, openingPromotion: nonnegative,
    }),
    monthlyFixed: z.strictObject({
      rent: nonnegative, utilities: nonnegative, property: nonnegative,
      network: nonnegative, garbage: nonnegative, other: nonnegative,
    }),
  }),
  staffing: z.strictObject({
    base: z.array(staffSchema),
    tiers: z.array(z.strictObject({ minMonthlyOrders: positive, members: z.array(staffSchema) })),
  }),
  materials: z.array(z.strictObject({
    id, name: z.string(), kind: z.enum(["ingredient", "packaging"]), unit: z.string(), unitCost: nonnegative, lossRate: ratio,
  })),
  products: z.array(z.strictObject({
    id, name: z.string(), price: nonnegative, packagingFee: nonnegative,
    recipe: z.array(recipeSchema), optionGroups: z.array(optionGroupSchema),
  })),
  baskets: z.array(z.strictObject({
    id, name: z.string(), items: z.array(z.strictObject({ productId: id, quantity: positive })), orderShare: percent,
  })),
  platformRules: z.strictObject({
    platform: z.literal("taobao-flash"),
    commissionRate: nullable(ratio),
    fixedServiceFee: nullable(nonnegative),
    customerDeliveryFee: nullable(nonnegative),
    deliveryPricing: nullable(z.discriminatedUnion("mode", [
      z.strictObject({ mode: z.literal("fixed"), feePerOrder: nonnegative }),
      z.strictObject({
        mode: z.literal("distance"),
        baseDistanceKm: positive,
        baseFee: nonnegative,
        tiers: z.array(z.strictObject({ fromKm: nonnegative, toKm: nullable(positive), stepKm: positive, feePerStep: nonnegative })),
        maxDistanceKm: positive,
        roundMode: z.literal("ceil"),
      }),
    ])),
    priceCharge: nullable(z.strictObject({
      freeBelow: nonnegative,
      tiers: z.array(z.strictObject({ upTo: nullable(positive), perAmount: positive, fee: nonnegative })),
    })),
    timeChargeBands: z.array(z.strictObject({
      startHour: nonnegative.max(24), endHour: nonnegative.max(24), fee: nonnegative, orderShare: ratio,
    })),
    deliveryFeeCapRate: nullable(ratio),
    minCommission: nullable(nonnegative),
    commissionBase: z.strictObject({
      includeProduct: z.boolean(), includePackagingFee: z.boolean(), includeDeliveryFee: z.boolean(),
    }),
    discountBeforeCommission: z.boolean(),
    confirmed: z.boolean(),
    source: z.strictObject({
      sourceUrl: nullable(z.string()),
      publishedAt: nullable(z.string()),
      fetchedAt: nullable(nonnegative),
      region: nullable(z.string()),
      confidence: nullable(z.string()),
      conflictNote: nullable(z.string()),
    }),
  }),
  activities: activitiesSchema,
  loss: z.strictObject({ orderLossRate: ratio, lossAmountPerOrder: nonnegative, confirmed: z.boolean() }),
  tax: z.strictObject({
    rate: ratio,
    base: z.enum(["productRevenue", "platformSettlement", "preTaxProfit", "custom"]),
    customBase: nullable(nonnegative),
    confirmed: z.boolean(),
  }),
  sales: z.array(z.strictObject({
    monthIndex: z.number().int().min(1).max(12),
    calendarMonth: nullable(month),
    naturalOrders: nonnegative,
    promotionBudget: nonnegative,
    promotionOrders: nonnegative,
    activities: nullable(activitiesSchema),
    naturalOrdersReference: nullable(z.string()),
  })),
  sweep: z.strictObject({ minOrders: nonnegative, maxOrders: nonnegative, step: positive }),
  annualForecast: nullable(annualForecastSchema),
  gameProgress: z.strictObject({
    completedLevels: z.array(z.union([
      z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5), z.literal(6),
    ])).refine((levels) => new Set(levels).size === levels.length, { message: "关卡不能重复" }),
  }),
  sceneProgress: z.strictObject({
    version: z.literal(1),
    cat: z.strictObject({ name: nullable(z.string().trim().min(1).max(20)), affinity: nonnegative.max(100), lastFedAt: nullable(nonnegative) }),
    plants: z.strictObject({ hall: plantSchema, kitchen: plantSchema }),
  }),
  deliveryDemand: nullable(z.strictObject({
    modelVersion: z.literal(2),
    subjects: z.array(demandSubjectSchema),
    locationId: id,
    radiusKm: positive,
    destinations: z.array(demandDestinationSchema),
    basketPreferences: nullable(z.partialRecord(
      z.enum(["students", "residents", "workers", "shoppers", "other"]),
      z.record(id, ratio),
    )),
    preferencesConfirmed: z.boolean(),
    analyzedAt: nullable(nonnegative),
    distanceMix: distanceMixSchema,
    poiSearch: nullable(poiSearchRecordSchema).optional(),
  })),
}).superRefine((store, ctx) => {
  const collections: Array<[string, Array<{ id: string }>]> = [
    ["locations", store.locations], ["materials", store.materials], ["products", store.products],
    ["baskets", store.baskets], ["activities.list", store.activities.list],
  ];
  for (const [path, values] of collections) {
    if (!unique(values, (value) => value.id)) ctx.addIssue({ code: "custom", path: path.split("."), message: "id 必须唯一" });
  }
  const staff = [...store.staffing.base, ...store.staffing.tiers.flatMap((tier) => tier.members)];
  if (!unique(staff, (value) => value.id)) ctx.addIssue({ code: "custom", path: ["staffing"], message: "人员 id 必须唯一" });
  if (!store.staffing.tiers.every((tier, index, tiers) => index === 0 || tiers[index - 1].minMonthlyOrders < tier.minMonthlyOrders)) {
    ctx.addIssue({ code: "custom", path: ["staffing", "tiers"], message: "用工阶梯门槛必须唯一且严格升序" });
  }
  const groups = store.products.flatMap((product) => product.optionGroups);
  const options = groups.flatMap((group) => group.options);
  if (!unique(groups, (value) => value.id)) ctx.addIssue({ code: "custom", path: ["products"], message: "选项组 id 必须唯一" });
  if (!unique(options, (value) => value.id)) ctx.addIssue({ code: "custom", path: ["products"], message: "选项 id 必须唯一" });
  if (store.locations.filter((location) => location.selected).length > 1) {
    ctx.addIssue({ code: "custom", path: ["locations"], message: "最多选择一个地址" });
  }
  const competitors = store.locations.flatMap((location) => location.competitorList);
  if (!unique(competitors, (value) => value.id)) {
    ctx.addIssue({ code: "custom", path: ["locations"], message: "竞店 id 必须唯一" });
  }
  const hotProducts = competitors.flatMap((competitor) => competitor.hotProducts);
  if (!unique(hotProducts, (value) => value.id)) {
    ctx.addIssue({ code: "custom", path: ["locations"], message: "竞店热销商品 id 必须唯一" });
  }
  for (const [productIndex, product] of store.products.entries()) {
    const recipes = [product.recipe, ...product.optionGroups.flatMap((group) => group.options.map((option) => option.recipe))];
    if (recipes.some((recipe) => !unique(recipe, (item) => item.materialId))) {
      ctx.addIssue({ code: "custom", path: ["products", productIndex], message: "单个配方的 materialId 不能重复" });
    }
  }

  const materialIds = new Set(store.materials.map((value) => value.id));
  const productIds = new Set(store.products.map((value) => value.id));
  const basketIds = new Set(store.baskets.map((value) => value.id));
  const activityIds = new Set(store.activities.list.map((value) => value.id));
  const recipeItems = store.products.flatMap((product) => [
    ...product.recipe,
    ...product.optionGroups.flatMap((group) => group.options.flatMap((option) => option.recipe)),
  ]);
  if (recipeItems.some((item) => !materialIds.has(item.materialId))) {
    ctx.addIssue({ code: "custom", path: ["products"], message: "配方引用的物料不存在" });
  }
  if (store.baskets.some((basket) => basket.items.some((item) => !productIds.has(item.productId)))) {
    ctx.addIssue({ code: "custom", path: ["baskets"], message: "购物篮引用的商品不存在" });
  }
  if (store.activities.stackOrder.some((activityId) => !activityIds.has(activityId)) || new Set(store.activities.stackOrder).size !== store.activities.stackOrder.length) {
    ctx.addIssue({ code: "custom", path: ["activities", "stackOrder"], message: "活动叠加引用无效或重复" });
  }
  if (store.sales.length !== 0 && (store.sales.length !== 12 || !store.sales.every((sale, index) => sale.monthIndex === index + 1))) {
    ctx.addIssue({ code: "custom", path: ["sales"], message: "sales 必须为空或按序覆盖 1..12 月" });
  }

  const demand = store.deliveryDemand;
  if (!demand) return;
  if (demand.distanceMix.confirmed && demand.poiSearch && !demand.poiSearch.complete
    && (!canAcceptPoiSample(demand.poiSearch) || demand.poiSearch.acceptedSampleAt === null)) {
    ctx.addIssue({ code: "custom", path: ["deliveryDemand", "poiSearch"], message: "确认模型需要搜索完成或明确接受非全量样本" });
  }
  const selected = store.locations.find((location) => location.selected);
  if (!selected || demand.locationId !== selected.id) {
    ctx.addIssue({ code: "custom", path: ["deliveryDemand", "locationId"], message: "配送需求必须匹配当前选址" });
  }
  if (!unique(demand.destinations, (value) => value.id)) {
    ctx.addIssue({ code: "custom", path: ["deliveryDemand", "destinations"], message: "目的地 id 必须唯一" });
  }
  const members = demand.subjects.flatMap(s => s.destinationIds);
  if (demand.distanceMix.confirmed && demand.subjects.some(s =>
    !demand.destinations.some(d => d.id === s.representativeDestinationId && d.enabled)
    && demand.destinations.some(d => s.destinationIds.includes(d.id) && d.enabled))) {
    ctx.addIssue({ code: "custom", path: ["deliveryDemand", "subjects"], message: "启用主体的代表点必须启用" });
  }
  if (!unique(demand.subjects, s => s.id) || members.length !== demand.destinations.length || new Set(members).size !== members.length
    || demand.subjects.some(s => s.destinationIds.some(member => !demand.destinations.some(d => d.id === member && d.kind === s.kind)))) {
    ctx.addIssue({ code: "custom", path: ["deliveryDemand", "subjects"], message: "每个目的地必须恰属于一个同类主体" });
  }
  if (demand.distanceMix.confirmed && demand.subjects.some(s => s.scale.mode === "exact" && !(s.scale.value !== null && s.scale.value > 0))) {
    ctx.addIssue({ code: "custom", path: ["deliveryDemand", "subjects"], message: "确认分析时精确规模必须大于 0" });
  }
  const preferences = demand.basketPreferences;
  const buckets = ["students", "residents", "workers", "shoppers", "other"] as const;
  for (const bucket of demand.preferencesConfirmed ? buckets : buckets.filter((key) => preferences?.[key])) {
    const weights = preferences?.[bucket];
    if (!weights || Object.keys(weights).some((basketId) => !basketIds.has(basketId)) || (demand.preferencesConfirmed && !isTotal(Object.values(weights), 1, 0.005))) {
      ctx.addIssue({ code: "custom", path: ["deliveryDemand", "basketPreferences", bucket], message: "购物篮偏好引用或合计无效" });
    }
  }
});

export type V5MerchantStore = z.infer<typeof merchantStoreV5Schema>;

export const REPORT_DIMENSION_IDS = ["capital", "profitability", "demand", "unitEconomics", "execution"] as const;

export const aiReportSchema = z.strictObject({
  feasibility: z.enum(["较可行", "谨慎考虑", "风险较高", "信息不足"]),
  headline: z.string(),
  dimensions: z.array(z.strictObject({
    id: z.enum(REPORT_DIMENSION_IDS),
    status: z.enum(["ready", "attention", "risk"]),
    headline: z.string(),
    explanation: z.string(),
    evidence: z.array(z.string()),
  })),
  topActions: z.array(z.strictObject({
    priority: z.union([z.literal(1), z.literal(2), z.literal(3)]),
    action: z.string(),
    reason: z.string(),
    metric: z.string(),
  })).max(3),
}).superRefine((report, ctx) => {
  if (report.dimensions.length !== REPORT_DIMENSION_IDS.length
    || new Set(report.dimensions.map((dimension) => dimension.id)).size !== REPORT_DIMENSION_IDS.length) {
    ctx.addIssue({ code: "custom", path: ["dimensions"], message: "五个维度必须各出现一次" });
  }
});

const persistedIdSchema = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);

export const storeSnapshotSchema = z.strictObject({
  id: persistedIdSchema,
  storeId: persistedIdSchema,
  createdAt: z.number().finite(),
  label: z.string(),
  input: merchantStoreV5Schema,
  scenarios: z.array(z.strictObject({
    id: z.string(),
    label: z.string(),
    monthIndex: z.number().int().min(1).max(12),
    naturalOrders: z.number().finite(),
    promotionOrders: z.number().finite(),
    totalOrders: z.number().finite(),
    avgContributionProfit: z.number().finite(),
    monthlyNetProfit: z.number().finite(),
    breakevenOrders: z.number().finite(),
    tax: z.number().finite(),
  })),
  report: aiReportSchema.optional(),
});

export const storedAiReportSchema = z.strictObject({
  storeId: persistedIdSchema,
  generatedAt: z.number().finite(),
  inputHash: z.string(),
  report: aiReportSchema,
});

export const advisorConversationSchema = z.strictObject({
  storeId: persistedIdSchema,
  messages: z.array(z.strictObject({
    id: persistedIdSchema,
    role: z.enum(["user", "assistant"]),
    content: z.string(),
    createdAt: z.number().finite(),
  })).max(100),
  createdAt: z.number().finite(),
  updatedAt: z.number().finite(),
});
export type AnnualForecastDraft = z.infer<typeof annualForecastDraftSchema>;
export type AnnualSalesForecast = z.infer<typeof annualForecastSchema>;
