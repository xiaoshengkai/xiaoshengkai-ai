/**
 * POST /api/tools/merchant-takeout/sales-prediction
 * 生成年度 12 个月销量与推广预测（先展示不落盘，用户采用后才写回 store.sales）。
 *
 * Body: { storeId, config } → 生成预测
 * Body: { storeId, forecast, apply: true } → 采用并写回 store.sales
 * 返回: { ok: true, forecast, store? }；缺店 404；预测数据无效 400；异常 500。
 */
import { NextRequest, NextResponse } from "next/server";
import { readStore, writeStore, StoreConflictError } from "../lib/store";
import { predictAnnualForecast, applyAnnualForecast, calendarMonths, parseAnnualForecast } from "../lib/annual-forecast";
import { applySalesAiEvidence } from "../lib/reference";
import { isMixComplete } from "../lib/audience";
import { forecastConfigMatchesStore } from "../lib/forecast-utils";
import type { GetWorkflowModel } from "../lib/model";
import type { AnnualForecastConfig } from "../lib/types";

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
        const audience = store.profile.audience;
        if (!audience?.confirmed || !isMixComplete(audience) || !store.profile.businessHours?.length) {
          return NextResponse.json({ ok: false, error: "请先确认合计 100% 的客群构成并选择营业时段" }, { status: 400 });
        }

        if (body?.apply === true) {
          const forecast = parseAnnualForecast(body?.forecast);
          if (!forecast) {
            return NextResponse.json({ ok: false, error: "预测数据无效" }, { status: 400 });
          }
          if (forecast.sourceUpdatedAt !== store.updatedAt) {
            return NextResponse.json({ ok: false, error: "预测配置已过期，请重新生成" }, { status: 409 });
          }
          if (!forecastConfigMatchesStore(store, forecast.config)) {
            return NextResponse.json({ ok: false, error: "预测配置已过期，请重新生成" }, { status: 409 });
          }
          if (forecast.months.some((month) => store.profile.promotionBudgetCap > 0 && month.promotionBudget > store.profile.promotionBudgetCap)) {
            return NextResponse.json({ ok: false, error: "推广预算超过店铺上限" }, { status: 400 });
          }
          const applied = applySalesAiEvidence(applyAnnualForecast(store, forecast));
          const written = writeStore(applied, forecast.sourceUpdatedAt);
          return NextResponse.json({ ok: true, forecast, store: written });
        }

        const config = parseConfig(body);
        if (!config) {
          return NextResponse.json({ ok: false, error: "缺少开业月或客群构成不完整" }, { status: 400 });
        }
        if (!forecastConfigMatchesStore(store, config)) {
          return NextResponse.json({ ok: false, error: "预测配置尚未保存，请保存后重试" }, { status: 409 });
        }
        const forecast = await predictAnnualForecast(store, config, getWorkflowModel);
        return NextResponse.json({ ok: true, forecast });
      } catch (error) {
        if (error instanceof StoreConflictError) {
          return NextResponse.json({ ok: false, error: error.message }, { status: 409 });
        }
        console.error("POST /api/tools/merchant-takeout/sales-prediction error:", error);
        const message = error instanceof Error ? error.message : "未知错误";
        return NextResponse.json({ ok: false, error: message }, { status: 500 });
      }
    },
  };
}
