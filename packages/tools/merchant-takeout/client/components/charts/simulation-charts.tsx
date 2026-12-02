"use client";

import { useMemo, useState } from "react";
import type { MerchantStore } from "../../../lib/types";
import {
  buildPhaseTrend,
  buildBreakEvenSeries,
  buildStableCostSegments,
  buildCashFlowSeries,
  type PhaseTrendPoint,
  type BreakEvenPoint,
  type CostSegment,
  type CashFlowPoint,
} from "../../../lib/chart-data";
import { formatMoney } from "../../../lib/numbers";
import { paddedDomain, linearScale, niceTicks, linePath } from "./svg-utils";
import ChartFrame from "./chart-frame";

const C = {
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

const SEG_COLORS = [C.pink, C.yellow, C.blue, C.lime, C.orange, C.purple, "#38BDF8", "#F472B6", "#A3E635", "#FB923C"];

function fmtTick(v: number): string {
  const a = Math.abs(v);
  if (a >= 10000) return `${(v / 10000).toFixed(1)}万`;
  if (a >= 1000) return `${(v / 1000).toFixed(1)}k`;
  return `${Math.round(v)}`;
}

// ============ 四阶段订单 + 利润组合图 ============
function PhaseTrendChart({ points }: { points: PhaseTrendPoint[] }) {
  const W = 360;
  const H = 200;
  const ML = 40;
  const MR = 40;
  const MT = 12;
  const MB = 26;
  const innerW = W - ML - MR;
  const innerH = H - MT - MB;

  const ordersMax = Math.max(1, ...points.map((p) => p.orders));
  const profitDomain = paddedDomain(points.map((p) => p.netProfit));
  const x = (i: number) => ML + (points.length <= 1 ? innerW / 2 : (i / (points.length - 1)) * innerW);
  const yOrders = linearScale(0, ordersMax, H - MB, MT);
  const yProfit = linearScale(profitDomain.min, profitDomain.max, H - MB, MT);
  const yZero = yProfit(0);
  const barW = points.length > 1 ? (innerW / points.length) * 0.5 : 40;

  const profitTicks = niceTicks(profitDomain.min, profitDomain.max, 4);
  const ordersTicks = niceTicks(0, ordersMax, 3);

  const [hover, setHover] = useState<number | null>(null);

  return (
    <div className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto">
        {profitTicks.map((t) => (
          <g key={`pt-${t}`}>
            <line x1={ML} x2={W - MR} y1={yProfit(t)} y2={yProfit(t)} stroke={C.grid} strokeWidth={1} />
            <text x={ML - 4} y={yProfit(t) + 3} textAnchor="end" fontSize={8} fill={C.muted}>{fmtTick(t)}</text>
          </g>
        ))}
        {ordersTicks.map((t) => (
          <text key={`ot-${t}`} x={W - MR + 4} y={yOrders(t) + 3} fontSize={8} fill={C.muted}>{fmtTick(t)}</text>
        ))}
        <line x1={ML} x2={W - MR} y1={yZero} y2={yZero} stroke={C.ink} strokeWidth={1} strokeDasharray="3 3" />

        {points.map((p, i) => {
          const cx = x(i);
          const h = H - MB - yOrders(p.orders);
          const py = yProfit(p.netProfit);
          const neg = p.netProfit < 0;
          return (
            <g key={p.label}>
              <rect x={cx - barW / 2} y={yOrders(p.orders)} width={barW} height={h} fill={C.blueSoft} stroke={C.blue} strokeWidth={1} />
              <circle cx={cx} cy={py} r={3} fill={neg ? C.orange : C.lime} stroke={C.ink} strokeWidth={1} />
            </g>
          );
        })}

        {(() => {
          const pathPts = points.map((p, i) => ({ x: x(i), y: yProfit(p.netProfit) }));
          return <path d={linePath(pathPts)} fill="none" stroke={C.ink} strokeWidth={1.5} />;
        })()}

        {points.map((p, i) => (
          <text key={`lbl-${p.label}`} x={x(i)} y={H - 8} textAnchor="middle" fontSize={8} fill={C.muted}>{p.label}</text>
        ))}
      </svg>

      {hover !== null && points[hover] && (
        <div className="absolute top-0 right-0 bg-card border-2 border-border p-2 text-[10px] font-mono">
          <div>{points[hover].label}</div>
          <div>订单 {points[hover].orders.toLocaleString("zh-CN")} 单</div>
          <div>净利润 {formatMoney(points[hover].netProfit)}</div>
        </div>
      )}
      {/* 不可见 hover 热区 */}
      <div className="absolute inset-0 flex">
        {points.map((_, i) => (
          <div key={i} className="flex-1" onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} />
        ))}
      </div>
    </div>
  );
}

// ============ 稳定期盈亏曲线 ============
function BreakEvenChart({ points }: { points: BreakEvenPoint[] }) {
  const W = 360;
  const H = 180;
  const ML = 44;
  const MR = 8;
  const MT = 12;
  const MB = 26;
  const innerW = W - ML - MR;
  const domain = paddedDomain(points.map((p) => p.netProfit));
  const ordersMin = Math.min(...points.map((p) => p.orders));
  const ordersMax = Math.max(...points.map((p) => p.orders));
  const x = linearScale(ordersMin, ordersMax, ML, W - MR);
  const y = linearScale(domain.min, domain.max, H - MB, MT);
  const yZero = y(0);
  const ticks = niceTicks(domain.min, domain.max, 4);
  const crossed = points.find((p) => p.crossed);
  const current = points.find((p) => p.current);

  const pathPts = points.map((p) => ({ x: x(p.orders), y: y(p.netProfit) }));

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto">
      {ticks.map((t) => (
        <g key={t}>
          <line x1={ML} x2={W - MR} y1={y(t)} y2={y(t)} stroke={C.grid} strokeWidth={1} />
          <text x={ML - 4} y={y(t) + 3} textAnchor="end" fontSize={8} fill={C.muted}>{fmtTick(t)}</text>
        </g>
      ))}
      <line x1={ML} x2={W - MR} y1={yZero} y2={yZero} stroke={C.ink} strokeWidth={1} strokeDasharray="3 3" />
      <path d={linePath(pathPts)} fill="none" stroke={C.blue} strokeWidth={2} />

      {crossed && (
        <>
          <line x1={x(crossed.orders)} x2={x(crossed.orders)} y1={yZero} y2={y(crossed.netProfit)} stroke={C.orange} strokeDasharray="2 2" />
          <text x={x(crossed.orders)} y={yZero - 4} textAnchor="middle" fontSize={8} fill={C.orange}>约 {crossed.orders} 单开始盈利</text>
        </>
      )}
      {current && (
        <>
          <line x1={x(current.orders)} x2={x(current.orders)} y1={MT} y2={H - MB} stroke={C.purple} strokeWidth={2} />
          <circle cx={x(current.orders)} cy={y(current.netProfit)} r={3.5} fill={C.purple} stroke={C.ink} strokeWidth={1} />
          <text x={x(current.orders)} y={MT + 6} textAnchor="middle" fontSize={8} fill={C.purple}>当前方案</text>
        </>
      )}
      <text x={W - MR} y={H - 8} textAnchor="end" fontSize={8} fill={C.muted}>月订单量（单）</text>
    </svg>
  );
}

// ============ 稳定期成本构成（横向堆叠条） ============
function CostStackChart({ segments }: { segments: CostSegment[] }) {
  return (
    <div className="space-y-2">
      <div className="flex h-6 w-full border-2 border-border overflow-hidden">
        {segments.map((s, i) => (
          <div
            key={s.key}
            title={`${s.label} ${formatMoney(s.value)}（${(s.ratio * 100).toFixed(1)}%）`}
            style={{ width: `${s.ratio * 100}%`, background: SEG_COLORS[i % SEG_COLORS.length] }}
          />
        ))}
      </div>
      <ul className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1">
        {segments.map((s, i) => (
          <li key={s.key} className="flex items-center gap-1.5 text-[11px]">
            <span className="w-2.5 h-2.5 shrink-0 border border-border" style={{ background: SEG_COLORS[i % SEG_COLORS.length] }} />
            <span className="text-foreground">{s.label}</span>
            <span className="text-muted-foreground font-mono ml-auto">{formatMoney(s.value)}</span>
            <span className="text-muted-foreground/70 font-mono">{(s.ratio * 100).toFixed(1)}%</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ============ 现金余额变化 ============
function CashFlowChart({ points }: { points: CashFlowPoint[] }) {
  const W = 360;
  const H = 180;
  const ML = 44;
  const MR = 8;
  const MT = 12;
  const MB = 26;
  const domain = paddedDomain(points.map((p) => p.balance));
  const x = (i: number) => ML + (points.length <= 1 ? (W - ML - MR) / 2 : (i / (points.length - 1)) * (W - ML - MR));
  const y = linearScale(domain.min, domain.max, H - MB, MT);
  const yZero = y(0);
  const ticks = niceTicks(domain.min, domain.max, 4);
  const pathPts = points.map((p, i) => ({ x: x(i), y: y(p.balance) }));

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto">
      {ticks.map((t) => (
        <g key={t}>
          <line x1={ML} x2={W - MR} y1={y(t)} y2={y(t)} stroke={C.grid} strokeWidth={1} />
          <text x={ML - 4} y={y(t) + 3} textAnchor="end" fontSize={8} fill={C.muted}>{fmtTick(t)}</text>
        </g>
      ))}
      <line x1={ML} x2={W - MR} y1={yZero} y2={yZero} stroke={C.orange} strokeWidth={1} />
      <path d={`${linePath(pathPts)} L ${x(points.length - 1)} ${yZero} L ${x(0)} ${yZero} Z`} fill={C.limeSoft} opacity={0.5} />
      <path d={linePath(pathPts)} fill="none" stroke={C.lime} strokeWidth={2} />
      {points.map((p, i) => {
        if (!p.lowest && !p.payback) return null;
        return (
          <g key={p.label}>
            <circle cx={x(i)} cy={y(p.balance)} r={3.5} fill={p.lowest ? C.orange : C.blue} stroke={C.ink} strokeWidth={1} />
            <text x={x(i)} y={MT + (p.lowest ? 6 : 0)} textAnchor="middle" fontSize={8} fill={p.lowest ? C.orange : C.blue}>
              {p.lowest ? "现金最低点" : "回本"}
            </text>
          </g>
        );
      })}
      {points.map((p, i) => (
        <text key={`lbl-${p.label}`} x={x(i)} y={H - 8} textAnchor="middle" fontSize={8} fill={C.muted}>{p.label}</text>
      ))}
    </svg>
  );
}

export default function SimulationCharts({ store }: { store: MerchantStore }) {
  const trend = useMemo(() => buildPhaseTrend(store), [store]);
  const breakeven = useMemo(() => buildBreakEvenSeries(store), [store]);
  const segments = useMemo(() => buildStableCostSegments(store), [store]);
  const cash = useMemo(() => buildCashFlowSeries(store), [store]);

  const breakevenEver = breakeven.some((p) => p.netProfit >= 0);

  return (
    <div className="space-y-3">
      <ChartFrame
        title="四阶段经营趋势"
        description="看订单增长是否真的带来利润增长"
        ariaLabel="四阶段订单量与税后净利润组合图"
        empty={trend.length === 0}
        emptyText="完善商品与购物篮后可查看趋势"
      >
        <PhaseTrendChart points={trend} />
      </ChartFrame>

      <ChartFrame
        title="稳定期盈亏曲线"
        description={breakevenEver ? "看做到多少单开始盈利" : "看订单增长是否拉近盈亏线"}
        ariaLabel="稳定期订单量对净利润的盈亏曲线"
        empty={breakeven.length === 0}
        emptyText="完善稳定期销量与敏感性范围后可查看"
      >
        <BreakEvenChart points={breakeven} />
      </ChartFrame>

      <ChartFrame
        title="稳定期成本构成"
        description="看钱主要花到哪里"
        ariaLabel="稳定期各成本项占比堆叠图"
        empty={segments.length === 0}
        emptyText="完善商品、购物篮与稳定期销量后可查看"
      >
        <CostStackChart segments={segments} />
      </ChartFrame>

      <ChartFrame
        title="现金余额变化"
        description="看资金最低点与回本时点"
        ariaLabel="累计现金余额变化折线图"
        empty={cash.length === 0}
        emptyText="完善销量后可查看现金变化"
      >
        <CashFlowChart points={cash} />
      </ChartFrame>
    </div>
  );
}
