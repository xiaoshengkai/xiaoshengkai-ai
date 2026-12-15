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
import { predictAnnualForecast, applyAnnualForecast, calendarMonths, parseAnnualForecast, buildAnnualMonths } from "../lib/annual-forecast";
import { isMixComplete } from "../lib/audience";
import { forecastConfigMatchesStore, forecastEvidenceKey } from "../lib/forecast-utils";
import type { GetWorkflowModel } from "../lib/model";
import type { AnnualForecastConfig } from "../lib/types";
import { z } from "zod";
import { annualForecastDraftSchema } from "../lib/schema";
import { comparableEvidence } from "../lib/forecast-evidence";
import { forecastBlockers } from '../lib/market-capacity';
import { capacityFlow } from '../lib/demand-flow';
import { isDeepStrictEqual } from 'node:util';
import { compactForecast } from '../lib/forecast-snapshot';
import { parseJsonRequest, persistedDataErrorResponse, jsonResponse } from "./request";

const configSchema = z.strictObject({
  openMonth: z.string(),
  audience: z.strictObject({
    students: z.number().finite(), workers: z.number().finite(), residents: z.number().finite(),
    shoppers: z.number().finite(), other: z.number().finite(), confirmed: z.boolean(),
  }),
  businessHours: z.array(z.enum(["lunch", "dinner", "lateNight"])),
});
const requestSchema = z.union([
  z.strictObject({ storeId: z.string().uuid(), config: configSchema }),
  z.strictObject({ storeId: z.string().uuid(), apply: z.literal(true), forecast: annualForecastDraftSchema }),
]);

function parseConfig(cfg: AnnualForecastConfig): AnnualForecastConfig | null {
  const { openMonth, audience, businessHours } = cfg;
  if (!openMonth || calendarMonths(openMonth).length !== 12) return null;
  const sum = (audience?.students ?? 0) + (audience?.workers ?? 0) + (audience?.residents ?? 0) + (audience?.shoppers ?? 0) + (audience?.other ?? 0);
  if (Math.abs(sum - 100) > 1e-6) return null;
  return { openMonth, audience, businessHours };
}

export function createSalesPredictionHandlers(getWorkflowModel: GetWorkflowModel) {
  return {
    POST: async (req: NextRequest) => {
      try {
        const body = await parseJsonRequest(req, requestSchema);
        if (body instanceof NextResponse) return body;
        const storeId = body.storeId;
        const store = readStore(storeId);
        if (!store) return NextResponse.json({ ok: false, error: "店铺不存在" }, { status: 404 });
        const capacityMode = store.profile.marketCapacity?.mode === 'capacity';
        const audience = store.profile.audience;
        if ((!capacityMode && (!audience?.confirmed || !isMixComplete(audience))) || (capacityMode && !capacityFlow(store).audience.confirmed) || !store.profile.businessHours?.length) {
          return NextResponse.json({ ok: false, error: "请先确认合计 100% 的客群构成并选择营业时段" }, { status: 400 });
        }

        if ("apply" in body) {
          const forecast = parseAnnualForecast(body.forecast);
          if (!forecast) {
            return NextResponse.json({ ok: false, error: "预测数据无效" }, { status: 400 });
          }
          if (store.annualForecast?.id === forecast.id) return NextResponse.json({ok:true,forecast,store});
          if (!forecast.evidenceKey?.startsWith('evidence-v7:')) return NextResponse.json({ ok: false, error: '预测算法版本已更新，请重新生成；原有销量保留。' }, { status: 409 });
          if (!forecast.evidenceKey && forecast.sourceUpdatedAt !== store.updatedAt) {
            return NextResponse.json({ ok: false, error: "预测配置已过期，请重新生成" }, { status: 409 });
          }
          if (forecast.evidenceKey && forecast.evidenceKey !== forecastEvidenceKey(store)) return NextResponse.json({ ok: false, error: "采样或测算依据已变化，请重新生成" }, { status: 409 });
          if (forecast.evidenceKey) {
            const expected = buildAnnualMonths(store, forecast.config);
            const compact = compactForecast(forecast);
            const expectedCompact = compactForecast({ ...forecast, months: expected, demandSnapshot: undefined });
            if (capacityMode && !isDeepStrictEqual({ snapshot: compact.demandSnapshot, weights: compact.months.map(m => m.demandWeights) }, { snapshot: expectedCompact.demandSnapshot, weights: expectedCompact.months.map(m => m.demandWeights) }))
              return NextResponse.json({ ok: false, error: '主体分配快照与当前需求不一致，请重新生成' }, { status: 400 });
            if (forecast.months.some((m,i)=>['baseline','conservative','optimistic','promotionBudget','promotionOrders'].some(k=>m[k as keyof typeof m] !== expected[i][k as keyof typeof m])))
              return NextResponse.json({ ok:false,error:"预测数值与当前证据或情景假设不一致，请重新生成" },{status:400});
          }
          if (!forecastConfigMatchesStore(store, forecast.config)) {
            return NextResponse.json({ ok: false, error: "预测配置已过期，请重新生成" }, { status: 409 });
          }
          if (forecast.months.some((month) => store.profile.promotionBudgetCap > 0 && month.promotionBudget > store.profile.promotionBudgetCap)) {
            return NextResponse.json({ ok: false, error: "推广预算超过店铺上限" }, { status: 400 });
          }
          const applied = applyAnnualForecast(store, forecast);
          const written = writeStore(applied, store.updatedAt);
          return jsonResponse(req, { ok: true, forecast: compactForecast(forecast), store: written });
        }

        const config = parseConfig(body.config);
        if (!config) {
          return NextResponse.json({ ok: false, error: "缺少开业月或客群构成不完整" }, { status: 400 });
        }
        if (!forecastConfigMatchesStore(store, config)) {
          return NextResponse.json({ ok: false, error: "预测配置尚未保存，请保存后重试" }, { status: 409 });
        }
        const blockers = forecastBlockers(store);
        if (blockers.length) return NextResponse.json({ ok: false, error: blockers.join(' ') }, { status: 400 });
        const forecast = await predictAnnualForecast(store, config, getWorkflowModel);
        return jsonResponse(req, { ok: true, forecast: compactForecast(forecast) });
      } catch (error) {
        const dataError = persistedDataErrorResponse(error);
        if (dataError) return dataError;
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
