import { randomUUID } from "node:crypto";
import type { MerchantStore, StaffMember, StaffingTier } from "./types";

const withStaffId = (m: StaffMember): StaffMember => (m.id ? m : { ...m, id: randomUUID() });

/**
 * 规范化店铺：为缺稳定 ID 的基础人员与阶梯人员补 UUID（旧数据兼容）。
 * 幂等：已有 ID 保持不变；不创建 fieldEvidence、不改任何业务数值。
 */
export function normalizeStore(store: MerchantStore): MerchantStore {
  const base = (store.staffing?.base ?? []).map(withStaffId);
  const tiers = (store.staffing?.tiers ?? []).map(
    (t: StaffingTier): StaffingTier => ({ ...t, members: (t.members ?? []).map(withStaffId) }),
  );
  return { ...store, staffing: { base, tiers } };
}

/**
 * 创建空店铺默认对象：id 用 crypto.randomUUID()，status 默认 simulation，各子模型置空。
 * 仅模拟中状态第一版完整实现，筹备/试营业/经营中仅保留字段。
 */
export function createEmptyStore(name: string): MerchantStore {
  const now = Date.now();
  const foodieCardId = randomUUID();
  return {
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
    products: [],
    baskets: [],
    platformRules: {
      platform: "taobao-flash",
      commissionBase: { includeProduct: true, includePackagingFee: false, includeDeliveryFee: false },
      discountBeforeCommission: false,
      confirmed: false,
      source: {},
    },
    activities: {
      list: [{ id: foodieCardId, type: "superFoodieCard", mode: "base", boostAmount: 0, faceValue: 5 }],
      stackOrder: [foodieCardId],
    },
    loss: { orderLossRate: 0, lossAmountPerOrder: 0, confirmed: false },
    tax: { rate: 0, base: "preTaxProfit", confirmed: false },
    sales: [],
    sweep: { minOrders: 500, maxOrders: 3000, step: 100 },
    annualForecast: undefined,
    gameProgress: { completedLevels: [] },
    sceneProgress: {
      version: 1,
      cat: { affinity: 0 },
      plants: {
        hall: { level: 0, waterCount: 0 },
        kitchen: { level: 0, waterCount: 0 },
      },
    },
    dataVersion: 1,
  };
}
