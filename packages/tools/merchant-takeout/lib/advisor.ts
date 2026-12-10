/**
 * 外卖开店模拟器 — 开店 AI 助手（纯函数层）
 * 输入校验 + 店铺上下文构建（确定性数据）+ 系统提示词 + 模型调用。
 * 经营数据由服务端 readStore 提供，每轮重建（结论始终对应当前方案）；
 * 只给建议不执行修改；历史只取最近 ADVISOR_MAX_TURNS 条。
 */
import type { MerchantStore } from "./types";
import type { AdvisorMessage } from "./advisor-store";
import { LEVELS, getLevelReadiness, getEffectiveCompletedLevels } from "./game";
import { buildReportContext } from "./report";
import { analyzeMarket, basketPriceAcceptance } from "./market-menu";
import { hasCompleteMenu } from "./materials";
import { formatMoney } from "./numbers";
import { calculateProfitDistribution } from "./profit-distribution";
import { currentDeliveryDemand, demandCoverage } from "./delivery-demand";
import type { GetWorkflowModel } from "./model";

/** 单条用户消息最大长度 */
export const ADVISOR_MAX_MESSAGE_LEN = 1000;
/** 每轮提供给模型的历史消息条数 */
export const ADVISOR_MAX_TURNS = 20;

export type AdvisorValidation =
  | { ok: true; message: string }
  | { ok: false; error: string };export function validateAdvisorRequest(body: unknown): AdvisorValidation {
  const b = (body ?? {}) as Record<string, unknown>;
  const message = typeof b.message === "string" ? b.message.trim() : "";
  if (!message) return { ok: false, error: "消息不能为空" };
  if (message.length > ADVISOR_MAX_MESSAGE_LEN) {
    return { ok: false, error: `单条消息不能超过 ${ADVISOR_MAX_MESSAGE_LEN} 字` };
  }
  return { ok: true, message };
}

const money = formatMoney;

/**
 * 构建助手上下文：全部来自服务端确定性数据（readStore 后的实时方案）。
 * 年度测算在销量/配方不全时降级为提示，绝不抛错。
 */
export function buildAdvisorContext(store: MerchantStore): string {
  const lines: string[] = [];
  const loc = store.locations.find((l) => l.selected) ?? store.locations[0];

  // 关卡进度与缺失项
  const done = getEffectiveCompletedLevels(store);
  lines.push(
    `【关卡进度】有效通关 ${done.length}/6：${done.map((id) => `第${id}关`).join("、") || "无"}。`,
  );
  for (const level of LEVELS) {
    if (done.includes(level.id)) continue;
    const readiness = getLevelReadiness(store, level.id);
    if (readiness.missing.length > 0) {
      lines.push(`第${level.id}关「${level.name}」缺：${readiness.missing.join("、")}。`);
    }
  }

  // 店铺画像与资金/成本/年度测算（report 确定性上下文，数据不全时降级）
  try {
    lines.push(buildReportContext(store));
  } catch {
    lines.push("【年度测算】暂不可算（销量未配置或菜单配方不完整），涉及利润/回本的问题先建议补数据。");
  }

  // 价格带与价格接受度
  const market = analyzeMarket(loc);
  if (market) {
    lines.push(
      `【周边价格带（销量加权）】低价位 ¥${market.p25.toFixed(1)} / 主力 ¥${market.p50.toFixed(1)} / 高价 ¥${market.p75.toFixed(1)}，有效商品 ${market.validProducts} 个、竞店 ${market.stores} 家、可信度 ${market.confidence}。`,
    );
  } else {
    lines.push("【周边价格带】未录入竞店热销商品，价格接受度分析不可用。");
  }
  const priceAcc = basketPriceAcceptance(store);
  if (priceAcc.reason) lines.push(`【本店价格接受度】${priceAcc.reason}。`);

  // 竞店热销
  const hot = (loc?.competitorList ?? [])
    .flatMap((c) => (c.hotProducts ?? []).map((h) => `${c.name || "竞店"}｜${h.name}｜实付¥${h.actualPrice}｜月售${h.monthlySales}`))
    .slice(0, 12);
  lines.push(`【竞店热销】${hot.length > 0 ? hot.join("；") : "未录入"}。`);

  // 菜单摘要
  const menuOk = hasCompleteMenu(store);
  const menu = store.products
    .slice(0, 12)
    .map((p) => {
      const groups = (p.optionGroups ?? []).map((g) => `${g.name || "选项组"}任选${g.selectCount}（${g.options.map((o) => o.name).join("/") || "无"}）`);
      return `${p.name || "未命名"} ¥${p.price}${groups.length > 0 ? `｜${groups.join("；")}` : ""}`;
    })
    .join("；");
  lines.push(`【菜单（配方${menuOk ? "完整" : "不完整"}）】${menu || "尚未配置商品"}。`);

  // 平台与活动
  lines.push(
    `【平台与活动】规则${store.platformRules.confirmed ? "已确认" : "未确认"}；活动 ${store.activities.list.length} 个。`,
  );

  // 配送客群与利润分布（有分析时提供）
  const demand = currentDeliveryDemand(store);
  if (demand && demand.destinations.length > 0) {
    const coverage = demandCoverage(demand.destinations, demand.subjects);
    const sampleNote = demand.poiSearch && !demand.poiSearch.complete
      ? `（POI 搜索非全量，基于 ${demand.destinations.length} 个已返回样本）`
      : "";
    lines.push(
      `【配送客群分析】${demand.subjects.length} 个主体，${demand.destinations.filter((d) => d.enabled).length} 个 POI，路线覆盖 ${Math.round(coverage.routeCoverage * 100)}%，主体规模填写率 ${Math.round(coverage.scaleCoverage * 100)}%${sampleNote}。这是资料完整度，不是统计置信度；${coverage.warnings.join("；") || "已填写不代表需求已验证"}。`,
    );
    const dist = calculateProfitDistribution(store);
    if (dist) {
      lines.push(
        `【利润分布（P10/P50/P90/平均）】配送费 ${formatMoney(dist.deliveryFee.p10)}/${formatMoney(dist.deliveryFee.p50)}/${formatMoney(dist.deliveryFee.p90)}/${formatMoney(dist.deliveryFee.weightedAvg)}；贡献利润 ${formatMoney(dist.contribution.p10)}/${formatMoney(dist.contribution.p50)}/${formatMoney(dist.contribution.p90)}/${formatMoney(dist.contribution.weightedAvg)}；最终净利润 ${formatMoney(dist.finalNet.p10)}/${formatMoney(dist.finalNet.p50)}/${formatMoney(dist.finalNet.p90)}/${formatMoney(dist.finalNet.weightedAvg)}。首年情景：保守 ${formatMoney(dist.annualScenarios.conservative)} / 基准 ${formatMoney(dist.annualScenarios.baseline)} / 乐观 ${formatMoney(dist.annualScenarios.optimistic)}。`,
      );
    }
  }

  return lines.join("\n");
}

const ADVISOR_SYSTEM_PROMPT = `你是一名资深外卖开店经营顾问，基于给定的确定性测算数据回答店主问题。

必须遵守：
1. 只使用给定数据，不得重新计算或编造任何数字；引用时直接给具体数值。
2. 清楚区分「单笔贡献利润（未扣人工固定成本）」和「最终净利润（已扣人工/固定/税费）」。
3. 对「本地参考/联网参考/AI 预测」来源的数据，结论用「如果该假设成立」等条件表述；用户实填才视为事实。
4. 只给建议，不能执行修改；建议要指明去哪一关哪个模块调整（如"第4关 菜单炼金"）。
5. 数据不足时优先建议补充资料，不强行下经营结论；不声称开店成功率。
6. 回答简洁：先结论，再依据（数字），再行动建议；默认 ≤8 句，可按问题复杂度适当展开。
7. 输出使用 Markdown：关键数字与结论用**加粗**（标记必须成对闭合，只加粗短语不跨大段），多条建议用有序/无序列表；不要把整段内容包进代码块。`;

const CHECKUP_PROMPT = `请基于给定数据输出「当前最优先的 3 件事」体检报告。

格式（严格遵守，使用 Markdown）：
1. **<一句话结论>**
   - 依据：<引用具体数字>
   - 去哪里改：第N关 · 模块名
2. …
3. …

规则：固定最多 3 条，按资金安全 → 单位经济 → 数据完整度排序；数据不足时优先建议补数据。不要输出其他内容。`;

/**
 * 流式生成顾问回复：yield 最终回答正文增量（reasoning_content 不产出、不展示、不持久化）。
 * 完整正文由调用方累积，流正常结束后原子落盘；模型失败/中断抛错，不写半条。
 */
export async function* streamAdvisorText(
  store: MerchantStore,
  getWorkflowModel: GetWorkflowModel,
  extraPrompt: string,
  tier: "pro" | "flash" = "pro",
  abortSignal?: AbortSignal,
): AsyncGenerator<string, string, void> {
  const { streamText } = await import("ai");
  const result = streamText({
    model: getWorkflowModel(tier),
    system: ADVISOR_SYSTEM_PROMPT,
    prompt: `以下是必须基于其分析的店铺确定性数据：\n\n${buildAdvisorContext(store)}\n\n${extraPrompt}`,
    abortSignal,
  });
  let full = "";
  for await (const delta of result.textStream) {
    full += delta;
    yield delta;
  }
  const reply = full.trim();
  if (!reply) throw new Error("AI 返回内容为空");
  return reply;
}

/**
 * 规范化顾问输出的 Markdown（确定性，不调模型）：
 * 1. 体检编号行未加粗的自动包 **；「依据：/去哪里改：」转子列表粗体标签（含已为子列表行的）。
 * 2. ** 逐行成对校验：行内奇数时删除最后一个孤立标记；跨大段加粗（>60 字）拆掉不合理的配对。
 * 流式过程中可能短暂出现未闭合标记；完成后用规范化结果落盘并替换前端。
 */
export function normalizeAdvisorMarkdown(text: string): string {
  const lines = text.trim().split("\n").map((line) => {
    let trimmed = line.trim();

    // 「依据：/去哪里改：」→ 子列表粗体标签（处理顶层和已为子列表两种情况）
    const label = trimmed.match(/^(?:-\s+)?(\u4f9d\u636e|\u53bb\u54ea\u91cc\u6539)[\uff1a:]\s*(.+)$/);
    if (label && !trimmed.includes("**" + label[1])) {
      return `- **${label[1]}\uff1a** ${label[2].trim()}`;
    }

    // 编号结论行未加粗的自动加粗（已加粗的跳过）
    const numbered = trimmed.match(/^(\d{1,2})[.\u3001]\s*(.+)$/);
    if (numbered && !numbered[2].startsWith("**") && !numbered[2].endsWith("**")) {
      return `${numbered[1]}. **${numbered[2]}**`;
    }

    return line;
  });
  let out = lines.join("\n");

  // 逐行修复 ** 配对问题
  out = out
    .split("\n")
    .map((line) => {
      const stars = (line.match(/\*\*/g) || []).length;
      if (stars === 0) return line;

      // 行内奇数：删最后一个孤立 **
      if (stars % 2 === 1) {
        const idx = line.lastIndexOf("**");
        line = line.slice(0, idx) + line.slice(idx + 2);
      }

      // 跨大段加粗（单对 > 60 字）拆掉：**很长的文字...** → 直接去掉标记
      // ponytail: 60 字足够覆盖正常金额/百分比加粗，跨大段是模型误配
      line = line.replace(/\*\*([^*]{61,})\*\*/g, (_m, content: string) => content);
      return line;
    })
    .join("\n");

  // 全文兜底：仍有奇数时删最后一个（跨行情况）
  const finalCount = (out.match(/\*\*/g) || []).length;
  if (finalCount % 2 === 1) {
    const idx = out.lastIndexOf("**");
    out = out.slice(0, idx) + out.slice(idx + 2);
  }
  return out;
}

/** 首次体检：流式（flash 档=M4 medium 减少首字等待；失败抛错由 handler 兜底，不落盘） */
export function streamAdvisorCheckup(
  store: MerchantStore,
  getWorkflowModel: GetWorkflowModel,
  abortSignal?: AbortSignal,
): AsyncGenerator<string, string, void> {
  return streamAdvisorText(store, getWorkflowModel, CHECKUP_PROMPT, "flash", abortSignal);
}

/** 普通对话：流式（pro 档=M4 max）；历史取最近 ADVISOR_MAX_TURNS 条 */
export function streamAdvisorReply(
  store: MerchantStore,
  messages: Pick<AdvisorMessage, "role" | "content">[],
  getWorkflowModel: GetWorkflowModel,
  abortSignal?: AbortSignal,
): AsyncGenerator<string, string, void> {
  const history = messages
    .slice(-ADVISOR_MAX_TURNS)
    .map((m) => `${m.role === "user" ? "店主" : "顾问"}：${m.content}`)
    .join("\n");
  return streamAdvisorText(
    store,
    getWorkflowModel,
    `以下是你们的对话历史：\n${history}\n\n请以开店顾问身份回复最后一句店主的话。`,
    "pro",
    abortSignal,
  );
}
