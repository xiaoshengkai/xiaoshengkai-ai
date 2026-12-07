/**
 * Fetch 拦截器集合 — 给不同 LLM 注入各自协议需要的非标字段
 *
 * 通用工具，不属于 strategy 层。
 */

// ponytail: Qwen3.8-Max 是思考模型，DashScope 兼容模式靠 enable_thinking 开关（而非 AI SDK 的 thinking 参数）
export function injectEnableThinking(doFetch: typeof fetch): typeof fetch {
  return async (input, init) => {
    if (init?.body && typeof init.body === "string") {
      try {
        const body = JSON.parse(init.body);
        body.enable_thinking = true;
        init = { ...init, body: JSON.stringify(body) };
      } catch { /* 非 JSON 不处理 */ }
    }
    return doFetch(input, init);
  };
}

// ponytail: MiniMax-M4 走 OpenAI 兼容模式：adaptive thinking（disabled 会 400）+ effort 档位 + reasoning_split 分离思考
// effort 透传自调用方（工作流 flash 用 medium 省时，其余默认 max）；非 M4 模型仅保留 reasoning_split
export function injectReasoningSplit(doFetch: typeof fetch, effort: "low" | "medium" | "high" | "xhigh" | "max" = "max"): typeof fetch {
  return async (input, init) => {
    if (init?.body && typeof init.body === "string") {
      try {
        const body = JSON.parse(init.body);
        if (typeof body.model === "string" && body.model.startsWith("MiniMax-M4")) {
          body.thinking = { type: "adaptive" };
          body.reasoning_effort = effort;
          body.reasoning_split = true;
          delete body.temperature; // M4 固定 1，传入无效
        } else {
          body.reasoning_split = true;
        }
        init = { ...init, body: JSON.stringify(body) };
      } catch { /* 非 JSON 不处理 */ }
    }
    return doFetch(input, init);
  };
}
