"use client";

import { useMemo } from "react";
import { AlertTriangle } from "lucide-react";
import type { MerchantStore } from "../../lib/types";
import {
  calculateSimulation,
  buildPhases,
  getReportReadiness,
} from "../../lib/calculate";
import { formatFixed2 } from "../../lib/numbers";
import SimulationCharts from "./charts/simulation-charts";

const fmt = (n: number) => `${(Number.isFinite(n) ? n : 0).toLocaleString("zh-CN", { maximumFractionDigits: 2 })}`;
const fmtSigned = (n: number) => `${n >= 0 ? "+" : ""}${fmt(n)}`;
const fmtMoney = formatFixed2;
const fmtSignedMoney = (n: number) => `${n >= 0 ? "+" : ""}${formatFixed2(n)}`;

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="brutal bg-card p-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-lg font-black text-foreground font-mono mt-1">{value}</div>
    </div>
  );
}

export default function SimulationDashboard({ store }: { store: MerchantStore }) {
  const ready = getReportReadiness(store).length === 0;
  const computable = store.baskets.length > 0 && store.products.length > 0;

  const sim = useMemo(
    () => (computable ? calculateSimulation(store, buildPhases(store)) : null),
    [store, computable],
  );

  const phases = buildPhases(store);

  if (!computable) {
    return (
      <div className="brutal bg-card p-4 text-sm text-muted-foreground">
        完善商品与购物篮后显示经营沙盘
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {!ready && (
        <div className="brutal bg-yellow-soft p-3 flex items-start gap-2 text-xs text-foreground">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          资料未完整，经营沙盘为初步预览
        </div>
      )}

      {sim && (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <Metric label="开业前现金需求" value={`¥ ${fmtMoney(sim.openingCapital.openingCashRequirement)}`} />
            <Metric label="开业后现金余额" value={`¥ ${fmtMoney(sim.openingCapital.cashAfterOpening)}`} />
            <Metric label="现金流最低点" value={`¥ ${fmtMoney(sim.minCash)}`} />
            <Metric label="开业现金回收期" value={sim.cashRecoveryMonths === null ? "12个月内未回收" : `第 ${sim.cashRecoveryMonths} 月`} />
          </div>

          <SimulationCharts store={store} />

          <details className="brutal bg-card p-3 overflow-x-auto">
            <summary className="cursor-pointer text-sm font-bold text-foreground">查看各阶段推演明细</summary>
            <table className="w-full text-xs font-mono border-collapse mt-2">
              <thead>
                <tr className="text-muted-foreground text-left">
                  <th className="py-1 pr-3 font-normal">阶段</th>
                  <th className="py-1 pr-3 font-normal text-right">订单量</th>
                  <th className="py-1 pr-3 font-normal text-right">商品原价</th>
                  <th className="py-1 pr-3 font-normal text-right">结算收入</th>
                  <th className="py-1 pr-3 font-normal text-right">食材</th>
                  <th className="py-1 pr-3 font-normal text-right">包装</th>
                  <th className="py-1 pr-3 font-normal text-right">损耗</th>
                  <th className="py-1 pr-3 font-normal text-right">平台扣点</th>
                  <th className="py-1 pr-3 font-normal text-right">商家优惠</th>
                  <th className="py-1 pr-3 font-normal text-right">推广</th>
                  <th className="py-1 pr-3 font-normal text-right">阶梯人工</th>
                  <th className="py-1 pr-3 font-normal text-right">订单损失</th>
                  <th className="py-1 pr-3 font-normal text-right">税前利润</th>
                  <th className="py-1 pr-3 font-normal text-right">税后利润</th>
                  <th className="py-1 pr-3 font-normal text-right">净利润率</th>
                  <th className="py-1 pr-3 font-normal text-right">保本单量</th>
                  <th className="py-1 pr-3 font-normal text-right">活动保本增量</th>
                  <th className="py-1 pr-3 font-normal text-right">现金余额</th>
                </tr>
              </thead>
              <tbody>
                {sim.months.map((m, i) => {
                  const r = m.result;
                  const promo = phases[i]?.promotionBudget ?? 0;
                  return (
                    <tr key={m.monthIndex} className="border-t border-border">
                      <td className="py-1 pr-3 text-foreground">{m.label}</td>
                      <td className="py-1 pr-3 text-right">{fmt(r.totalOrders)}</td>
                      <td className="py-1 pr-3 text-right">{fmtMoney(r.grossRevenue)}</td>
                      <td className="py-1 pr-3 text-right">{fmtMoney(r.settlementRevenue)}</td>
                      <td className="py-1 pr-3 text-right">{fmtMoney(r.foodCost)}</td>
                      <td className="py-1 pr-3 text-right">{fmtMoney(r.packagingCost)}</td>
                      <td className="py-1 pr-3 text-right">{fmtMoney(r.lossCost)}</td>
                      <td className="py-1 pr-3 text-right">{fmtMoney(r.commissionCost)}</td>
                      <td className="py-1 pr-3 text-right">{fmtMoney(r.merchantDiscountCost)}</td>
                      <td className="py-1 pr-3 text-right">{fmtMoney(promo)}</td>
                      <td className="py-1 pr-3 text-right">{fmtMoney(r.laborCost)}</td>
                      <td className="py-1 pr-3 text-right">{fmtMoney(r.orderLossCost)}</td>
                      <td className="py-1 pr-3 text-right">{fmtSignedMoney(r.preTaxProfit)}</td>
                      <td className="py-1 pr-3 text-right font-bold">{fmtSignedMoney(r.netProfit)}</td>
                      <td className="py-1 pr-3 text-right">{fmt(r.netProfitMargin * 100)}%</td>
                      <td className="py-1 pr-3 text-right">{r.breakevenOrders === null ? "—" : fmt(r.breakevenOrders)}</td>
                      <td className="py-1 pr-3 text-right">{r.activityIncrementalOrders === null ? "—" : fmt(r.activityIncrementalOrders)}</td>
                      <td className="py-1 pr-3 text-right">{fmtMoney(sim.cumulativeCash[i])}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </details>
        </>
      )}
    </div>
  );
}
