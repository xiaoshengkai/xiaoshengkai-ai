import { randomUUID } from "node:crypto";
import { merchantStoreV5Schema, type V5MerchantStore } from "./schema";

/**
 * 创建空店铺默认对象：id 用 crypto.randomUUID()，status 默认 simulation，各子模型置空（含物料库）。
 * 仅模拟中状态第一版完整实现，筹备/试营业/经营中仅保留字段。
 */
export function createEmptyStore(name: string): V5MerchantStore {
  const now = Date.now();
  return merchantStoreV5Schema.parse({
    schemaVersion: 5,
    id: randomUUID(),
    createdAt: now,
    updatedAt: now,
    status: "simulation",
    profile: {
      name,
      stage: "first-time",
      category: "",
      tags: [],
      city: "",
      availableCapital: 0,
      workingCapital: 0,
      targetNetProfit: 0,
      experience: "",
      riskNotes: "",
      promotionBudgetCap: 0,
      openMonth: "",
      audience: { students: 0, workers: 0, residents: 0, shoppers: 0, other: 0, confirmed: false },
      businessHours: [],
    },
    locations: [],
    costs: {
      oneTime: {
        renovation: 0,
        equipment: 0,
        franchiseFee: 0,
        transferFee: 0,
        agencyFee: 0,
        license: 0,
        initialInventory: 0,
        openingPromotion: 0,
      },
      monthlyFixed: {
        rent: 0,
        utilities: 0,
        property: 0,
        network: 0,
        garbage: 0,
        other: 0,
      },
    },
    staffing: { base: [], tiers: [] },
    materials: [],
    products: [],
    baskets: [],
    platformRules: {
      platform: "taobao-flash",
      commissionRate: null,
      fixedServiceFee: null,
      customerDeliveryFee: null,
      deliveryPricing: null,
      priceCharge: null,
      timeChargeBands: [],
      deliveryFeeCapRate: null,
      minCommission: null,
      commissionBase: { includeProduct: true, includePackagingFee: false, includeDeliveryFee: false },
      discountBeforeCommission: false,
      confirmed: false,
      source: { sourceUrl: null, publishedAt: null, fetchedAt: null, region: null, confidence: null, conflictNote: null },
    },
    activities: {
      list: [],
      stackOrder: [],
    },
    loss: { orderLossRate: 0, lossAmountPerOrder: 0, confirmed: false },
    tax: { rate: 0, base: "preTaxProfit", customBase: null, confirmed: false },
    sales: [],
    sweep: { minOrders: 500, maxOrders: 3000, step: 100 },
    annualForecast: null,
    gameProgress: { completedLevels: [] },
    sceneProgress: {
      version: 1,
      cat: { name: null, affinity: 0, lastFedAt: null },
      plants: {
        hall: { level: 0, waterCount: 0, lastWateredAt: null },
        kitchen: { level: 0, waterCount: 0, lastWateredAt: null },
      },
    },
    deliveryDemand: null,
  });
}
