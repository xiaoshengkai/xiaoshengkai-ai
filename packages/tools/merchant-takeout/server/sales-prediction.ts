/**
 * POST /api/tools/merchant-takeout/sales-prediction
 * 生成年度 12 个月销量与推广预测（先展示不落盘，用户采用后才写回 store.sales）。
 *
 * Body: { storeId, config } → 生成预测
 * Body: { storeId, forecast, apply: true } → 采用并写回 store.sales
 * 返回: { ok: true, forecast, store? }；缺店 404；预测数据无效 400；异常 500。
 */
import { NextRequest, NextResponse } from "next/server";
import { readStore, writeStore } from "../lib/store";
import { predictAnnualForecast, applyAnnualForecast, calendarMonths } from "../lib/annual-forecast";
import { applySalesAiEvidence } from "../lib/reference";
import type { GetWorkflowModel } from "../lib/model";
import type { AnnualForecastConfig, AnnualSalesForecast } from "../lib/types";

function parseConfig(body: Record<string, unknown>): AnnualForecastConfig | null {
  const cfg = (body?.config ?? {}) as Record<string, unknown>;
  const openMonth = String(cfg.openMonth ?? "");
  const audience = (cfg.audience ?? {}) as AnnualForecastConfig["audience"];
  const businessHours = (cfg.businessHours ?? []) as AnnualForecastConfig["businessHours"];
  if (!openMonth || calendarMonths(openMonth).length !== 12) return null;
  const sum = (audience?.students ?? 0) + (audience?.workers ?? 0) + (audience?.residents ?? 0) + (audience?.shoppers ?? 0) + (audience?.other ?? 0);
  if (Math.abs(sum - 100) > 1e-6) return null;
  return { openMonth, audience, businessHours };
}

export function createSalesPredictionHandlers(getWorkflowModel: GetWorkflowModel) {
  return {
    POST: async (req: NextRequest) => {
      try {
        const body = await req.json().catch(() => ({}));
        const storeId = String(body?.storeId || "");
        const store = readStore(storeId);
        if (!store) return NextResponse.json({ ok: false, error: "店铺不存在" }, { status: 404 });

        if (body?.apply === true) {
          const forecast = body?.forecast as AnnualSalesForecast | undefined;
          if (!forecast || !Array.isArray(forecast.months) || forecast.months.length !== 12) {
            return NextResponse.json({ ok: false, error: "预测数据无效" }, { status: 400 });
          }
          const applied = applySalesAiEvidence(applyAnnualForecast(store, forecast));
          writeStore(applied);
          return NextResponse.json({ ok: true, forecast, store: applied });
        }

        const config = parseConfig(body);
        if (!config) {
          return NextResponse.json({ ok: false, error: "缺少开业月或客群构成不完整" }, { status: 400 });
        }
        const forecast = await predictAnnualForecast(store, config, getWorkflowModel);
        return NextResponse.json({ ok: true, forecast });
      } catch (error) {
        console.error("POST /api/tools/merchant-takeout/sales-prediction error:", error);
        const message = error instanceof Error ? error.message : "未知错误";
        return NextResponse.json({ ok: false, error: message }, { status: 500 });
      }
    },
  };
}
