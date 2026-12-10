"use client";

import {
  ResponsiveContainer,
  ComposedChart,
  Area,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from "recharts";
import type { AnnualForecastDraft } from "../../../lib/types";
import { ORANGE, fmtTick, BrutalTooltip } from "./chart-primitives";

function monthLabel(calendarMonth: string): string {
  const m = Number(calendarMonth.split("-")[1]);
  return Number.isFinite(m) ? `${m}月` : calendarMonth;
}

export default function AnnualForecastChart({ months }: { months: AnnualForecastDraft["months"] }) {
  const data = months.map((m) => ({
    label: monthLabel(m.calendarMonth),
    conservative: m.conservative,
    baseline: m.baseline,
    range: Math.max(0, m.optimistic - m.conservative),
  }));

  return (
    <div className="h-56">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid stroke="#E7E5E4" vertical={false} />
          <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fontSize: 10, fill: "#78716C" }} interval={0} />
          <YAxis tickLine={false} axisLine={false} tick={{ fontSize: 10, fill: "#78716C" }} tickFormatter={fmtTick} width={40} />
          <Tooltip
            content={
              <BrutalTooltip
                formatValue={(v, name) =>
                  name === "基准" || name === "保守" || name === "乐观" ? `${Number(v).toLocaleString("zh-CN")} 单` : `${Number(v).toLocaleString("zh-CN")} 单`
                }
              />
            }
          />
          <Area yAxisId={0} dataKey="conservative" stackId="band" fill="transparent" stroke="none" name="保守" />
          <Area yAxisId={0} dataKey="range" stackId="band" fill={ORANGE[100]} stroke="none" name="区间" />
          <Line yAxisId={0} type="monotone" dataKey="baseline" name="基准" stroke={ORANGE[500]} strokeWidth={2} dot={{ r: 2, fill: ORANGE[600], strokeWidth: 0 }} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}
