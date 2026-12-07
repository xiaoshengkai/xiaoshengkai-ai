/**
 * 外卖开店模拟器 — AI 菜单提案（生成/解析/校验）
 * ============================================================================
 * 定位：数字由代码算（价格带来自 market-menu），创意由 AI 做（商品名/售价/配方）。
 * 硬约束：只能引用现有物料 ID；配方复用 validateProductRecipe；贡献利润>0；
 * 同名商品拒绝；偏离价格带过远拒绝。提案仅返回不落盘，采用走 applyMenuProposal。
 */
import { z } from "zod";
import type { MerchantStore, StoreProduct } from "./types";
import { validateProductRecipe, inferProductKind, calculateProductCost } from "./materials";
import { calculateBasket } from "./calculate";
import { roundMoney } from "./numbers";
import type { GetWorkflowModel } from "./model";
import type { MarketBand } from "./market-menu";

const uid = () =>
  typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random()}`;

export interface MenuProposal {
  product: StoreProduct; // 已通过全部校验（含配方与盈利门禁）
  weight: number; // 相对订单人气权重（1~10）
  reason: string; // 定价与设计理由
  contribution: number; // 单笔贡献利润（当前平台规则/活动下）
  cost: number; // 配方总成本（食材+损耗+包装）
}

export interface ParsedMenuProposal {
  proposals: MenuProposal[];
  suggestedShare: number; // AI 建议新菜单总订单占比（已钳 10~50；低可信数据回落 20）
  notes: string[]; // 被拒绝项与原因
}

/** 现有商品包装费中位数：AI 不猜包装费，提案沿用同店口径 */
export function medianPackagingFee(store: MerchantStore): number {
  const fees = store.products.map((p) => p.packagingFee || 0).filter((n) => n > 0);
  if (fees.length === 0) return 0;
  const sorted = [...fees].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  return roundMoney(median);
}

const recipeItemSchema = z.object({
  materialId: z.string(),
  quantity: z.number().finite(),
});

const optionSchema = z.object({
  name: z.string(),
  recipe: z.array(recipeItemSchema).min(1),
});

const optionGroupSchema = z.object({
  name: z.string(),
  selectCount: z.number().int().min(1),
  options: z.array(optionSchema).min(1),
});

const productSchema = z.object({
  name: z.string(),
  price: z.number().finite(),
  recipe: z.array(recipeItemSchema).min(1),
  optionGroups: z.array(optionGroupSchema).optional(),
  reason: z.string().optional(),
  weight: z.number().finite().optional(),
});

const proposalJsonSchema = z.object({
  suggestedShare: z.number().finite().optional(),
  products: z.array(z.unknown()).optional(),
});

/** 宽限偏离：售价超出 P75×3 或低于 P25/3 视为离谱定价（仅市场数据可用时生效） */
const PRICE_DEVIATION_HIGH = 3;
const PRICE_DEVIATION_LOW = 3;

/**
 * 解析并校验 AI 输出。返回 null = 输出根本不是 JSON；否则返回通过项与拒绝说明。
 * 校验：名称非空且不与提案内/现有商品重名；配方合法（validateProductRecipe）；
 * 售价>0 且不离谱；当前规则下贡献利润>0。
 */
export function parseMenuProposalJson(
  text: string,
  store: MerchantStore,
  market: MarketBand | null,
): ParsedMenuProposal | null {
  let jsonText = text.trim();
  const fence = jsonText.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) jsonText = fence[1].trim();
  else {
    const s = jsonText.indexOf("{");
    const e = jsonText.lastIndexOf("}");
    if (s === -1 || e <= s) return null;
    jsonText = jsonText.slice(s, e + 1);
  }

  let parsed: z.infer<typeof proposalJsonSchema>;
  try {
    parsed = proposalJsonSchema.parse(JSON.parse(jsonText));
  } catch {
    return null;
  }

  const notes: string[] = [];
  const existingNames = new Set(store.products.map((p) => (p.name || "").trim()).filter(Boolean));
  const usedNames = new Set<string>();
  const packagingFee = medianPackagingFee(store);
  const proposals: MenuProposal[] = [];
  const marketReady = !!market && market.validProducts >= 3 && market.stores >= 2;

  for (const raw of parsed.products ?? []) {
    const m = productSchema.safeParse(raw);
    if (!m.success) {
      notes.push("一条商品数据格式非法，已忽略");
      continue;
    }
    const name = m.data.name.trim();
    if (!name) {
      notes.push("一条商品名称为空，已忽略");
      continue;
    }
    if (existingNames.has(name)) {
      notes.push(`「${name}」与现有商品同名，已忽略`);
      continue;
    }
    if (usedNames.has(name)) {
      notes.push(`「${name}」在提案中重复，已忽略后出现项`);
      continue;
    }
    const price = roundMoney(m.data.price);
    if (price <= 0) {
      notes.push(`「${name}」售价必须大于 0，已忽略`);
      continue;
    }
    if (marketReady && market) {
      if (price > market.p75 * PRICE_DEVIATION_HIGH || price < market.p25 / PRICE_DEVIATION_LOW) {
        notes.push(`「${name}」售价偏离周边价格带过远，已忽略`);
        continue;
      }
    }

    const product: StoreProduct = {
      id: uid(),
      type: "single", // 占位：inferProductKind 在配方校验后统一判断
      name,
      price,
      packagingFee,
      recipe: m.data.recipe.map((r) => ({ materialId: r.materialId, quantity: r.quantity })),
      optionGroups: (m.data.optionGroups ?? []).map((g) => ({
        id: uid(),
        name: g.name.trim(),
        selectCount: g.selectCount,
        options: g.options.map((o) => ({
          id: uid(),
          name: o.name.trim(),
          recipe: o.recipe.map((r) => ({ materialId: r.materialId, quantity: r.quantity })),
        })),
      })),
    };

    const validation = validateProductRecipe(product, store.materials);
    if (!validation.valid) {
      notes.push(`「${name}」配方无效（${validation.errors.join("；")}），已忽略`);
      continue;
    }
    product.type = inferProductKind(product, store.materials);

    // 盈利门禁：按当前平台规则与活动计算单笔贡献
    const basket = { id: "tmp", name: "tmp", items: [{ productId: product.id, quantity: 1 }], orderShare: 0 };
    let contribution = -Infinity;
    try {
      const r = calculateBasket(basket, [product, ...store.products], store.materials, store.platformRules, store.activities);
      contribution = r.contribution;
    } catch {
      contribution = -Infinity;
    }
    if (!(contribution > 0)) {
      notes.push(`「${name}」按当前规则贡献利润不为正，已忽略`);
      continue;
    }
    const cost = calculateProductCost(product, store.materials).totalCost;

    usedNames.add(name);
    proposals.push({
      product,
      weight: Math.min(10, Math.max(1, Math.round(m.data.weight ?? 5) || 5)),
      reason: (m.data.reason ?? "").trim(),
      contribution: roundMoney(contribution),
      cost,
    });
  }

  // 建议总占比：低可信数据回落 20；否则钳 10~50；缺失/非法回落 20
  const lowConfidence = !market || market.confidence === "low";
  const rawShare = parsed.suggestedShare;
  let suggestedShare = 20;
  if (!lowConfidence && typeof rawShare === "number" && Number.isFinite(rawShare)) {
    suggestedShare = Math.min(50, Math.max(10, Math.round(rawShare)));
  }

  return { proposals, suggestedShare, notes };
}

function buildPrompt(store: MerchantStore, count: number, market: MarketBand | null): string {
  const loc = store.locations.find((l) => l.selected) ?? store.locations[0];
  const materials = store.materials
    .map((m) => `${m.id}｜${m.name || "未命名"}｜${m.kind === "packaging" ? "耗材" : "食材"}｜单位${m.unit}｜单价${m.unitCost}元｜损耗${Math.round((m.lossRate || 0) * 100)}%`)
    .join("\n");
  const hotProducts = (loc?.competitorList ?? [])
    .flatMap((c) => (c.hotProducts ?? []).map((h) => `${c.name || "竞店"}｜${h.name}｜实付¥${h.actualPrice}｜月售${h.monthlySales}`))
    .join("\n");
  const marketLine = market
    ? `周边价格带（销量加权）：低价位 ¥${market.p25} / 主力价 ¥${market.p50} / 高价位 ¥${market.p75}（可信度 ${market.confidence}）`
    : "周边价格数据不足";

  return `你是外卖菜单设计助手。根据周边竞店热销数据与本店现有食材，设计属于本店品类的新菜单商品。只输出 JSON。

必须遵守：
1. 只能使用「现有物料」列表中的 materialId，禁止编造不存在的物料、禁止建议采购新食材。
2. 固定配方至少含 1 项食材（kind=ingredient），数量为常规一份的用量；数量大于 0 且最多 3 位小数。
3. 售价参考周边主力价格带，允许略高但须在 reason 中给出理由；不要照抄竞店商品名称。
4. 商品必须属于本店品类「${store.profile.category || "未填"}」。
5. 恰好生成 ${count} 个商品；每个商品的配方要能做出正的贡献利润。
6. weight 为该商品相对订单人气权重，1~10，主力款更高。
7. 不输出 type 字段——单品/套餐由系统按食材种类数与选项组自动判断。
8. 需要任选配置时用 optionGroups（组内不可重复选择，不加价）：selectCount ≤ 选项数；每个选项自带多物料配方（同样只能用现有物料）；一般 0~2 组。
9. 命名风格与现有商品保持一致（如有——见「现有商品」清单的用词习惯），但不得重名；无现有商品时自行设计。

JSON 结构：
{
  "suggestedShare": 30,
  "products": [
    { "name": "商品名", "price": 19.9, "weight": 8,
      "recipe": [{ "materialId": "物料id", "quantity": 200 }],
      "optionGroups": [
        { "name": "小食任选", "selectCount": 2,
          "options": [
            { "name": "薯条", "recipe": [{ "materialId": "物料id", "quantity": 150 }] }
          ] }
      ],
      "reason": "定价与设计理由" }
  ]
}

店铺数据：
${marketLine}
竞店热销（实付价不含包装/配送）：
${hotProducts || "（未录入）"}
现有物料：
${materials || "（无）"}
现有商品（不得重名）：${store.products.map((p) => p.name).join("、") || "无"}
当前活动：${store.activities.list.length} 个（按当前规则校验贡献利润）
顾客包装费沿用：¥${medianPackagingFee(store)}`;
}

/** 生成菜单提案（不落盘）。模型失败抛错由 handler 兜底；解析失败返回空提案与说明。 */
export async function generateMenuProposal(
  store: MerchantStore,
  count: number,
  getWorkflowModel: GetWorkflowModel,
  market: MarketBand | null,
): Promise<ParsedMenuProposal> {
  const { generateText } = await import("ai");
  const { text } = await generateText({
    model: getWorkflowModel("pro"),
    prompt: buildPrompt(store, count, market),
  });
  const parsed = parseMenuProposalJson(text, store, market);
  if (!parsed) {
    return { proposals: [], suggestedShare: 20, notes: ["AI 返回无法解析，请重试"] };
  }
  return parsed;
}

// ── AI 名称优化（只改名称：商品 / 选项组 / 选项；按稳定 id 定位，不动价格配方引用） ──

/** 一条改名提案：id 为商品/选项组/选项的稳定 id */
export interface RenameTarget {
  id: string;
  oldName: string;
  newName: string;
}

export interface MenuRenameResult {
  renames: RenameTarget[];
  notes: string[]; // 被过滤项与原因
}

const renameOptionItemSchema = z.object({ id: z.string(), name: z.string() });
const renameGroupSchema = z.object({
  optionGroupId: z.string(),
  name: z.string().optional(),
  options: z.array(renameOptionItemSchema).optional(),
});
const renameProductSchema = z.object({
  productId: z.string(),
  name: z.string().optional(),
  optionGroups: z.array(renameGroupSchema).optional(),
});
const renameJsonSchema = z.object({
  products: z.array(renameProductSchema).optional(),
});

/**
 * 解析并过滤 AI 改名输出。返回 null = 非 JSON；否则返回合法提案与过滤说明。
 * 规则：id 必须存在；新名非空且与现名不同；商品级新名互不重复、也不得与其他未改名商品重名。
 */
export function parseMenuRenameJson(text: string, store: MerchantStore): MenuRenameResult | null {
  let jsonText = text.trim();
  const fence = jsonText.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) jsonText = fence[1].trim();
  else {
    const s = jsonText.indexOf("{");
    const e = jsonText.lastIndexOf("}");
    if (s === -1 || e <= s) return null;
    jsonText = jsonText.slice(s, e + 1);
  }

  let parsed: z.infer<typeof renameJsonSchema>;
  try {
    parsed = renameJsonSchema.parse(JSON.parse(jsonText));
  } catch {
    return null;
  }

  const notes: string[] = [];
  const renames: RenameTarget[] = [];
  const productMap = new Map(store.products.map((p) => [p.id, p]));
  // 商品级名称唯一性：以「未改名商品现名 + 已采纳的新名」为占用集合
  const takenProductNames = new Set(store.products.map((p) => (p.name || "").trim()).filter(Boolean));

  const push = (id: string, oldName: string, rawName: unknown, kind: string): boolean => {
    const newName = typeof rawName === "string" ? rawName.trim() : "";
    if (!newName) return false; // 空名静默忽略（AI 约定同名项可省略）
    if (newName === (oldName || "").trim()) return false; // 与现名相同 = 无操作
    renames.push({ id, oldName: (oldName || "").trim(), newName });
    return true;
  };

  for (const rp of parsed.products ?? []) {
    const product = productMap.get(rp.productId);
    if (!product) {
      notes.push(`一条商品改名提案的 id 无效（${rp.productId}），已忽略`);
      continue;
    }
    if (push(product.id, product.name, rp.name, "商品")) {
      const taken = renames[renames.length - 1].newName;
      if (takenProductNames.has(taken)) {
        // 与其他商品现名冲突（也可能撞上自己，但同名已被过滤）
        renames.pop();
        notes.push(`商品「${product.name || "未命名"}」的新名「${taken}」与其他商品重名，已忽略`);
      } else {
        takenProductNames.add(taken);
      }
    }

    const groupMap = new Map((product.optionGroups ?? []).map((g) => [g.id, g]));
    for (const rg of rp.optionGroups ?? []) {
      const group = groupMap.get(rg.optionGroupId);
      if (!group) {
        notes.push(`一条选项组改名提案的 id 无效，已忽略`);
        continue;
      }
      push(group.id, group.name, rg.name, "选项组");
      const optionMap = new Map(group.options.map((o) => [o.id, o]));
      for (const ro of rg.options ?? []) {
        const option = optionMap.get(ro.id);
        if (!option) {
          notes.push(`一条选项改名提案的 id 无效，已忽略`);
          continue;
        }
        push(option.id, option.name, ro.name, "选项");
      }
    }
  }

  return { renames, notes };
}

function buildRenamePrompt(store: MerchantStore): string {
  const loc = store.locations.find((l) => l.selected) ?? store.locations[0];
  const a = store.profile.audience;
  const matName = (id: string) => store.materials.find((m) => m.id === id)?.name ?? "";
  const hotNames = (loc?.competitorList ?? [])
    .flatMap((c) => (c.hotProducts ?? []).map((h) => h.name))
    .filter(Boolean)
    .slice(0, 15)
    .join("、");
  const menu = store.products
    .map((p) => {
      const parts = [
        `商品 id=${p.id}｜现名「${p.name || "未命名"}」｜售价${p.price}｜用料：${p.recipe.map((r) => matName(r.materialId)).join("、") || "无"}`,
        ...(p.optionGroups ?? []).map(
          (g) =>
            `  选项组 id=${g.id}｜现名「${g.name || "未命名"}」｜任选${g.selectCount}｜` +
            g.options.map((o) => `选项 id=${o.id}「${o.name || "未命名"}」（用料：${o.recipe.map((r) => matName(r.materialId)).join("、") || "无"}）`).join("；"),
        ),
      ];
      return parts.join("\n");
    })
    .join("\n");

  return `你是外卖菜单命名助手。为下列菜单的商品、选项组、选项各提出一个更好的名称。只输出 JSON。

必须遵守：
1. 保留真实核心食材/特征，顾客一眼看懂卖什么；不夸大不编造，禁用「招牌/第一/爆款/手工/进口/零添加」等无法证明的词。
2. 商品名 6~16 个中文字符；选项组/选项名 2~10 字，简短明确。
3. 只改名称，不得建议改价、配方或选项数量。
4. 每项只给 1 个推荐名称；不需要改的项直接省略。
5. 商品新名之间不得重复，也不得与未列出的现有商品重名。
6. 竞店热销名只用于理解当地表达习惯，禁止照抄。

JSON 结构：
{"products":[
  {"productId":"商品id","name":"新名",
   "optionGroups":[
     {"optionGroupId":"组id","name":"新名",
      "options":[{"id":"选项id","name":"新名"}]}
   ]}
]}

店铺数据：
品类「${store.profile.category || "未填"}」
客群构成：大学生 ${a?.students ?? 0}% / 上班族 ${a?.workers ?? 0}% / 居民 ${a?.residents ?? 0}% / 商圈客流 ${a?.shoppers ?? 0}% / 其他 ${a?.other ?? 0}%
竞店热销名参考：${hotNames || "（无）"}
菜单（含完整 id，id 必须原样引用）：
${menu}`;
}

/** 生成改名提案（不落盘）。模型失败抛错由 handler 兜底；requirement 为用户自定义命名要求（≤200 字）。 */
export async function generateMenuRename(
  store: MerchantStore,
  getWorkflowModel: GetWorkflowModel,
  requirement = "",
): Promise<MenuRenameResult> {
  const { generateText } = await import("ai");
  const { text } = await generateText({
    model: getWorkflowModel("flash"),
    prompt: `${buildRenamePrompt(store)}\n用户命名要求（优先满足，但不得违反上述规则）：\n${requirement.trim().slice(0, 200) || "（无）"}`,
  });
  const parsed = parseMenuRenameJson(text, store);
  if (!parsed) {
    return { renames: [], notes: ["AI 返回无法解析，请重试"] };
  }
  return parsed;
}
