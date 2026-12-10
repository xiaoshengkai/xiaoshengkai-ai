"use client";

import { useMemo } from "react";
import { AlertTriangle } from "lucide-react";
import type { MerchantStore } from "../../lib/types";
import {
  calculateSimulation,
  buildPhases,
  getReportReadiness,
  isSimulationCalculationReady,
} from "../../lib/calculate";
import { formatFixed2 } from "../../lib/numbers";
import SimulationCharts from "./charts/simulation-charts";

const fmt = (n: number) => `${(Number.isFinite(n) ? n : 0).toLocaleString("zh-CN", { maximumFractionDigits: 2 })}`;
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

interface PhaseRow {
  orders: number;
  grossRevenue: number;
  packagingIncome: number;
  deliveryIncome: number;
  customerPayment: number;
  platformSubsidy: number;
  settlementRevenue: number;
  platformFee: number;
  deliveryCost: number;
  merchantDiscountCost: number;
  foodCost: number;
  lossCost: number;
  packagingCost: number;
  grossContribution: number;
  promotionCost: number;
  laborCost: number;
  fixedCost: number;
  orderLossCost: number;
  tax: number;
  preTaxProfit: number;
  netProfit: number;
}

function sumRow(months: { result: ReturnType<typeof import("../../lib/calculate").calculateMonth> }[]): PhaseRow {
  const sum = (pick: (m: { result: ReturnType<typeof import("../../lib/calculate").calculateMonth> }) => number) =>
    months.reduce((s, m) => s + pick(m), 0);
  return {
    orders: sum((m) => m.result.totalOrders),
    grossRevenue: sum((m) => m.result.grossRevenue),
    packagingIncome: sum((m) => m.result.packagingIncome),
    deliveryIncome: sum((m) => m.result.deliveryIncome),
    customerPayment: sum((m) => m.result.customerPaymentRevenue),
    platformSubsidy: sum((m) => m.result.platformSubsidyRevenue),
    settlementRevenue: sum((m) => m.result.settlementRevenue),
    platformFee: sum((m) => m.result.commissionCost + m.result.fixedServiceFeeCost),
    deliveryCost: sum((m) => m.result.deliveryCost),
    merchantDiscountCost: sum((m) => m.result.merchantDiscountCost),
    foodCost: sum((m) => m.result.foodCost),
    lossCost: sum((m) => m.result.lossCost),
    packagingCost: sum((m) => m.result.packagingCost),
    grossContribution: sum((m) => m.result.grossContribution),
    promotionCost: sum((m) => m.result.promotionCost),
    laborCost: sum((m) => m.result.laborCost),
    fixedCost: sum((m) => m.result.fixedCost),
    orderLossCost: sum((m) => m.result.orderLossCost),
    tax: sum((m) => m.result.tax),
    preTaxProfit: sum((m) => m.result.preTaxProfit),
    netProfit: sum((m) => m.result.netProfit),
  };
}

export default function SimulationDashboard({ store }: { store: MerchantStore }) {
  const ready = getReportReadiness(store).length === 0;
  const computable = isSimulationCalculationReady(store);

  const sim = useMemo(
    () => (computable ? calculateSimulation(store, buildPhases(store)) : null),
    [store, computable],
  );

  const phases = buildPhases(store);

  if (!computable) {
    return (
      <div className="brutal bg-card p-4 text-sm text-muted-foreground">
        商品、购物篮或活动参数待完成，补齐后显示经营沙盘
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
            <table className="w-full text-xs font-mono border-collapse mt-2 min-w-[1600px]">
              <thead>
                <tr className="text-muted-foreground text-left">
                  <th className="py-1 pr-2 font-normal" rowSpan={2}>阶段</th>
                  <th className="py-1 px-1 font-normal text-right" rowSpan={2}>订单量</th>
                  <th className="py-1 px-1 font-normal text-right bg-muted/30" colSpan={4}>顾客端</th>
                  <th className="py-1 px-1 font-normal text-right bg-blue-soft/30" colSpan={4}>平台扣减</th>
                  <th className="py-1 px-1 font-normal text-right bg-orange-soft/30" colSpan={4}>变动成本</th>
                  <th className="py-1 px-1 font-normal text-right bg-muted/30" colSpan={4}>固定成本</th>
                  <th className="py-1 px-1 font-normal text-right bg-lime-soft/30" colSpan={2}>利润</th>
                  <th className="py-1 pl-1 font-normal text-right" rowSpan={2}>现金余额</th>
                </tr>
                <tr className="text-muted-foreground text-left">
                  <th className="py-1 px-1 font-normal text-right bg-muted/30">商品原价</th>
                  <th className="py-1 px-1 font-normal text-right bg-muted/30">包装费</th>
                  <th className="py-1 px-1 font-normal text-right bg-muted/30">顾客实付</th>
                  <th className="py-1 px-1 font-normal text-right bg-muted/30">平台补贴</th>
                  <th className="py-1 px-1 font-normal text-right bg-blue-soft/30">商家结算</th>
                  <th className="py-1 px-1 font-normal text-right bg-blue-soft/30">平台扣点</th>
                  <th className="py-1 px-1 font-normal text-right bg-blue-soft/30">商家配送</th>
                  <th className="py-1 px-1 font-normal text-right bg-blue-soft/30">商家优惠</th>
                  <th className="py-1 px-1 font-normal text-right bg-orange-soft/30">食材</th>
                  <th className="py-1 px-1 font-normal text-right bg-orange-soft/30">损耗</th>
                  <th className="py-1 px-1 font-normal text-right bg-orange-soft/30">包装耗材</th>
                  <th className="py-1 px-1 font-normal text-right bg-orange-soft/30">贡献利润</th>
                  <th className="py-1 px-1 font-normal text-right bg-muted/30">推广</th>
                  <th className="py-1 px-1 font-normal text-right bg-muted/30">阶梯人工</th>
                  <th className="py-1 px-1 font-normal text-right bg-muted/30">月固定</th>
                  <th className="py-1 px-1 font-normal text-right bg-muted/30">订单损失</th>
                  <th className="py-1 px-1 font-normal text-right bg-lime-soft/30">税后利润</th>
                  <th className="py-1 px-1 font-normal text-right bg-lime-soft/30">净利润率</th>
                </tr>
              </thead>
              <tbody>
                {sim.months.map((m, i) => {
                  const r = m.result;
                  return (
                    <tr key={m.monthIndex} className="border-t border-border">
                      <td className="py-1 pr-2 text-foreground">{m.label}</td>
                      <td className="py-1 px-1 text-right">{fmt(r.totalOrders)}</td>
                      <td className="py-1 px-1 text-right bg-muted/30">{fmtMoney(r.grossRevenue)}</td>
                      <td className="py-1 px-1 text-right bg-muted/30">{fmtMoney(r.packagingIncome)}</td>
                      <td className="py-1 px-1 text-right bg-muted/30">{fmtMoney(r.customerPaymentRevenue)}</td>
                      <td className="py-1 px-1 text-right bg-muted/30">{fmtMoney(r.platformSubsidyRevenue)}</td>
                      <td className="py-1 px-1 text-right bg-blue-soft/30">{fmtMoney(r.settlementRevenue)}</td>
                      <td className="py-1 px-1 text-right bg-blue-soft/30">{fmtMoney(r.commissionCost + r.fixedServiceFeeCost)}</td>
                      <td className="py-1 px-1 text-right bg-blue-soft/30">{fmtMoney(r.deliveryCost)}</td>
                      <td className="py-1 px-1 text-right bg-blue-soft/30">{fmtMoney(r.merchantDiscountCost)}</td>
                      <td className="py-1 px-1 text-right bg-orange-soft/30">{fmtMoney(r.foodCost)}</td>
                      <td className="py-1 px-1 text-right bg-orange-soft/30">{fmtMoney(r.lossCost)}</td>
                      <td className="py-1 px-1 text-right bg-orange-soft/30">{fmtMoney(r.packagingCost)}</td>
                      <td className="py-1 px-1 text-right bg-orange-soft/30 font-bold">{fmtMoney(r.grossContribution)}</td>
                      <td className="py-1 px-1 text-right bg-muted/30">{fmtMoney(r.promotionCost)}</td>
                      <td className="py-1 px-1 text-right bg-muted/30">{fmtMoney(r.laborCost)}</td>
                      <td className="py-1 px-1 text-right bg-muted/30">{fmtMoney(r.fixedCost)}</td>
                      <td className="py-1 px-1 text-right bg-muted/30">{fmtMoney(r.orderLossCost)}</td>
                      <td className="py-1 px-1 text-right bg-lime-soft/30 font-bold">{fmtSignedMoney(r.netProfit)}</td>
                      <td className="py-1 px-1 text-right bg-lime-soft/30">{fmt(r.netProfitMargin * 100)}%</td>
                      <td className="py-1 pl-1 text-right">{fmtMoney(sim.cumulativeCash[i])}</td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                {(() => {
                  const t = sumRow(sim.months);
                  const safeDiv = (a: number, b: number) => (b > 0 ? a / b : 0);
                  const cells: Array<{ text: string; cls?: string; bold?: boolean }> = [
                    { text: "年度合计", bold: true },
                    { text: fmt(t.orders) },
                    { text: fmtMoney(t.grossRevenue), cls: "bg-muted/30" },
                    { text: fmtMoney(t.packagingIncome), cls: "bg-muted/30" },
                    { text: fmtMoney(t.customerPayment), cls: "bg-muted/30" },
                    { text: fmtMoney(t.platformSubsidy), cls: "bg-muted/30" },
                    { text: fmtMoney(t.settlementRevenue), cls: "bg-blue-soft/30" },
                    { text: fmtMoney(t.platformFee), cls: "bg-blue-soft/30" },
                    { text: fmtMoney(t.deliveryCost), cls: "bg-blue-soft/30" },
                    { text: fmtMoney(t.merchantDiscountCost), cls: "bg-blue-soft/30" },
                    { text: fmtMoney(t.foodCost), cls: "bg-orange-soft/30" },
                    { text: fmtMoney(t.lossCost), cls: "bg-orange-soft/30" },
                    { text: fmtMoney(t.packagingCost), cls: "bg-orange-soft/30" },
                    { text: fmtMoney(t.grossContribution), cls: "bg-orange-soft/30", bold: true },
                    { text: fmtMoney(t.promotionCost), cls: "bg-muted/30" },
                    { text: fmtMoney(t.laborCost), cls: "bg-muted/30" },
                    { text: fmtMoney(t.fixedCost), cls: "bg-muted/30" },
                    { text: fmtMoney(t.orderLossCost), cls: "bg-muted/30" },
                    { text: fmtSignedMoney(t.netProfit), cls: "bg-lime-soft/30", bold: true },
                    { text: t.grossRevenue > 0 ? `${((t.netProfit / t.grossRevenue) * 100).toFixed(1)}%` : "—", cls: "bg-lime-soft/30" },
                    { text: "—" },
                  ];
                  const perCells: Array<{ text: string; cls?: string; bold?: boolean }> = [
                    { text: "单均", bold: true },
                    { text: "—" },
                    { text: fmtMoney(safeDiv(t.grossRevenue, t.orders)), cls: "bg-muted/30" },
                    { text: fmtMoney(safeDiv(t.packagingIncome, t.orders)), cls: "bg-muted/30" },
                    { text: fmtMoney(safeDiv(t.customerPayment, t.orders)), cls: "bg-muted/30" },
                    { text: fmtMoney(safeDiv(t.platformSubsidy, t.orders)), cls: "bg-muted/30" },
                    { text: fmtMoney(safeDiv(t.settlementRevenue, t.orders)), cls: "bg-blue-soft/30" },
                    { text: fmtMoney(safeDiv(t.platformFee, t.orders)), cls: "bg-blue-soft/30" },
                    { text: fmtMoney(safeDiv(t.deliveryCost, t.orders)), cls: "bg-blue-soft/30" },
                    { text: fmtMoney(safeDiv(t.merchantDiscountCost, t.orders)), cls: "bg-blue-soft/30" },
                    { text: fmtMoney(safeDiv(t.foodCost, t.orders)), cls: "bg-orange-soft/30" },
                    { text: fmtMoney(safeDiv(t.lossCost, t.orders)), cls: "bg-orange-soft/30" },
                    { text: fmtMoney(safeDiv(t.packagingCost, t.orders)), cls: "bg-orange-soft/30" },
                    { text: fmtMoney(safeDiv(t.grossContribution, t.orders)), cls: "bg-orange-soft/30", bold: true },
                    { text: fmtMoney(safeDiv(t.promotionCost, t.orders)), cls: "bg-muted/30" },
                    { text: fmtMoney(safeDiv(t.laborCost, t.orders)), cls: "bg-muted/30" },
                    { text: fmtMoney(safeDiv(t.fixedCost, t.orders)), cls: "bg-muted/30" },
                    { text: fmtMoney(safeDiv(t.orderLossCost, t.orders)), cls: "bg-muted/30" },
                    { text: fmtMoney(safeDiv(t.netProfit, t.orders)), cls: "bg-lime-soft/30", bold: true },
                    { text: "—" },
                    { text: "—" },
                  ];
                  return (
                    <>
                      <tr className="border-t-2 border-border bg-muted/10">
                        {cells.map((c, i2) => (
                          <td key={i2} className={`py-1.5 px-1 text-right ${c.cls ?? ""} ${c.bold ? "font-black" : "font-bold"}`}>{c.text}</td>
                        ))}
                      </tr>
                      <tr className="border-t border-border bg-muted/5">
                        {perCells.map((c, i2) => (
                          <td key={i2} className={`py-1.5 px-1 text-right ${c.cls ?? ""} ${c.bold ? "font-black" : ""}`}>{c.text}</td>
                        ))}
                      </tr>
                    </>
                  );
                })()}
              </tfoot>
            </table>
          </details>
        </>
      )}
    </div>
  );
}
