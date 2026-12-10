import type { AiReport, MerchantStore, StoreMaterial, StoreProduct } from "../merchant-takeout/lib/types";

export function completeReport(): AiReport {
  return {
    feasibility: "较可行",
    headline: "整体可行",
    dimensions: (["capital", "profitability", "demand", "unitEconomics", "execution"] as const).map((id) => ({
      id, status: "ready", headline: id, explanation: "数据正常", evidence: [],
    })),
    topActions: [],
  };
}

/**
 * 测试夹具助手：单食材 + 可选单包装的简单商品。
 * 对齐旧字段语义：foodCost=ingredientCost、lossCost=ingredientCost×lossRate、packagingCost=packagingCost。
 * 会把对应物料追加进 store.materials（返回商品对象）。
 */
export function simpleProduct(
  store: MerchantStore,
  id: string,
  name: string,
  price: number,
  ingredientCost: number,
  lossRate = 0,
  packagingCost = 0,
  packagingFee = 0,
): StoreProduct {
  const ingId = `${id}-ing`;
  const materials: StoreMaterial[] = [
    { id: ingId, name: `${name}料`, kind: "ingredient", unit: "份", unitCost: ingredientCost, lossRate },
  ];
  const recipe: Array<{ materialId: string; quantity: number }> = [{ materialId: ingId, quantity: 1 }];
  if (packagingCost > 0) {
    const packId = `${id}-pack`;
    materials.push({ id: packId, name: `${name}包装`, kind: "packaging", unit: "个", unitCost: packagingCost, lossRate: 0 });
    recipe.push({ materialId: packId, quantity: 1 });
  }
  store.materials = [...(store.materials ?? []), ...materials];
  return { id, name, price, packagingFee, recipe, optionGroups: [] };
}

/** 直接构造物料 */
export function mat(id: string, unitCost: number, lossRate = 0, kind: StoreMaterial["kind"] = "ingredient", unit = "份"): StoreMaterial {
  return { id, name: id, kind, unit, unitCost, lossRate };
}

/** 直接构造商品（自管配方） */
export function product(
  id: string,
  name: string,
  price: number,
  recipe: Array<{ materialId: string; quantity: number }>,
  packagingFee = 0,
  type: StoreProduct["type"] = "single",
): StoreProduct {
  return { id, type, name, price, packagingFee, recipe, optionGroups: [] };
}
