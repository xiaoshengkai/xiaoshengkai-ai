"use client";

import { BASE } from "@/lib/utils/utils";
import { useCallback } from "react";

type Availability = "api" | "plan" | "both";

interface ModelOption {
  id: string;
  label: string;
  model?: string;
  multimodal?: boolean;
  availability: Availability;
}

const MODULE_OPTIONS: Record<string, { label: string; icon: string; providers: ModelOption[] }> = {
  chat: {
    label: "聊天模型",
    icon: "💬",
    providers: [
      { id: "deepseek", label: "DeepSeek (自动路由)", model: "deepseek-v4-pro", multimodal: false, availability: "both" },
      { id: "minimax", label: "MiniMax M3", model: "MiniMax-M3", multimodal: true, availability: "both" },
      { id: "glm", label: "GLM-5.2", model: "glm-5.2", multimodal: false, availability: "both" },
      { id: "qwen", label: "Qwen3.8-Max", model: "qwen3.8-max", multimodal: true, availability: "both" },
      { id: "qwen", label: "Qwen3.8-Flash", model: "qwen3.8-flash", multimodal: true, availability: "both" },
    ],
  },
  media: {
    label: "图片生成",
    icon: "🖼️",
    providers: [
      { id: "minimax", label: "MiniMax image-01", model: "image-01", availability: "both" },
      { id: "qwen", label: "Qwen-Image-3.0-Pro", model: "qwen-image-3.0-pro", availability: "both" },
      { id: "volcengine", label: "Doubao Seedream 5.0 Flash", model: "doubao-seedream-5.0-flash", availability: "both" },
      { id: "volcengine", label: "Doubao Seedream 5.0 Pro", model: "doubao-seedream-5.0-pro", availability: "both" },
      { id: "volcengine", label: "Doubao Seedream 5.5", model: "doubao-seedream-5.5", availability: "both" },
    ],
  },
  vision: {
    label: "视觉评估",
    icon: "👁️",
    providers: [
      { id: "minimax", label: "MiniMax M3", model: "MiniMax-M3", availability: "both" },
      { id: "deepseek", label: "DeepSeek Flash (多模态)", model: "deepseek-flash", availability: "both" },
      { id: "qwen", label: "Qwen3.8-Max", model: "qwen3.8-max", availability: "both" },
      { id: "qwen", label: "Qwen3.8-Flash", model: "qwen3.8-flash", availability: "both" },
      { id: "qwen", label: "Qwen3-VL-Flash", model: "qwen3-vl-flash", availability: "api" },
    ],
  },
  vector: {
    label: "向量模型",
    icon: "📊",
    providers: [
      { id: "glm", label: "智谱 embedding-3", model: "embedding-3", availability: "both" },
    ],
  },
  workflow: {
    label: "MCP/工作流/定时任务",
    icon: "🔧",
    providers: [
      { id: "deepseek", label: "DeepSeek Pro (自动路由)", model: "deepseek-v4-pro", multimodal: false, availability: "both" },
      { id: "minimax", label: "MiniMax M3", model: "MiniMax-M3", multimodal: true, availability: "both" },
      { id: "glm", label: "GLM-5.2", model: "glm-5.2", multimodal: false, availability: "both" },
      { id: "qwen", label: "Qwen3.8-Max", model: "qwen3.8-max", multimodal: true, availability: "both" },
      { id: "qwen", label: "Qwen3.8-Flash", model: "qwen3.8-flash", multimodal: true, availability: "both" },
    ],
  },
  tts: {
    label: "TTS 语音合成",
    icon: "🎙️",
    providers: [
      { id: "minimax", label: "MiniMax speech-2.8-hd", model: "speech-2.8-hd", availability: "both" },
    ],
  },
  music: {
    label: "音乐生成",
    icon: "🎵",
    providers: [
      { id: "qwen", label: "Fun-Music V1", model: "fun-music-v1", availability: "api" },
    ],
  },
};

interface ModuleSelectorProps {
  module: string;
  current: { provider: string; model: string };
  onChange: (module: string, provider: string, model: string) => void;
  disabled?: boolean;
  statusByProvider?: Record<string, { available: boolean | null }> | null;
}

function statusDot(available?: boolean | null) {
  if (available === true) return "🟢";
  if (available === false) return "🔴";
  return "⚪";
}

export default function ModuleSelector({ module, current, onChange, disabled, statusByProvider }: ModuleSelectorProps) {
  const info = MODULE_OPTIONS[module];
  if (!info) return null;

  return (
    <div className="brutal bg-card p-3">
      <div className="flex items-center gap-2 mb-2">
        <span className="text-sm">{info.icon}</span>
        <h3 className="text-xs font-bold text-foreground">{info.label}</h3>
      </div>
      <div className="space-y-1">
        {info.providers.map((opt) => {
          const selected = current.provider === opt.id && (opt.model ? current.model === opt.model : true);
          return (
            <button
              key={`${opt.id}-${opt.model || ""}`}
              onClick={() => onChange(module, opt.id, opt.model || "")}
              disabled={disabled}
              className={`w-full text-left px-3 py-2 text-xs font-mono cursor-pointer border-2 transition-colors flex items-start gap-2
                ${selected
                  ? "bg-primary text-white border-primary"
                  : "bg-transparent text-muted-foreground border-border hover:bg-muted"}`}
              style={selected ? { boxShadow: "var(--shadow-sm)" } : {}}
            >
              <div className="flex-1 min-w-0">
                <div className="font-bold truncate">
                  {statusByProvider && <span className="mr-1">{statusDot(statusByProvider[opt.id]?.available)}</span>}
                  {opt.label}
                </div>
                {opt.model && <div className="text-[10px] opacity-70 truncate mt-0.5">{opt.model}</div>}
              </div>
              {opt.multimodal && (
                <span className="shrink-0 self-start px-1.5 py-0.5 text-[10px] bg-purple-soft text-foreground border-2 border-purple font-bold">
                  多模态
                </span>
              )}
              {opt.availability === "api" && (
                <span className="shrink-0 self-start px-1.5 py-0.5 text-[10px] bg-orange-soft text-foreground border-2 border-orange font-bold">
                  仅 API 支持
                </span>
              )}
              {opt.availability === "plan" && (
                <span className="shrink-0 self-start px-1.5 py-0.5 text-[10px] bg-blue-soft text-foreground border-2 border-blue font-bold">
                  仅 Coding Plan 支持
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}