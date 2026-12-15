/**
 * 外卖开店模拟器 — 物料库与菜单配方纯函数层
 * 每家店独立维护食材/包装耗材；商品成本由配方派生，不存在手填成本。
 * 选项组（任选 N 种不重复）成本按等概率平均估算：组成本 = 选项平均成本 × selectCount。
 * 纯函数、无副作用；金额中间求和用原始数值，出口统一 roundMoney 两位小数。
 * 引用保护：被菜单（含选项组配方）引用的物料、被购物篮引用的商品禁止删除（由 UI 拦截）。
 */
import type { MerchantStore, ProductKind, StoreBasket, StoreMaterial, StoreProduct } from "./types";
import { roundMoney } from "./numbers";

/** 单个菜单商品的成本拆解 */
export interface ProductCost {
  foodCost: number; // 食材原成本（不含损耗）
  lossCost: number; // 食材损耗
  packagingCost: number; // 包装耗材（含包装损耗）
  totalCost: number;
}

export interface RecipeValidation {
  valid: boolean;
  errors: string[];
}

/** 配方数量约束：>0 且最多 3 位小数 */
const validQuantity = (q: unknown): q is number => Number.isFinite(q) && (q as number) > 0 && Math.round((q as number) * 1000) === (q as number) * 1000;

/** 单条配方行的成本累计（按物料类型分桶） */
function accumulateRecipe(
  recipe: { materialId: string; quantity: number }[],
  map: Map<string, StoreMaterial>,
  buckets: { food: number; loss: number; packaging: number },
) {
  for (const item of recipe) {
    const m = map.get(item.materialId);
    if (!m || !validQuantity(item.quantity)) continue;
    if (m.kind === "packaging") {
      buckets.packaging += m.unitCost * item.quantity * (1 + (m.lossRate || 0));
    } else {
      buckets.food += m.unitCost * item.quantity;
      buckets.loss += m.unitCost * item.quantity * (m.lossRate || 0);
    }
  }
}

/**
 * 由配方派生商品成本：
 * - 固定配方按物料类型分桶汇总（食材原成本/损耗/包装含损耗）
 * - 每个选项组：选项平均成本 × selectCount（等概率估算，界面需标注）
 * 失效物料引用与非法数量按 0 计（完整度校验由 validateProductRecipe 负责）。
 */
export function calculateProductCost(product: StoreProduct, materials: StoreMaterial[]): ProductCost {
  const map = new Map(materials.map((m) => [m.id, m]));
  const fixed = { food: 0, loss: 0, packaging: 0 };
  accumulateRecipe(product?.recipe ?? [], map, fixed);

  let food = fixed.food;
  let loss = fixed.loss;
  let packaging = fixed.packaging;

  for (const group of product?.optionGroups ?? []) {
    const n = group.options.length;
    if (n === 0) continue;
    const buckets = { food: 0, loss: 0, packaging: 0 };
    for (const opt of group.options) accumulateRecipe(opt.recipe ?? [], map, buckets);
    const count = validQuantity(group.selectCount) ? group.selectCount : 1;
    food += (buckets.food / n) * count;
    loss += (buckets.loss / n) * count;
    packaging += (buckets.packaging / n) * count;
  }

  return {
    foodCost: roundMoney(food),
    lossCost: roundMoney(loss),
    packagingCost: roundMoney(packaging),
    totalCost: roundMoney(food + loss + packaging),
  };
}

/** 校验单段配方（固定配方或选项配方）：引用有效、数量合法；ingredientRequirement 由调用方决定 */
function validateRecipePart(
  recipe: { materialId: string; quantity: number }[],
  map: Map<string, StoreMaterial>,
  label: string,
  errors: string[],
): { hasValidRef: boolean; hasIngredient: boolean } {
  let hasValidRef = false;
  let hasIngredient = false;
  if (recipe.length === 0) errors.push(`${label}配方为空`);
  if (new Set(recipe.map((item) => item.materialId)).size !== recipe.length) errors.push(`${label}配方物料不能重复`);
  for (const item of recipe) {
    const m = map.get(item.materialId);
    if (!m) {
      errors.push(`${label}存在失效的物料引用`);
      continue;
    }
    hasValidRef = true;
    if (!validQuantity(item.quantity)) {
      errors.push(`${label}「${m.name}」数量必须大于 0 且最多 3 位小数`);
    }
    if (m.kind === "ingredient") hasIngredient = true;
  }
  return { hasValidRef, hasIngredient };
}

/**
 * 配方完整度：
 * - 食材要求：固定配方或任一选项组配方中至少有 1 项有效食材（有选项组食材时固定配方可只含包装甚至为空）
 * - 引用有效、数量合法
 * - 选项组：1 ≤ selectCount ≤ options.length（整数）、每个选项配方非空且引用/数量合法。
 */
export function validateProductRecipe(product: StoreProduct, materials: StoreMaterial[]): RecipeValidation {
  const errors: string[] = [];
  const map = new Map(materials.map((m) => [m.id, m]));
  const recipe = product?.recipe ?? [];
  const groups = product?.optionGroups ?? [];

  /** 任一选项组配方里存在有效食材引用 */
  const groupsHaveIngredient = groups.some((g) =>
    (g.options ?? []).some((o) =>
      (o.recipe ?? []).some((item) => {
        const m = map.get(item.materialId);
        return !!m && m.kind === "ingredient";
      }),
    ),
  );

  if (recipe.length === 0 && !groupsHaveIngredient) errors.push("配方为空");

  // 固定配方段错误（「配方为空」已由上面统一判断）
  const fixedErrors: string[] = [];
  const fixed = validateRecipePart(recipe, map, "", fixedErrors);
  for (const e of fixedErrors) if (e !== "配方为空") errors.push(e);
  if (recipe.length > 0 && !fixed.hasValidRef) errors.push("配方没有有效物料");
  if (recipe.length > 0 && !fixed.hasIngredient && !groupsHaveIngredient) {
    errors.push("配方至少需要 1 项食材");
  }

  for (const group of groups) {
    const label = `选项组「${group.name || "未命名"}」`;
    const n = (group.options ?? []).length;
    if (n === 0) {
      errors.push(`${label}没有可选项`);
      continue;
    }
    if (!Number.isInteger(group.selectCount) || group.selectCount < 1 || group.selectCount > n) {
      errors.push(`${label}选择数量需为 1~${n} 的整数（组内不可重复选择）`);
    }
    for (const opt of group.options ?? []) {
      validateRecipePart(opt.recipe ?? [], map, `${label}选项「${opt.name || "未命名"}」`, errors);
    }
  }

  return { valid: errors.length === 0, errors };
}

/**
 * 自动判断商品类型（唯一规则，人工与 AI 共用，不再手动选择）：
 * - 固定配方 ≥2 种食材（包装不计、重复引用去重）或存在选项组 → combo
 * - 其余（1 种或 0 种食材且无选项组）→ single
 */
export function inferProductKind(product: StoreProduct, materials: StoreMaterial[]): ProductKind {
  if ((product?.optionGroups ?? []).length > 0) return "combo";
  const map = new Map(materials.map((m) => [m.id, m]));
  const ingredientIds = new Set<string>();
  for (const item of product?.recipe ?? []) {
    const m = map.get(item.materialId);
    if (m && m.kind === "ingredient") ingredientIds.add(m.id);
  }
  return ingredientIds.size >= 2 ? "combo" : "single";
}

/** 引用某物料的菜单商品（含选项组配方；删除保护） */
export function productsUsingMaterial(materialId: string, products: StoreProduct[]): StoreProduct[] {
  const inRecipe = (recipe: { materialId: string }[] | undefined) => (recipe ?? []).some((r) => r.materialId === materialId);
  return (products ?? []).filter((p) => inRecipe(p?.recipe) || (p?.optionGroups ?? []).some((g) => (g.options ?? []).some((o) => inRecipe(o.recipe))));
}

/** 引用某商品的购物篮（删除保护） */
export function basketsUsingProduct(productId: string, baskets: StoreBasket[]): StoreBasket[] {
  return (baskets ?? []).filter((b) => (b?.items ?? []).some((i) => i.productId === productId));
}

/** 菜单整体就绪：有商品且每个商品配方完整（利润计算与第 4 关通关的门禁） */
export function hasCompleteMenu(store: Pick<MerchantStore, "products" | "materials">): boolean {
  const products = store?.products ?? [];
  if (products.length === 0) return false;
  const materials = store?.materials ?? [];
  return products.every((p) => validateProductRecipe(p, materials).valid);
}

/** 整菜单覆盖复制：深拷贝来源的物料/商品/购物篮，清空客群购物篮偏好（菜单变更后偏好须重做）。 */
export function applyCopiedMenu(
  current: MerchantStore,
  source: Pick<MerchantStore, "materials" | "products" | "baskets">,
): MerchantStore {
  const demand = current.deliveryDemand;
  return {
    ...current,
    materials: structuredClone(source.materials),
    products: structuredClone(source.products),
    baskets: structuredClone(source.baskets),
    ...(demand ? { deliveryDemand: { ...demand, basketPreferences: null, preferencesConfirmed: false } } : {}),
  };
}
