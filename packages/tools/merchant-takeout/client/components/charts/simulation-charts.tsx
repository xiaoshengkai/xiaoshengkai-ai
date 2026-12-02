"use client";

import { useMemo } from "react";
import {
  ResponsiveContainer,
  ComposedChart,
  LineChart,
  AreaChart,
  Bar,
  Line,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceLine,
  ReferenceDot,
} from "recharts";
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
import { COLORS, SEG_COLORS, fmtTick, BrutalTooltip } from "./chart-primitives";
import ChartFrame from "./chart-frame";

function profitDot(props: { cx?: number; cy?: number; payload?: PhaseTrendPoint }) {
  const { cx, cy, payload } = props;
  if (cx == null || cy == null || !payload) return null;
  const neg = payload.netProfit < 0;
  return <circle cx={cx} cy={cy} r={4} fill={neg ? COLORS.orange : COLORS.lime} stroke={COLORS.ink} strokeWidth={1} />;
}

function cashDot(props: { cx?: number; cy?: number; payload?: CashFlowPoint }) {
  const { cx, cy, payload } = props;
  if (cx == null || cy == null || !payload) return null;
  if (!payload.lowest && !payload.payback) return null;
  return <circle cx={cx} cy={cy} r={4} fill={payload.lowest ? COLORS.orange : COLORS.blue} stroke={COLORS.ink} strokeWidth={1} />;
}

const axisTick = { fontSize: 11, fill: COLORS.muted };
const margin = { top: 8, right: 8, left: 0, bottom: 0 };

// ============ 四阶段订单 + 利润组合图 ============
function PhaseTrendChart({ points }: { points: PhaseTrendPoint[] }) {
  return (
    <div className="h-56">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={points} margin={margin}>
          <CartesianGrid stroke={COLORS.grid} vertical={false} />
          <XAxis dataKey="label" tickLine={false} axisLine={false} tick={axisTick} />
          <YAxis yAxisId="orders" tickLine={false} axisLine={false} tick={axisTick} tickFormatter={fmtTick} width={40} />
          <YAxis yAxisId="profit" orientation="right" tickLine={false} axisLine={false} tick={axisTick} tickFormatter={fmtTick} width={40} />
          <Tooltip
            content={
              <BrutalTooltip
                formatValue={(v, name) => (name === "订单量" ? `${Number(v).toLocaleString("zh-CN")} 单` : formatMoney(v))}
              />
            }
          />
          <Bar yAxisId="orders" dataKey="orders" name="订单量" fill={COLORS.blueSoft} stroke={COLORS.blue} strokeWidth={1} />
          <Line yAxisId="profit" type="monotone" dataKey="netProfit" name="净利润" stroke={COLORS.ink} strokeWidth={2} dot={profitDot} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

// ============ 稳定期盈亏曲线 ============
function BreakEvenChart({ points }: { points: BreakEvenPoint[] }) {
  const crossed = points.find((p) => p.crossed);
  const current = points.find((p) => p.current);
  return (
    <div className="h-52">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={points} margin={margin}>
          <CartesianGrid stroke={COLORS.grid} vertical={false} />
          <XAxis dataKey="orders" type="number" domain={["dataMin", "dataMax"]} tickLine={false} axisLine={false} tick={axisTick} tickFormatter={fmtTick} />
          <YAxis tickLine={false} axisLine={false} tick={axisTick} tickFormatter={fmtTick} width={44} />
          <Tooltip
            content={
              <BrutalTooltip
                formatValue={(v, name) => (name === "月订单量" ? `${Number(v).toLocaleString("zh-CN")} 单` : formatMoney(v))}
              />
            }
          />
          <ReferenceLine y={0} stroke={COLORS.ink} strokeDasharray="3 3" />
          <Line type="monotone" dataKey="netProfit" name="净利润" stroke={COLORS.blue} strokeWidth={2} dot={false} />
          {crossed && (
            <ReferenceDot x={crossed.orders} y={crossed.netProfit} r={5} fill={COLORS.orange} stroke={COLORS.ink} strokeWidth={1}
              label={{ value: `约 ${crossed.orders} 单`, position: "top", fontSize: 10, fill: COLORS.orange }} />
          )}
          {current && (
            <ReferenceDot x={current.orders} y={current.netProfit} r={5} fill={COLORS.purple} stroke={COLORS.ink} strokeWidth={1}
              label={{ value: "当前方案", position: "top", fontSize: 10, fill: COLORS.purple }} />
          )}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

// ============ 稳定期成本构成（CSS 分段条，最清晰） ============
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
  return (
    <div className="h-52">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={points} margin={margin}>
          <defs>
            <linearGradient id="cashFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor={COLORS.lime} stopOpacity={0.35} />
              <stop offset="95%" stopColor={COLORS.lime} stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke={COLORS.grid} vertical={false} />
          <XAxis dataKey="label" tickLine={false} axisLine={false} tick={axisTick} />
          <YAxis tickLine={false} axisLine={false} tick={axisTick} tickFormatter={fmtTick} width={44} />
          <Tooltip content={<BrutalTooltip />} />
          <ReferenceLine y={0} stroke={COLORS.orange} />
          <Area type="monotone" dataKey="balance" name="现金余额" stroke={COLORS.lime} strokeWidth={2} fill="url(#cashFill)" dot={cashDot} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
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
