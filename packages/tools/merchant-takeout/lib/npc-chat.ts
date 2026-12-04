/**
 * 外卖开店模拟器 — 街区路人 AI 聊天（纯函数层）
 * 输入校验（防提示词注入）+ 系统提示词构建 + 模型调用。
 * 经营数据由服务端 readStore 提供；客户端只传客群身份、当前对话与临时 POI 摘要。
 * 身份标签服务端派生；回复是自由文本市场反馈，不落盘、不修改店铺数据。
 */
import type { AudienceBucket, MerchantStore } from "./types";
import { NPC_LABELS, NPC_MAX_MESSAGE_LEN, NPC_MAX_TURNS, NPC_MAX_NEARBY } from "./neighborhood";
import type { GetWorkflowModel } from "./model";

export { NPC_MAX_MESSAGE_LEN, NPC_MAX_TURNS, NPC_MAX_NEARBY };

const VALID_AUDIENCES: AudienceBucket[] = ["students", "workers", "residents", "shoppers", "other"];

export interface NpcChatMessage {
  role: "user" | "assistant";
  content: string;
}

export interface NpcNearbySummary {
  name: string;
  category: string;
  distanceM: number;
}

export interface NpcChatContext {
  npc: { audience: AudienceBucket; label: string };
  messages: NpcChatMessage[];
  nearby: NpcNearbySummary[];
}

export type NpcChatValidation =
  | { ok: true; value: NpcChatContext }
  | { ok: false; status: 400; error: string };

function sanitizeNearbyItem(raw: unknown): NpcNearbySummary | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const name = typeof r.name === "string" ? r.name.trim().slice(0, 30) : "";
  if (!name) return null;
  const category = typeof r.category === "string" ? r.category.trim().slice(0, 20) : "";
  const d = Number(r.distanceM);
  const distanceM = Number.isFinite(d) && d >= 0 ? Math.min(5000, Math.round(d)) : 0;
  return { name, category, distanceM };
}

/**
 * 校验并规范化聊天请求：
 * - 身份只允许预定义客群桶，标签由服务端派生（客户端 label 不进提示词）
 * - 消息逐条校验（role/content 长度），只保留最近 NPC_MAX_TURNS 条，末条必须是用户消息
 * - nearby 逐条清洗，最多 NPC_MAX_NEARBY 条
 */
export function validateNpcChatRequest(body: unknown): NpcChatValidation {
  const b = (body ?? {}) as Record<string, unknown>;
  const npcRaw = (b.npc ?? {}) as Record<string, unknown>;
  const audience = npcRaw.audience as AudienceBucket;
  if (!VALID_AUDIENCES.includes(audience)) return { ok: false, status: 400, error: "路人身份无效" };

  const messagesRaw = Array.isArray(b.messages) ? b.messages : [];
  const messages: NpcChatMessage[] = [];
  for (const m of messagesRaw) {
    const msg = (m ?? {}) as Record<string, unknown>;
    if (msg.role !== "user" && msg.role !== "assistant") {
      return { ok: false, status: 400, error: "对话消息格式无效" };
    }
    const content = typeof msg.content === "string" ? msg.content.trim() : "";
    if (!content) return { ok: false, status: 400, error: "消息不能为空" };
    if (content.length > NPC_MAX_MESSAGE_LEN) {
      return { ok: false, status: 400, error: `单条消息不能超过 ${NPC_MAX_MESSAGE_LEN} 字` };
    }
    messages.push({ role: msg.role, content });
  }
  if (messages.length === 0 || messages[messages.length - 1].role !== "user") {
    return { ok: false, status: 400, error: "需要至少一条用户消息" };
  }

  const nearbyRaw = Array.isArray(b.nearby) ? b.nearby : [];
  const nearby = nearbyRaw
    .map(sanitizeNearbyItem)
    .filter((n): n is NpcNearbySummary => n !== null)
    .slice(0, NPC_MAX_NEARBY);

  return {
    ok: true,
    value: { npc: { audience, label: NPC_LABELS[audience] }, messages: messages.slice(-NPC_MAX_TURNS), nearby },
  };
}

const NPC_SYSTEM_PROMPT = `你扮演一位恰好路过这家外卖店附近的普通路人（身份由标签决定），正在和店主闲聊几句。

必须遵守：
1. 用第一人称口语回答，每次 2~4 句，简短自然，不用列表。
2. 只表达你个人的口味偏好、价格接受度、分量/等待时间/配送距离感受、平时点外卖的场景习惯。
3. 不得声称知道附近任何真实店铺的销量、价格、活动、评分或其他经营数据——你只是路人，这些信息你没有。
4. 不得冒充真实店铺员工或任何真实人物；不要报出真实姓名、电话等个人信息。
5. 不要推销，也不要承诺会购买；你的反馈仅供店主参考。
6. 被问到与吃饭/点外卖无关的话题时，一两句带过，自然拉回来。`;

/** 拼用户提示词：时间/身份/店铺概况/价目/附近真实 POI/最近对话 */
export function buildNpcChatPrompt(input: {
  store: MerchantStore;
  ctx: NpcChatContext;
  hour: number;
}): { system: string; prompt: string } {
  const { store, ctx, hour } = input;
  const loc = store.locations.find((l) => l.selected);
  const products =
    store.products
      .slice(0, 6)
      .map((p) => `${p.name} ¥${p.price}`)
      .join("、") || "尚未上架商品";
  const hoursLabel = store.profile.businessHours?.length ? store.profile.businessHours.join("/") : "全天";
  const nearby = ctx.nearby.map((n) => `${n.name}（${n.category || "餐饮"}·${n.distanceM}米）`).join("；") || "无";
  const dialog = ctx.messages.map((m) => `${m.role === "user" ? "店主" : "路人"}：${m.content}`).join("\n");

  const prompt = [
    `当前时间：约 ${hour} 点（营业时段配置：${hoursLabel}）。`,
    `你的身份：${ctx.npc.label}。`,
    `你路过的店：${store.profile.name || "一家外卖店"}（${store.profile.category || "品类未定"}，${store.profile.city || "城市未知"}）。`,
    `店内价目（部分）：${products}。`,
    `配送半径：${loc?.deliveryRadius ? `${loc.deliveryRadius} 公里` : "未设置"}。`,
    `街道附近的高德真实店铺（只知道名字与距离）：${nearby}。`,
    `以下是你们已有的对话：\n${dialog}\n\n请以路人口吻回复最后一句。`,
  ].join("\n");

  return { system: NPC_SYSTEM_PROMPT, prompt };
}

/** 调用 flash 模型生成路人口吻回复（失败抛错，由 handler 统一降级） */
export async function generateNpcReply(
  store: MerchantStore,
  ctx: NpcChatContext,
  getWorkflowModel: GetWorkflowModel,
  hour: number = new Date().getHours(),
): Promise<string> {
  const { system, prompt } = buildNpcChatPrompt({ store, ctx, hour });
  const { generateText } = await import("ai");
  const { text } = await generateText({
    model: getWorkflowModel("flash"),
    system,
    prompt,
  });
  const reply = (text || "").trim();
  if (!reply) throw new Error("AI 返回内容为空");
  return reply;
}
