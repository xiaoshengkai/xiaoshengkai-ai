"use client";

import type { WaterfallStep } from "../../../lib/chart-data";
import { formatMoney } from "../../../lib/numbers";
import { paddedDomain, linearScale, niceTicks } from "./svg-utils";

const C = {
  income: "#16A34A",
  cost: "#FF8C00",
  total: "#A855F7",
  ink: "#0A0A0A",
  muted: "#7A7A7A",
  grid: "#E5E5E5",
};

function fmtTick(v: number): string {
  const a = Math.abs(v);
  if (a >= 10000) return `${(v / 10000).toFixed(1)}万`;
  if (a >= 1000) return `${(v / 1000).toFixed(1)}k`;
  return `${Math.round(v)}`;
}

export default function BasketWaterfallChart({ steps }: { steps: WaterfallStep[] }) {
  const values = steps.flatMap((s) => [s.start, s.end]);
  const domain = paddedDomain(values, 0.08);
  const W = 360;
  const H = 210;
  const ML = 44;
  const MR = 8;
  const MT = 10;
  const MB = 34;
  const innerW = W - ML - MR;
  const y = linearScale(domain.min, domain.max, H - MB, MT);
  const x = (i: number) => ML + (steps.length <= 1 ? innerW / 2 : (i / (steps.length - 1)) * innerW);
  const ticks = niceTicks(domain.min, domain.max, 4);
  const barW = steps.length > 1 ? (innerW / steps.length) * 0.5 : 30;
  const yZero = y(0);

  const color = (s: WaterfallStep) => (s.kind === "income" ? C.income : s.kind === "cost" ? C.cost : C.total);

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto">
      {ticks.map((t) => (
        <g key={t}>
          <line x1={ML} x2={W - MR} y1={y(t)} y2={y(t)} stroke={C.grid} strokeWidth={1} />
          <text x={ML - 4} y={y(t) + 3} textAnchor="end" fontSize={8} fill={C.muted}>{fmtTick(t)}</text>
        </g>
      ))}
      <line x1={ML} x2={W - MR} y1={yZero} y2={yZero} stroke={C.ink} strokeWidth={1} />

      {steps.map((s, i) => {
        const cx = x(i);
        const top = Math.min(s.start, s.end);
        const bottom = Math.max(s.start, s.end);
        const yTop = y(top);
        const yBottom = y(bottom);
        const fill = color(s);
        const prevEnd = i > 0 ? y(steps[i - 1].end) : yTop;
        return (
          <g key={s.key}>
            {i > 0 && <line x1={x(i - 1)} x2={cx} y1={prevEnd} y2={yTop} stroke={C.muted} strokeDasharray="2 2" strokeWidth={1} />}
            <rect x={cx - barW / 2} y={yTop} width={barW} height={Math.max(1, yBottom - yTop)} fill={fill} stroke={C.ink} strokeWidth={1} />
            <text x={cx} y={yTop - 3} textAnchor="middle" fontSize={7} fill={C.muted}>{s.label}</text>
          </g>
        );
      })}

      {steps.length > 0 && (
        <text x={x(steps.length - 1)} y={H - MB + 14} textAnchor="middle" fontSize={8} fill={C.total}>
          {formatMoney(steps[steps.length - 1].end)}
        </text>
      )}
    </svg>
  );
}
