/**
 * POST /api/tools/merchant-takeout/sales-prediction
 * 生成销量与推广四阶段预测（先展示不落盘，用户采用后才写回 store.sales）。
 *
 * Body: { storeId } → 生成预测
 * Body: { storeId, prediction, apply: true } → 采用基准方案并写回 store.sales
 * 返回: { ok: true, prediction, store? }；缺店 404；预测数据无效 400；异常 500（predictSales 内部已降级，极少触发）。
 */
import { NextRequest, NextResponse } from "next/server";
import { readStore, writeStore } from "../lib/store";
import { predictSales, applyBaselinePrediction, sanitizePrediction } from "../lib/predict-sales";
import { applySalesAiEvidence } from "../lib/reference";
import type { GetWorkflowModel } from "../lib/model";

export function createSalesPredictionHandlers(getWorkflowModel: GetWorkflowModel) {
  return {
    POST: async (req: NextRequest) => {
      try {
        const body = await req.json().catch(() => ({}));
        const storeId = String(body?.storeId || "");
        const store = readStore(storeId);
        if (!store) return NextResponse.json({ ok: false, error: "店铺不存在" }, { status: 404 });

        if (body?.apply === true) {
          const pred = sanitizePrediction(body?.prediction, store);
          if (!pred) return NextResponse.json({ ok: false, error: "预测数据无效" }, { status: 400 });
          store.salesPrediction = pred;
          const applied = applySalesAiEvidence(applyBaselinePrediction(store));
          writeStore(applied);
          return NextResponse.json({ ok: true, prediction: pred, store: applied });
        }

        const result = await predictSales(store, getWorkflowModel);
        return NextResponse.json({ ok: true, prediction: result });
      } catch (error) {
        console.error("POST /api/tools/merchant-takeout/sales-prediction error:", error);
        const message = error instanceof Error ? error.message : "未知错误";
        return NextResponse.json({ ok: false, error: message }, { status: 500 });
      }
    },
  };
}
