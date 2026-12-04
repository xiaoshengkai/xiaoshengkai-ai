import { NextRequest, NextResponse } from "next/server";
import { readStore } from "../lib/store";
import { validateNpcChatRequest, generateNpcReply } from "../lib/npc-chat";
import type { GetWorkflowModel } from "../lib/model";

/**
 * POST /api/tools/merchant-takeout/npc-chat
 * Body: { storeId, npc: { audience }, messages: [{role, content}], nearby: [{name, category, distanceM}] }
 * 服务端 readStore 取可信经营数据；客群身份白名单校验、标签服务端派生；
 * 模型失败返回稳定中文错误（前端保留已有聊天可重试）。
 */
export function createNpcChatHandlers(getWorkflowModel: GetWorkflowModel) {
  return {
    POST: async (req: NextRequest) => {
      try {
        const body = await req.json().catch(() => ({}));
        const storeId = String((body as Record<string, unknown>)?.storeId || "");
        const store = readStore(storeId);
        if (!store) return NextResponse.json({ ok: false, error: "店铺不存在" }, { status: 404 });

        const v = validateNpcChatRequest(body);
        if (!v.ok) return NextResponse.json({ ok: false, error: v.error }, { status: v.status });

        const reply = await generateNpcReply(store, v.value, getWorkflowModel);
        return NextResponse.json({ ok: true, reply });
      } catch (e) {
        console.error("[merchant-takeout] npc-chat 生成失败", e);
        return NextResponse.json({ ok: false, error: "路人暂时没听清，请重试" }, { status: 500 });
      }
    },
  };
}
