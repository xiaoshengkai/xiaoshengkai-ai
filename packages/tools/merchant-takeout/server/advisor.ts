/**
 * 开店 AI 助手 API
 * ============================================================================
 * GET    ?storeId=                     → 当前持续会话（无则 conversation: null）
 * POST   { storeId, action: "checkup" } → 空会话首次体检（非空幂等返回现有会话）
 * POST   { storeId, message }           → 追加对话（模型成功后整轮原子落盘）
 * DELETE ?storeId=                      → 清空会话（下次打开重新体检）
 * 缺店 404；消息非法 400；模型失败 500 稳定中文错误且不写半条消息。
 */
import { NextRequest, NextResponse } from "next/server";
import { readStore } from "../lib/store";
import { readAdvisor, appendAdvisorExchange, deleteAdvisor } from "../lib/advisor-store";
import { validateAdvisorRequest, generateAdvisorCheckup, generateAdvisorReply } from "../lib/advisor";
import type { GetWorkflowModel } from "../lib/model";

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

        // 首次体检：空会话才生成；非空幂等返回现有会话
        if (body?.action === "checkup") {
          const existing = readAdvisor(storeId);
          if (existing && existing.messages.length > 0) {
            return NextResponse.json({ ok: true, conversation: existing });
          }
          try {
            const reply = await generateAdvisorCheckup(store, getWorkflowModel);
            const conversation = appendAdvisorExchange(storeId, { assistant: reply });
            return NextResponse.json({ ok: true, conversation });
          } catch (e) {
            console.error("[merchant-takeout] advisor 体检失败", e);
            return NextResponse.json({ ok: false, error: "AI 助手暂时不可用，请稍后重试" }, { status: 500 });
          }
        }

        // 普通对话：校验 → 模型（含历史）→ 成功后整轮落盘
        const v = validateAdvisorRequest(body);
        if (!v.ok) return NextResponse.json({ ok: false, error: v.error }, { status: 400 });

        try {
          const history = readAdvisor(storeId)?.messages ?? [];
          const reply = await generateAdvisorReply(
            store,
            [...history.map((m) => ({ role: m.role, content: m.content })), { role: "user" as const, content: v.message }],
            getWorkflowModel,
          );
          const conversation = appendAdvisorExchange(storeId, { user: v.message, assistant: reply });
          return NextResponse.json({ ok: true, conversation });
        } catch (e) {
          console.error("[merchant-takeout] advisor 对话失败", e);
          return NextResponse.json({ ok: false, error: "AI 助手暂时不可用，请稍后重试" }, { status: 500 });
        }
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
