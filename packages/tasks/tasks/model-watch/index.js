/**
 * model-watch 主入口：拉取全球模型清单 → 对比上次快照 → 产出今日更新报告 + 看板。
 * 不自动切换、不自动上线，只做观察与对比。
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fetchMarket } from "./fetcher.js";
import { generateDashboard } from "./generate-dashboard.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..", "..", "..");
const SETTINGS_DIR = path.join(ROOT, "data", "settings");
const DATA_DIR = path.join(ROOT, "data", "tasks", "model-watch");

const readJson = (p, fallback) => {
  try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return fallback; }
};

function readOurUsage() {
  const sel = readJson(path.join(SETTINGS_DIR, "selection.json"), {});
  const providers = readJson(path.join(SETTINGS_DIR, "providers.json"), {});
  return Object.entries(sel).map(([module, entry]) => ({
    module,
    provider: entry?.provider ?? "",
    model: entry?.model ?? "",
    enabled: providers[entry?.provider]?.enabled !== false,
  }));
}

export async function run() {
  console.log("=== 模型观察站 开始 ===");
  fs.mkdirSync(DATA_DIR, { recursive: true });

  const map = readJson(path.join(__dirname, "providers.map.json"), { providers: [] });
  let market;
  try {
    market = await fetchMarket(map);
  } catch (e) {
    console.error(`[FETCH] 拉取失败，回退上次 market.json: ${e.message}`);
    market = readJson(path.join(DATA_DIR, "market.json"), null);
  }
  fs.writeFileSync(path.join(DATA_DIR, "market.json"), JSON.stringify(market, null, 2));

  const snapshot = readJson(path.join(DATA_DIR, "snapshot.json"), null);
  const baseline = !snapshot;

  const prevMap = new Map((snapshot?.providers ?? []).map((p) => [p.key, new Set(p.models ?? [])]));

  const providers = (market?.providers ?? []).map((p) => {
    const prev = prevMap.get(p.key) ?? new Set();
    const models = p.models ?? [];
    return {
      ...p,
      added: baseline ? [] : models.filter((m) => !prev.has(m)),
      removed: baseline ? [] : [...prev].filter((m) => !models.includes(m)),
    };
  });

  const report = {
    generatedAt: new Date().toISOString(),
    baseline,
    ourUsage: readOurUsage(),
    providers,
    others: market?.others ?? [],
  };

  fs.writeFileSync(path.join(DATA_DIR, "report.json"), JSON.stringify(report, null, 2));
  fs.writeFileSync(
    path.join(DATA_DIR, "snapshot.json"),
    JSON.stringify({ providers: providers.map((p) => ({ key: p.key, models: p.models })) }, null, 2),
  );
  await generateDashboard(report, path.join(__dirname, "dashboard.html"));

  const changes = providers.reduce((n, p) => n + p.added.length + p.removed.length, 0);
  console.log(`=== 模型观察站 完成：${baseline ? "首次运行建立基线" : `今日变更 ${changes} 项`}，看板 /ai/tasks/model-watch ===`);
}
