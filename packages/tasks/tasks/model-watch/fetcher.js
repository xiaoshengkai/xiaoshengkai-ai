/**
 * model-watch fetcher：拉取全球模型清单。
 * - 我们接入的 provider：走原生 OpenAI 兼容 /models（providers.json 的 baseURL + apiKey），失败降级 OpenRouter 前缀。
 * - OpenRouter 公开 /models（无需 key）：全球 64 家 / 数百模型，作为全景与其他 provider 的兜底。
 * 输出 market.json（含 fetchedAt 与每家 source 标记），不落 catalog（已废弃）。
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..", "..", "..");
const SETTINGS_DIR = path.join(ROOT, "data", "settings");
const DATA_DIR = path.join(ROOT, "data", "tasks", "model-watch");

const OPENROUTER_MODELS_URL = "https://openrouter.ai/api/v1/models";

const readJson = (p, fallback) => {
  try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return fallback; }
};

async function fetchJson(url, headers = {}) {
  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

function listModelIds(payload) {
  const data = payload?.data ?? payload;
  if (!Array.isArray(data)) return [];
  return data.map((m) => typeof m === "string" ? m : m.id).filter(Boolean).map(String);
}

// 拉我们 provider 的原生 /models，返回 id 数组；失败返回 null
async function fetchNativeModels(provider) {
  try {
    const cfg = readJson(path.join(SETTINGS_DIR, "providers.json"), {})[provider];
    if (!cfg?.apiKey || cfg.enabled === false) return null;
    const base = (cfg.baseURL || "").replace(/\/+$/, "");
    const ids = listModelIds(await fetchJson(`${base}/models`, { Authorization: `Bearer ${cfg.apiKey}` }));
    return ids.length ? ids : null;
  } catch {
    return null;
  }
}

async function fetchOpenRouter() {
  const payload = await fetchJson(OPENROUTER_MODELS_URL);
  const data = payload?.data ?? payload;
  const groups = new Map();
  if (Array.isArray(data)) {
    for (const m of data) {
      const id = String(m.id ?? "");
      const prefix = id.split("/")[0];
      if (!prefix) continue;
      if (!groups.has(prefix)) groups.set(prefix, []);
      groups.get(prefix).push(id);
    }
  }
  return groups;
}

export async function fetchMarket(map) {
  const openrouter = await fetchOpenRouter();

  const providers = [];
  for (const entry of map.providers ?? []) {
    const nativeIds = entry.native ? await fetchNativeModels(entry.key) : null;
    const orIds = openrouter.get(entry.openrouter) ?? [];
    providers.push({
      key: entry.key,
      label: entry.label,
      models: nativeIds ?? orIds,
      source: nativeIds ? "native" : orIds.length ? "openrouter" : "none",
      openrouterPrefix: entry.openrouter,
    });
  }

  // 其余 provider（我们未接入的）作为全球其他，折叠展示
  const ours = new Set((map.providers ?? []).map((p) => p.openrouter));
  const others = [...openrouter.entries()]
    .filter(([prefix]) => !ours.has(prefix))
    .map(([prefix, ids]) => ({ prefix, count: ids.length, sample: ids.slice(0, 3) }))
    .sort((a, b) => b.count - a.count);

  return { fetchedAt: new Date().toISOString(), providers, others };
}

export async function run() {
  const map = readJson(path.join(__dirname, "providers.map.json"), { providers: [] });
  const market = await fetchMarket(map);
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(path.join(DATA_DIR, "market.json"), JSON.stringify(market, null, 2));
  console.log(`[FETCH] 拉取完成：接入 ${market.providers.length} 家，全球其他 ${market.others.length} 家`);
  return market;
}
