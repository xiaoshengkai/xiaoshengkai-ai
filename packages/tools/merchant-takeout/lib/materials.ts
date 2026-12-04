/**
 * 外卖开店模拟器 — 物料库与菜单配方纯函数层
 * 每家店独立维护食材/包装耗材；商品成本由配方派生，不存在手填成本。
 * 纯函数、无副作用；金额中间求和用原始数值，出口统一 roundMoney 两位小数。
 * 引用保护：被菜单引用的物料、被购物篮引用的商品禁止删除（由 UI 拦截）。
 */
import type { MerchantStore, StoreBasket, StoreMaterial, StoreProduct } from "./types";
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

/**
 * 由配方派生商品成本：
 * - 食材原成本 = Σ ingredient.unitCost × quantity
 * - 食材损耗 = Σ ingredient.unitCost × quantity × lossRate
 * - 包装成本 = Σ packaging.unitCost × quantity × (1 + lossRate)
 * 失效物料引用与非法数量按 0 计（完整度校验由 validateProductRecipe 负责）。
 */
export function calculateProductCost(product: StoreProduct, materials: StoreMaterial[]): ProductCost {
  const map = new Map(materials.map((m) => [m.id, m]));
  let foodCost = 0;
  let lossCost = 0;
  let packagingCost = 0;
  for (const item of product?.recipe ?? []) {
    const m = map.get(item.materialId);
    if (!m || !validQuantity(item.quantity)) continue;
    if (m.kind === "packaging") {
      packagingCost += m.unitCost * item.quantity * (1 + (m.lossRate || 0));
    } else {
      foodCost += m.unitCost * item.quantity;
      lossCost += m.unitCost * item.quantity * (m.lossRate || 0);
    }
  }
  return {
    foodCost: roundMoney(foodCost),
    lossCost: roundMoney(lossCost),
    packagingCost: roundMoney(packagingCost),
    totalCost: roundMoney(foodCost + lossCost + packagingCost),
  };
}

/** 配方完整度：至少 1 项食材；引用有效；数量合法 */
export function validateProductRecipe(product: StoreProduct, materials: StoreMaterial[]): RecipeValidation {
  const errors: string[] = [];
  const recipe = product?.recipe ?? [];
  const map = new Map(materials.map((m) => [m.id, m]));
  if (recipe.length === 0) {
    errors.push("配方为空");
  }
  let hasIngredient = false;
  let hasValidRef = false;
  for (const item of recipe) {
    const m = map.get(item.materialId);
    if (!m) {
      errors.push("存在失效的物料引用");
      continue;
    }
    hasValidRef = true;
    if (!validQuantity(item.quantity)) {
      errors.push(`「${m.name}」数量必须大于 0 且最多 3 位小数`);
    }
    if (m.kind === "ingredient") hasIngredient = true;
  }
  if (recipe.length > 0 && !hasValidRef) errors.push("配方没有有效物料");
  if (recipe.length > 0 && !hasIngredient) errors.push("配方至少需要 1 项食材");
  return { valid: errors.length === 0, errors };
}

/** 引用某物料的菜单商品（删除保护） */
export function productsUsingMaterial(materialId: string, products: StoreProduct[]): StoreProduct[] {
  return (products ?? []).filter((p) => (p?.recipe ?? []).some((r) => r.materialId === materialId));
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
