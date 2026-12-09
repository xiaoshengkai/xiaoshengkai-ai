/**
 * POST /api/tools/merchant-takeout/platform-rules
 * 联网检索淘宝闪购平台规则，并把命中引用套用到调用方当前规则。
 *
 * Body: { city?: string, rules?: PlatformRules }
 * 返回: { ok: true, references: RuleReference[], patch: Partial<PlatformRules> }
 */
import { NextRequest, NextResponse } from "next/server";
import { searchPlatformRules, referencesToRulesPatch } from "../lib/rule-search";
import type { PlatformRules } from "../lib/types";
import type { GetWorkflowModel } from "../lib/model";

const FALLBACK_RULES: PlatformRules = {
  platform: "taobao-flash",
  commissionBase: { includeProduct: true, includePackagingFee: false, includeDeliveryFee: false },
  discountBeforeCommission: false,
  confirmed: false,
  source: {},
};

export function createPlatformRulesHandlers(getWorkflowModel: GetWorkflowModel) {
  return {
    POST: async (req: NextRequest) => {
      try {
        const body = await req.json().catch(() => ({}));
        const city = typeof body?.city === "string" ? body.city : undefined;
        const references = await searchPlatformRules({ city }, getWorkflowModel);
        const current = (body?.rules ?? FALLBACK_RULES) as PlatformRules;
        const patch = referencesToRulesPatch(references, current);
        return NextResponse.json({ ok: true, references, patch });
      } catch (error) {
        console.error("POST /api/tools/merchant-takeout/platform-rules error:", error);
        const message = error instanceof Error ? error.message : "未知错误";
        return NextResponse.json({ ok: false, error: message }, { status: 500 });
      }
    },
  };
}
