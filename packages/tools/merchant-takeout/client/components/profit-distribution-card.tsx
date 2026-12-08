"use client";

import { useMemo } from "react";
import type { MerchantStore } from "../../lib/types";
import { calculateProfitDistribution } from "../../lib/profit-distribution";
import { demandCoverage } from "../../lib/delivery-demand";
import { formatMoney } from "../../lib/numbers";

const money = formatMoney;

/** 经营结算的利润分布卡：P10/P50/P90 + 加权平均 + 首年三情景 */
export default function ProfitDistributionCard({ store }: { store: MerchantStore }) {
  const dist = useMemo(() => calculateProfitDistribution(store), [store]);
  const demand = store.deliveryDemand;
  const coverage = useMemo(() => (demand ? demandCoverage(demand.destinations) : null), [demand]);

  if (!dist) return null;
  if (!demand) return null;

  return (
    <div className="space-y-3">
      <div className="brutal bg-lime-soft/50 p-3 space-y-2">
        <div className="text-xs font-bold text-foreground">利润分布（订单加权 P10 / P50 / P90 / 平均）</div>
        <div className="text-[10px] text-muted-foreground">
          基于骑行路线、规模权重和客群结构的经营情景估算，不等同实际订单预测
        </div>
        <table className="w-full border-collapse text-xs font-mono">
          <thead>
            <tr className="border-b-2 border-border text-left text-[10px] text-muted-foreground">
              <th className="py-1">指标</th>
              <th className="py-1 text-right">P10</th>
              <th className="py-1 text-right">P50</th>
              <th className="py-1 text-right">P90</th>
              <th className="py-1 text-right">平均</th>
            </tr>
          </thead>
          <tbody>
            <tr className="border-b border-border">
              <td className="py-1">配送费/单</td>
              <td className="py-1 text-right">{money(dist.deliveryFee.p10)}</td>
              <td className="py-1 text-right">{money(dist.deliveryFee.p50)}</td>
              <td className="py-1 text-right">{money(dist.deliveryFee.p90)}</td>
              <td className="py-1 text-right font-bold">{money(dist.deliveryFee.weightedAvg)}</td>
            </tr>
            <tr className="border-b border-border">
              <td className="py-1">贡献利润/单</td>
              <td className="py-1 text-right">{money(dist.contribution.p10)}</td>
              <td className="py-1 text-right">{money(dist.contribution.p50)}</td>
              <td className="py-1 text-right">{money(dist.contribution.p90)}</td>
              <td className="py-1 text-right font-bold">{money(dist.contribution.weightedAvg)}</td>
            </tr>
            <tr>
              <td className="py-1">最终净利润/单</td>
              <td className="py-1 text-right">{money(dist.finalNet.p10)}</td>
              <td className="py-1 text-right">{money(dist.finalNet.p50)}</td>
              <td className="py-1 text-right">{money(dist.finalNet.p90)}</td>
              <td className="py-1 text-right font-bold">{money(dist.finalNet.weightedAvg)}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div className="brutal bg-yellow-soft/50 p-3 space-y-2">
        <div className="text-xs font-bold text-foreground">首年经营情景</div>
        <div className="grid grid-cols-3 gap-2 text-xs font-mono">
          <div className="border-2 border-border p-2">
            <div className="text-[10px] text-muted-foreground">保守</div>
            <div className="text-sm font-black">{money(dist.annualScenarios.conservative)}</div>
          </div>
          <div className="border-2 border-border p-2 bg-muted/20">
            <div className="text-[10px] text-muted-foreground">基准</div>
            <div className="text-sm font-black">{money(dist.annualScenarios.baseline)}</div>
          </div>
          <div className="border-2 border-border p-2">
            <div className="text-[10px] text-muted-foreground">乐观</div>
            <div className="text-sm font-black">{money(dist.annualScenarios.optimistic)}</div>
          </div>
        </div>
      </div>

      {coverage && (
        <div className="text-[10px] text-muted-foreground">
          目的地 {demand.destinations.filter((d) => d.enabled).length} 个 ·
          路线覆盖 {Math.round(coverage.routeCoverage * 100)}% ·
          规模覆盖 {Math.round(coverage.scaleCoverage * 100)}% ·
          可信度 {coverage.confidence === "high" ? "高" : coverage.confidence === "medium" ? "中" : "低"}
          {coverage.warnings.length > 0 && ` · ${coverage.warnings.join("；")}`}
        </div>
      )}
    </div>
  );
}
