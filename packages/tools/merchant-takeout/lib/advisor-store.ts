/**
 * 外卖开店模拟器 — 开店 AI 助手对话持久化
 * 一店一个持续会话：data/merchant-takeout/advisor/<storeId>.json，临时文件 + rename 原子覆盖。
 * 只保存消息（不复制店铺数据，避免结论绑定旧数据）；最多保留最近 100 条；
 * AI 成功后整轮一次写入（用户+助手），失败不写半条。快速复制店铺按新店 id 天然隔离。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, unlinkSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { advisorConversationSchema } from "./schema";
import { InvalidPersistedDataError, persistedDataIssues } from "./data-error";

export class InvalidAdvisorError extends InvalidPersistedDataError {
  constructor(error: unknown) { super("Advisor", persistedDataIssues(error)); }
}

export interface AdvisorMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: number;
}

export interface StoreAdvisorConversation {
  storeId: string;
  messages: AdvisorMessage[];
  createdAt: number;
  updatedAt: number;
}

/** 最多保留的消息条数（用户+助手合计） */
export const ADVISOR_MAX_MESSAGES = 100;

// ponytail: MERCHANT_TAKEOUT_ADVISOR_DIR 测试缝隙，默认指向仓库 data/merchant-takeout/advisor
const DIR = process.env.MERCHANT_TAKEOUT_ADVISOR_DIR || path.resolve(process.cwd(), "..", "..", "data", "merchant-takeout", "advisor");

// UUID 校验同时充当路径穿越防线：filePath 只拼 `${storeId}.json`，非 UUID 一律拒绝。
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isValidId(id: string): boolean {
  return UUID_RE.test(id);
}

function ensureDir() {
  if (!existsSync(DIR)) mkdirSync(DIR, { recursive: true });
}

function filePath(storeId: string) {
  return path.join(DIR, `${storeId}.json`);
}

function writeAdvisor(conv: StoreAdvisorConversation): StoreAdvisorConversation {
  if (!isValidId(conv.storeId)) throw new Error("非法的店铺 id");
  const record = advisorConversationSchema.parse(conv);
  ensureDir();
  const p = filePath(conv.storeId);
  const tmp = `${p}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, JSON.stringify(record, null, 2));
  renameSync(tmp, p);
  return record;
}

export function readAdvisor(storeId: string): StoreAdvisorConversation | null {
  if (!isValidId(storeId)) return null;
  const p = filePath(storeId);
  if (!existsSync(p)) return null;
  try {
    return advisorConversationSchema.parse(JSON.parse(readFileSync(p, "utf-8")));
  } catch (error) {
    throw new InvalidAdvisorError(error);
  }
}

/**
 * 追加一轮对话（user 可选——首次体检只有助手消息），截断到最近 100 条后原子落盘。
 */
export function appendAdvisorExchange(
  storeId: string,
  exchange: { user?: string; assistant: string },
): StoreAdvisorConversation {
  if (!isValidId(storeId)) throw new Error("非法的店铺 id");
  const existing = readAdvisor(storeId);
  const now = Date.now();
  const base: StoreAdvisorConversation = existing ?? { storeId, messages: [], createdAt: now, updatedAt: now };

  const additions: AdvisorMessage[] = [];
  if (exchange.user && exchange.user.trim()) {
    additions.push({ id: randomUUID(), role: "user", content: exchange.user.trim(), createdAt: now });
  }
  additions.push({ id: randomUUID(), role: "assistant", content: exchange.assistant, createdAt: now });

  const messages = [...base.messages, ...additions].slice(-ADVISOR_MAX_MESSAGES);
  return writeAdvisor({ ...base, messages, updatedAt: now });
}

export function deleteAdvisor(storeId: string): boolean {
  if (!isValidId(storeId)) return false;
  const p = filePath(storeId);
  if (!existsSync(p)) return false;
  unlinkSync(p);
  return true;
}
