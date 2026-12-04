import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { getProviderConfig } from "@/lib/settings/dispatcher";
import { injectReasoningSplit } from "@/lib/core/fetch-interceptors";

/** ponytail: tier 概念归属 workflow-model（2026-08-19），pro=重模型 flash=轻模型 */
export type ModelTier = "pro" | "flash";

/** ponytail: workflow module → 后台 chat 任务，支持 pro/flash 分级（2026-08-19） */
export function getWorkflowModel(tier: ModelTier = "pro") {
  const cfg = getProviderConfig("workflow");
  const modelName = tier === "flash" && cfg.flashModel ? cfg.flashModel : cfg.model;
  // M3 等思考模型：reasoning_split 分离思考，否则思考内容混进 text（影响报告/预测/路人聊天等全部 workflow 消费方）
  const fetchFn = cfg.provider === "minimax" ? injectReasoningSplit(fetch) : fetch;
  return createOpenAICompatible({
    name: cfg.provider,
    baseURL: cfg.baseURL,
    apiKey: cfg.apiKey,
    fetch: fetchFn,
  })(modelName);
}