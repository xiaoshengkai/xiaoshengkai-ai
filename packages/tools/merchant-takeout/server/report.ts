import { NextRequest, NextResponse } from "next/server";
import { readStore } from "../lib/store";
import { getReportReadiness } from "../lib/calculate";
import { generateReport } from "../lib/report";
import { writeReport, readReport, reportInputHash, type StoredAiReport } from "../lib/report-store";
import type { GetWorkflowModel } from "../lib/model";
import { z } from "zod";
import { parseJsonRequest, withPersistedDataErrors } from "./request";

const requestSchema = z.strictObject({ storeId: z.string().uuid() });

/**
 * GET  /api/tools/merchant-takeout/report?storeId=<id>  读取最新报告
 * POST /api/tools/merchant-takeout/report { storeId }    生成并覆盖最新报告
 * 资料不完整时不调模型；模型失败时优雅降级且不删除旧报告。
 */
export function createReportHandlers(getWorkflowModel: GetWorkflowModel) {
  const handlers = {
    GET: async (req: NextRequest) => {
      const storeId = req.nextUrl.searchParams.get("storeId") || "";
      const store = readStore(storeId);
      if (!store) return NextResponse.json({ ok: false, error: "店铺不存在" }, { status: 404 });
      const stored = readReport(storeId);
      return NextResponse.json({
        ok: true,
        report: stored,
        stale: stored ? stored.inputHash !== reportInputHash(store) : false,
      });
    },

    POST: async (req: NextRequest) => {
      const body = await parseJsonRequest(req, requestSchema);
      if (body instanceof NextResponse) return body;
      const storeId = body.storeId;
      const store = readStore(storeId);
      if (!store) return NextResponse.json({ ok: false, error: "店铺不存在" }, { status: 404 });

      const missing = getReportReadiness(store);
      if (missing.length > 0) {
        return NextResponse.json({ ok: true, ready: false, missing });
      }

      try {
        const report = await generateReport(store, getWorkflowModel);
        const stored: StoredAiReport = writeReport(storeId, report, reportInputHash(store));
        return NextResponse.json({ ok: true, ready: true, report: stored, stale: false });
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
  return { GET: withPersistedDataErrors(handlers.GET), POST: withPersistedDataErrors(handlers.POST) };
}
