"use client";

import { Trophy, ArrowRight, MapPin, AlertTriangle } from "lucide-react";
import type { MerchantStore, MerchantLevelId } from "../../lib/types";
import { getLevelMeta, getLevelMetrics, type MetricFormat } from "../../lib/game";
import { formatMoney } from "../../lib/numbers";
import { LEVEL_ICONS } from "./level-icons";

function fmtValue(v: number | null, format: MetricFormat): string {
  if (v === null) return "—";
  if (format === "money") return formatMoney(v);
  if (format === "percent") return `${v.toFixed(2)}%`;
  return v.toLocaleString("zh-CN", { maximumFractionDigits: 0 });
}

interface LevelResultProps {
  store: MerchantStore;
  baseline: MerchantStore;
  level: MerchantLevelId;
  onNext: () => void;
  onMap: () => void;
}

export default function LevelResult({ store, baseline, level, onNext, onMap }: LevelResultProps) {
  const meta = getLevelMeta(level);
  const after = getLevelMetrics(store, level);
  const before = getLevelMetrics(baseline, level);
  const isLast = level === 6;

  const contrib = after.find((m) => m.label.includes("贡献利润"));
  const lossRisk = (level === 4 || level === 5) && contrib && contrib.value !== null && contrib.value <= 0;

  return (
    <div className="flex flex-col items-center gap-4 p-4 max-w-xl mx-auto">
      <div className="flex flex-col items-center mt-6">
        <div className="w-16 h-16 border-2 border-border bg-lime-soft flex items-center justify-center rotate-[-6deg]">
          <Trophy className="w-8 h-8" />
        </div>
        <div className="text-[10px] font-mono tracking-[0.25em] text-muted-foreground mt-3">LEVEL CLEARED</div>
        <h2 className="text-2xl font-black font-heading text-foreground mt-1">{meta.name} 通关</h2>
      </div>

      <div className="brutal bg-card p-4 w-full space-y-3">
        {after.map((m, i) => {
          const b = before[i];
          const changed = b && m.value !== null && b.value !== null && b.value !== m.value;
          return (
            <div
              key={m.label}
              className="flex items-center justify-between gap-3 border-b-2 border-muted last:border-0 pb-2 last:pb-0"
            >
              <span className="text-xs text-muted-foreground">{m.label}</span>
              <div className="flex items-center gap-2 font-mono text-sm font-bold">
                {changed && b && b.value !== null ? (
                  <>
                    <span className="text-muted-foreground line-through">{fmtValue(b.value, m.format)}</span>
                    <ArrowRight className="w-3 h-3 text-muted-foreground" />
                  </>
                ) : null}
                <span className="text-foreground">{fmtValue(m.value, m.format)}</span>
              </div>
            </div>
          );
        })}
      </div>

      {lossRisk && (
        <div className="brutal bg-orange-soft p-3 flex items-start gap-2 text-xs text-foreground w-full">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          单均贡献利润 ≤ 0，卖得越多亏得越多，请调整价格或成本。
        </div>
      )}

      <div className="flex items-center gap-2 w-full">
        <button
          onClick={onMap}
          className="brutal-btn flex-1 px-3 py-2 text-sm font-bold bg-card text-foreground inline-flex items-center justify-center gap-1.5"
        >
          <MapPin className="w-3.5 h-3.5" /> 返回地图
        </button>
        <button
          onClick={onNext}
          className="brutal-btn flex-1 px-3 py-2 text-sm font-black bg-primary text-primary-foreground inline-flex items-center justify-center gap-1.5"
        >
          {isLast ? "查看经营结算" : "进入下一关"} <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}
