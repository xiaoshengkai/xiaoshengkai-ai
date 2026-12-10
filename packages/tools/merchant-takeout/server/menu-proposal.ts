/**
 * POST /api/tools/merchant-takeout/menu-proposal
 * 依据竞店热销价格数据 + 现有物料生成菜单提案（只返回提案，不落盘；采用由客户端调 applyMenuProposal + PUT）。
 * Body: { storeId, count }              → 生成菜单提案
 * Body: { storeId, action: "rename" }   → AI 名称优化提案（商品/选项组/选项，只返回不落盘）
 * 返回 { ok, market, proposals, suggestedShare, notes } 或 { ok, renames, notes }。
 * 缺店 404；改名无商品 400 / 生成无食材 400；count 钳 1~10 默认 5；模型失败 500 稳定中文错误。
 */
import { NextRequest, NextResponse } from "next/server";
import { readStore } from "../lib/store";
import { analyzeMarket } from "../lib/market-menu";
import { generateMenuProposal, generateMenuRename } from "../lib/menu-proposal";
import type { GetWorkflowModel } from "../lib/model";
import { z } from "zod";
import { parseJsonRequest, persistedDataErrorResponse } from "./request";

const requestSchema = z.union([
  z.strictObject({ storeId: z.string().uuid(), action: z.literal("rename"), requirement: z.string().optional() }),
  z.strictObject({ storeId: z.string().uuid(), count: z.number().finite().optional() }),
]);

export function createMenuProposalHandlers(getWorkflowModel: GetWorkflowModel) {
  return {
    POST: async (req: NextRequest) => {
      try {
        const body = await parseJsonRequest(req, requestSchema);
        if (body instanceof NextResponse) return body;
        const storeId = body.storeId;
        const store = readStore(storeId);
        if (!store) return NextResponse.json({ ok: false, error: "店铺不存在" }, { status: 404 });

        // AI 名称优化：只改名称，不需要食材库，但需要已有商品；requirement 为用户自定义命名要求
        if ("action" in body) {
          if ((store.products ?? []).length === 0) {
            return NextResponse.json({ ok: false, error: "还没有商品，无法优化名称" }, { status: 400 });
          }
          const requirement = body.requirement ?? "";
          try {
            const result = await generateMenuRename(store, getWorkflowModel, requirement);
            return NextResponse.json({ ok: true, renames: result.renames, notes: result.notes });
          } catch (e) {
            console.error("[merchant-takeout] menu-rename 生成失败", e);
            return NextResponse.json({ ok: false, error: "AI 名称优化失败，请稍后重试" }, { status: 500 });
          }
        }

        const hasIngredient = (store.materials ?? []).some((m) => m.kind === "ingredient");
        if (!hasIngredient) {
          return NextResponse.json({ ok: false, error: "请先在「食材与耗材库」录入食材，再生成菜单提案" }, { status: 400 });
        }

        const rawCount = body.count;
        const count = Math.min(10, Math.max(1, rawCount !== undefined && rawCount >= 1 ? Math.round(rawCount) : 5));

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
        const dataError = persistedDataErrorResponse(e);
        if (dataError) return dataError;
        console.error("POST /api/tools/merchant-takeout/menu-proposal error:", e);
        return NextResponse.json({ ok: false, error: "未知错误" }, { status: 500 });
      }
    },
  };
}
