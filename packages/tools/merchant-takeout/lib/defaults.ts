import { randomUUID } from "node:crypto";
import type { EvidenceTarget, FieldEvidence, MerchantStore, ProductRecipeItem, StaffMember, StaffingTier, StoreMaterial, StoreProduct } from "./types";
import { inferProductKind } from "./materials";

const withStaffId = (m: StaffMember): StaffMember => (m.id ? m : { ...m, id: randomUUID() });

/** 旧商品 → 新模型：保留名称/售价/顾客包装费，清空成本与配方（dataVersion<2 迁移用） */
function migrateProduct(raw: unknown): StoreProduct {
  const p = (raw ?? {}) as Record<string, unknown>;
  const name = typeof p.name === "string" ? p.name : "";
  const recipe: ProductRecipeItem[] = Array.isArray(p.recipe)
    ? (p.recipe as Array<Record<string, unknown>>)
        .map((r) => {
          const quantity = Number(r?.quantity);
          return { materialId: String(r?.materialId ?? ""), quantity: Number.isFinite(quantity) ? quantity : 0 };
        })
        .filter((r) => r.materialId !== "")
    : [];
  return {
    id: String(p.id ?? ""),
    type: name.includes("套餐") ? "combo" : "single",
    name,
    price: Number(p.price ?? 0) || 0,
    packagingFee: Number(p.packagingFee ?? 0) || 0,
    recipe,
    optionGroups: Array.isArray(p.optionGroups) ? (p.optionGroups as StoreProduct["optionGroups"]) : [],
  };
}

/** 清理商品成本证据（成本改由物料配方派生，不再有商品级证据目标） */
function cleanProductEvidence(evidence: Partial<Record<EvidenceTarget, FieldEvidence>> | undefined): Partial<Record<EvidenceTarget, FieldEvidence>> | undefined {
  if (!evidence) return evidence;
  const cleaned: Partial<Record<EvidenceTarget, FieldEvidence>> = {};
  for (const [key, value] of Object.entries(evidence)) {
    if (key.startsWith("product:") && (key.endsWith(":ingredientCost") || key.endsWith(":lossRate"))) continue;
    cleaned[key as EvidenceTarget] = value;
  }
  return cleaned;
}

/** 判断吃货卡是否为新模型（含 threshold 字段）；旧 base/boost/expand 模型迁移时删除 */
function isLegacyFoodieCard(a: unknown): boolean {
  const act = (a ?? {}) as Record<string, unknown>;
  return act.type === "superFoodieCard" && !("threshold" in act);
}

/**
 * 规范化店铺：
 * 1. 为缺稳定 ID 的基础人员与阶梯人员补 UUID（旧数据兼容）。
 * 2. dataVersion<2：迁移商品模型（删旧成本字段、空配方）、补 materials 数组、清理商品成本证据。
 * 3. dataVersion<3：删除旧模型（base/boost/expand）超级吃货卡——新规则为商家阶梯补贴+平台触发跟补，
 *    旧券自动换算易生成错误补贴，删除后由用户按新规则重新添加；其他活动保留。
 * 幂等：v3 数据不重复迁移；不创建 fieldEvidence、不改任何业务数值。
 */
export function normalizeStore(store: MerchantStore): MerchantStore {
  const base = (store.staffing?.base ?? []).map(withStaffId);
  const tiers = (store.staffing?.tiers ?? []).map(
    (t: StaffingTier): StaffingTier => ({ ...t, members: (t.members ?? []).map(withStaffId) }),
  );
  let next: MerchantStore = { ...store, staffing: { base, tiers } };

  const raw = store as unknown as Record<string, unknown>;
  const version = Number(raw.dataVersion ?? 1);
  if (version < 2) {
    const products = (store.products ?? []).map(migrateProduct);
    const materials: StoreMaterial[] = Array.isArray(raw.materials) ? (raw.materials as StoreMaterial[]) : [];
    const fieldEvidence = cleanProductEvidence(store.fieldEvidence);
    next = { ...next, products, materials, fieldEvidence, dataVersion: 2 };
  }
  if (version < 3) {
    const oldActivities = next.activities;
    if (oldActivities && Array.isArray(oldActivities.list)) {
      const removed = new Set(
        oldActivities.list.filter((a) => isLegacyFoodieCard(a)).map((a) => (a as { id: string }).id),
      );
      if (removed.size > 0) {
        next = {
          ...next,
          activities: {
            list: oldActivities.list.filter((a) => !removed.has((a as { id: string }).id)),
            stackOrder: (oldActivities.stackOrder ?? []).filter((id) => !removed.has(id)),
          },
        };
      }
    }
    next = { ...next, dataVersion: 3 };
  }
  // 防御：任何版本都保证 materials 数组存在
  if (!Array.isArray(next.materials)) next = { ...next, materials: [] };
  // 商品类型自动判断（单一规则 inferProductKind）：固定配方或选项组有效的商品重算 type；两者皆空的旧迁移态保持不动
  if (Array.isArray(next.products)) {
    next = {
      ...next,
      products: next.products.map((p) =>
        (p.recipe ?? []).length > 0 || (p.optionGroups ?? []).length > 0
          ? { ...p, type: inferProductKind(p, next.materials) }
          : p,
      ),
    };
  }
  return next;
}

/**
 * 创建空店铺默认对象：id 用 crypto.randomUUID()，status 默认 simulation，各子模型置空（含物料库）。
 * 仅模拟中状态第一版完整实现，筹备/试营业/经营中仅保留字段。
 */
export function createEmptyStore(name: string): MerchantStore {
  const now = Date.now();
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
    materials: [],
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
      list: [],
      stackOrder: [],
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
    dataVersion: 3,
  };
}
