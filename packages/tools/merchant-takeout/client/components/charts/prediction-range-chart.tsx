"use client";

import type { SalesPhasePrediction } from "../../../lib/types";
import { linearScale, niceTicks } from "./svg-utils";

const C = {
  range: "#C9ECFF",
  rangeEdge: "#00BFFF",
  baseline: "#A855F7",
  promo: "#FFE135",
  ink: "#0A0A0A",
  muted: "#7A7A7A",
  grid: "#E5E5E5",
};

function fmtTick(v: number): string {
  return v >= 1000 ? `${(v / 1000).toFixed(1)}k` : `${Math.round(v)}`;
}

const PHASE_LABELS: Record<number, string> = { 1: "第1月", 2: "第2月", 3: "第3月", 4: "稳定期" };

export default function PredictionRangeChart({ phases }: { phases: SalesPhasePrediction[] }) {
  const max = Math.max(1, ...phases.map((p) => Math.max(p.optimistic, p.promotionOrders)));
  const W = 360;
  const H = 190;
  const ML = 40;
  const MR = 8;
  const MT = 12;
  const MB = 26;
  const innerW = W - ML - MR;
  const y = linearScale(0, max, H - MB, MT);
  const x = (i: number) => ML + (phases.length <= 1 ? innerW / 2 : (i / (phases.length - 1)) * innerW);
  const ticks = niceTicks(0, max, 4);
  const bandW = phases.length > 1 ? (innerW / phases.length) * 0.4 : 30;

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto">
      {ticks.map((t) => (
        <g key={t}>
          <line x1={ML} x2={W - MR} y1={y(t)} y2={y(t)} stroke={C.grid} strokeWidth={1} />
          <text x={ML - 4} y={y(t) + 3} textAnchor="end" fontSize={8} fill={C.muted}>{fmtTick(t)}</text>
        </g>
      ))}

      {phases.map((p, i) => {
        const cx = x(i);
        const yLow = y(p.conservative);
        const yHigh = y(p.optimistic);
        const yBase = y(p.baseline);
        const yPromo = y(p.promotionOrders);
        return (
          <g key={p.monthIndex}>
            <rect x={cx - bandW / 2} y={yHigh} width={bandW} height={Math.max(1, yLow - yHigh)} fill={C.range} stroke={C.rangeEdge} strokeWidth={1} />
            <line x1={cx - bandW / 2} x2={cx + bandW / 2} y1={yBase} y2={yBase} stroke={C.baseline} strokeWidth={2.5} />
            {p.promotionOrders > 0 && (
              <rect x={cx - bandW / 2} y={yPromo} width={bandW} height={Math.max(1, y(0) - yPromo)} fill={C.promo} stroke={C.ink} strokeWidth={0.5} />
            )}
            <text x={cx} y={H - 8} textAnchor="middle" fontSize={8} fill={C.muted}>{PHASE_LABELS[p.monthIndex] ?? p.monthIndex}</text>
          </g>
        );
      })}
    </svg>
  );
}
