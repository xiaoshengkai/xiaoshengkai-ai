/**
 * AI Chat API Route
 * ============================================================================
 *
 * 接收前端 useChat hook 发来的消息,调用 DeepSeek/MiniMax 生成回复。
 * 集成统一的 mcp (时间/文件/知识库/多模态生成/skill)。
 *
 * 数据流:浏览器 → UIMessage[] → processAttachments() → ModelMessage[] → LLM
 *
 * 多模态路径：
 * - 图片：多模态 provider 走 AI SDK file part 直传；纯文本 provider 由 vision 逐图描述内联进消息占位符
 * - 视频：已不支持，管线静默丢弃成 [视频] 占位
 * ============================================================================
 */

import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { streamText, stepCountIs, type ModelMessage } from 'ai';

import { env } from '@/lib/utils/env';
import { retrieveRelevantChunks } from '@/lib/rag/retrieve';

import { getChatStrategy } from '@/lib/strategies/chat-strategy';
import { getProviderConfig } from '@/lib/settings/dispatcher';
import { getMCPClient, resetMCPClient, getAmapMCPClient, resetAmapMCPClient } from '@/lib/mcp-client';
import { processAttachments } from '@/lib/multimodal/pipeline';
import { filterToolsByMode, filterWebTools, markApprovalTools, buildToolsSection, CONSTRAINT_RULE, MODE_INFO, type ChatMode } from '@/lib/modes';
import { parseSkillFrontmatter } from '@app/shared/skill-frontmatter.js';
import { toModelMessages } from './to-model-messages';
import { pendingApprovalCount } from '@/lib/chat-approval';
import type { UIMessage } from 'ai';
import { prepareChatContext, conversationHistoryTool } from './context-manager';
import { estimateTokens, estimateMessageTokens, type HistoryMessage } from '@/lib/chat/context';
import { validateHistory } from '@/lib/chat/validate-history';
import type { Message } from '@/lib/utils/types';
import { writeConversation, readConversation, restoreTrimmedOutputs } from '../conversations/_lib/store';

// ─── Skill 列表（启动时扫描，注入 system prompt）───────────────────────

function buildSkillList(): string {
  const skillsDir = path.resolve(process.cwd(), '../skills');
  if (!fs.existsSync(skillsDir)) return '';

  const entries = fs.readdirSync(skillsDir, { withFileTypes: true });
  const skills = entries
    .filter((e) => e.isDirectory())
    .map((e) => {
      const f = path.join(skillsDir, e.name, 'SKILL.md');
      if (!fs.existsSync(f)) return null;
      const meta = parseSkillFrontmatter(fs.readFileSync(f, 'utf-8'));
      if (!meta?.name || !meta?.description) return null;
      return { name: meta.name, description: meta.description };
    })
    .filter(Boolean);

  if (skills.length === 0) return '';

  return `<available_skills>\n${skills
    .map((s) => `  <skill>\n    <name>${s!.name}</name>\n    <description>${s!.description}</description>\n  </skill>`)
    .join('\n')}\n</available_skills>`;
}

const SKILL_LIST = buildSkillList();
console.log('[SKILL_LIST]', SKILL_LIST || '(空)');

// ─── MCP 客户端(模块级复用) ──────────────────────────────────────────

// 由 lib/mcp-client.ts 提供，MCP 子进程内 shared/llm 每次调用 fresh-read 配置

// ─── POST /api/chat ───────────────────────────────────────────────────

export async function POST(req: Request) {
  try {
    const { messages, conversationId, mode = "chat", webSearch = false, allowAllOperations = false } = await req.json();
    const currentMode: ChatMode = mode === "build" || mode === "plan" ? mode : "chat";

    const validationError = validateHistory(messages, conversationId);
    if (validationError) {
      return new Response(JSON.stringify({ error: validationError }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (messages.at(-1)?.role === 'user' && pendingApprovalCount(messages.slice(0, -1) as UIMessage[])) {
      return Response.json({ error: '上一轮操作尚待确认，请先在审批卡中选择允许或拒绝。' }, { status: 409 });
    }

    const strategy = getChatStrategy();
    // 审批续跑的最后一条是 assistant，仍使用最近一次用户需求路由模型。
    const lastUser = messages.findLast((message: { role: string }) => message.role === 'user');
    const userText = lastUser?.parts?.find((part: { type: string }) => part.type === 'text')?.text || '';
    // 简短跟进不能脱离正在进行的任务单独分类为闲聊。
    const priorUsers = messages.filter((message: { role: string }) => message.role === 'user').slice(-3);
    const routingText = userText.length < 20 && priorUsers.length > 1
      ? priorUsers.map((message: { parts?: Array<{ type: string; text?: string }> }) =>
        message.parts?.filter((part) => part.type === 'text').map((part) => part.text).join('\n')).join('\n')
      : userText;
    const { model: actualModel, classifyUsage } = await strategy.resolveModel(routingText);
    const provider = strategy.getProviderName();

    // chat 模式纯对话：不注入知识库（0 副作用），plan/build 才做 RAG 检索
    const retrieved = currentMode === "chat" ? [] : await retrieveRelevantChunks(userText, 5);
    const knowledgeContext = retrieved.length > 0
      ? '以下是从你的笔记中检索到的相关内容，如果与用户问题相关可以参考。\n' +
        retrieved.map((c, i) => `[${i + 1}] ${c.content}`).join('\n\n')
      : '';

    // 本地工具按模式过滤（plan 只读白名单 / chat 剥离写与笔记），高德地图只读、始终可用
    const localTools = filterToolsByMode(await loadLocalMcpTools(), currentMode);
    const amapTools = await loadAmapMcpTools();
    const tools = { ...filterWebTools(
      markApprovalTools({ ...localTools, ...amapTools }, currentMode, allowAllOperations === true,
        (messages.at(-1)?.parts || []).filter((part: { state?: string }) => part.state === 'approval-responded')
          .map((part: { toolCallId: string }) => part.toolCallId)),
      webSearch,
    ), searchConversationHistory: conversationHistoryTool(conversationId, messages) };

    // 切换模式后，不允许 SDK 续执行上一模式留下的待审批调用。
    const pendingCalls = (messages.at(-1)?.parts || [])
      .filter((part: { state?: string }) => part.state === 'approval-responded') as Array<{
        type: string; toolName?: string;
      }>;
    if (pendingCalls.some((part) => {
      const name = part.type === 'dynamic-tool' ? part.toolName : part.type.slice(5);
      return currentMode !== 'build' || !Object.hasOwn(tools, name as string);
    })) {
      return Response.json({ error: '待审批操作需要保持 build 模式且对应工具可用，请切回 build 后继续。' }, { status: 400 });
    }

    const systemPrompt = buildSystemPrompt({
      mode: currentMode,
      hasTools: Object.keys(tools).length > 0,
      webSearch,
      allowAllOperations: currentMode === 'build' && allowAllOperations === true,
    });

    const chatConfig = getProviderConfig('chat');
    const model = strategy.createModel(actualModel, chatConfig);
    const dynamicContext = buildDynamicContext(knowledgeContext);
    // MCP schema 已由 SDK 包装，序列化 schema 与描述计入固定开销；额外余量覆盖协议包装。
    const fixedTokens = estimateTokens(systemPrompt) + estimateTokens(dynamicContext) + estimateTokens(tools) + 2048;
    const context = await prepareChatContext({ id: conversationId, incoming: messages as HistoryMessage[],
      mode: currentMode, webSearch: webSearch === true, model, actualModel, config: chatConfig,
      fixedTokens, signal: req.signal });
    const { messages: processedMessages } = await processAttachments({ provider, model: actualModel,
      messages: context.messages as unknown as Message[] });
    const modelMessages = toModelMessages(processedMessages);
    prependToLastUserMessage(modelMessages, dynamicContext);
    if (estimateMessageTokens(modelMessages) + fixedTokens > context.window * 0.85) {
      return Response.json({ error: '附件处理后的上下文超过安全预算，请缩小本轮附件；完整历史已保留。' }, { status: 413 });
    }

    console.log(`[router] provider=${provider}, model=${actualModel}`);

    // === AI SDK streamText ===
    const result = streamText({
      tools: tools as unknown as Parameters<typeof streamText>[0]['tools'],
      model,
      system: systemPrompt,
      messages: modelMessages,
      maxRetries: 5,
      stopWhen: stepCountIs(100),
      abortSignal: req.signal,
      maxOutputTokens: Math.min(16_384, Math.floor(context.window * 0.1)),
      prepareStep: ({ messages: stepMessages }) => {
        // 工具循环也有预算门禁，禁止一轮内连续结果把下一次请求撑爆。
        if (estimateMessageTokens(stepMessages) + fixedTokens > context.window * 0.85) {
          throw new Error('本轮工具结果已接近上下文上限，请继续下一轮以整理历史；原记录已保留。');
        }
        return {};
      },
    });

    return result.toUIMessageStreamResponse({
      generateMessageId: randomUUID,
      originalMessages: messages,
      onFinish: ({ messages: finishedMessages }) => {
        if (!conversationId) return;
        const stored = readConversation(conversationId);
        if (!stored) return; // 对话在生成期间被用户删除，不重新创建。
        const restored = restoreTrimmedOutputs(finishedMessages, stored.messages);
        writeConversation(conversationId, stored.title, restored, actualModel, currentMode, webSearch === true);
      },
      messageMetadata: ({ part }) => {
        if (part.type === 'finish') {
          return {
            usage: part.totalUsage,
            provider,
            model: actualModel,
            classifyUsage,
            context: { compacted: context.changed, through: context.context?.through ?? 0,
              window: context.window, estimatedTokens: estimateMessageTokens(modelMessages), usage: context.usage },
            retrievedChunks: retrieved.map((c) => ({
              content: c.content.slice(0, 100),
              source: `[${c.index}]`,
            })),
          };
        }
      },
    });
  } catch (error) {
    const err = error as { responseBody?: string; message?: string; stack?: string };
    const msg = err.responseBody || err.message || '服务器内部错误';
    console.error('POST /api/chat 错误:', err.stack || msg);
    return new Response(JSON.stringify({ error: msg }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
}

// ─── 辅助函数 ──────────────────────────────────────────────────────

/**
 * 构建 system prompt（静态：不含时间/RAG，二者由 buildDynamicContext 注入最后一条 user 消息，
 * 以保持 system 前缀稳定，命中 DeepSeek 上下文缓存）
 */
function buildSystemPrompt({
  mode,
  hasTools,
  webSearch,
  allowAllOperations = false,
}: {
  mode: ChatMode;
  hasTools: boolean;
  webSearch: boolean;
  allowAllOperations?: boolean;
}): string {
  const { label: modeLabel, instruction: modeInstruction } = MODE_INFO[mode];
  const toolsSection = buildToolsSection(mode, hasTools, webSearch);
  // chat 纯对话：不注入技能清单；plan/build 保留技能规则
  const skillBlock = mode === "chat"
    ? ""
    : `\n技能规则: 涉及专业领域先检查 <available_skills>，有匹配则加载；${mode === "plan" ? "plan 模式仅据技能做调研与规划，不执行。\n" + SKILL_LIST : "按技能要求执行，写/生成操作逐项经用户确认。\n" + SKILL_LIST}`;
  return `你是小盛开AI，一个实用的编程助手，擅长代码编写、知识管理、图表生成和多媒体创作。用中文思考，所有思考过程必须用中文描述，不要使用英文。用通俗语言回答。参考知识库时自然融入答案，不标注来源。

当前模式: ${modeLabel}
${modeInstruction}
${allowAllOperations ? '用户已明确允许当前对话后续所有操作：按已确认目标连续执行工具，无需逐次询问；仍须尊重用户指定的范围和交付物。此授权覆盖下方逐项确认要求。' : ''}

${CONSTRAINT_RULE}

工具规则: 每轮评估信息是否足够，够则立即回答；工具失败可重试1次，仍失败则告知用户。
${skillBlock}
${toolsSection}`;
}

/**
 * 动态上下文：当前日期（日期+星期，无时分，模型据此推算周末/节假日/当季）+ RAG 检索结果。
 * 随请求变化的内容放最后一条 user 消息，避免破坏 system 前缀缓存。
 */
function buildDynamicContext(knowledgeContext: string): string {
  const now = new Date().toLocaleString("zh-CN", {
    weekday: "long", year: "numeric", month: "2-digit", day: "2-digit",
  });
  const knowledgeBlock = knowledgeContext ? `\n\n${knowledgeContext}` : "";
  return `当前日期: ${now}${knowledgeBlock}`;
}

/** 将动态上下文插入最后一条 user 消息内容开头 */
function prependToLastUserMessage(messages: ModelMessage[], text: string): void {
  const last = messages[messages.length - 1];
  if (!last || last.role !== "user") return;
  if (Array.isArray(last.content)) {
    last.content.unshift({ type: "text", text });
  } else if (typeof last.content === "string") {
    last.content = `${text}\n\n${last.content}`;
  }
}

async function loadLocalMcpTools(): Promise<Record<string, unknown>> {
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const client = await getMCPClient();
      const t = await client.tools();
      console.log(`[mcp] loaded (${Object.keys(t).length} tools)`);
      return t;
    } catch (err) {
      console.error(`[mcp] FAILED (attempt ${attempt}) - ${(err as Error).message}`);
      resetMCPClient(); // 清掉死客户端，下次循环重新 spawn
    }
  }
  return {};
}

// 高德地图工具：失败只记日志返回空对象，不拖垮本地工具
async function loadAmapMcpTools(): Promise<Record<string, unknown>> {
  try {
    const client = await getAmapMCPClient();
    const t = await client.tools();
    console.log(`[amap-mcp] loaded (${Object.keys(t).length} tools)`);
    return t;
  } catch (err) {
    console.error(`[amap-mcp] FAILED - ${(err as Error).message}`);
    resetAmapMCPClient();
    return {};
  }
}
