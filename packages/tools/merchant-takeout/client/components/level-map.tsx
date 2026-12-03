"use client";

import { ArrowLeft, ArrowRight, Check, ClipboardList, Gamepad2, Lock, Trophy } from "lucide-react";
import type { MerchantStore, MerchantLevelId } from "../../lib/types";
import { LEVELS, getLevelReadiness, getEffectiveCompletedLevels, canOpenBusinessResult } from "../../lib/game";
import { STATUS_META } from "./meta";
import { LEVEL_ICONS } from "./level-icons";
import EvidenceSummary from "./evidence-summary";

interface LevelMapProps {
  store: MerchantStore;
  onOpenLevel: (level: MerchantLevelId) => void;
  onOpenResult: () => void;
  onOpenGame: () => void;
  onBack: () => void;
  onUpdate: (next: MerchantStore) => void;
}

export default function LevelMap({ store, onOpenLevel, onOpenResult, onOpenGame, onBack, onUpdate }: LevelMapProps) {
  const meta = STATUS_META[store.status] || STATUS_META.simulation;
  const effective = getEffectiveCompletedLevels(store);
  const doneSet = new Set(effective);
  const nextLevel = LEVELS.find((l) => !doneSet.has(l.id))?.id ?? null;
  const resultOpen = canOpenBusinessResult(store);

  return (
    <div className="flex flex-col gap-4 p-4">
      {/* 头部 */}
      <div className="brutal bg-card p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-lg font-black font-heading text-foreground truncate">{store.profile.name}</h2>
            <div className="flex items-center flex-wrap gap-1.5 mt-1.5">
              <span className={`brutal-chip px-2 py-0.5 text-[11px] ${meta.accent}`}>{meta.label}</span>
              {store.profile.category && (
                <span className="brutal-chip px-2 py-0.5 text-[11px] bg-card">{store.profile.category}</span>
              )}
              {store.profile.city && (
                <span className="text-xs text-muted-foreground font-mono">📍 {store.profile.city}</span>
              )}
            </div>
          </div>
          <button
            onClick={onBack}
            className="brutal-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold bg-card text-foreground shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> 返回列表
          </button>
        </div>
      </div>

      {/* 数据可信度 */}
      <EvidenceSummary store={store} onUpdate={onUpdate} />

      {/* 模式切换：经营现场 / 数据工作台 */}
      <div className="brutal bg-card p-2 flex items-center gap-1.5">
        <button
          onClick={onOpenGame}
          className="brutal-btn flex-1 px-3 py-2 text-sm font-black bg-primary text-primary-foreground inline-flex items-center justify-center gap-1.5 cursor-pointer"
        >
          <Gamepad2 className="w-4 h-4" /> 经营现场
        </button>
        <span className="brutal-chip px-3 py-2 text-sm font-bold bg-muted text-muted-foreground inline-flex items-center gap-1.5">
          <ClipboardList className="w-4 h-4" /> 数据工作台
        </span>
      </div>

      {/* 总进度 */}
      <div className="brutal bg-card p-4">
        <div className="flex items-center justify-between gap-3 mb-2">
          <span className="text-sm font-bold text-foreground">开店进度</span>
          <span className="text-xl font-black text-foreground font-mono">
            {doneSet.size}<span className="text-sm text-muted-foreground">/6</span>
          </span>
        </div>
        <div className="h-3 border-2 border-border bg-muted overflow-hidden mb-2">
          <div className="h-full bg-lime" style={{ width: `${(doneSet.size / LEVELS.length) * 100}%` }} />
        </div>
        <div className="text-xs text-muted-foreground">
          {nextLevel
            ? `推荐下一关：${LEVELS.find((l) => l.id === nextLevel)?.name}`
            : "主线已通关，可进入经营结算"}
        </div>
      </div>

      {/* 关卡路径 */}
      <div className="space-y-3">
        {LEVELS.map((level, i) => {
          const readiness = getLevelReadiness(store, level.id);
          const done = doneSet.has(level.id);
          const Icon = LEVEL_ICONS[level.icon];
          const isNext = level.id === nextLevel;
          return (
            <div key={level.id} className="flex items-stretch gap-3">
              <div className="flex flex-col items-center">
                <div
                  className={`w-9 h-9 border-2 border-border flex items-center justify-center shrink-0 ${done ? "bg-lime text-foreground" : isNext ? level.accent : "bg-muted text-muted-foreground"}`}
                >
                  {done ? <Check className="w-4 h-4" /> : <Icon className="w-4 h-4" />}
                </div>
                {i < LEVELS.length - 1 && <div className={`w-0.5 flex-1 min-h-6 my-1 ${done ? "bg-lime" : "bg-muted"}`} />}
              </div>

              <button
                onClick={() => onOpenLevel(level.id)}
                className={`brutal bg-card p-3 flex-1 text-left cursor-pointer flex items-center justify-between gap-3 ${isNext ? "ring-2 ring-primary" : ""}`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-mono text-muted-foreground">0{level.id}</span>
                    <span className="text-sm font-black text-foreground">{level.name}</span>
                    {done && <span className="brutal-chip px-1.5 py-0 text-[10px] bg-lime-soft">已通关</span>}
                    {isNext && !done && (
                      <span className="brutal-chip px-1.5 py-0 text-[10px] bg-yellow-soft">推荐</span>
                    )}
                  </div>
                  <div className="text-[11px] text-muted-foreground mt-0.5">{level.goal}</div>
                  <div className="flex items-center gap-2 mt-1.5">
                    <div className="w-24 h-2 border-2 border-border bg-muted overflow-hidden">
                      <div className="h-full bg-lime" style={{ width: `${(readiness.completedTasks / readiness.totalTasks) * 100}%` }} />
                    </div>
                    <span className="text-[11px] font-mono text-muted-foreground">
                      {readiness.completedTasks}/{readiness.totalTasks}
                    </span>
                  </div>
                </div>
                <ArrowRight className="w-4 h-4 text-muted-foreground shrink-0" />
              </button>
            </div>
          );
        })}
      </div>

      {/* 经营结算入口 */}
      <button
        onClick={onOpenResult}
        disabled={!resultOpen}
        className={`brutal p-4 flex items-center justify-between gap-3 text-left ${resultOpen ? "bg-foreground text-background cursor-pointer" : "bg-card cursor-not-allowed opacity-70"}`}
      >
        <div>
          <div className="flex items-center gap-2">
            <Trophy className="w-4 h-4" />
            <span className="text-sm font-black">经营结算</span>
          </div>
          <div className="text-[11px] mt-0.5 opacity-80">
            完整经营沙盘 · AI 报告 · 方案快照
          </div>
        </div>
        {resultOpen ? <ArrowRight className="w-4 h-4" /> : <Lock className="w-4 h-4" />}
      </button>
    </div>
  );
}
