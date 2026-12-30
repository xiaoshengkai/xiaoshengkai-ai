/** 模型元数据单一来源；具体型号匹配。1M 采用保守十进制值，代理/套餐限制由 overrides 覆盖。 */
const deepseek = { contextWindow: 1_000_000, verifiedAt: '2026-12-30', source: 'https://api-docs.deepseek.com/quick_start/pricing' };
const minimax = { contextWindow: 1_000_000, verifiedAt: '2026-12-30', source: 'https://platform.minimaxi.com/docs/guides/models-intro' };

export const SEEDREAM_MODELS = Object.freeze([
  { model: 'doubao-seedream-5-5-261028', label: 'Doubao Seedream 5.5', alias: 'doubao-seedream-5.5', transparent: true },
  { model: 'doubao-seedream-5-0-pro-260628', label: 'Doubao Seedream 5.0 Pro', alias: 'doubao-seedream-5.0-pro', transparent: false },
  { model: 'doubao-seedream-5-0-flash-260915', label: 'Doubao Seedream 5.0 Flash', alias: 'doubao-seedream-5.0-flash', transparent: false },
]);
export const DEFAULT_IMAGE_MODEL = SEEDREAM_MODELS[0].model;
export function resolveSeedreamModel(model) {
  return SEEDREAM_MODELS.find(entry => entry.alias === model)?.model ?? model;
}

export const MODEL_CATALOG = Object.freeze({
  'deepseek-v4-pro': Object.freeze({ ...deepseek }),
  'deepseek-flash': Object.freeze({ ...deepseek }),
  'deepseek-v4-flash': Object.freeze({ ...deepseek }),
  'minimax-m4': Object.freeze({ ...minimax }),
  'minimax-m4-highspeed': Object.freeze({ ...minimax }),
  'glm-5.2': Object.freeze({ contextWindow: 1_000_000, verifiedAt: '2026-12-30', source: 'https://docs.bigmodel.cn/cn/guide/models/text/glm-5.2' }),
});

/**
 * @param {string} model
 * @param {Record<string, number>} [overrides]
 * @returns {number}
 */
export function getModelContextWindow(model, overrides = {}) {
  const value = overrides[model];
  return Number.isSafeInteger(value) && value >= 4096
    ? value
    : MODEL_CATALOG[model.toLowerCase()]?.contextWindow ?? 32_768;
}
