/**
 * POST /api/tools/merchant-takeout/menu-proposal
 * 依据竞店热销价格数据 + 现有物料生成菜单提案（只返回提案，不落盘；采用由客户端调 applyMenuProposal + PUT）。
 * Body: { storeId, count } → { ok, market, proposals, suggestedShare, notes }
 * 缺店 404；无食材 400；count 钳 1~10 默认 5；模型失败 500 稳定中文错误。
 */
import { NextRequest, NextResponse } from "next/server";
import { readStore } from "../lib/store";
import { analyzeMarket } from "../lib/market-menu";
import { generateMenuProposal } from "../lib/menu-proposal";
import type { GetWorkflowModel } from "../lib/model";

export function createMenuProposalHandlers(getWorkflowModel: GetWorkflowModel) {
  return {
    POST: async (req: NextRequest) => {
      try {
        const body = await req.json().catch(() => ({}));
        const storeId = String(body?.storeId || "");
        const store = readStore(storeId);
        if (!store) return NextResponse.json({ ok: false, error: "店铺不存在" }, { status: 404 });

        const hasIngredient = (store.materials ?? []).some((m) => m.kind === "ingredient");
        if (!hasIngredient) {
          return NextResponse.json({ ok: false, error: "请先在「食材与耗材库」录入食材，再生成菜单提案" }, { status: 400 });
        }

        const rawCount = Number(body?.count);
        const count = Math.min(10, Math.max(1, Number.isFinite(rawCount) && rawCount >= 1 ? Math.round(rawCount) : 5));

        const loc = store.locations.find((l) => l.selected) ?? store.locations[0];
        const market = analyzeMarket(loc);

        try {
          const result = await generateMenuProposal(store, count, getWorkflowModel, market);
          return NextResponse.json({
            ok: true,
            market,
            proposals: result.proposals,
            suggestedShare: result.suggestedShare,
            notes: result.notes,
          });
        } catch (e) {
          console.error("[merchant-takeout] menu-proposal 生成失败", e);
          return NextResponse.json({ ok: false, error: "AI 菜单提案生成失败，请稍后重试" }, { status: 500 });
        }
      } catch (e) {
        console.error("POST /api/tools/merchant-takeout/menu-proposal error:", e);
        return NextResponse.json({ ok: false, error: "未知错误" }, { status: 500 });
      }
    },
  };
}
