import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { getProviderConfig } from "@/lib/settings/dispatcher";
import { injectReasoningSplit } from "@/lib/core/fetch-interceptors";

/** ponytail: tier 概念归属 workflow-model（2026-08-19），pro=重模型 flash=轻模型 */
export type ModelTier = "pro" | "flash";

/** ponytail: workflow module → 后台 chat 任务，支持 pro/flash 分级（2026-08-19） */
export function getWorkflowModel(tier: ModelTier = "pro", effort?: "low" | "medium" | "high" | "xhigh" | "max") {
  const cfg = getProviderConfig("workflow");
  const modelName = tier === "flash" && cfg.flashModel ? cfg.flashModel : cfg.model;
  // MiniMax-M4 等思考模型：reasoning_split 分离思考 + effort 分档（flash 用 medium 省时），否则思考内容混进 text
  const fetchFn = cfg.provider === "minimax" ? injectReasoningSplit(fetch, effort ?? (tier === "flash" ? "medium" : "max")) : fetch;
  return createOpenAICompatible({
    name: cfg.provider,
    baseURL: cfg.baseURL,
    apiKey: cfg.apiKey,
    fetch: fetchFn,
  })(modelName);
}
