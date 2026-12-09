/**
 * 外卖开店模拟器 — 年度 12 个月销量与推广预测引擎
 * ============================================================================
 * 确定性骨架：基础单量 × 开业爬坡 × 客群季节 × 品类季节 × 营业时段。
 * AI 只在 ±20% 内校正订单、推荐推广预算（不超过上限），并给出解释。
 * AI 失败或非法时回退纯确定性结果，绝不抛错。
 */
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { GetWorkflowModel } from "./model";
import type {
  MerchantStore,
  AnnualSalesForecast,
  AnnualForecastMonth,
  AnnualForecastConfig,
  MonthIndex,
} from "./types";
import { baseOrderRange, computeConfidence, clampPromotionBudget, competitorMedian, averageTicket } from "./predict-sales";
import { rampFactor, audienceFactor, categoryFactor, hoursFactor, seasonTags } from "./seasonality";
import { basketPriceAcceptance } from "./market-menu";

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

  return Array.from({ length: 12 }, (_, i) => {
    const monthIndex = (i + 1) as MonthIndex;
    const cal = cm[i] ?? `${config.openMonth}+${i}`;
    const calendarNum = Number(cal.split("-")[1] ?? 1);

    const ramp = rampFactor(i + 1);
    const aud = weightedAudienceFactor(audience, calendarNum);
    const cat = categoryFactor(category, calendarNum);
    const factor = ramp * aud * cat * hours * priceAcc.factor;
    const tags = seasonTags(calendarNum, category, audience ?? { students: 0, workers: 0, residents: 0, shoppers: 0, other: 0, confirmed: false });
    const reasons = [
      ...(tags.length > 0 ? [`${cal} 属于${tags.join("、")}`] : []),
      `爬坡系数 ${ramp.toFixed(2)}，客群系数 ${aud.toFixed(2)}，品类系数 ${cat.toFixed(2)}`,
      ...(priceAcc.reason ? [priceAcc.reason] : []),
    ];

    const baseline = Math.max(0, r2(base.baseline * factor));
    const conservative = Math.max(0, r2(base.conservative * factor));
    const optimistic = Math.max(0, r2(base.optimistic * factor));

    return {
      monthIndex,
      calendarMonth: cal,
      conservative,
      baseline,
      optimistic,
      promotionBudget: 0,
      promotionOrders: 0,
      rampFactor: ramp,
      audienceFactor: aud,
      categoryFactor: cat,
      seasonTags: tags,
      reasons,
    };
  });
}

function clampCorrection(v: unknown): number {
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n)) return 1;
  return Math.min(1.2, Math.max(0.8, n));
}

const monthSchema = z.object({
  monthIndex: z.number().int().min(1).max(12),
  correction: z.number().finite().optional(),
  promotionBudget: z.number().finite().optional(),
  promotionOrders: z.number().finite().optional(),
  note: z.string().optional(),
});

const annualJsonSchema = z.object({
  months: z.array(z.unknown()).optional(),
  basis: z.array(z.unknown()).optional(),
  sources: z.array(z.unknown()).optional(),
  assumptions: z.array(z.unknown()).optional(),
  missing: z.array(z.unknown()).optional(),
});

const forecastMonthSchema = z.object({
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

const forecastSchema = z.object({
  id: z.string(),
  createdAt: z.number().finite(),
  sourceUpdatedAt: z.number().finite().default(0),
  config: z.object({
    openMonth: z.string(),
    audience: z.object({
      students: z.number().finite(), workers: z.number().finite(), residents: z.number().finite(),
      shoppers: z.number().finite(), other: z.number().finite(), confirmed: z.boolean(),
    }),
    businessHours: z.array(z.enum(["lunch", "dinner", "lateNight"]))
      .refine((hours) => new Set(hours).size === hours.length),
  }),
  months: z.array(forecastMonthSchema).length(12),
  confidence: z.enum(["low", "medium", "high"]),
  basis: z.array(z.string()), sources: z.array(z.string()), assumptions: z.array(z.string()), missing: z.array(z.string()),
}).passthrough().refine((f) =>
  f.months.every((m, i) => m.monthIndex === i + 1 && m.calendarMonth === calendarMonths(f.config.openMonth)[i]),
);

export function parseAnnualForecast(value: unknown): AnnualSalesForecast | null {
  const parsed = forecastSchema.safeParse(value);
  return parsed.success ? parsed.data as AnnualSalesForecast : null;
}

function stringArray(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

/** 解析并合并 AI 校正：订单 ×correction（±20%），预算截到上限；非法回退确定性 */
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
    const cap = store.profile.promotionBudgetCap;

    const byMonth = new Map<number, { correction: number; budget: number; orders: number }>();
    for (const raw of parsed.months ?? []) {
      if (!raw || typeof raw !== "object") continue;
      const m = monthSchema.safeParse(raw);
      if (!m.success) continue;
      const budget = clampPromotionBudget(m.data.promotionBudget ?? 0, cap);
      // ponytail: 预算为 0 时新增订单必须为 0，避免 AI 凭空造出零成本订单
      const orders = budget > 0 ? Math.max(0, Math.round(m.data.promotionOrders ?? 0)) : 0;
      byMonth.set(m.data.monthIndex, {
        correction: clampCorrection(m.data.correction ?? 1),
        budget,
        orders,
      });
    }

    const months = det.map((d) => {
      const adj = byMonth.get(d.monthIndex);
      const c = adj?.correction ?? 1;
      return {
        ...d,
        conservative: Math.max(0, r2(d.conservative * c)),
        baseline: Math.max(0, r2(d.baseline * c)),
        optimistic: Math.max(0, r2(d.optimistic * c)),
        promotionBudget: adj?.budget ?? 0,
        promotionOrders: adj?.orders ?? 0,
      };
    });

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
  return [
    `品类：${store.profile.category || "未填"}，城市：${store.profile.city || "未填"}`,
    `计划开业月：${config.openMonth}`,
    `客群构成：大学生 ${a.students}% / 上班族 ${a.workers}% / 居民 ${a.residents}% / 商圈客流 ${a.shoppers}% / 其他 ${a.other}%`,
    `营业时段：${(config.businessHours ?? []).join("、") || "未选"}`,
    `竞店中位月售 ${med}，平均客单价 ${ticket} 元`,
    `确定性基础区间（保守/基准/乐观）：${base.conservative} / ${base.baseline} / ${base.optimistic}`,
    `月推广预算上限：${store.profile.promotionBudgetCap > 0 ? store.profile.promotionBudgetCap : "未设置"}`,
    ...(priceAcc.reason ? [priceAcc.reason] : []),
  ].join("\n");
}

const PROMPT = `你是外卖开店年度销量预测助手。依据店铺数据输出连续 12 个自然月的销量校正与推广建议，只输出 JSON。

必须遵守：
1. 只输出一个 JSON 对象，不要解释文字、代码块或前后缀。
2. correction 是对确定性订单的校正系数，范围 0.8~1.2，反映淡旺季、节假日、天气与品类季节性。
3. promotionBudget 不得超过月推广预算上限；无把握时给 0。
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
): Promise<AnnualSalesForecast> {
  const det = buildAnnualMonths(store, config);
  const wrap = (months: AnnualForecastMonth[], extra: Partial<AnnualSalesForecast> = {}): AnnualSalesForecast => {
    const conf = computeConfidence(store, (extra.sources?.length ?? 0) > 0);
    return {
      id: randomUUID(),
      createdAt: Date.now(),
      sourceUpdatedAt: store.updatedAt,
      config,
      months,
      confidence: conf.confidence,
      score: conf.score,
      suggestions: conf.suggestions,
      basis: [],
      sources: [],
      assumptions: [],
      missing: [],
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
        basis: parsed.basis,
        sources: parsed.sources,
        assumptions: parsed.assumptions,
        missing: parsed.missing,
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
export function applyAnnualForecast(store: MerchantStore, forecast: AnnualSalesForecast): MerchantStore {
  const valid = parseAnnualForecast(forecast);
  if (!valid) throw new Error("预测数据无效");
  const months = valid.months.map((m) => ({ ...m, promotionOrders: m.promotionBudget > 0 ? m.promotionOrders : 0 }));
  const sales = months.map((m) => ({
    monthIndex: m.monthIndex,
    calendarMonth: m.calendarMonth,
    naturalOrders: m.baseline,
    promotionBudget: m.promotionBudget,
    promotionOrders: m.promotionBudget > 0 ? m.promotionOrders : 0,
  }));
  return { ...store, sales, annualForecast: { ...valid, months, appliedAt: Date.now() } };
}
