/**
 * POST /api/tools/merchant-takeout/basket-preference
 * AI 生成客群购物篮偏好建议（只返回建议，不落盘；用户确认后写入）。
 * Body: { storeId } → { ok, preferences, notes }
 * 缺店 404；无购物篮 400；模型失败 500 稳定中文错误。
 */
import { NextRequest, NextResponse } from "next/server";
import { readStore } from "../lib/store";
import { generateBasketPreferences } from "../lib/basket-preference";
import type { GetWorkflowModel } from "../lib/model";

export function createBasketPreferenceHandlers(getWorkflowModel: GetWorkflowModel) {
  return {
    POST: async (req: NextRequest) => {
      try {
        const body = await req.json().catch(() => ({}));
        const storeId = String(body?.storeId || "");
        const store = readStore(storeId);
        if (!store) return NextResponse.json({ ok: false, error: "店铺不存在" }, { status: 404 });

        if (store.baskets.length === 0) {
          return NextResponse.json({ ok: false, error: "请先配置购物篮" }, { status: 400 });
        }

        try {
          const result = await generateBasketPreferences(store, getWorkflowModel);
          return NextResponse.json({ ok: true, preferences: result.preferences, notes: result.notes });
        } catch (e) {
          console.error("[merchant-takeout] basket-preference 生成失败", e);
          return NextResponse.json({ ok: false, error: "AI 偏好建议生成失败，请稍后重试" }, { status: 500 });
        }
      } catch (e) {
        console.error("POST /api/tools/merchant-takeout/basket-preference error:", e);
        return NextResponse.json({ ok: false, error: "未知错误" }, { status: 500 });
      }
    },
  };
}
