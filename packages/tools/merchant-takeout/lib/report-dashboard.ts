/**
 * 外卖开店模拟器 — 经营决策看板（确定性）
 * 纯函数、无副作用、不调 AI。所有数字与状态由确定性计算派生，AI 只负责说明文案与排序。
 * 五个维度：资金安全 / 盈利能力 / 流量淡旺季 / 单位经济 / 执行准备度。
 */
import type { MerchantStore, ReportStatus, ReportDimensionId } from "./types";
import {
  calculateAnnualSummary,
  buildOpeningCapital,
  calculateSimulation,
  buildPhases,
} from "./calculate";
import { getEvidenceSummary } from "./reference";
import { formatMoney } from "./numbers";
import { isForecastStale, buildScenarioStore, type ForecastScenario } from "./forecast-utils";

export interface DashboardMetric {
  label: string;
  value: string;
  tone?: "positive" | "negative" | "neutral";
}

/** 年度损益摘要（含/无活动对照） */
export interface AnnualPLSummary {
  totalOrders: number;
  grossRevenue: number;
  packagingIncome: number;
  customerPayment: number;
  platformFee: number;
  deliveryCost: number;
  merchantDiscount: number;
  settlement: number;
  foodCost: number;
  lossCost: number;
  packagingCost: number;
  contribution: number;
  laborCost: number;
  fixedCost: number;
  netProfit: number;
  perOrderContribution: number;
  perOrderNet: number;
  netMargin: number;
  // 无活动基线
  baselineContribution: number;
  baselineNet: number;
  activityImpact: number;
  // 活动保本增量
  breakevenIncrementalOrders: number | null;
  incrementalPercentage: number | null;
}

/** 计算年度损益摘要 + 无活动基线对照 */
export function buildAnnualPLSummary(store: MerchantStore): AnnualPLSummary | null {
  const annual = calculateAnnualSummary(store);
  if (!annual) return null;
  const sim = calculateSimulation(store, buildPhases(store));
  const m = sim.months.reduce((acc, mo) => {
    const r = mo.result;
    return {
      orders: (acc.orders || 0) + r.totalOrders,
      gross: (acc.gross || 0) + r.grossRevenue,
      pack: (acc.pack || 0) + r.packagingIncome,
      customerPay: (acc.customerPay || 0) + r.customerPaymentRevenue,
      platformFee: (acc.platformFee || 0) + r.commissionCost + r.fixedServiceFeeCost,
      delivery: (acc.delivery || 0) + r.deliveryCost,
      discount: (acc.discount || 0) + r.merchantDiscountCost,
      settle: (acc.settle || 0) + r.settlementRevenue,
      food: (acc.food || 0) + r.foodCost,
      loss: (acc.loss || 0) + r.lossCost,
      packCost: (acc.packCost || 0) + r.packagingCost,
      contrib: (acc.contrib || 0) + r.grossContribution,
      labor: (acc.labor || 0) + r.laborCost,
      fixed: (acc.fixed || 0) + r.fixedCost,
      net: (acc.net || 0) + r.netProfit,
    };
  }, {} as Record<string, number>);

  // 无活动基线：清空活动重新模拟
  const noActivities = { list: [], stackOrder: [] };
  const noActivityStore: MerchantStore = {
    ...store,
    activities: noActivities,
    sales: store.sales.map((month) => ({ ...month, activities: noActivities })),
  };
  const noSim = calculateSimulation(noActivityStore, buildPhases(noActivityStore));
  const baselineNet = noSim.months.reduce((s, mo) => s + mo.result.netProfit, 0);
  const baselineContribution = noSim.months.reduce((s, mo) => s + mo.result.grossContribution, 0);

  const totalOrders = m.orders || 0;
  const perOrderContribution = totalOrders > 0 ? (m.contrib || 0) / totalOrders : 0;
  const perOrderNet = totalOrders > 0 ? (m.net || 0) / totalOrders : 0;
  const netMargin = (m.gross || 0) > 0 ? (m.net || 0) / (m.gross || 1) : 0;
  const activityImpact = (m.net || 0) - baselineNet;
  const hasActivity = store.activities.list.length > 0 || store.sales.some((month) => month.activities?.list.length);

  // 保本增量：活动利润影响 ÷ 当前单笔贡献利润
  const breakevenIncrementalOrders =
    hasActivity && perOrderContribution > 0 && activityImpact < 0
      ? Math.ceil(Math.abs(activityImpact) / perOrderContribution)
      : null;
  const incrementalPercentage =
    breakevenIncrementalOrders !== null && totalOrders > 0
      ? (breakevenIncrementalOrders / totalOrders) * 100
      : null;

  return {
    totalOrders,
    grossRevenue: m.gross || 0,
    packagingIncome: m.pack || 0,
    customerPayment: m.customerPay || 0,
    platformFee: m.platformFee || 0,
    deliveryCost: m.delivery || 0,
    merchantDiscount: m.discount || 0,
    settlement: m.settle || 0,
    foodCost: m.food || 0,
    lossCost: m.loss || 0,
    packagingCost: m.packCost || 0,
    contribution: m.contrib || 0,
    laborCost: m.labor || 0,
    fixedCost: m.fixed || 0,
    netProfit: m.net || 0,
    perOrderContribution,
    perOrderNet,
    netMargin,
    baselineContribution,
    baselineNet,
    activityImpact,
    breakevenIncrementalOrders,
    incrementalPercentage,
  };
}

export interface DashboardDimension {
  id: ReportDimensionId;
  title: string;
  status: ReportStatus;
  metrics: DashboardMetric[];
}

export interface DecisionDashboard {
  feasibility: "较可行" | "谨慎考虑" | "风险较高" | "信息不足";
  topMetrics: DashboardMetric[];
  dimensions: DashboardDimension[];
  scenarioComparison?: ScenarioComparison;
}

export interface ScenarioRow {
  annualNetProfit: number;
  minCash: number;
  cashRecoveryMonths: number | null;
}

export interface ScenarioComparison {
  conservative: ScenarioRow;
  baseline: ScenarioRow;
  optimistic: ScenarioRow;
}

const money = (n: number) => formatMoney(n);
const signedMoney = (n: number) => `${n >= 0 ? "+" : ""}${formatMoney(n)}`;
const count = (n: number) => (Number.isFinite(n) ? Math.round(n).toLocaleString("zh-CN") : "0");

function medianResult(store: MerchantStore) {
  const annual = calculateAnnualSummary(store);
  return annual?.medianMonth.result ?? null;
}

function targetHittingMonths(store: MerchantStore): number {
  const target = store.profile.targetNetProfit || 0;
  const sim = calculateSimulation(store, buildPhases(store));
  return sim.months.filter((m) => m.result.netProfit >= target).length;
}

function capitalDimension(store: MerchantStore): DashboardDimension {
  const cap = buildOpeningCapital(store);
  const sim = calculateSimulation(store, buildPhases(store));
  const recovery = sim.cashRecoveryMonths === null ? "12个月内未回收" : `第 ${sim.cashRecoveryMonths} 月`;
  // 资金风险看未来最低现金，而非只看开业当天
  const status: ReportStatus =
    sim.minCash < 0 ? "risk" : sim.minSafetyHeadroom < 0 ? "attention" : "ready";
  return {
    id: "capital",
    title: "资金安全",
    status,
    metrics: [
      { label: "不可回收开办成本", value: money(cap.nonRecoverableCosts) },
      { label: "首期租金", value: money(cap.initialRentPayment) },
      { label: "押金", value: money(cap.deposit) },
      { label: "开业前现金需求", value: money(cap.openingCashRequirement) },
      { label: "开业后现金余额", value: money(cap.cashAfterOpening), tone: cap.cashAfterOpening >= 0 ? "positive" : "negative" },
      { label: "12 个月现金最低点", value: money(sim.minCash), tone: sim.minCash >= 0 ? "positive" : "negative" },
      { label: "最低周转金余量", value: money(sim.minSafetyHeadroom), tone: sim.minSafetyHeadroom >= 0 ? "positive" : "negative" },
      { label: "开业现金回收期", value: recovery },
    ],
  };
}

function profitabilityDimension(store: MerchantStore): DashboardDimension {
  const annual = calculateAnnualSummary(store);
  const hit = targetHittingMonths(store);
  const avg = annual ? annual.annualNetProfit / 12 : 0;
  const rep = medianResult(store);
  const target = store.profile.targetNetProfit || 0;
  const status: ReportStatus = annual && annual.annualNetProfit <= 0 ? "risk" : hit < 12 ? "attention" : "ready";
  return {
    id: "profitability",
    title: "盈利能力",
    status,
    metrics: [
      { label: "年度税后净利润", value: annual ? signedMoney(annual.annualNetProfit) : "—", tone: annual && annual.annualNetProfit >= 0 ? "positive" : "negative" },
      { label: "月均净利润", value: annual ? signedMoney(avg) : "—" },
      { label: "目标月净利润", value: money(target) },
      { label: "达标月份", value: `${hit}/12 月` },
      { label: "月度保本单量", value: rep?.breakevenOrders != null ? `${count(rep.breakevenOrders)} 单` : "无法保本" },
      { label: "平均单笔贡献利润", value: rep ? `${formatMoney(rep.avgContribution)}/单` : "—" },
    ],
  };
}

function demandDimension(store: MerchantStore): DashboardDimension {
  const natural = store.sales.reduce((s, p) => s + p.naturalOrders, 0);
  const promo = store.sales.reduce((s, p) => s + p.promotionOrders, 0);
  const maxMonth = store.sales.reduce((a, b) => (b.naturalOrders + b.promotionOrders > a.naturalOrders + a.promotionOrders ? b : a), store.sales[0]);
  const minMonth = store.sales.reduce((a, b) => (b.naturalOrders + b.promotionOrders < a.naturalOrders + a.promotionOrders ? b : a), store.sales[0]);
  const a = store.profile.audience;
  const buckets = a
    ? [
        { k: "大学生", v: a.students },
        { k: "上班族", v: a.workers },
        { k: "居民", v: a.residents },
        { k: "商圈客流", v: a.shoppers },
        { k: "其他", v: a.other },
      ]
    : [];
  const mainAudience = buckets.reduce((m, b) => (b.v > m.v ? b : m), buckets[0] ?? { k: "未确认", v: 0 });
  const stale = isForecastStale(store);
  const conf = store.annualForecast?.confidence ?? "low";
  const status: ReportStatus = stale ? "attention" : conf === "high" ? "ready" : conf === "medium" ? "attention" : "risk";
  return {
    id: "demand",
    title: "流量与淡旺季",
    status,
    metrics: [
      { label: "年度自然订单", value: count(natural) },
      { label: "年度推广新增订单", value: count(promo) },
      { label: "最高订单月", value: maxMonth ? `${maxMonth.calendarMonth?.split("-")[1] ?? maxMonth.monthIndex}月 ${count(maxMonth.naturalOrders + maxMonth.promotionOrders)} 单` : "—" },
      { label: "最低订单月", value: minMonth ? `${minMonth.calendarMonth?.split("-")[1] ?? minMonth.monthIndex}月 ${count(minMonth.naturalOrders + minMonth.promotionOrders)} 单` : "—" },
      { label: "主要客群", value: `${mainAudience.k} ${mainAudience.v}%` },
      { label: "预测可信度", value: stale ? `${conf === "high" ? "高" : conf === "medium" ? "中" : "低"}（已过期）` : conf === "high" ? "高" : conf === "medium" ? "中" : "低" },
    ],
  };
}

function unitEconomicsDimension(store: MerchantStore): DashboardDimension {
  const annual = calculateAnnualSummary(store);
  const rep = annual?.medianMonth.result ?? null;
  const phase = store.sales.find((s) => s.monthIndex === annual?.medianMonth.monthIndex);
  const avgGross = rep?.avgGrossProduct ?? 0;
  const contrib = rep?.avgContribution ?? 0;
  const net = rep?.netProfit ?? 0;
  const food = rep?.foodCost ?? 0;
  const platformService = (rep?.commissionCost ?? 0) + (rep?.fixedServiceFeeCost ?? 0);
  const discount = rep?.merchantDiscountCost ?? 0;
  const delivery = rep?.deliveryCost ?? 0;
  const promotion = phase?.promotionBudget ?? 0;
  const labor = rep?.laborCost ?? 0;
  const revenue = rep?.grossRevenue ?? 0;
  const related = platformService + discount + delivery + promotion;

  const rate = (v: number) => (revenue > 0 ? `${((v / revenue) * 100).toFixed(1)}%` : "—");
  const perOrder = (v: number) => (rep && rep.totalOrders > 0 ? `${formatMoney(v / rep.totalOrders)}/单` : "—");

  const status: ReportStatus = contrib <= 0 ? "risk" : related / (revenue || 1) > 0.25 ? "attention" : "ready";

  return {
    id: "unitEconomics",
    title: "单位经济与成本",
    status,
    metrics: [
      { label: "平均商品原价", value: `${formatMoney(avgGross)}/单` },
      { label: "单笔贡献利润（未扣人工和固定成本）", value: `${formatMoney(contrib)}/单`, tone: contrib >= 0 ? "positive" : "negative" },
      { label: "单笔净利润（已扣人工/固定/税费）", value: perOrder(net), tone: net >= 0 ? "positive" : "negative" },
      { label: "食材成本率", value: rate(food) },
      { label: "平台服务成本率", value: rate(platformService), tone: "neutral" },
      { label: "商家活动承担率", value: rate(discount), tone: "neutral" },
      { label: "配送履约成本率", value: rate(delivery), tone: "neutral" },
      { label: "推广成本率", value: rate(promotion), tone: "neutral" },
      { label: "综合平台履约成本率", value: rate(related), tone: related / (revenue || 1) > 0.25 ? "negative" : "neutral" },
      { label: "单均平台综合成本", value: perOrder(related) },
      { label: "全年平均分摊人工", value: perOrder(labor) },
    ],
  };
}

function executionDimension(store: MerchantStore): DashboardDimension {
  const ev = getEvidenceSummary(store);
  const items: Array<{ label: string; ok: boolean; note: string }> = [
    { label: "人员配置", ok: store.staffing.base.length > 0, note: store.staffing.base.length > 0 ? "已配置基础人员" : "未配置基础人员" },
    { label: "经营经验", ok: !!store.profile.experience?.trim(), note: store.profile.experience?.trim() || "首店经验未填写" },
    { label: "平台规则", ok: store.platformRules.confirmed, note: store.platformRules.confirmed ? "已确认" : "未确认" },
    { label: "订单损失数据", ok: store.loss.confirmed, note: store.loss.confirmed ? "已确认" : "未确认（默认 0）" },
    { label: "数据可信度", ok: ev.trust !== "low", note: ev.trust === "high" ? "高" : ev.trust === "medium" ? "中" : "低" },
  ];
  const bad = items.filter((i) => !i.ok).length;
  const status: ReportStatus = bad >= 3 ? "risk" : bad >= 1 ? "attention" : "ready";
  return {
    id: "execution",
    title: "执行准备度",
    status,
    metrics: items.map((i) => ({ label: i.label, value: i.ok ? "已就绪" : "待补充", tone: i.ok ? "positive" : "negative" })),
  };
}

function deterministicFeasibility(dims: DashboardDimension[]): DecisionDashboard["feasibility"] {
  if (dims.some((d) => d.status === "risk")) return "风险较高";
  if (dims.some((d) => d.status === "attention")) return "谨慎考虑";
  return "较可行";
}

/** 构建确定性决策看板数据 */
export function buildDecisionDashboard(store: MerchantStore): DecisionDashboard {
  const cap = buildOpeningCapital(store);
  const annual = calculateAnnualSummary(store);
  const hit = targetHittingMonths(store);

  const dimensions = [
    capitalDimension(store),
    profitabilityDimension(store),
    demandDimension(store),
    unitEconomicsDimension(store),
    executionDimension(store),
  ];

  const topMetrics: DashboardMetric[] = [
    { label: "首年预计净利润", value: annual ? signedMoney(annual.annualNetProfit) : "—" },
    { label: "开业前现金需求", value: money(cap.openingCashRequirement) },
    { label: "开业现金回收期", value: (() => {
      const sim = calculateSimulation(store, buildPhases(store));
      return sim.cashRecoveryMonths === null ? "12个月内未回收" : `第 ${sim.cashRecoveryMonths} 月`;
    })() },
    { label: "达标月份", value: `${hit}/12 月` },
  ];

  // 三档情景对比（仅在有年度预测时计算）
  let scenarioComparison: ScenarioComparison | undefined;
  if (store.annualForecast?.months?.length === 12) {
    const mk = (s: ForecastScenario): ScenarioRow => {
      const sStore = buildScenarioStore(store, s);
      const sAnnual = calculateAnnualSummary(sStore);
      const sSim = calculateSimulation(sStore, buildPhases(sStore));
      return {
        annualNetProfit: sAnnual?.annualNetProfit ?? 0,
        minCash: sSim.minCash,
        cashRecoveryMonths: sSim.cashRecoveryMonths,
      };
    };
    scenarioComparison = {
      conservative: mk("conservative"),
      baseline: mk("baseline"),
      optimistic: mk("optimistic"),
    };
  }

  return {
    feasibility: deterministicFeasibility(dimensions),
    topMetrics,
    dimensions,
    scenarioComparison,
  };
}
