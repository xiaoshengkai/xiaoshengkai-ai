import test from "node:test";
import assert from "node:assert/strict";
import { createEmptyStore, normalizeStore } from "../merchant-takeout/lib/defaults";
import type { MerchantStore, StoreBasket, StoreMaterial, StoreProduct } from "../merchant-takeout/lib/types";
import {
  calculateProductCost,
  validateProductRecipe,
  productsUsingMaterial,
  basketsUsingProduct,
  hasCompleteMenu,
} from "../merchant-takeout/lib/materials";

const mat = (id: string, name: string, kind: StoreMaterial["kind"], unitCost: number, lossRate = 0, unit = "份"): StoreMaterial => ({
  id,
  name,
  kind,
  unit,
  unitCost,
  lossRate,
});

const prod = (id: string, name: string, price: number, recipe: { materialId: string; quantity: number }[], packagingFee = 0, type: StoreProduct["type"] = "single"): StoreProduct => ({
  id,
  type,
  name,
  price,
  packagingFee,
  recipe,
});

function store(materials: StoreMaterial[], products: StoreProduct[], baskets: StoreBasket[] = []): MerchantStore {
  const s = createEmptyStore("物料店");
  s.materials = materials;
  s.products = products;
  s.baskets = baskets;
  return s;
}

test("calculateProductCost 配方按食材/损耗/包装分别汇总", () => {
  const materials = [
    mat("wing", "翅根", "ingredient", 1.8, 0.05, "个"),
    mat("boneless", "无骨", "ingredient", 0.9, 0.1, "块"),
    mat("box", "餐盒", "packaging", 0.6, 0, "个"),
  ];
  const product = prod("p1", "主推套餐", 19.9, [
    { materialId: "wing", quantity: 2 },
    { materialId: "boneless", quantity: 3 },
    { materialId: "box", quantity: 1 },
  ], 1, "combo");
  assert.deepEqual(calculateProductCost(product, materials), {
    foodCost: 6.3,
    lossCost: 0.45,
    packagingCost: 0.6,
    totalCost: 7.35,
  });
});

test("calculateProductCost 支持小数数量与包装损耗", () => {
  const materials = [
    mat("chicken", "鸡肉", "ingredient", 0.04, 0.1, "克"),
    mat("sauce", "酱料", "ingredient", 3, 0, "包"),
    mat("bag", "纸袋", "packaging", 0.3, 0.2, "个"),
  ];
  const product = prod("p1", "小吃", 10, [
    { materialId: "chicken", quantity: 150 },
    { materialId: "sauce", quantity: 0.5 },
    { materialId: "bag", quantity: 2 },
  ]);
  // 食材 6+1.5=7.5；损耗 0.6+0=0.6；包装 0.3×2×1.2=0.72
  const c = calculateProductCost(product, materials);
  assert.equal(c.foodCost, 7.5);
  assert.equal(c.lossCost, 0.6);
  assert.equal(c.packagingCost, 0.72);
  assert.equal(c.totalCost, 8.82);
});

test("calculateProductCost 失效引用与非法数量按 0 计", () => {
  const materials = [mat("rice", "米饭", "ingredient", 2)];
  const product = prod("p1", "饭", 10, [
    { materialId: "ghost", quantity: 1 },
    { materialId: "rice", quantity: -1 },
    { materialId: "rice", quantity: 0 },
  ]);
  assert.deepEqual(calculateProductCost(product, materials), {
    foodCost: 0,
    lossCost: 0,
    packagingCost: 0,
    totalCost: 0,
  });
});

test("validateProductRecipe 校验空配方/无食材/失效引用/非法数量", () => {
  const materials = [
    mat("rice", "米饭", "ingredient", 2),
    mat("box", "餐盒", "packaging", 0.6),
  ];
  assert.equal(validateProductRecipe(prod("p1", "空", 10, []), materials).valid, false);
  // 只有包装耗材：不算完整
  const onlyPack = validateProductRecipe(prod("p2", "只有包装", 10, [{ materialId: "box", quantity: 1 }]), materials);
  assert.equal(onlyPack.valid, false);
  assert.ok(onlyPack.errors.some((e) => e.includes("食材")));
  // 失效引用
  assert.equal(validateProductRecipe(prod("p3", "失效", 10, [{ materialId: "ghost", quantity: 1 }]), materials).valid, false);
  // 数量非法：0 / 负数 / 4 位小数
  for (const q of [0, -1, 0.1234]) {
    const r = validateProductRecipe(prod("p4", "数量", 10, [{ materialId: "rice", quantity: q }]), materials);
    assert.equal(r.valid, false, `数量 ${q} 应无效`);
  }
  // 合法：食材 + 小数数量（3 位）
  assert.equal(validateProductRecipe(prod("p5", "正常", 10, [{ materialId: "rice", quantity: 1.125 }]), materials).valid, true);
});

test("productsUsingMaterial / basketsUsingProduct 引用查询", () => {
  const materials = [mat("rice", "米饭", "ingredient", 2)];
  const products = [
    prod("p1", "饭", 10, [{ materialId: "rice", quantity: 1 }]),
    prod("p2", "面", 12, [{ materialId: "noodle", quantity: 1 }]),
  ];
  const using = productsUsingMaterial("rice", products);
  assert.equal(using.length, 1);
  assert.equal(using[0].id, "p1");

  const baskets: StoreBasket[] = [
    { id: "b1", name: "A", items: [{ productId: "p1", quantity: 1 }], orderShare: 60 },
    { id: "b2", name: "B", items: [{ productId: "p2", quantity: 1 }], orderShare: 40 },
  ];
  const usingB = basketsUsingProduct("p1", baskets);
  assert.equal(usingB.length, 1);
  assert.equal(usingB[0].id, "b1");
});

test("hasCompleteMenu：无商品/缺配方/全完整", () => {
  const materials = [mat("rice", "米饭", "ingredient", 2), mat("box", "餐盒", "packaging", 0.6)];
  assert.equal(hasCompleteMenu(store([], [])), false);
  assert.equal(hasCompleteMenu(store(materials, [prod("p1", "空配方", 10, [])])), false);
  assert.equal(
    hasCompleteMenu(store(materials, [
      prod("p1", "饭", 10, [{ materialId: "rice", quantity: 1 }, { materialId: "box", quantity: 1 }]),
    ])),
    true,
  );
});

test("normalizeStore 迁移：保留名称/售价/包装费，清成本与证据，套餐识别", () => {
  const legacy = {
    ...createEmptyStore("旧店"),
    products: [
      { id: "p1", name: "招牌套餐", price: 30, ingredientCost: 8, lossRate: 0.1, packagingCost: 1, packagingFee: 1 },
      { id: "p2", name: "薯条", price: 12, ingredientCost: 3, lossRate: 0.03, packagingCost: 1, packagingFee: 1 },
    ],
    baskets: [{ id: "b1", name: "单份", items: [{ productId: "p1", quantity: 1 }], orderShare: 100 }],
    fieldEvidence: {
      "product:p1:ingredientCost": { source: "user", status: "confirmed", appliedValue: 8 },
      "product:p2:lossRate": { source: "preset", status: "confirmed", appliedValue: 0.03 },
      "platform:commissionRate": { source: "user", status: "confirmed", appliedValue: 0.06 },
    },
    dataVersion: 1,
  } as unknown as MerchantStore;

  const migrated = normalizeStore(legacy);
  assert.equal(migrated.dataVersion, 3);
  assert.deepEqual(migrated.materials, []);
  assert.equal(migrated.products.length, 2);
  const combo = migrated.products[0];
  assert.equal(combo.type, "combo");
  assert.equal(combo.name, "招牌套餐");
  assert.equal(combo.price, 30);
  assert.equal(combo.packagingFee, 1);
  assert.deepEqual(combo.recipe, []);
  assert.equal("ingredientCost" in combo, false);
  assert.equal(migrated.products[1].type, "single");
  // 购物篮引用保留
  assert.equal(migrated.baskets[0].items[0].productId, "p1");
  // 商品成本证据清理，其他证据保留
  const ev = migrated.fieldEvidence as Record<string, unknown> | undefined;
  assert.equal(ev?.["product:p1:ingredientCost"], undefined);
  assert.equal(ev?.["product:p2:lossRate"], undefined);
  assert.ok(ev?.["platform:commissionRate"]);
  // 迁移后菜单不完整
  assert.equal(hasCompleteMenu(migrated), false);

  // 幂等：二次执行不重复迁移
  const again = normalizeStore(migrated);
  assert.deepEqual(again, migrated);
});

test("normalizeStore v2 数据不再动商品与证据（v3 升版）", () => {
  const s = store(
    [mat("rice", "米饭", "ingredient", 2)],
    [prod("p1", "饭", 10, [{ materialId: "rice", quantity: 1 }])],
  );
  s.dataVersion = 2;
  const again = normalizeStore(s);
  assert.deepEqual(again.products, s.products);
  assert.equal(again.dataVersion, 3);
  // 二次执行完全幂等
  assert.deepEqual(normalizeStore(again), again);
});

test("normalizeStore v3：删除旧模型吃货卡，保留其他活动与新模型卡", () => {
  const s = createEmptyStore("卡店");
  s.dataVersion = 2;
  s.activities = {
    list: [
      { id: "old1", type: "superFoodieCard", mode: "base", boostAmount: 0, faceValue: 5 },
      { id: "old2", type: "superFoodieCard", mode: "boost", boostAmount: 3, faceValue: 8 },
      { id: "fr", type: "fullReduction", threshold: 30, reduction: 8, merchantShare: 0.5 },
      { id: "new1", type: "superFoodieCard", threshold: 20, merchantSubsidy: 6, platformSubsidy: 2 },
    ],
    stackOrder: ["old2", "fr", "old1", "new1"],
  } as unknown as MerchantStore["activities"];

  const migrated = normalizeStore(s);
  assert.equal(migrated.dataVersion, 3);
  const ids = migrated.activities.list.map((a) => a.id);
  assert.deepEqual(ids, ["fr", "new1"], "旧 base/boost/expand 卡删除，满减与新模型卡保留");
  assert.deepEqual(migrated.activities.stackOrder, ["fr", "new1"]);
  // 新模型卡字段原样保留
  const newCard = migrated.activities.list.find((a) => a.id === "new1") as Extract<
    (typeof migrated.activities.list)[number],
    { type: "superFoodieCard" }
  >;
  assert.equal(newCard.threshold, 20);
  assert.equal(newCard.merchantSubsidy, 6);
  assert.equal(newCard.platformSubsidy, 2);
  // 幂等
  assert.deepEqual(normalizeStore(migrated), migrated);
});

test("normalizeStore v3 数据不再动活动", () => {
  const s = createEmptyStore("稳定店");
  s.dataVersion = 3;
  s.activities = {
    list: [
      { id: "new1", type: "superFoodieCard", threshold: 18, merchantSubsidy: 5, platformSubsidy: 2 },
      { id: "rp", type: "redPacket", amount: 3, merchantShare: 1 },
    ],
    stackOrder: ["new1", "rp"],
  };
  const again = normalizeStore(s);
  assert.deepEqual(again.activities, s.activities);
  assert.equal(again.dataVersion, 3);
});
