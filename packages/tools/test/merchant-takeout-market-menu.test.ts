import test from "node:test";
import assert from "node:assert/strict";
import type { Competitor, CompetitorHotProduct, MerchantStore, StoreLocation } from "../merchant-takeout/lib/types";
import { simpleProduct } from "./fixtures";
import {
  analyzeMarket,
  priceFactor,
  basketPriceAcceptance,
  redistributeBasketShares,
  applyMenuProposal,
  marketUsable,
} from "../merchant-takeout/lib/market-menu";
import { buildAnnualMonths } from "../merchant-takeout/lib/annual-forecast";

const hot = (id: string, price: number, sales: number): CompetitorHotProduct => ({
  id,
  name: `商品${id}`,
  actualPrice: price,
  monthlySales: sales,
  note: "",
});

function locWith(competitors: Competitor[]): StoreLocation {
  return {
    id: "l1", name: "店", address: "", lng: 0, lat: 0, deliveryRadius: 3,
    poi: [], competitors: "", competitorList: competitors, selected: true,
    costs: { annualRent: 0, rentPaymentMonths: 1, deposit: 0, depositRefundable: true, transferFee: 0, propertyFee: 0, agencyFee: 0, renovation: 0, waterPrice: 0, waterUsage: 0, electricityPrice: 0, electricityUsage: 0, gasPrice: 0, gasUsage: 0, area: 0, floor: "", pickupConvenience: "", conditions: "" },
  };
}

const comps = (hotLists: CompetitorHotProduct[][]): Competitor[] =>
  hotLists.map((list, i) => ({
    id: `c${i}`, name: `竞店${i}`, distance: 0.5, category: "快餐", monthlyOrders: 1000,
    avgTicket: 20, rating: 4.5, activities: "", hours: "", note: "", hotProducts: list,
  }));

/** 4 店 × 3 商品，价格 10/20/30/40 各占销量 25% → P25=10 P50=20 P75=30 */
const BAND_LOC = locWith(comps([
  [hot("a", 10, 10), hot("b", 20, 10), hot("c", 30, 10)],
  [hot("d", 10, 10), hot("e", 20, 10), hot("f", 30, 10)],
  [hot("g", 10, 10), hot("h", 20, 10), hot("i", 30, 10)],
  [hot("j", 40, 10)],
]));

test("analyzeMarket 销量加权分位与可信度", () => {
  const band = analyzeMarket(BAND_LOC)!;
  assert.ok(band, "应有价格带");
  assert.equal(band.p25, 10);
  assert.equal(band.p50, 20);
  assert.equal(band.p75, 30);
  assert.equal(band.validProducts, 10);
  assert.equal(band.stores, 4);
  assert.equal(band.confidence, "high");
  // 加权均价 = (10+20+30)*3/... 10 出现 3 次销量10、20×3、30×3、40×1
  const expected = (10 * 30 + 20 * 30 + 30 * 30 + 40 * 10) / 100;
  assert.equal(band.weightedAvg, expected);
});

test("analyzeMarket 过滤非法记录（价格/销量 ≤0）", () => {
  const l = locWith(comps([[hot("a", 0, 10), hot("b", 15, 0), hot("c", 20, 5), hot("d", 30, 5), hot("e", 25, 5)]]));
  const band = analyzeMarket(l)!;
  assert.equal(band.validProducts, 3);
  assert.equal(band.stores, 1);
  assert.equal(analyzeMarket(locWith(comps([[hot("a", 0, 10)]]))), null);
});

test("analyzeMarket 可信度分档：中/低", () => {
  const medium = analyzeMarket(locWith(comps([
    [hot("a", 10, 10), hot("b", 20, 10), hot("c", 30, 10)],
    [hot("d", 12, 10), hot("e", 22, 10), hot("f", 32, 10)],
  ])))!;
  assert.equal(medium.confidence, "medium");

  const low = analyzeMarket(locWith(comps([[hot("a", 10, 10), hot("b", 20, 10), hot("c", 30, 10)]])))!;
  assert.equal(low.confidence, "low");
  assert.equal(marketUsable(low), false, "单店数据不足以启用价格系数");
});

test("priceFactor：主流带 1.0、低位封顶 1.08、高位递减至 0.60", () => {
  const band = analyzeMarket(BAND_LOC)!;
  assert.equal(priceFactor(20, band), 1);
  assert.equal(priceFactor(15, band), 1);
  assert.equal(priceFactor(30, band), 1);
  // 低于 P25：0 元时 +8%
  assert.equal(priceFactor(0, band), 1.08);
  // 高于 P75：1.5×P75=45 → 1 - 0.4×0.5 = 0.8；2×P75=60 → 0.6（下限）
  assert.equal(priceFactor(45, band), 0.8);
  assert.equal(priceFactor(60, band), 0.6);
  assert.equal(priceFactor(300, band), 0.6, "极高价钳制在 0.60");
  // 数据不足 → 1
  assert.equal(priceFactor(99, null), 1);
});

function storeWithBasket(opts: {
  productPrice: number;
  hotProducts?: CompetitorHotProduct[][];
}): MerchantStore {
  const s: MerchantStore = {
    id: "s1", createdAt: 0, updatedAt: 0, status: "simulation" as const,
    profile: { name: "", stage: "first-time" as const, category: "快餐便当", tags: [], city: "", availableCapital: 0, workingCapital: 0, targetNetProfit: 0, experience: "", riskNotes: "", promotionBudgetCap: 0, openMonth: "2026-01" },
    locations: [locWith(opts.hotProducts ? comps(opts.hotProducts) : [])],
    costs: { oneTime: { renovation: 0, equipment: 0, franchiseFee: 0, transferFee: 0, agencyFee: 0, license: 0, initialInventory: 0, openingPromotion: 0 }, monthlyFixed: { rent: 0, utilities: 0, property: 0, network: 0, garbage: 0, other: 0 } },
    staffing: { base: [], tiers: [] },
    materials: [],
    products: [],
    baskets: [],
    platformRules: { platform: "taobao-flash" as const, commissionBase: { includeProduct: true, includePackagingFee: false, includeDeliveryFee: false }, discountBeforeCommission: false, confirmed: false, source: {} },
    activities: { list: [], stackOrder: [] },
    loss: { orderLossRate: 0, lossAmountPerOrder: 0, confirmed: false },
    tax: { rate: 0, base: "preTaxProfit" as const, confirmed: false },
    sales: [],
    sweep: { minOrders: 0, maxOrders: 0, step: 0 },
  };
  const p = simpleProduct(s, "p1", "主力商品", opts.productPrice, 5, 0, 1, 1);
  s.products = [p];
  s.baskets = [{ id: "b1", name: "主力篮", items: [{ productId: p.id, quantity: 1 }], orderShare: 100 }];
  return s as MerchantStore;
}

test("basketPriceAcceptance：整店价格系数与理由", () => {
  const band = analyzeMarket(BAND_LOC)!;
  // 实付 = 原价（无活动）= 45 → 高于 P75(30) 的 1.5 倍 → 0.8
  const s = storeWithBasket({ productPrice: 45, hotProducts: [
    [hot("a", 10, 10), hot("b", 20, 10), hot("c", 30, 10)],
    [hot("d", 10, 10), hot("e", 20, 10), hot("f", 30, 10)],
    [hot("g", 10, 10), hot("h", 20, 10), hot("i", 30, 10)],
  ] });
  const acc = basketPriceAcceptance(s);
  assert.equal(acc.factor, 0.8);
  assert.ok(acc.reason?.includes("价格系数 0.80"), `理由应含系数：${acc.reason}`);

  // 落在主流带 → 1.0，但仍给出说明
  const inBand = storeWithBasket({ productPrice: 20, hotProducts: [
    [hot("a", 10, 10), hot("b", 20, 10), hot("c", 30, 10)],
    [hot("d", 10, 10), hot("e", 20, 10), hot("f", 30, 10)],
    [hot("g", 10, 10), hot("h", 20, 10), hot("i", 30, 10)],
  ] });
  const okAcc = basketPriceAcceptance(inBand);
  assert.equal(okAcc.factor, 1);
  assert.ok(okAcc.reason?.includes("主力价格带"));

  // 无市场数据 → 1.0 无理由
  const noData = basketPriceAcceptance(storeWithBasket({ productPrice: 45 }));
  assert.equal(noData.factor, 1);
  assert.equal(noData.reason, null);
  void band;
});

test("redistributeBasketShares：无旧篮归一化 100，有旧篮缩减并精确合计", () => {
  const p1 = simpleProduct({ materials: [] } as unknown as MerchantStore, "np1", "新商品1", 20, 5);
  const p2 = simpleProduct({ materials: [] } as unknown as MerchantStore, "np2", "新商品2", 25, 5);
  const items = [
    { product: p1, weight: 3 },
    { product: p2, weight: 1 },
  ];

  // 无旧篮：按权重 3:1 → 75/25
  const noOld = redistributeBasketShares([], items, 30);
  assert.equal(noOld.baskets[0].orderShare, 75);
  assert.equal(noOld.baskets[1].orderShare, 25);
  const sum1 = noOld.baskets.reduce((s, b) => s + b.orderShare, 0);
  assert.ok(Math.abs(sum1 - 100) < 1e-9);

  // 有旧篮：新菜单 30% → 旧 70 等比，新 30 按 3:1
  const oldBaskets = [
    { id: "ob1", name: "旧1", items: [], orderShare: 60 },
    { id: "ob2", name: "旧2", items: [], orderShare: 40 },
  ];
  const withOld = redistributeBasketShares(oldBaskets, items, 30);
  assert.equal(withOld.baskets[0].orderShare, 42);
  assert.equal(withOld.baskets[1].orderShare, 28);
  assert.equal(withOld.baskets[2].orderShare, 22.5);
  assert.equal(withOld.baskets[3].orderShare, 7.5);
  const sum2 = withOld.baskets.reduce((s, b) => s + b.orderShare, 0);
  assert.ok(Math.abs(sum2 - 100) < 1e-9, `合计应为 100，实际 ${sum2}`);

  // 份额钳制 10~50
  const clamped = redistributeBasketShares(oldBaskets, items, 90);
  const oldSum = clamped.baskets.slice(0, 2).reduce((s, b) => s + b.orderShare, 0);
  assert.ok(Math.abs(oldSum - 50) < 1e-9, "share 90 应被钳到 50");
});

test("applyMenuProposal：追加商品与购物篮，不覆盖已有内容", () => {
  const s = storeWithBasket({ productPrice: 20 });
  const np = simpleProduct(s, "np1", "新招牌", 18, 4, 0, 0.5, 0);
  const before = s.products.length;
  const result = applyMenuProposal(s, [{ product: np, weight: 2 }], 30);
  assert.equal(result.store.products.length, before + 1, "商品应追加");
  assert.equal(result.store.products[0].id, s.products[0].id, "旧商品保留在前");
  assert.equal(result.store.baskets.length, 2);
  assert.equal(result.store.baskets[0].orderShare, 70);
  assert.equal(result.store.baskets[1].orderShare, 30);
  assert.equal(result.store.baskets[1].items[0].productId, np.id);
  assert.equal(result.sharePreview.filter((x) => x.isNew).length, 1);
  assert.equal(s.products.length, before, "原 store 不被修改");
});

test("buildAnnualMonths 联动价格系数：高价菜单订单下调且理由可见", () => {
  const hotLists = [
    [hot("a", 10, 10), hot("b", 20, 10), hot("c", 30, 10)],
    [hot("d", 10, 10), hot("e", 20, 10), hot("f", 30, 10)],
    [hot("g", 10, 10), hot("h", 20, 10), hot("i", 30, 10)],
  ];
  const config = (audience = { students: 40, workers: 20, residents: 20, shoppers: 10, other: 10, confirmed: true }) => ({
    openMonth: "2026-01", audience, businessHours: [] as [],
  });

  const pricey = storeWithBasket({ productPrice: 45, hotProducts: hotLists });
  const fair = storeWithBasket({ productPrice: 20, hotProducts: hotLists });

  const monthsPricy = buildAnnualMonths(pricey, config());
  const monthsFair = buildAnnualMonths(fair, config());

  assert.ok(monthsPricy.every((m, i) => m.baseline <= monthsFair[i].baseline), "高价菜单月订单应不高于合理价");
  assert.ok(monthsPricy.every((m) => m.reasons.some((r) => r.includes("价格系数"))), "每月理由应含价格系数");
  assert.ok(monthsFair.every((m) => !m.reasons.some((r) => r.includes("价格系数 0")) || m.reasons.some((r) => r.includes("价格系数 1.00"))));

  // 无市场数据不引入价格系数
  const noMarket = storeWithBasket({ productPrice: 45 });
  assert.ok(buildAnnualMonths(noMarket, config()).every((m) => !m.reasons.some((r) => r.includes("价格系数"))));
});
