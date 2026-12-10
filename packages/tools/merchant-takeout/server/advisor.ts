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
import { createRequestLock } from "../lib/client-state";
import { z } from "zod";
import { parseJsonRequest, persistedDataErrorResponse, withPersistedDataErrors } from "./request";

const requestSchema = z.union([
  z.strictObject({ storeId: z.string().uuid(), action: z.literal("checkup") }),
  z.strictObject({ storeId: z.string().uuid(), message: z.string() }),
]);

// ponytail: process-local per-store lock; multi-process deployment needs a shared lock if duplicate checkups become observable.
const checkupLock = createRequestLock();

/** SSE 流：data 行承载 JSON 事件；错误时补发 error 事件再结束 */
export function advisorStream(
  run: (signal: AbortSignal) => AsyncGenerator<string, string, void>,
  onDone: (full: string) => StoreAdvisorConversation,
): { response: Response; completion: Promise<void> } {
  const encoder = new TextEncoder();
  const abort = new AbortController();
  let iterator: AsyncGenerator<string, string, void> | undefined;
  let finish!: () => void;
  const completion = new Promise<void>((resolve) => { finish = resolve; });
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: unknown) => {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
      };
      try {
        iterator = run(abort.signal);
        let full = "";
        while (true) {
          const next = await iterator.next();
          if (next.done) {
            full = next.value;
            break;
          }
          full += next.value;
          send({ type: "delta", text: next.value });
        }
        send({ type: "done", conversation: onDone(full) });
      } catch (e) {
        if (!abort.signal.aborted) {
          console.error("[merchant-takeout] advisor 流式生成失败", e);
          send({ type: "error", error: "AI 助手暂时不可用，请稍后重试" });
        }
      } finally {
        finish();
        try { controller.close(); } catch { /* cancelled */ }
      }
    },
    async cancel() {
      abort.abort();
      try { await iterator?.return(""); } catch { /* cancellation */ }
    },
  });
  return { response: new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  }), completion };
}

export function createAdvisorHandlers(getWorkflowModel: GetWorkflowModel) {
  const handlers = {
    GET: async (req: NextRequest) => {
      const storeId = req.nextUrl.searchParams.get("storeId") || "";
      const store = readStore(storeId);
      if (!store) return NextResponse.json({ ok: false, error: "店铺不存在" }, { status: 404 });
      return NextResponse.json({ ok: true, conversation: readAdvisor(storeId) });
    },

    POST: async (req: NextRequest) => {
      try {
        const body = await parseJsonRequest(req, requestSchema);
        if (body instanceof NextResponse) return body;
        const storeId = body.storeId;
        const store = readStore(storeId);
        if (!store) return NextResponse.json({ ok: false, error: "店铺不存在" }, { status: 404 });

        // 首次体检：空会话才流式生成；非空幂等直接 done
        if ("action" in body) {
          const existing = readAdvisor(storeId);
          if (existing && existing.messages.length > 0) {
            const emptyGen = async function* (): AsyncGenerator<string, string, void> {
              return "";
            };
            return advisorStream(() => emptyGen(), () => existing).response;
          }
          if (!checkupLock.acquire(storeId)) {
            return NextResponse.json({ ok: false, error: "店铺体检正在生成，请稍候" }, { status: 409 });
          }
          const checkup = advisorStream(
            (signal) => streamAdvisorCheckup(store, getWorkflowModel, signal),
            (full) => appendAdvisorExchange(storeId, { assistant: normalizeAdvisorMarkdown(full) }),
          );
          void checkup.completion.finally(() => checkupLock.release(storeId));
          return checkup.response;
        }

        // 普通对话：校验 → 流式生成 → 完成后整轮落盘
        const v = validateAdvisorRequest(body);
        if (!v.ok) return NextResponse.json({ ok: false, error: v.error }, { status: 400 });

        const history = readAdvisor(storeId)?.messages ?? [];
        return advisorStream(
          (signal) => streamAdvisorReply(
            store,
            [...history.map((m) => ({ role: m.role, content: m.content })), { role: "user" as const, content: v.message }],
            getWorkflowModel,
            signal,
          ),
          (full) => appendAdvisorExchange(storeId, { user: v.message, assistant: normalizeAdvisorMarkdown(full) }),
        ).response;
      } catch (e) {
        const dataError = persistedDataErrorResponse(e);
        if (dataError) return dataError;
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
  return {
    GET: withPersistedDataErrors(handlers.GET), POST: handlers.POST,
    DELETE: withPersistedDataErrors(handlers.DELETE),
  };
}
