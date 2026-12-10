/**
 * 外卖开店模拟器 — AI 客群购物篮偏好建议（生成/解析/校验）
 * ============================================================================
 * AI 只输出每类客群的购物篮占比建议（合计 100%），不参与利润计算。
 * 服务端校验：basketId 必须存在、每类归一化到 100%、空类回退全店占比。
 */
import { z } from "zod";
import type { MerchantStore, AudienceBucket, AudienceBasketPreferences } from "./types";
import type { GetWorkflowModel } from "./model";

const AUDIENCE_KEYS: AudienceBucket[] = ["students", "workers", "residents", "shoppers", "other"];

const prefsSchema = z.strictObject({
  students: z.record(z.string(), z.number().finite()).optional(),
  workers: z.record(z.string(), z.number().finite()).optional(),
  residents: z.record(z.string(), z.number().finite()).optional(),
  shoppers: z.record(z.string(), z.number().finite()).optional(),
  other: z.record(z.string(), z.number().finite()).optional(),
});

const responseSchema = z.strictObject({
  preferences: prefsSchema,
});

export type BasketPreferenceResult = {
  preferences: AudienceBasketPreferences;
  notes: string[];
};

/**
 * 解析 AI 返回的偏好建议。null = 非 JSON。
 * 校验：basketId 存在、占比 >0、每类归一化 100%。
 */
export function parseBasketPreferenceJson(
  text: string,
  store: MerchantStore,
): BasketPreferenceResult | null {
  let jsonText = text.trim();
  const fence = jsonText.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) jsonText = fence[1].trim();
  else {
    const s = jsonText.indexOf("{");
    const e = jsonText.lastIndexOf("}");
    if (s === -1 || e <= s) return null;
    jsonText = jsonText.slice(s, e + 1);
  }

  let parsed: z.infer<typeof responseSchema>;
  try {
    parsed = responseSchema.parse(JSON.parse(jsonText));
  } catch {
    return null;
  }

  const notes: string[] = [];
  const validBasketIds = new Set(store.baskets.map((b) => b.id));
  const result: AudienceBasketPreferences = {};

  for (const key of AUDIENCE_KEYS) {
    const raw = parsed.preferences[key];
    if (!raw) continue;

    const filtered: Record<string, number> = {};
    let dropped = 0;
    for (const [basketId, pct] of Object.entries(raw)) {
      if (!validBasketIds.has(basketId)) {
        dropped++;
        continue;
      }
      if (pct > 0) filtered[basketId] = pct;
    }

    if (dropped > 0) {
      notes.push(`${key} 中 ${dropped} 个无效购物篮已移除`);
    }

    // 归一化到 100
    const total = Object.values(filtered).reduce((s, n) => s + n, 0);
    if (total > 0) {
      const normalized: Record<string, number> = {};
      let acc = 0;
      for (const [id, pct] of Object.entries(filtered)) {
        normalized[id] = Math.round((pct / total) * 100) / 100;
        acc += normalized[id];
      }
      // 差额归最大项
      const largest = Object.keys(normalized).reduce((a, b) => (normalized[a] >= normalized[b] ? a : b));
      normalized[largest] = Math.round((normalized[largest] + (1 - acc)) * 100) / 100;
      result[key] = normalized;
    }
  }

  if (Object.keys(result).length === 0) {
    notes.push("AI 未给出有效偏好，回退全店购物篮占比");
    return { preferences: {}, notes };
  }

  return { preferences: result, notes };
}

function buildPrompt(store: MerchantStore): string {
  const baskets = store.baskets
    .map((b) => {
      const items = b.items
        .map((item) => {
          const p = store.products.find((x) => x.id === item.productId);
          return p ? `${p.name}(¥${p.price})×${item.quantity}` : "";
        })
        .filter(Boolean)
        .join("、");
      return `  ${b.id}｜「${b.name}」｜当前全店占比${b.orderShare}%｜商品：${items}`;
    })
    .join("\n");

  const audience = store.profile.audience;
  const a = audience
    ? `大学生 ${audience.students}% / 上班族 ${audience.workers}% / 居民 ${audience.residents}% / 商圈客流 ${audience.shoppers}% / 其他 ${audience.other}%`
    : "未确认";

  return `你是外卖菜单消费偏好助手。根据店铺客群结构和购物篮特征，为每类客群建议购物篮占比。只输出 JSON。

必须遵守：
1. 每类客群的购物篮占比合计 100%。
2. 只能使用给定购物篮的 id。
3. 根据客群消费习惯估算：大学生偏低价/小食、上班族偏主力套餐、居民偏分享/家庭装、商圈偏高客单价。
4. 不输出价格、利润或修改建议。
5. 每类必须覆盖（五类都要给）。

JSON 结构：
{
  "preferences": {
    "students": { "basketId": 0.45, ... },
    "workers": { "basketId": 0.50, ... },
    "residents": { "basketId": 0.35, ... },
    "shoppers": { "basketId": 0.50, ... },
    "other": { "basketId": 0.40, ... }
  }
}

店铺数据：
品类「${store.profile.category || "未填"}」
客群：${a}
购物篮清单（含商品与售价）：
${baskets || "（无购物篮）"}`;
}

/** 生成客群购物篮偏好建议（不落盘，用户确认后写入） */
export async function generateBasketPreferences(
  store: MerchantStore,
  getWorkflowModel: GetWorkflowModel,
): Promise<BasketPreferenceResult> {
  const { generateText } = await import("ai");
  const { text } = await generateText({
    model: getWorkflowModel("pro"),
    prompt: buildPrompt(store),
  });
  const parsed = parseBasketPreferenceJson(text, store);
  if (!parsed) {
    return { preferences: {}, notes: ["AI 返回无法解析，请手动填写或重试"] };
  }
  return parsed;
}
