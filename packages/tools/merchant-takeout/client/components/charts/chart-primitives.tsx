"use client";

import { formatMoney } from "../../../lib/numbers";

export const COLORS = {
  lime: "#16A34A",
  limeSoft: "#DCFCE7",
  orange: "#FF8C00",
  orangeSoft: "#FFE3C2",
  blue: "#00BFFF",
  blueSoft: "#C9ECFF",
  purple: "#A855F7",
  purpleSoft: "#ECDDFF",
  yellow: "#FFE135",
  pink: "#FF1493",
  ink: "#0A0A0A",
  muted: "#7A7A7A",
  grid: "#E5E5E5",
};

export const SEG_COLORS = [COLORS.pink, COLORS.yellow, COLORS.blue, COLORS.lime, COLORS.orange, COLORS.purple, "#38BDF8", "#F472B6", "#A3E635", "#FB923C"];

export function fmtTick(v: number): string {
  const a = Math.abs(v);
  if (a >= 10000) return `${(v / 10000).toFixed(1)}万`;
  if (a >= 1000) return `${(v / 1000).toFixed(1)}k`;
  return `${Math.round(v)}`;
}

/** 自定义 tooltip：中文标签 + 格式化值，保留 brutal 风格 */
export function BrutalTooltip({
  active,
  payload,
  label,
  formatValue,
}: {
  active?: boolean;
  payload?: Array<{ name?: string; value?: number | string; color?: string; dataKey?: string | number }>;
  label?: string | number;
  formatValue?: (value: number, name?: string) => string;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const fmt = formatValue ?? ((v: number) => formatMoney(v));
  return (
    <div className="brutal bg-card px-3 py-2 text-xs border-2 border-border">
      {label !== undefined && <div className="font-bold mb-1">{label}</div>}
      {payload.map((entry, i) => (
        <div key={i} className="flex items-center gap-2 font-mono">
          <span className="w-2 h-2 shrink-0 border border-border" style={{ background: entry.color }} />
          <span className="text-muted-foreground">{entry.name}</span>
          <span className="ml-auto font-bold text-foreground">{fmt(Number(entry.value), entry.name)}</span>
        </div>
      ))}
    </div>
  );
}
