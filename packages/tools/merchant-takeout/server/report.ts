import { NextRequest, NextResponse } from "next/server";
import { readStore } from "../lib/store";
import { getReportReadiness } from "../lib/calculate";
import { generateReport } from "../lib/report";
import type { GetWorkflowModel } from "../lib/model";

/**
 * POST /api/tools/merchant-takeout/report  { storeId }
 * 生成 AI 经营报告。资料不完整时不调模型；模型失败时优雅降级（report=null）。
 */
export function createReportHandlers(getWorkflowModel: GetWorkflowModel) {
  return {
    POST: async (req: NextRequest) => {
      const body = await req.json().catch(() => ({}));
      const storeId = String(body?.storeId || "");
      const store = readStore(storeId);
      if (!store) return NextResponse.json({ ok: false, error: "店铺不存在" }, { status: 404 });

      const missing = getReportReadiness(store);
      if (missing.length > 0) {
        return NextResponse.json({ ok: true, ready: false, missing });
      }

      try {
        const report = await generateReport(store, getWorkflowModel);
        return NextResponse.json({ ok: true, ready: true, report });
      } catch (e) {
        console.error("[merchant-takeout] report 生成失败", e);
        return NextResponse.json({
          ok: true,
          ready: true,
          report: null,
          error: "AI 报告生成失败，请稍后重试",
        });
      }
    },
  };
}
