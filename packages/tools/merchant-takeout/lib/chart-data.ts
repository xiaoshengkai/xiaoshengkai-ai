/**
 * 外卖开店模拟器 — 图表数据纯函数
 * 从确定性计算结果派生，不新增持久化字段、不读环境、不调 AI。
 * 返回空数组表示「数据不足，不画图」。以 12 个自然月为轴。
 */
import type { MerchantStore } from "./types";
import { calculateSimulation, buildPhases, calculateMonth, calculateBasket, calculateAnnualSummary, venueMonthlyCosts } from "./calculate";
import { hasCompleteMenu } from "./materials";

function computable(store: MerchantStore): boolean {
  return store.baskets.length > 0 && store.products.length > 0;
}

export interface PhaseTrendPoint {
  label: string;
  orders: number;
  netProfit: number;
}

/** 12 个月总订单量与税后净利润 */
export function buildPhaseTrend(store: MerchantStore): PhaseTrendPoint[] {
  if (!computable(store)) return [];
  const sim = calculateSimulation(store, buildPhases(store));
  return sim.months.map((m) => ({
    label: m.label,
    orders: m.result.totalOrders,
    netProfit: m.result.netProfit,
  }));
}

export interface BreakEvenPoint {
  orders: number;
  netProfit: number;
  current: boolean;
  crossed: boolean;
}

/** 盈亏曲线：围绕年度中位月做敏感性扫描，标记首次由负转正点与中位月位置 */
export function buildBreakEvenSeries(store: MerchantStore): BreakEvenPoint[] {
  if (!computable(store)) return [];
  const summary = calculateAnnualSummary(store);
  if (!summary) return [];
  const repPhase = store.sales.find((s) => s.monthIndex === summary.medianMonth.monthIndex);
  if (!repPhase) return [];
  const { minOrders, maxOrders, step } = store.sweep;
  if (!(step > 0) || maxOrders < minOrders) return [];

  const currentTotal = repPhase.naturalOrders + repPhase.promotionOrders;
  const rows: BreakEvenPoint[] = [];
  let prevSign: number | null = null;
  for (let total = minOrders; total <= maxOrders + 1e-9; total += step) {
    const result = calculateMonth(store, {
      naturalOrders: Math.max(0, total - (repPhase.promotionOrders || 0)),
      promotionOrders: repPhase.promotionOrders || 0,
      promotionBudget: repPhase.promotionBudget || 0,
      activities: repPhase.activities ?? store.activities,
    });
    const sign = result.netProfit >= 0 ? 1 : -1;
    const crossed = prevSign !== null && sign !== prevSign;
    prevSign = sign;
    rows.push({ orders: total, netProfit: result.netProfit, current: total === currentTotal, crossed });
  }
  return rows;
}

export interface CostSegment {
  key: string;
  label: string;
  value: number;
  ratio: number;
}

/** 代表月成本构成（年度中位月，仅保留 >0 的段） */
export function buildStableCostSegments(store: MerchantStore): CostSegment[] {
  if (!computable(store)) return [];
  const summary = calculateAnnualSummary(store);
  if (!summary) return [];
  const result = summary.medianMonth.result;
  const repPhase = store.sales.find((s) => s.monthIndex === summary.medianMonth.monthIndex);
  const { rent: locationRent, utilities: locationUtilities, property: locationProperty } = venueMonthlyCosts(store);
  const c = store.costs.monthlyFixed;
  const otherFixed = locationRent + locationUtilities + locationProperty + c.network + c.garbage + c.other;

  const segs: CostSegment[] = [
    { key: "food", label: "食材", value: result.foodCost, ratio: 0 },
    { key: "packaging", label: "包装", value: result.packagingCost, ratio: 0 },
    { key: "loss", label: "损耗", value: result.lossCost, ratio: 0 },
    { key: "commission", label: "平台扣点", value: result.commissionCost, ratio: 0 },
    { key: "fixedService", label: "平台固定服务费", value: result.fixedServiceFeeCost, ratio: 0 },
    { key: "delivery", label: "商家配送费", value: result.deliveryCost, ratio: 0 },
    { key: "discount", label: "商家优惠", value: result.merchantDiscountCost, ratio: 0 },
    { key: "promotion", label: "推广", value: repPhase?.promotionBudget || 0, ratio: 0 },
    { key: "labor", label: "阶梯人工", value: result.laborCost, ratio: 0 },
    { key: "orderLoss", label: "订单损失", value: result.orderLossCost, ratio: 0 },
    { key: "otherFixed", label: "其他固定成本", value: otherFixed, ratio: 0 },
    { key: "tax", label: "税费", value: result.tax, ratio: 0 },
  ];

  const nonzero = segs.filter((s) => s.value > 0);
  const total = nonzero.reduce((s, x) => s + x.value, 0);
  if (total <= 0) return [];
  return nonzero.map((s) => ({ ...s, ratio: s.value / total }));
}

export interface CashFlowPoint {
  label: string;
  balance: number;
  lowest: boolean;
  payback: boolean;
}

/** 累计现金余额序列：开业前 → 12 个月，标记最低点与现金回收节点 */
export function buildCashFlowSeries(store: MerchantStore): CashFlowPoint[] {
  if (!computable(store) || store.sales.length < 12) return [];
  const sim = calculateSimulation(store, buildPhases(store));
  const opening = sim.openingCapital.cashAfterOpening;
  const pts: CashFlowPoint[] = [
    { label: "开业前", balance: opening, lowest: opening === sim.minCash, payback: false },
  ];
  sim.months.forEach((m, i) => {
    pts.push({
      label: m.label,
      balance: sim.cumulativeCash[i],
      lowest: sim.cumulativeCash[i] === sim.minCash,
      payback: sim.cashRecoveryMonths === i + 1,
    });
  });
  return pts;
}

export interface WaterfallStep {
  key: string;
  label: string;
  value: number;
  start: number;
  end: number;
  kind: "income" | "cost" | "total";
}

/** 单笔订单利润瀑布：顾客实付 → 商家结算 → 贡献利润；配方不完整返回空（不显示零成本利润） */
export function buildBasketWaterfall(store: MerchantStore, basketId: string): WaterfallStep[] {
  const basket = store.baskets.find((b) => b.id === basketId);
  if (!basket) return [];
  if (!hasCompleteMenu(store)) return [];
  const r = calculateBasket(basket, store.products, store.materials, store.platformRules, store.activities);
  const merchantDelivery = r.merchantDeliveryCost;

  const income = [
    { key: "customerPayment", label: "顾客实付", value: r.customerPayment },
    { key: "platformSubsidy", label: "平台补贴", value: r.platformSubsidy },
  ];
  const costs = [
    { key: "platformFee", label: "平台扣点与服务费", value: r.platformFee },
    { key: "merchantDelivery", label: "商家配送费", value: merchantDelivery },
  ];
  const foodCosts = [
    { key: "foodCost", label: "食材", value: r.foodCost },
    { key: "lossCost", label: "食材损耗", value: r.lossCost },
    { key: "packagingCost", label: "包装耗材", value: r.packagingCost },
  ];

  const steps: WaterfallStep[] = [];
  let running = 0;
  for (const it of income) {
    const start = running;
    running += it.value;
    steps.push({ key: it.key, label: it.label, value: it.value, start, end: running, kind: "income" });
  }
  for (const it of costs) {
    const start = running;
    running -= it.value;
    steps.push({ key: it.key, label: it.label, value: -it.value, start, end: running, kind: "cost" });
  }
  const settlement = running;
  steps.push({ key: "settlement", label: "商家结算", value: settlement, start: 0, end: settlement, kind: "total" });
  for (const it of foodCosts) {
    const start = running;
    running -= it.value;
    steps.push({ key: it.key, label: it.label, value: -it.value, start, end: running, kind: "cost" });
  }
  steps.push({ key: "contribution", label: "单笔贡献利润", value: running, start: 0, end: running, kind: "total" });
  return steps;
}
