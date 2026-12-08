"use client";

import {
  ResponsiveContainer,
  BarChart,
  Bar,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from "recharts";
import type { WaterfallStep } from "../../../lib/chart-data";
import { formatMoney } from "../../../lib/numbers";
import { COLORS, ORANGE, fmtTick, BrutalTooltip } from "./chart-primitives";

function colorOf(kind: WaterfallStep["kind"]): string {
  if (kind === "income") return ORANGE[500];
  if (kind === "cost") return ORANGE[200];
  return COLORS.marker;
}

export default function BasketWaterfallChart({ steps }: { steps: WaterfallStep[] }) {
  const data = steps.map((s) => ({
    label: s.label,
    start: s.start,
    delta: s.end - s.start,
    kind: s.kind,
  }));

  return (
    <div className="h-56">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid stroke={COLORS.grid} vertical={false} />
          <XAxis dataKey="label" interval={0} tickLine={false} axisLine={false} tick={{ fontSize: 9, fill: COLORS.muted }} />
          <YAxis tickLine={false} axisLine={false} tick={{ fontSize: 10, fill: COLORS.muted }} tickFormatter={fmtTick} width={44} />
          <Tooltip
            content={
              <BrutalTooltip
                hideKeys={["start"]}
                formatValue={(v, name) => (name === "变化额" ? `${Number(v) >= 0 ? "+" : ""}${formatMoney(v)}` : formatMoney(v))}
              />
            }
          />
          <Bar dataKey="start" stackId="w" fill="transparent" />
          <Bar dataKey="delta" stackId="w" name="变化额" stroke={COLORS.ink} strokeWidth={1}>
            {data.map((d, i) => (
              <Cell key={i} fill={colorOf(d.kind)} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
