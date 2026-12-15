/**
 * 外卖开店模拟器 — 年度 12 个月销量与推广预测引擎
 * ============================================================================
 * 确定性骨架：基础单量 × 开业爬坡 × 客群季节 × 品类季节 × 营业时段。
 * 可比竞店分位 × 显式获客假设，推广由预算/增量成本推导；AI 仅解释证据。
 * AI 失败或非法时回退纯确定性结果，绝不抛错。
 */
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { GetWorkflowModel } from "./model";
import type {
  MerchantStore,
  AnnualSalesForecast,
  AnnualForecastDraft,
  AnnualForecastMonth,
  AnnualForecastConfig,
  MonthIndex,
} from "./types";
import { annualForecastDraftSchema } from "./schema";
import { baseOrderRange, computeConfidence, clampPromotionBudget, competitorMedian, averageTicket } from "./predict-sales";
import { rampFactor, audienceFactor, categoryFactor, hoursFactor, seasonTags } from "./seasonality";
import { basketPriceAcceptance } from "./market-menu";
import { comparableEvidence, DEFAULT_FORECAST_ASSUMPTIONS } from "./forecast-evidence";
import { calculateSimulation, buildPhases } from "./calculate";
import { buildDemandSupport } from "./delivery-demand";
import { forecastEvidenceKey } from "./forecast-utils";
import { marketCapacity, forecastBlockers } from './market-capacity';
import { capacityFlow, operatingDays } from './demand-flow';
import { compactForecast } from './forecast-snapshot';

const r2 = (n: number) => Math.round(n);

/** 从开业月生成连续 12 个自然月 "YYYY-MM" */
export function calendarMonths(openMonth: string): string[] {
  const m = openMonth.match(/^(\d{4})-(\d{1,2})$/);
  if (!m) return [];
  const y = Number(m[1]);
  const mo = Number(m[2]);
  if (mo < 1 || mo > 12) return [];
  const out: string[] = [];
  for (let i = 0; i < 12; i++) {
    const d = new Date(Date.UTC(y, mo - 1 + i, 1));
    out.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`);
  }
  return out;
}

function weightedAudienceFactor(mix: MerchantStore["profile"]["audience"], calendarMonth: number): number {
  if (!mix) return 1;
  const total = mix.students + mix.workers + mix.residents + mix.shoppers + mix.other;
  if (total <= 0) return 1;
  return (
    (mix.students * audienceFactor("students", calendarMonth) +
      mix.workers * audienceFactor("workers", calendarMonth) +
      mix.residents * audienceFactor("residents", calendarMonth) +
      mix.shoppers * audienceFactor("shoppers", calendarMonth) +
      mix.other * audienceFactor("other", calendarMonth)) /
    total
  );
}

/** 确定性 12 个月骨架（不含 AI 校正） */
export function buildAnnualMonths(store: MerchantStore, config: AnnualForecastConfig): AnnualForecastMonth[] {
  const base = baseOrderRange(store);
  const cm = calendarMonths(config.openMonth);
  const hours = hoursFactor(config.businessHours ?? []);
  const audience = config.audience;
  const category = store.profile.category || "";
  const priceAcc = basketPriceAcceptance(store); // 周边价格接受度（竞店热销数据驱动）
  const evidence = comparableEvidence(store);
  const assumptions = store.profile.forecastAssumptions ?? DEFAULT_FORECAST_ASSUMPTIONS;
  const capacityMode = store.profile.marketCapacity?.mode === 'capacity';
  const market = capacityMode ? marketCapacity(store) : null;
  if (capacityMode && forecastBlockers(store).length) throw new Error(forecastBlockers(store).join(' '));

  return Array.from({ length: 12 }, (_, i) => {
    const monthIndex = (i + 1) as MonthIndex;
    const cal = cm[i] ?? `${config.openMonth}+${i}`;
    const calendarNum = Number(cal.split("-")[1] ?? 1);

    const ramp = rampFactor(i + 1);
    const monthlyMarket = capacityMode ? marketCapacity(store, calendarNum) : null;
    const aud = market ? (market.total > 0 ? monthlyMarket!.total / market.total : 1) : weightedAudienceFactor(audience, calendarNum);
    const cat = categoryFactor(category, calendarNum);
    const factor = ramp * aud * cat * hours * priceAcc.factor;
    const tags = seasonTags(calendarNum, category, capacityMode ? capacityFlow(store).audience : audience);
    const reasons = [
      ...(market?.warnings ?? evidence.warnings),
      ...(tags.length > 0 ? [`${cal} 属于${tags.join("、")}`] : []),
      `爬坡系数 ${ramp.toFixed(2)}，客群系数 ${aud.toFixed(2)}，品类系数 ${cat.toFixed(2)}`,
      ...(priceAcc.reason ? [priceAcc.reason] : []),
    ];

    const days = operatingDays(store, cal);
    const dayFactor = days / 30;
    const capacity = assumptions.dailyCapacity === null ? Infinity : assumptions.dailyCapacity * days;
    const budget = !capacityMode && store.profile.promotionBudgetCap > 0 ? Math.min(assumptions.promotionBudget, store.profile.promotionBudgetCap) : 0;
    const baselinePromo = assumptions.incrementalCostBase ? Math.floor(budget / assumptions.incrementalCostBase) : 0;
    const baseline = Math.min(capacity, Math.max(0, r2(monthlyMarket ? monthlyMarket.baseline * ramp * cat * priceAcc.factor * dayFactor : base.baseline * factor * assumptions.captureBase)));
    const conservative = Math.min(capacity, Math.max(0, r2(monthlyMarket ? monthlyMarket.conservative * ramp * cat * priceAcc.factor * dayFactor : base.conservative * factor * assumptions.captureLow)));
    const optimistic = Math.min(capacity, Math.max(0, r2(monthlyMarket ? monthlyMarket.optimistic * ramp * cat * priceAcc.factor * dayFactor : base.optimistic * factor * assumptions.captureHigh)));
    if (capacityMode) reasons.push(`品类频次按30天营业基准，本月有效营业${days}天，系数${dayFactor.toFixed(3)}`);
    reasons.push(capacityMode ? `市场容量模式：按各类人口需求×本店份额逐月求和；不叠加竞店capture或时段1.1；推广净增未验证，保持0。` : `新店相对竞店获客水平假设 ${assumptions.captureLow}/${assumptions.captureBase}/${assumptions.captureHigh}（非实测）`);
    if (assumptions.dailyCapacity) reasons.push(`月产能上限 ${capacity} 单（${assumptions.operatingDays}天）`);
    if (budget) reasons.push(`推广预算 ${budget} 元，增量成本假设 ${assumptions.incrementalCostLow ?? '?'}/${assumptions.incrementalCostBase ?? '?'}/${assumptions.incrementalCostHigh ?? '?'} 元/单；须为扣除自然挤占后的增量成本，不另算复购`);

    return {
      monthIndex,
      calendarMonth: cal,
      conservative,
      baseline,
      optimistic,
      promotionBudget: budget,
      promotionOrders: Math.max(0, Math.min(baselinePromo, capacity - baseline)),
      rampFactor: ramp,
      audienceFactor: aud,
      categoryFactor: cat,
      seasonTags: tags,
      reasons,
      ...(capacityMode ? { demandFlow: capacityFlow(store, calendarNum) } : {}),
    };
  });
}

const monthSchema = z.strictObject({
  monthIndex: z.number().int().min(1).max(12),
  correction: z.number().finite().optional(),
  promotionBudget: z.number().finite().optional(),
  promotionOrders: z.number().finite().optional(),
  note: z.string().optional(),
});

const annualJsonSchema = z.strictObject({
  months: z.array(monthSchema).optional(),
  basis: z.array(z.unknown()).optional(),
  sources: z.array(z.unknown()).optional(),
  assumptions: z.array(z.unknown()).optional(),
  missing: z.array(z.unknown()).optional(),
});

const forecastMonthSchema = z.strictObject({
  monthIndex: z.number().int().min(1).max(12),
  calendarMonth: z.string(),
  conservative: z.number().finite().nonnegative(),
  baseline: z.number().finite().nonnegative(),
  optimistic: z.number().finite().nonnegative(),
  promotionBudget: z.number().finite().nonnegative(),
  promotionOrders: z.number().finite().nonnegative(),
  rampFactor: z.number().finite().nonnegative(),
  audienceFactor: z.number().finite().nonnegative(),
  categoryFactor: z.number().finite().nonnegative(),
  seasonTags: z.array(z.string()),
  reasons: z.array(z.string()),
}).refine((m) => m.conservative <= m.baseline && m.baseline <= m.optimistic);

export function parseAnnualForecast(value: unknown): AnnualForecastDraft | null {
  const parsed = annualForecastDraftSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

function stringArray(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

/** 兼容 AI 输出旧数值字段，但不采用其销量与推广造数；仅提取解释。 */
export function parseAnnualJson(
  text: string,
  store: MerchantStore,
  config: AnnualForecastConfig,
): { months: AnnualForecastMonth[]; basis: string[]; sources: string[]; assumptions: string[]; missing: string[] } | null {
  try {
    const trimmed = text.trim();
    let jsonText = trimmed;
    const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (fence) jsonText = fence[1].trim();
    else {
      const s = trimmed.indexOf("{");
      const e = trimmed.lastIndexOf("}");
      if (s === -1 || e <= s) return null;
      jsonText = trimmed.slice(s, e + 1);
    }

    const parsed = annualJsonSchema.parse(JSON.parse(jsonText));
    const det = buildAnnualMonths(store, config);
    const months = det;

    return {
      months,
      basis: stringArray(parsed.basis),
      sources: stringArray(parsed.sources),
      assumptions: stringArray(parsed.assumptions),
      missing: stringArray(parsed.missing),
    };
  } catch {
    return null;
  }
}

function buildContext(store: MerchantStore, config: AnnualForecastConfig): string {
  const loc = store.locations.find((l) => l.selected) ?? store.locations[0];
  const med = competitorMedian(loc?.competitorList ?? []);
  const ticket = averageTicket(loc?.competitorList ?? []);
  const base = baseOrderRange(store);
  const a = config.audience;
  const priceAcc = basketPriceAcceptance(store);
  const evidence = comparableEvidence(store);
  const result = calculateSimulation(store, buildPhases(store));
  const demand = store.deliveryDemand;
  const support = demand && loc ? buildDemandSupport(config.audience, demand.destinations, demand.subjects, loc, base.baseline) : null;
  return [
    `品类：${store.profile.category || "未填"}，城市：${store.profile.city || "未填"}`,
    ...(store.profile.marketCapacity?.mode === 'capacity' ? [
      `当前为市场容量模式，不以竞店决定订单总量。区域目标客群月需求 ${marketCapacity(store).total}；本店三档份额 ${JSON.stringify(store.profile.marketCapacity)}。`,
      `实际逐月订单 ${JSON.stringify(buildAnnualMonths(store, config).map(m => ({ month: m.calendarMonth, baseline: m.baseline, promotionOrders: m.promotionOrders })))}`,
      ...marketCapacity(store).warnings,
    ] : []),
    `计划开业月：${config.openMonth}`,
    `客群构成：大学生 ${a.students}% / 上班族 ${a.workers}% / 居民 ${a.residents}% / 商圈客流 ${a.shoppers}% / 其他 ${a.other}%`,
    `营业时段：${(config.businessHours ?? []).join("、") || "未选"}`,
    `竞店中位月售 ${med}，平均客单价 ${ticket} 元`,
    `确定性基础区间（保守/基准/乐观）：${base.conservative} / ${base.baseline} / ${base.optimistic}`,
    `月推广预算上限：${store.profile.promotionBudgetCap > 0 ? store.profile.promotionBudgetCap : "未设置"}`,
    ...(priceAcc.reason ? [priceAcc.reason] : []),
    `可比竞店：${evidence.basis.join('；') || '无，不能生成有锚点销量'}`,
    `排除样本：${evidence.excluded.join('；') || '无'}`,
    `限制：${evidence.warnings.join('；')}`,
    `用户情景假设（非实测，推广净增按预算/增量成本，产能封顶）：${JSON.stringify(store.profile.forecastAssumptions ?? DEFAULT_FORECAST_ASSUMPTIONS)}`,
    `经营数据（仅用于利润与资金检查，不据此抬高销量）：${JSON.stringify({ materials: store.materials, products: store.products, baskets: store.baskets, activities: store.activities, platform: store.platformRules, staffing: store.staffing, costs: store.costs, loss: store.loss, tax: store.tax })}`,
    `资金与保本：开业现金需求 ${result.openingCapital.openingCashRequirement}，现金余额 ${result.openingCapital.cashAfterOpening}，保本单量 ${result.months[0]?.result.breakevenOrders ?? '未知'}`,
    `主体需求支撑（不外推人口，不是销量证据）：${support ? JSON.stringify({ audiences: support.audiences, concentration: support.concentration, farShare: support.farShare, warnings: support.warnings }) : '主体未提供'}`,
  ].join("\n");
}

const PROMPT = `你是外卖开店年度销量预测助手。依据店铺数据输出连续 12 个自然月的销量校正与推广建议，只输出 JSON。

必须遵守：
1. 只输出一个 JSON 对象，不要解释文字、代码块或前后缀。
2. correction 固定1。只解释竞店可比性、需求支撑、季节假设、菜单价格、履约成本、人员与资金风险；不得改写计算结果。
3. promotionBudget 和 promotionOrders 固定0。没有可验证增量获客成本时不得许诺推广增量，竞店月售已可能含推广。
4. 严禁编造淘宝闪购内部大数据；资料没有的不写。

JSON 结构：
{
  "months": [
    { "monthIndex": 1, "correction": 1.0, "promotionBudget": 0, "promotionOrders": 0, "note": "开学季" },
    ... 共 12 个月
  ],
  "basis": ["依据1"], "sources": ["来源URL"], "assumptions": ["假设1"], "missing": ["缺失1"]
}`;

/** 预测年度 12 个月销量（确定性骨架 + AI 校正；任何失败回退确定性） */
export async function predictAnnualForecast(
  store: MerchantStore,
  config: AnnualForecastConfig,
  getWorkflowModel?: GetWorkflowModel,
): Promise<AnnualForecastDraft> {
  const det = buildAnnualMonths(store, config);
  const wrap = (months: AnnualForecastMonth[], extra: Partial<AnnualForecastDraft> = {}): AnnualForecastDraft => {
  const conf = computeConfidence(store, (extra.sources?.length ?? 0) > 0);
    return {
      id: randomUUID(),
      evidenceKey: forecastEvidenceKey(store),
      createdAt: Date.now(),
      sourceUpdatedAt: store.updatedAt,
      config: store.profile.marketCapacity?.mode === 'capacity' ? { ...config, audience: capacityFlow(store).audience } : config,
      months,
      confidence: conf.confidence,
      score: conf.score,
      suggestions: conf.suggestions,
       basis: store.profile.marketCapacity?.mode === 'capacity'
         ? [`市场容量：区域目标客群月需求 ${Math.round(marketCapacity(store).total)}，本店成熟期基准 ${Math.round(marketCapacity(store).baseline)} 单/月。`, ...comparableEvidence(store).basis.map(x => `竞店校验（不参与容量总量）：${x}`)]
         : comparableEvidence(store).basis,
      sources: [],
       assumptions: store.profile.marketCapacity?.mode === 'capacity' ? marketCapacity(store).warnings : comparableEvidence(store).warnings,
       missing: comparableEvidence(store).excluded,
      ...extra,
    };
  };

  if (!getWorkflowModel) {
    return wrap(det, { assumptions: ["AI 未启用，采用确定性季节性估算"] });
  }

  try {
    const { generateText } = await import("ai");
    const { text } = await generateText({
      model: getWorkflowModel("flash"),
      prompt: `${PROMPT}\n\n店铺数据：\n${buildContext(store, config)}`,
    });

    const parsed = parseAnnualJson(text, store, config);
    if (!parsed) return wrap(det, { assumptions: ["AI 返回无法解析，采用确定性季节性估算"] });
    const conf = computeConfidence(store, parsed.sources.length > 0);
    return {
      ...wrap(parsed.months, {
           basis: store.profile.marketCapacity?.mode === 'capacity'
             ? [`实际公式：各类有效人数 × 目标年龄比例 × 品类频次 × 可服务比例 × 距离衰减 × 本店份额 × 各类季节，再乘爬坡、品类与价格系数，产能封顶；不叠加竞店销量或时段1.1。`, ...comparableEvidence(store).basis.map(x => `竞店校验：${x}`)]
             : [...comparableEvidence(store).basis,'实际公式：竞店分位 × 获客假设 × 爬坡 × 客群季节 × 品类季节 × 时段 × 价格；产能封顶。AI不修改计算数值。'],
         sources: [], // 此调用未联网，AI 自报 URL 不作为核实来源。
           assumptions: store.profile.marketCapacity?.mode === 'capacity' ? marketCapacity(store).warnings : comparableEvidence(store).warnings,
         missing: [...comparableEvidence(store).excluded, ...parsed.missing],
      }),
      confidence: conf.confidence,
      score: conf.score,
      suggestions: conf.suggestions,
    };
  } catch {
    return wrap(det, { assumptions: ["AI 调用失败，采用确定性季节性估算"] });
  }
}

/** 采用年度预测：写 12 个月基准到 store.sales（预算 0 时强制新增订单为 0） */
export function applyAnnualForecast(store: MerchantStore, forecast: AnnualForecastDraft): MerchantStore {
  const parsed = parseAnnualForecast(forecast);
  const valid = parsed ? compactForecast(parsed) : null;
  if (!valid) throw new Error("预测数据无效");
  const months = valid.months.map((m) => ({ ...m, promotionOrders: m.promotionBudget > 0 ? m.promotionOrders : 0 }));
  const sales = months.map((m) => ({
    monthIndex: m.monthIndex,
    calendarMonth: m.calendarMonth,
    naturalOrders: m.baseline,
    promotionBudget: m.promotionBudget,
    promotionOrders: m.promotionBudget > 0 ? m.promotionOrders : 0,
    activities: store.sales.find(s=>s.calendarMonth===m.calendarMonth)?.activities ?? null,
    naturalOrdersReference: store.sales.find(s=>s.calendarMonth===m.calendarMonth)?.naturalOrdersReference ?? null,
  }));
  const { sourceUpdatedAt: _, ...persisted } = valid;
  return {
    ...store,
    sales,
    annualForecast: {
      ...persisted,
      months,
      appliedAt: Date.now(),
      score: persisted.score ?? null,
      suggestions: persisted.suggestions ?? null,
    },
  };
}
