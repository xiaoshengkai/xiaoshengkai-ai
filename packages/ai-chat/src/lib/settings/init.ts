import { env } from "@/lib/utils/env";
import { readProviders, writeProviders, readSelection, writeSelection } from "./store";
import type { Providers, Selection } from "./types";
import { DEFAULT_IMAGE_MODEL, resolveSeedreamModel } from '@app/shared/llm/models.js';

const DEFAULT_PROVIDERS: Providers = {
  deepseek: {
    enabled: true,
    baseURL: env.DEEPSEEK_BASE_URL,
    apiKey: env.DEEPSEEK_API_KEY,
    models: { chat: "deepseek-v4-pro" },
  },
  minimax: {
    enabled: true,
    baseURL: env.MINIMAX_BASE_URL,
    apiKey: env.MINIMAX_API_KEY,
    models: { chat: "MiniMax-M4", text: "MiniMax-M4", image: "image-01", tts: "speech-2.8-hd" },
  },
  glm: {
    enabled: true,
    baseURL: env.GLM_BASE_URL,
    apiKey: env.GLM_API_KEY,
    models: { chat: "glm-5.2", embedding: "embedding-3" },
  },
  qwen: {
    enabled: true,
    baseURL: env.QWEN_BASE_URL,
    apiKey: env.QWEN_API_KEY,
    models: { chat: "qwen3.8-max", image: "qwen-image-3.0-pro", music: "fun-music-v1" },
  },
  volcengine: {
    enabled: true,
    baseURL: env.VOLCENGINE_BASE_URL,
    apiKey: env.VOLCENGINE_API_KEY,
    models: { image: env.VOLCENGINE_IMAGE_MODEL },
  },
};

const DEFAULT_SELECTION: Selection = {
  chat: { provider: "minimax", model: "MiniMax-M4" },
  media: { provider: "volcengine", model: DEFAULT_IMAGE_MODEL },
  vector: { provider: "glm", model: "embedding-3" },
  workflow: { provider: "deepseek", model: "deepseek-v4-pro", flashModel: "deepseek-flash" },
  tts: { provider: "minimax", model: "speech-2.8-hd" },
  music: { provider: "qwen", model: "fun-music-v1" },
  vision: { provider: "qwen", model: "qwen3.8-max" },
};

export function initSettings() {
  const existing = readProviders();
  if (Object.keys(existing).length === 0) {
    writeProviders(DEFAULT_PROVIDERS);
  } else {
    // ponytail: 迁移 — 补写缺失的默认 provider（如 qwen）
    let merged = false;
    for (const [key, cfg] of Object.entries(DEFAULT_PROVIDERS)) {
      if (!existing[key]) {
        existing[key] = cfg;
        merged = true;
      }
    }
    if (merged) writeProviders(existing);
  }

  // 已保存旧别名按原档位迁移；当前默认选择由本次配置更新为5.5，不每次启动覆盖用户选择。
  if (existing.volcengine?.models?.image) {
    const old = existing.volcengine.models.image;
    existing.volcengine.models.image = old === 'doubao-seedream-5-0-lite-260128' ? DEFAULT_IMAGE_MODEL : resolveSeedreamModel(old);
    writeProviders(existing);
  }

  // ponytail: MiniMax-M3 → MiniMax-M4（2026-12）：provider 默认模型与已保存 selection 全量迁移，不保留 M3
  let m4ProvMigrated = false;
  if (existing.minimax?.models) {
    for (const kind of ["chat", "text"] as const) {
      if (existing.minimax.models[kind] === "MiniMax-M3") {
        existing.minimax.models[kind] = "MiniMax-M4";
        m4ProvMigrated = true;
      }
    }
    if (m4ProvMigrated) writeProviders(existing);
  }

  const sel = readSelection();
  if (sel.media?.provider === 'volcengine') {
    sel.media.model = resolveSeedreamModel(sel.media.model);
    writeSelection(sel);
  }
  if (!sel.chat) {
    writeSelection({ ...DEFAULT_SELECTION, ...sel });
  }
  // ponytail: 旧 selection 缺 tts/music/preprocess, 补默认值
  if (sel.chat) {
    if (!sel.tts) sel.tts = { provider: "minimax", model: "speech-2.8-hd" };
    if (!sel.music) sel.music = { provider: "qwen", model: "fun-music-v1" };
    delete (sel as Record<string, unknown>).bgm;
    if (!sel.vision) sel.vision = { provider: "qwen", model: "qwen3.8-max" };
    if (!sel.workflow) sel.workflow = DEFAULT_SELECTION.workflow;
    writeSelection(sel);
  }
  // ponytail: MiniMax-M3 → MiniMax-M4（2026-12）：所有模块中 model/flashModel 为 M3 的迁移为 M4
  let m4SelMigrated = false;
  for (const key of Object.keys(sel) as (keyof Selection)[]) {
    const entry = sel[key];
    if (!entry) continue;
    if (entry.model === "MiniMax-M3") {
      sel[key] = { ...entry, model: "MiniMax-M4" };
      m4SelMigrated = true;
    }
    if (entry.flashModel === "MiniMax-M3") {
      sel[key] = { ...entry, flashModel: "MiniMax-M4" };
      m4SelMigrated = true;
    }
  }
  if (m4SelMigrated) writeSelection(sel);

  // ponytail: 旧默认 model 升级 (v0.8.1 glm-5 → v0.8.2 glm-5.2)
  let upgraded = false;
  for (const key of ["chat", "workflow", "media"] as const) {
    if (sel[key]?.model === "glm-5") {
      sel[key] = { ...sel[key], model: "glm-5.2" };
      upgraded = true;
    }
  }
  if (upgraded) writeSelection(sel);

  // ponytail: DeepSeek 旧 flash 模型名下线 → deepseek-flash（vision 的多模态模型 + workflow 轻量档）
  let flashMigrated = false;
  if (sel.vision?.model === "deepseek-v4-flash-vision-exp") {
    sel.vision = { ...sel.vision, model: "deepseek-flash" };
    flashMigrated = true;
  }
  if (sel.workflow?.flashModel === "deepseek-v4-flash") {
    sel.workflow = { ...sel.workflow, flashModel: "deepseek-flash" };
    flashMigrated = true;
  }
  if (flashMigrated) writeSelection(sel);
}
