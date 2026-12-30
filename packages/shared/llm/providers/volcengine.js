import { getApiKey, getBaseUrl, getProviderModel } from "../config.js";
import { withTimeout } from "../../utils.js";
import { DEFAULT_IMAGE_MODEL, resolveSeedreamModel, SEEDREAM_MODELS } from '../models.js';

// aspectRatio → 2K 档宽高像素（Seedream 5.0 flash，方式2 指定 WxH）
const ASPECT_TO_SIZE = {
  "1:1": "2048x2048",
  "4:3": "2304x1728",
  "3:4": "1728x2304",
  "16:9": "2848x1600",
  "9:16": "1600x2848",
  "3:2": "2496x1664",
  "2:3": "1664x2496",
  "21:9": "3136x1344",
};

async function generateOne(prompt, { apiKey, baseURL, model, size, image_url, watermark, seed, background }) {
  const body = {
    model,
    prompt,
    size,
    output_format: "png",
    response_format: "url",
    watermark,
    stream: false,
  };
  if (background) body.background = background;
  if (image_url) body.image = image_url;
  if (seed !== undefined) body.seed = seed;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 120000);

  try {
    const res = await withTimeout(fetch(`${baseURL}/images/generations`, {
      method: "POST",
      signal: controller.signal,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify(body),
    }), 120000, "Volcengine 图片生成");
    const data = await withTimeout(res.json(), 30000, "Volcengine 响应解析");
    if (!res.ok) {
      throw new Error(data?.error?.message || data?.message || `Volcengine 图片生成失败 (${res.status})`);
    }
    const urls = (data.data || []).map(d => d.url).filter(Boolean);
    if (urls.length === 0) throw new Error("未获取到图片 URL");
    return urls[0];
  } catch (err) {
    if (err.name === "AbortError") throw new Error("图片生成超时（120s）");
    throw err;
  } finally {
    clearTimeout(timeout);
  }
}

export async function generateImage(prompt, { aspectRatio = "1:1", model, image_url, n = 1, watermark = false, seed, background } = {}) {
  const apiKey = getApiKey("volcengine", "VOLCENGINE_API_KEY");
  if (!apiKey) throw new Error("未配置 VOLCENGINE_API_KEY");

  const baseURL = getBaseUrl("volcengine", "VOLCENGINE_BASE_URL", "https://ark.cn-beijing.volces.com/api/v3");
  const actualModel = resolveSeedreamModel(model || getProviderModel("volcengine", "image", "VOLCENGINE_IMAGE_MODEL", DEFAULT_IMAGE_MODEL));
  if (background && !['transparent', 'opaque'].includes(background)) throw new Error('无效背景参数');
  if (background === 'transparent' && !SEEDREAM_MODELS.find(entry => entry.model === actualModel)?.transparent) throw new Error('当前型号未确认支持透明背景，请选择 Seedream 5.5');
  if (!Number.isInteger(n) || n < 1 || n > 9) throw new Error('图片数量必须为1-9的整数');
  const size = ASPECT_TO_SIZE[aspectRatio] || "2048x2048";

  // ponytail: Seedream 5.0 pro/flash/5.5 不支持 sequential_image_generation（仅 4.0 支持），多图逐张请求，seed 递增保证不重样
  const count = Math.max(1, n);
  const urls = [];
  for (let i = 0; i < count; i++) {
    const url = await generateOne(prompt, {
      apiKey,
      baseURL,
      model: actualModel,
      size,
      image_url,
      watermark,
      background,
      seed: seed !== undefined && count > 1 ? seed + i : seed,
    });
    urls.push(url);
  }
  return urls;
}
