/**
 * 开店 AI 助手 API
 * ============================================================================
 * GET    ?storeId=                     → 当前持续会话（无则 conversation: null）
 * POST   { storeId, action: "checkup" } → 空会话流式体检（非空幂等返回 done+现有会话）
 * POST   { storeId, message }           → 流式对话（正文增量 delta；流正常结束后整轮原子落盘）
 * DELETE ?storeId=                      → 清空会话（下次打开重新体检）
 *
 * POST 返回 text/event-stream，事件格式（每行 JSON，\n\n 分隔）：
 *   {"type":"delta","text":"增量正文"}
 *   {"type":"done","conversation":{...持久化后的完整会话}}
 *   {"type":"error","error":"..."}
 * 流中断/模型失败：发 error 事件、不写半条历史；缺店/消息非法仍返回 JSON 400/404。
 */
import { NextRequest, NextResponse } from "next/server";
import { readStore } from "../lib/store";
import { readAdvisor, appendAdvisorExchange, deleteAdvisor, type StoreAdvisorConversation } from "../lib/advisor-store";
import { validateAdvisorRequest, streamAdvisorCheckup, streamAdvisorReply, normalizeAdvisorMarkdown } from "../lib/advisor";
import type { GetWorkflowModel } from "../lib/model";

/** SSE 流：data 行承载 JSON 事件；错误时补发 error 事件再结束 */
function advisorStream(run: () => AsyncGenerator<string, string, void>, onDone: (full: string) => StoreAdvisorConversation): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: unknown) => {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
      };
      try {
        const gen = run();
        let full = "";
        while (true) {
          const next = await gen.next();
          if (next.done) {
            full = next.value;
            break;
          }
          full += next.value;
          send({ type: "delta", text: next.value });
        }
        send({ type: "done", conversation: onDone(full) });
      } catch (e) {
        console.error("[merchant-takeout] advisor 流式生成失败", e);
        send({ type: "error", error: "AI 助手暂时不可用，请稍后重试" });
      } finally {
        controller.close();
      }
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}

export function createAdvisorHandlers(getWorkflowModel: GetWorkflowModel) {
  return {
    GET: async (req: NextRequest) => {
      const storeId = req.nextUrl.searchParams.get("storeId") || "";
      const store = readStore(storeId);
      if (!store) return NextResponse.json({ ok: false, error: "店铺不存在" }, { status: 404 });
      return NextResponse.json({ ok: true, conversation: readAdvisor(storeId) });
    },

    POST: async (req: NextRequest) => {
      try {
        const body = await req.json().catch(() => ({}));
        const storeId = String(body?.storeId || "");
        const store = readStore(storeId);
        if (!store) return NextResponse.json({ ok: false, error: "店铺不存在" }, { status: 404 });

        // 首次体检：空会话才流式生成；非空幂等直接 done
        if (body?.action === "checkup") {
          const existing = readAdvisor(storeId);
          if (existing && existing.messages.length > 0) {
            const emptyGen = async function* (): AsyncGenerator<string, string, void> {
              return "";
            };
            return advisorStream(() => emptyGen(), () => existing);
          }
          return advisorStream(
            () => streamAdvisorCheckup(store, getWorkflowModel),
            (full) => appendAdvisorExchange(storeId, { assistant: normalizeAdvisorMarkdown(full) }),
          );
        }

        // 普通对话：校验 → 流式生成 → 完成后整轮落盘
        const v = validateAdvisorRequest(body);
        if (!v.ok) return NextResponse.json({ ok: false, error: v.error }, { status: 400 });

        const history = readAdvisor(storeId)?.messages ?? [];
        return advisorStream(
          () => streamAdvisorReply(
            store,
            [...history.map((m) => ({ role: m.role, content: m.content })), { role: "user" as const, content: v.message }],
            getWorkflowModel,
          ),
          (full) => appendAdvisorExchange(storeId, { user: v.message, assistant: normalizeAdvisorMarkdown(full) }),
        );
      } catch (e) {
        console.error("POST /api/tools/merchant-takeout/advisor error:", e);
        return NextResponse.json({ ok: false, error: "未知错误" }, { status: 500 });
      }
    },

    DELETE: async (req: NextRequest) => {
      const storeId = req.nextUrl.searchParams.get("storeId") || "";
      const store = readStore(storeId);
      if (!store) return NextResponse.json({ ok: false, error: "店铺不存在" }, { status: 404 });
      deleteAdvisor(storeId);
      return NextResponse.json({ ok: true });
    },
  };
}
