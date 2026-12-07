"use client";

import { ArrowRight, Trash2, Store, MapPin, LineChart, Gamepad2, Copy } from "lucide-react";
import type { MerchantStore } from "../../lib/types";
import { getEffectiveCompletedLevels, LEVELS } from "../../lib/game";
import { STATUS_META } from "./meta";

interface StoreListProps {
  stores: MerchantStore[];
  onOpen: (id: string) => void;
  onOpenGame: (id: string) => void;
  onDelete: (id: string) => void;
  onCreate: () => void;
  onCopy: (store: MerchantStore) => void;
  batchMode?: boolean;
  selectedIds?: Set<string>;
  onToggleSelect?: (id: string) => void;
}

const fmtTime = (t: number) => new Date(t).toLocaleString("zh-CN", { hour12: false });

function levelSummary(store: MerchantStore): { done: number; next: string } {
  const done = getEffectiveCompletedLevels(store);
  const next = LEVELS.find((l) => !done.includes(l.id))?.name ?? "经营结算";
  return { done: done.length, next };
}

const STEPS = [
  { icon: Store, label: "选品类" },
  { icon: MapPin, label: "地图选址" },
  { icon: LineChart, label: "利润沙盘" },
] as const;

export default function StoreList({ stores, onOpen, onOpenGame, onDelete, onCreate, onCopy, batchMode, selectedIds, onToggleSelect }: StoreListProps) {
  if (stores.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center h-full py-10">
        <div className="relative w-full max-w-xl">
          <div
            className="absolute -top-3 -left-3 w-16 h-16 bg-blue-soft border-2 border-border hidden sm:block"
            style={{ boxShadow: "var(--shadow-sm)" }}
          />
          <div
            className="absolute -bottom-3 -right-3 w-14 h-14 bg-pink-soft border-2 border-border hidden sm:block"
            style={{ boxShadow: "var(--shadow-sm)" }}
          />

          <div className="brutal bg-card p-8 text-center">
            <div className="w-16 h-16 mx-auto border-2 border-border bg-yellow-soft flex items-center justify-center mb-4">
              <Store className="w-8 h-8" />
            </div>
            <div className="text-[10px] font-mono tracking-[0.25em] text-muted-foreground mb-2">
              YOUR FIRST TAKEOUT STORE
            </div>
            <h3 className="text-2xl font-black font-heading text-foreground">从一张开店草图开始</h3>
            <p className="text-sm text-muted-foreground mt-2 leading-relaxed">
              10 分钟模拟选址、成本、销量与利润，得到一份可执行的经营可行性判断。
            </p>

            <div className="flex items-center justify-center gap-2 mt-6 flex-wrap">
              {STEPS.map((s, i) => (
                <div key={s.label} className="flex items-center gap-2">
                  <div className="brutal-chip px-3 py-1.5 text-[11px] bg-card text-foreground">
                    <s.icon className="w-3.5 h-3.5" />
                    <span className="text-muted-foreground font-mono">0{i + 1}</span>
                    {s.label}
                  </div>
                  {i < STEPS.length - 1 && <ArrowRight className="w-3.5 h-3.5 text-muted-foreground/50" />}
                </div>
              ))}
            </div>

            <button
              onClick={onCreate}
              className="brutal-btn bg-primary text-primary-foreground px-6 py-3 text-sm font-black mt-8 inline-flex items-center gap-2"
            >
              创建第一家模拟店铺 <ArrowRight className="w-4 h-4" />
            </button>

            <div className="text-[11px] text-muted-foreground mt-5">
              可得到：启动资金 · 保本单量 · 回本周期 · AI 经营建议
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {stores.map((store) => {
        const meta = STATUS_META[store.status] || STATUS_META.simulation;
        const { done, next } = levelSummary(store);
        const checked = selectedIds?.has(store.id) ?? false;
        return (
          <div key={store.id} className={`brutal bg-card p-3 ${checked ? "ring-2 ring-primary" : ""}`}>
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0 flex-1">
                {batchMode && (
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => onToggleSelect?.(store.id)}
                    className="accent-foreground w-4 h-4 shrink-0"
                    aria-label={`选择 ${store.profile.name}`}
                  />
                )}
                <div className="w-9 h-9 shrink-0 border-2 border-border bg-orange-soft flex items-center justify-center text-base">
                  🏪
                </div>
                <div className="min-w-0">
                  <span className="text-sm font-black text-foreground truncate block">
                    {store.profile.name}
                  </span>
                  <div className="flex items-center flex-wrap gap-1.5 mt-1">
                    {store.profile.category && (
                      <span className="brutal-chip px-1.5 py-0 text-[10px] bg-card">{store.profile.category}</span>
                    )}
                    <span className={`brutal-chip px-1.5 py-0 text-[10px] ${meta.accent}`}>{meta.label}</span>
                    {store.profile.city && (
                      <span className="text-[10px] text-muted-foreground/70 font-mono">📍 {store.profile.city}</span>
                    )}
                    <span className="text-[10px] text-muted-foreground/70 font-mono">保存于 {fmtTime(store.updatedAt)}</span>
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-3 shrink-0">
                {!batchMode && (
                  <>
                    <div className="hidden sm:flex flex-col items-end gap-1">
                      <span className="text-[10px] text-muted-foreground font-mono">已通关 {done}/6</span>
                      <div className="w-20 h-2 border-2 border-border bg-muted overflow-hidden">
                        <div className="h-full bg-lime" style={{ width: `${(done / LEVELS.length) * 100}%` }} />
                      </div>
                      <span className="text-[10px] text-muted-foreground/70 font-mono">下一关：{next}</span>
                    </div>
                    <button
                      onClick={() => onOpenGame(store.id)}
                      className="brutal-btn bg-primary text-primary-foreground px-2.5 py-0.5 text-xs font-black inline-flex items-center gap-1"
                    >
                      <Gamepad2 className="w-3 h-3" /> 进入店铺
                    </button>
                    <button
                      onClick={() => onOpen(store.id)}
                      className="brutal-sm bg-card text-foreground px-2 py-0.5 text-xs font-bold inline-flex items-center gap-1"
                    >
                      数据 <ArrowRight className="w-3 h-3" />
                    </button>
                    <button
                      onClick={() => onCopy(store)}
                      className="brutal-sm bg-card text-foreground px-2 py-0.5 text-xs font-bold inline-flex items-center gap-1"
                    >
                      <Copy className="w-3 h-3" /> 复制
                    </button>
                    <button
                      onClick={() => onDelete(store.id)}
                      className="brutal-sm bg-destructive text-white px-2 py-0.5 text-xs font-bold inline-flex items-center gap-1"
                    >
                      <Trash2 className="w-3 h-3" /> 删除
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
