"use client";

import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from "recharts";
import type { SalesPhasePrediction } from "../../../lib/types";
import { COLORS, fmtTick, BrutalTooltip } from "./chart-primitives";

const PHASE_LABELS: Record<number, string> = { 1: "第1月", 2: "第2月", 3: "第3月", 4: "稳定期" };

export default function PredictionRangeChart({ phases }: { phases: SalesPhasePrediction[] }) {
  const data = phases.map((p) => ({
    label: PHASE_LABELS[p.monthIndex] ?? p.monthIndex,
    保守: p.conservative,
    基准: p.baseline,
    乐观: p.optimistic,
  }));

  return (
    <div className="h-52">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid stroke={COLORS.grid} vertical={false} />
          <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: COLORS.muted }} />
          <YAxis tickLine={false} axisLine={false} tick={{ fontSize: 10, fill: COLORS.muted }} tickFormatter={fmtTick} width={40} />
          <Tooltip
            content={
              <BrutalTooltip formatValue={(v) => `${Number(v).toLocaleString("zh-CN")} 单`} />
            }
          />
          <Bar dataKey="保守" fill={COLORS.blueSoft} stroke={COLORS.blue} strokeWidth={1} />
          <Bar dataKey="基准" fill={COLORS.blue} stroke={COLORS.ink} strokeWidth={1} />
          <Bar dataKey="乐观" fill={COLORS.purpleSoft} stroke={COLORS.purple} strokeWidth={1} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
