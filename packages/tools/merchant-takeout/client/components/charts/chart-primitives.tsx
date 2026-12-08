"use client";

import { formatMoney } from "../../../lib/numbers";

/**
 * 统一图表色板：橙色单色系 + 黑灰中性色。
 * 区分数据靠深浅 / 虚实线 / 透明度 / 点形状，不靠不同色相，保证协调。
 */
export const ORANGE = {
  50: "#FFF7ED",
  100: "#FED7AA",
  200: "#FDBA74",
  300: "#FB923C",
  400: "#F97316",
  500: "#EA580C",
  600: "#C2410C",
  700: "#9A3412",
};

export const NEUTRAL = {
  ink: "#111827",
  muted: "#78716C",
  grid: "#E7E5E4",
  border: "#000000",
};

export const COLORS = {
  primary: ORANGE[500], // 主数据 / 基准
  primaryDark: ORANGE[600],
  secondary: ORANGE[300],
  conservative: ORANGE[100], // 保守预测（最浅）
  optimistic: ORANGE[200], // 乐观预测
  band: ORANGE[50], // 预测区间背景
  loss: ORANGE[700], // 亏损 / 风险（焦橙）
  marker: NEUTRAL.ink, // 当前方案 / 关键标记
  ink: NEUTRAL.ink,
  muted: NEUTRAL.muted,
  grid: NEUTRAL.grid,
  border: NEUTRAL.border,
};

/** 成本构成分段：橙色由浅到深，最后一段用中性灰表示「其他」 */
export const SEG_COLORS = [ORANGE[100], ORANGE[200], ORANGE[300], ORANGE[400], ORANGE[500], ORANGE[600]];
export const SEG_OTHER_COLOR = "#D6D3D1";

export function fmtTick(v: number): string {
  const a = Math.abs(v);
  if (a >= 10000) return `${(v / 10000).toFixed(1)}万`;
  if (a >= 1000) return `${(v / 1000).toFixed(1)}k`;
  return `${Math.round(v)}`;
}

/** 自定义 tooltip：中文标签 + 格式化值，保留 brutal 风格；hideKeys 过滤内部字段（如瀑布图的 start） */
export function BrutalTooltip({
  active,
  payload,
  label,
  formatValue,
  hideKeys,
}: {
  active?: boolean;
  payload?: Array<{ name?: string; value?: number | string; color?: string; dataKey?: string | number }>;
  label?: string | number;
  formatValue?: (value: number, name?: string) => string;
  hideKeys?: string[];
}) {
  if (!active || !payload || payload.length === 0) return null;
  const fmt = formatValue ?? ((v: number) => formatMoney(v));
  const visible = payload.filter((e) => !(hideKeys ?? []).includes(String(e.dataKey ?? e.name)));
  return (
    <div className="brutal bg-card px-3 py-2 text-xs border-2 border-border">
      {label !== undefined && <div className="font-bold mb-1">{label}</div>}
      {visible.map((entry, i) => (
        <div key={i} className="flex items-center gap-2 font-mono">
          <span className="w-2 h-2 shrink-0 border border-border" style={{ background: entry.color }} />
          <span className="text-muted-foreground">{entry.name}</span>
          <span className="ml-auto font-bold text-foreground">{fmt(Number(entry.value), entry.name)}</span>
        </div>
      ))}
    </div>
  );
}
