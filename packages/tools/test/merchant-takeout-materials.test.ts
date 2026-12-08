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
  inferProductKind,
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

// ── 选项组（任选 N 种，不重复；成本按等概率平均估算） ──

const OPT_MATERIALS = [
  mat("wing", "翅根", "ingredient", 1.8, 0.05, "个"),
  mat("boneless", "无骨", "ingredient", 0.9, 0.1, "块"),
  mat("box", "餐盒", "packaging", 0.6, 0, "个"),
  mat("fries", "薯条", "ingredient", 2, 0, "份"),
  mat("popcorn", "鸡米花", "ingredient", 3, 0, "份"),
  mat("onion", "洋葱圈", "ingredient", 4, 0, "份"),
  mat("sweet", "地瓜条", "ingredient", 5, 0, "份"),
  mat("cola", "可乐", "ingredient", 2, 0, "杯"),
  mat("cup", "饮料杯", "packaging", 0.5, 0, "个"),
];

function comboWithOptions(): StoreProduct {
  return {
    ...prod("pc", "炸鸡套餐", 39.9, [
      { materialId: "boneless", quantity: 3 },
      { materialId: "wing", quantity: 2 },
      { materialId: "box", quantity: 1 },
    ], 1, "combo"),
    optionGroups: [
      {
        id: "g1",
        name: "小食任选",
        selectCount: 2,
        options: [
          { id: "o1", name: "薯条", recipe: [{ materialId: "fries", quantity: 1 }] },
          { id: "o2", name: "鸡米花", recipe: [{ materialId: "popcorn", quantity: 1 }] },
          { id: "o3", name: "洋葱圈", recipe: [{ materialId: "onion", quantity: 1 }] },
          { id: "o4", name: "地瓜条", recipe: [{ materialId: "sweet", quantity: 1 }] },
        ],
      },
      {
        id: "g2",
        name: "饮料任选",
        selectCount: 1,
        options: [{ id: "o5", name: "可乐", recipe: [{ materialId: "cola", quantity: 1 }, { materialId: "cup", quantity: 1 }] }],
      },
    ],
  };
}

test("calculateProductCost 选项组按平均成本 × 选择数量计入", () => {
  // 固定配方：无骨 0.9×3=2.7（损耗 0.27）+ 翅根 1.8×2=3.6（损耗 0.18）+ 餐盒 0.6
  // 小食任选 2：平均 (2+3+4+5)/4=3.5 ×2 = 7 食材
  // 饮料任选 1：可乐 2 食材 + 饮料杯 0.5 包装
  const r = calculateProductCost(comboWithOptions(), OPT_MATERIALS);
  assert.deepEqual(r, {
    foodCost: 2.7 + 3.6 + 7 + 2, // 15.3
    lossCost: 0.27 + 0.18, // 0.45
    packagingCost: 0.6 + 0.5, // 1.1
    totalCost: 16.85,
  });
});

test("validateProductRecipe 校验选项组结构", () => {
  const base = comboWithOptions();

  // 合法 → 通过
  assert.equal(validateProductRecipe(base, OPT_MATERIALS).valid, true);

  // selectCount 超过选项数
  const tooMany = structuredClone(base);
  tooMany.optionGroups![0].selectCount = 5;
  const r1 = validateProductRecipe(tooMany, OPT_MATERIALS);
  assert.equal(r1.valid, false);
  assert.ok(r1.errors.some((e) => e.includes("选择数量")));

  // selectCount < 1
  const zero = structuredClone(base);
  zero.optionGroups![0].selectCount = 0;
  assert.equal(validateProductRecipe(zero, OPT_MATERIALS).valid, false);

  // 选项配方为空
  const emptyRecipe = structuredClone(base);
  emptyRecipe.optionGroups![0].options[0].recipe = [];
  const r2 = validateProductRecipe(emptyRecipe, OPT_MATERIALS);
  assert.equal(r2.valid, false);
  assert.ok(r2.errors.some((e) => e.includes("配方为空")));

  // 选项引用失效物料
  const badRef = structuredClone(base);
  badRef.optionGroups![0].options[1].recipe = [{ materialId: "不存在", quantity: 1 }];
  const r3 = validateProductRecipe(badRef, OPT_MATERIALS);
  assert.equal(r3.valid, false);
  assert.ok(r3.errors.some((e) => e.includes("失效")));

  // 选项数量非法（0）
  const badQty = structuredClone(base);
  badQty.optionGroups![0].options[2].recipe = [{ materialId: "onion", quantity: 0 }];
  assert.equal(validateProductRecipe(badQty, OPT_MATERIALS).valid, false);

  // 选项组无选项
  const noOptions = structuredClone(base);
  noOptions.optionGroups![1].options = [];
  const r4 = validateProductRecipe(noOptions, OPT_MATERIALS);
  assert.equal(r4.valid, false);

  // hasCompleteMenu 联动
  assert.equal(hasCompleteMenu({ materials: OPT_MATERIALS, products: [tooMany] }), false);
  assert.equal(hasCompleteMenu({ materials: OPT_MATERIALS, products: [base] }), true);
});

test("inferProductKind：食材种类数与选项组自动判断", () => {
  const materials = OPT_MATERIALS;
  // 1 种食材、无选项组 → single
  assert.equal(inferProductKind(prod("p1", "鸡腿", 15, [{ materialId: "wing", quantity: 1 }]), materials), "single");
  // 重复引用同一种食材只算一种 → single
  assert.equal(
    inferProductKind(prod("p2", "双鸡腿", 20, [{ materialId: "wing", quantity: 1 }, { materialId: "wing", quantity: 2 }]), materials),
    "single",
  );
  // 2 种食材 → combo
  assert.equal(
    inferProductKind(prod("p3", "套餐", 25, [{ materialId: "wing", quantity: 1 }, { materialId: "boneless", quantity: 1 }]), materials),
    "combo",
  );
  // 1 种食材 + 选项组 → combo
  const withGroup: StoreProduct = {
    ...prod("p4", "可乐套餐", 12, [{ materialId: "cola", quantity: 1 }]),
    optionGroups: [{ id: "g", name: "口味", selectCount: 1, options: [{ id: "o", name: "香辣", recipe: [{ materialId: "fries", quantity: 1 }] }] }],
  };
  assert.equal(inferProductKind(withGroup, materials), "combo");
  // 包装耗材不计入食材种类
  assert.equal(
    inferProductKind(prod("p5", "薯条", 9, [{ materialId: "fries", quantity: 1 }, { materialId: "box", quantity: 1 }]), materials),
    "single",
  );
});

test("productsUsingMaterial 检查选项组配方（删除保护）", () => {
  const products = [comboWithOptions()];
  assert.equal(productsUsingMaterial("fries", products).length, 1, "选项配方引用的物料应被保护");
  assert.equal(productsUsingMaterial("cup", products).length, 1);
  assert.equal(productsUsingMaterial("sweet", products).length, 1);
  assert.equal(productsUsingMaterial("wing", products).length, 1, "固定配方引用也保护");
});

test("normalizeStore：有效配方的商品 type 自动重算", () => {
  const s = store(OPT_MATERIALS, [
    prod("pa", "鸡腿饭", 15, [{ materialId: "wing", quantity: 1 }, { materialId: "box", quantity: 1 }], 1, "combo"),
    prod("pb", "双拼饭", 25, [{ materialId: "wing", quantity: 1 }, { materialId: "boneless", quantity: 1 }], 1, "single"),
    prod("pc", "空配方旧数据", 30, []),
  ]);
  const n = normalizeStore(s);
  assert.equal(n.products[0].type, "single", "1 种食材 → 单品");
  assert.equal(n.products[1].type, "combo", "2 种食材 → 套餐");
  assert.equal(n.products[2].type, "single", "空配方不动 type");
});

test("validateProductRecipe：选项组含食材时不再要求固定配方有食材", () => {
  // 固定配方只有包装（无食材）+ 选项组含食材 → 合法
  const packOnlyWithGroup: StoreProduct = {
    ...prod("pg1", "小食任选盒", 20, [{ materialId: "box", quantity: 1 }], 1, "combo"),
    optionGroups: [
      {
        id: "g1", name: "小食任选", selectCount: 3,
        options: [
          { id: "o1", name: "薯条", recipe: [{ materialId: "fries", quantity: 1 }] },
          { id: "o2", name: "鸡米花", recipe: [{ materialId: "popcorn", quantity: 1 }] },
          { id: "o3", name: "洋葱圈", recipe: [{ materialId: "onion", quantity: 1 }] },
        ],
      },
    ],
  };
  const r1 = validateProductRecipe(packOnlyWithGroup, OPT_MATERIALS);
  assert.equal(r1.valid, true, `不应再报「至少需要 1 项食材」：${r1.errors.join("；")}`);
  assert.equal(hasCompleteMenu({ materials: OPT_MATERIALS, products: [packOnlyWithGroup] }), true);

  // 固定配方为空 + 选项组含食材 → 合法（纯任选商品）
  const emptyRecipeWithGroup: StoreProduct = { ...packOnlyWithGroup, recipe: [] };
  const r2 = validateProductRecipe(emptyRecipeWithGroup, OPT_MATERIALS);
  assert.equal(r2.valid, true, `空固定配方 + 选项组应合法：${r2.errors.join("；")}`);
  assert.equal(inferProductKind(emptyRecipeWithGroup, OPT_MATERIALS), "combo");

  // 固定配方为空 + 无选项组 → 仍报「配方为空」
  assert.equal(validateProductRecipe(prod("pg2", "空", 10, []), OPT_MATERIALS).valid, false);

  // 固定配方无食材 + 选项组也无食材（只有包装选项）→ 仍报
  const noIngredientAnywhere: StoreProduct = {
    ...prod("pg3", "纯包装", 10, [{ materialId: "box", quantity: 1 }]),
    optionGroups: [
      { id: "g2", name: "杯型任选", selectCount: 1, options: [{ id: "o4", name: "大杯", recipe: [{ materialId: "cup", quantity: 1 }] }] },
    ],
  };
  const r3 = validateProductRecipe(noIngredientAnywhere, OPT_MATERIALS);
  assert.equal(r3.valid, false);
  assert.ok(r3.errors.some((e) => e.includes("至少需要 1 项食材")));
});

test("normalizeStore：仅选项组的商品 type 重算为套餐", () => {
  const s = store(OPT_MATERIALS, [
    {
      ...prod("po", "小食任选盒", 20, [], 1, "single"),
      optionGroups: [
        { id: "g", name: "小食任选", selectCount: 1, options: [{ id: "o", name: "薯条", recipe: [{ materialId: "fries", quantity: 1 }] }] },
      ],
    },
  ]);
  const n = normalizeStore(s);
  assert.equal(n.products[0].type, "combo", "有选项组即套餐（即使固定配方为空）");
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
  assert.equal(migrated.dataVersion, 4);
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

test("normalizeStore v2 数据不再动商品与证据（v4 升版）", () => {
  const s = store(
    [mat("rice", "米饭", "ingredient", 2)],
    [prod("p1", "饭", 10, [{ materialId: "rice", quantity: 1 }])],
  );
  s.dataVersion = 2;
  const again = normalizeStore(s);
  assert.deepEqual(again.products, s.products);
  assert.equal(again.dataVersion, 4);
  // 二次执行完全幂等
  assert.deepEqual(normalizeStore(again), again);
});

test("normalizeStore v3→v4：删除旧模型吃货卡，保留其他活动与新模型卡", () => {
  const s = createEmptyStore("卡店");
  s.dataVersion = 2;
  s.activities = {
    list: [
      { id: "old1", type: "superFoodieCard", mode: "base", boostAmount: 0, faceValue: 5 },
      { id: "old2", type: "superFoodieCard", mode: "boost", boostAmount: 3, faceValue: 8 },
      { id: "fr", type: "fullReduction", threshold: 30, reduction: 8, merchantShare: 0.5 },
      { id: "v3card", type: "superFoodieCard", threshold: 20, merchantSubsidy: 6, platformSubsidy: 2 },
      { id: "new1", type: "superFoodieCard", threshold: 20, baseMerchantSubsidy: 8, basePlatformSubsidy: 1, boostMerchantSubsidy: 3 },
    ],
    stackOrder: ["old2", "fr", "old1", "v3card", "new1"],
  } as unknown as MerchantStore["activities"];

  const migrated = normalizeStore(s);
  assert.equal(migrated.dataVersion, 4);
  const ids = migrated.activities.list.map((a) => a.id);
  assert.deepEqual(ids, ["fr", "new1"], "旧 base/boost/expand 卡和 v3 卡删除，满减与新 v4 卡保留");
  assert.deepEqual(migrated.activities.stackOrder, ["fr", "new1"]);
  // 新模型卡字段原样保留
  const newCard = migrated.activities.list.find((a) => a.id === "new1") as Extract<
    (typeof migrated.activities.list)[number],
    { type: "superFoodieCard" }
  >;
  assert.equal(newCard.threshold, 20);
  assert.equal(newCard.baseMerchantSubsidy, 8);
  assert.equal(newCard.basePlatformSubsidy, 1);
  assert.equal(newCard.boostMerchantSubsidy, 3);
  // 幂等
  assert.deepEqual(normalizeStore(migrated), migrated);
});

test("normalizeStore v4 数据不再动活动", () => {
  const s = createEmptyStore("稳定店");
  s.dataVersion = 4;
  s.activities = {
    list: [
      { id: "new1", type: "superFoodieCard", threshold: 18, baseMerchantSubsidy: 5, basePlatformSubsidy: 1, boostMerchantSubsidy: 2 },
      { id: "rp", type: "redPacket", amount: 3, merchantShare: 1 },
    ],
    stackOrder: ["new1", "rp"],
  };
  const again = normalizeStore(s);
  assert.deepEqual(again.activities, s.activities);
  assert.equal(again.dataVersion, 4);
});
