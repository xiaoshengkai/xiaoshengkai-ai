import type { ModelMessage as AISDKModelMessage } from "ai";

/**
 * UIMessage → ModelMessage 转换（全量保留，不截断）
 * ============================================================================
 *
 * 关键：MiniMax 多轮 Function Call 官方要求把**完整的 assistant 消息**
 * （含 tool_calls + 思考）加回历史以保持思维链连续。故这里保留：
 *   - text / file
 *   - assistant 的 reasoning → `reasoning` part（provider 会发为 reasoning_content）
 *   - assistant 的 tool-call → `tool-call` part（provider 会发为 tool_calls）
 *   - tool-result → 紧随其后的 `role:'tool'` 消息
 *
 * 不截断：上下文治理交给「压缩」功能（/api/chat/compress）。
 * 自写而非用 AI SDK convertToModelMessages：后者会丢 file.data。
 */

type UIPart = {
  type: string;
  text?: string;
  mediaType?: string;
  data?: string;
  toolCallId?: string;
  toolName?: string;
  state?: string;
  input?: unknown;
  rawInput?: unknown;
  output?: unknown;
  errorText?: string;
  approval?: { id: string; approved?: boolean; reason?: string; signature?: string };
};

type UIMessageLike = { role: string; parts?: UIPart[] };

function wrapToolOutput(output: unknown): Record<string, unknown> {
  if (typeof output === "string") return { type: "text", value: output };
  return { type: "json", value: output };
}

export function toModelMessages(messages: UIMessageLike[]): AISDKModelMessage[] {
  const out: AISDKModelMessage[] = [];

  for (const [messageIndex, msg] of messages.entries()) {
    const parts = msg.parts || [];

    if (msg.role === "user") {
      const content: Array<Record<string, unknown>> = [];
      for (const p of parts) {
        if (p.type === "text") content.push({ type: "text", text: p.text ?? "" });
        else if (p.type === "file") content.push({ type: "file", mediaType: p.mediaType, data: p.data });
      }
      out.push({ role: "user", content } as unknown as AISDKModelMessage);
      continue;
    }

    if (msg.role === "assistant") {
      let content: Array<Record<string, unknown>> = [];
      let toolResults: Array<Record<string, unknown>> = [];
      const flushStep = () => {
        if (content.length > 0) out.push({ role: "assistant", content } as unknown as AISDKModelMessage);
        if (toolResults.length > 0) out.push({ role: "tool", content: toolResults } as unknown as AISDKModelMessage);
        content = [];
        toolResults = [];
      };
      const lastStepStart = parts.findLastIndex((part) => part.type === "step-start");
      for (const [partIndex, p] of parts.entries()) {
        if (p.type === "step-start") {
          flushStep();
          continue;
        }
        if (p.type === "reasoning") {
          if (p.text) content.push({ type: "reasoning", text: p.text });
        } else if (p.type === "text") {
          content.push({ type: "text", text: p.text ?? "" });
        } else if (p.type === "dynamic-tool" || p.type.startsWith("tool-")) {
          const toolName = p.type === "dynamic-tool" ? p.toolName : p.type.slice("tool-".length);
          if (p.state === "approval-requested") {
            content.push({ type: "text", text: `[${toolName} 操作尚未执行，正在等待用户通过审批卡确认。不得重复创建同一操作，也不得声称已执行。]` });
          } else if (p.state === "approval-responded" && p.approval) {
            // 仅末消息末步骤可交给 SDK 续执行；历史批准不是成功凭据，也不可自动重放。
            if (messageIndex !== messages.length - 1 || partIndex < lastStepStart) {
              content.push({ type: "text", text: p.approval.approved
                ? `[${toolName} 历史操作已获批准，但执行结果未知。不得声称成功或自动重试，需核实实际状态。]`
                : `[${toolName} 历史操作已被用户拒绝，未执行，不得换工具绕行。]` });
              continue;
            }
            content.push({ type: "tool-call", toolCallId: p.toolCallId, toolName, input: p.input });
            content.push({ type: "tool-approval-request", approvalId: p.approval.id, toolCallId: p.toolCallId,
              ...(p.approval.signature ? { signature: p.approval.signature } : {}) });
            toolResults.push({ type: "tool-approval-response", approvalId: p.approval.id,
              approved: p.approval.approved, ...(p.approval.reason ? { reason: p.approval.reason } : {}) });
          } else if (p.state === "output-denied") {
            content.push({ type: "tool-call", toolCallId: p.toolCallId, toolName, input: p.input });
            toolResults.push({ type: "tool-result", toolCallId: p.toolCallId, toolName,
              output: { type: "error-text", value: "用户拒绝执行此操作，不得换工具绕行。" } });
          } else if (p.state === "output-available") {
            content.push({ type: "tool-call", toolCallId: p.toolCallId, toolName, input: p.input });
            toolResults.push({ type: "tool-result", toolCallId: p.toolCallId, toolName, output: wrapToolOutput(p.output) });
          } else if (p.state === "output-error") {
            content.push({ type: "tool-call", toolCallId: p.toolCallId, toolName, input: p.input ?? p.rawInput });
            toolResults.push({ type: "tool-result", toolCallId: p.toolCallId, toolName, output: { type: "error-text", value: p.errorText || "tool error" } });
          }
          // input-streaming / input-available：跳过，避免产生无结果的悬空 tool-call
        }
      }
      flushStep();
      continue;
    }

    // system / 其它角色：仅文本
    const content = parts.filter((p) => p.type === "text").map((p) => ({ type: "text", text: p.text ?? "" }));
    out.push({ role: msg.role, content } as unknown as AISDKModelMessage);
  }

  return out;
}
