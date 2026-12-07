/**
 * 外卖开店模拟器 — 周边市场价格分析与菜单提案应用（纯函数，客户端/服务端共用）
 * ============================================================================
 * 1. analyzeMarket：竞店热销商品（活动后到手价 × 月销量）→ 销量加权价格分位带。
 * 2. priceFactor：本店活动后商品实付 vs 周边价格带 → 订单价格接受度系数。
 * 3. basketPriceAcceptance：按购物篮加权整店价格系数（流量决战联动）。
 * 4. redistributeBasketShares / applyMenuProposal：提案采用时的占比重排（旧篮等比缩减、新篮按权重分配）。
 * 无 node 专属 import；id 生成用浏览器/Node 通用的 crypto 守卫。
 */
import type { MerchantStore, StoreBasket, StoreLocation, StoreProduct } from "./types";
import { calculateBasket } from "./calculate";

/** 环境通用的 uid（浏览器与 Node ≥19 均有 crypto.randomUUID） */
const uid = () =>
  typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random()}`;

export interface MarketBand {
  p25: number; // 周边低价位（销量加权）
  p50: number; // 周边主力价
  p75: number; // 周边高价位
  weightedAvg: number; // 销量加权均价
  salesProxy: number; // Σ 实付 × 月销量（销售额代理值）
  validProducts: number; // 有效商品数（价格>0 且月销>0）
  stores: number; // 有有效热销商品的竞店数
  confidence: "low" | "medium" | "high";
}

/** 价格带可用的最低数据门槛：≥2 家店且 ≥3 个有效商品 */
export const MARKET_MIN_PRODUCTS = 3;
export const MARKET_MIN_STORES = 2;

/**
 * 销量加权价格分位带：只采纳 actualPrice>0 且 monthlySales>0 的热销商品。
 * 分位按累积销量权重取值（≥ 分位阈值的首个价格）；无有效数据返回 null。
 */
export function analyzeMarket(location: StoreLocation | undefined | null): MarketBand | null {
  const comps = location?.competitorList ?? [];
  const items: { price: number; sales: number }[] = [];
  const storesWithValid = new Set<string>();
  for (const c of comps) {
    let storeValid = false;
    for (const h of c.hotProducts ?? []) {
      const price = Number(h?.actualPrice);
      const sales = Number(h?.monthlySales);
      if (Number.isFinite(price) && price > 0 && Number.isFinite(sales) && sales > 0) {
        items.push({ price, sales });
        storeValid = true;
      }
    }
    if (storeValid) storesWithValid.add(c.id);
  }
  if (items.length === 0) return null;

  const totalSales = items.reduce((s, i) => s + i.sales, 0);
  const sorted = [...items].sort((a, b) => a.price - b.price);
  const quantile = (q: number): number => {
    let acc = 0;
    for (const i of sorted) {
      acc += i.sales;
      if (acc / totalSales >= q) return i.price;
    }
    return sorted[sorted.length - 1].price;
  };

  const validProducts = items.length;
  const stores = storesWithValid.size;
  const confidence: MarketBand["confidence"] =
    stores >= 3 && validProducts >= 9 ? "high" : stores >= 2 && validProducts >= 6 ? "medium" : "low";

  return {
    p25: quantile(0.25),
    p50: quantile(0.5),
    p75: quantile(0.75),
    weightedAvg: items.reduce((s, i) => s + i.price * i.sales, 0) / totalSales,
    salesProxy: items.reduce((s, i) => s + i.price * i.sales, 0),
    validProducts,
    stores,
    confidence,
  };
}

/** 价格数据是否足以启用价格系数（门槛：≥2 店且 ≥3 有效商品） */
export function marketUsable(band: MarketBand | null): boolean {
  return !!band && band.validProducts >= MARKET_MIN_PRODUCTS && band.stores >= MARKET_MIN_STORES;
}

/**
 * 价格接受度系数：
 * - 落在 P25~P75 主流带：1.0
 * - 低于 P25：按低于比例最多 +8%（不鼓励无底线低价）
 * - 高于 P75：按超出比例递减（价格翻倍时到 0.60，为下限）
 * - 数据不足：1.0
 */
export function priceFactor(price: number, band: MarketBand | null): number {
  if (!marketUsable(band) || !band) return 1;
  if (price >= band.p25 && price <= band.p75) return 1;
  if (price < band.p25) return Math.min(1.08, 1 + 0.08 * (1 - price / band.p25));
  return Math.max(0.6, 1 - 0.4 * (price / band.p75 - 1));
}

export interface PriceAcceptance {
  factor: number;
  reason: string | null; // 数据充分时给出说明（含系数 1.0 的情况），无数据为 null
}

/**
 * 整店价格接受度：逐购物篮计算活动后商品实付（discountedProduct，与竞店采集口径一致，
 * 不含包装费/配送费）的价格系数，按订单占比加权。配方不完整的购物篮跳过。
 */
export function basketPriceAcceptance(store: MerchantStore): PriceAcceptance {
  const loc = store.locations.find((l) => l.selected) ?? store.locations[0];
  const band = analyzeMarket(loc);
  if (!band || !marketUsable(band)) return { factor: 1, reason: null };

  const totalShare = store.baskets.reduce((s, b) => s + (b.orderShare || 0), 0);
  if (store.baskets.length === 0 || totalShare <= 0) return { factor: 1, reason: null };

  let acc = 0;
  let weightedPrice = 0;
  let counted = 0;
  for (const b of store.baskets) {
    try {
      const r = calculateBasket(b, store.products, store.materials, store.platformRules, store.activities);
      const w = (b.orderShare || 0) / totalShare;
      acc += priceFactor(r.discountedProduct, band) * w;
      weightedPrice += r.discountedProduct * w;
      counted += w;
    } catch {
      // 配方不完整的购物篮不参与价格判断
    }
  }
  if (counted <= 0) return { factor: 1, reason: null };

  const factor = Math.round((acc / counted) * 100) / 100;
  const reason = `本店活动后商品实付 ¥${weightedPrice.toFixed(1)}，周边主力价格带 ¥${band.p25.toFixed(1)}~¥${band.p75.toFixed(1)}，价格系数 ${factor.toFixed(2)}`;
  return { factor, reason };
}

export interface MenuProposalItem {
  product: StoreProduct; // 已通过校验的提案商品（含配方）
  weight: number; // 相对订单人气权重（>0）
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * 提案采用时的占比重排：
 * - 有旧购物篮：旧篮等比缩减到 (100-share)；新篮按 weight 分配 share。
 * - 无旧购物篮：新篮按 weight 归一化到 100。
 * - 全部四舍五入到 2 位小数，差额归给权重最大的新篮，保证合计恰为 100。
 */
export function redistributeBasketShares(
  oldBaskets: StoreBasket[],
  items: MenuProposalItem[],
  share: number,
): { baskets: StoreBasket[]; newBasketNames: string[] } {
  const clamped = Math.min(50, Math.max(10, share));
  const oldTotal = oldBaskets.reduce((s, b) => s + (b.orderShare || 0), 0);
  const hasOld = oldBaskets.length > 0 && oldTotal > 0;
  const newTarget = hasOld ? clamped : 100;
  const oldTarget = hasOld ? 100 - clamped : 0;

  const weights = items.map((i) => Math.max(0, i.weight));
  const sumWeight = weights.reduce((s, w) => s + w, 0);
  const weightOf = (i: number) => (sumWeight > 0 ? weights[i] / sumWeight : 1 / items.length);

  const oldShares = oldBaskets.map((b) => r2(((b.orderShare || 0) / (oldTotal || 1)) * oldTarget));
  const newShares = items.map((_, i) => r2(weightOf(i) * newTarget));

  // 差额归给权重最大的新篮（无新篮时归给占比最大的旧篮）
  const total = oldShares.concat(newShares).reduce((s, n) => s + n, 0);
  const diff = r2(100 - total);
  if (newShares.length > 0) {
    let maxIdx = 0;
    for (let i = 1; i < weights.length; i++) if (weights[i] > weights[maxIdx]) maxIdx = i;
    newShares[maxIdx] = r2(newShares[maxIdx] + diff);
  } else if (oldShares.length > 0) {
    let maxIdx = 0;
    for (let i = 1; i < oldShares.length; i++) if (oldShares[i] > oldShares[maxIdx]) maxIdx = i;
    oldShares[maxIdx] = r2(oldShares[maxIdx] + diff);
  }

  const newBaskets: StoreBasket[] = items.map((item, i) => ({
    id: uid(),
    name: item.product.name,
    items: [{ productId: item.product.id, quantity: 1 }],
    orderShare: newShares[i],
  }));

  const baskets = [
    ...oldBaskets.map((b, i) => ({ ...b, orderShare: oldShares[i] })),
    ...newBaskets,
  ];
  return { baskets, newBasketNames: newBaskets.map((b) => b.name) };
}

/** 应用菜单提案：追加商品与购物篮（不覆盖已有内容），返回新 store 与占比预览 */
export function applyMenuProposal(
  store: MerchantStore,
  items: MenuProposalItem[],
  share: number,
): { store: MerchantStore; sharePreview: { name: string; orderShare: number; isNew: boolean }[] } {
  const products = [...store.products, ...items.map((i) => i.product)];
  const { baskets } = redistributeBasketShares(store.baskets, items, share);
  const newNames = new Set(items.map((i) => i.product.name));
  return {
    store: { ...store, products, baskets },
    sharePreview: baskets.map((b) => ({ name: b.name, orderShare: b.orderShare, isNew: newNames.has(b.name) })),
  };
}
