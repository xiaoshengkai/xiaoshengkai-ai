"use client";

import { useEffect, useMemo } from "react";
import { Printer } from "lucide-react";
import type { MerchantStore } from "../../lib/types";
import {
  calculateSimulation,
  buildPhases,
  calculateAnnualSummary,
  buildOpeningCapital,
  venueMonthlyCosts,
  calculateBasket,
  isSimulationCalculationReady,
} from "../../lib/calculate";
import { calculateProductCost, inferProductKind } from "../../lib/materials";
import { calculateProfitDistribution } from "../../lib/profit-distribution";
import { currentDeliveryDemand, demandCoverage } from "../../lib/delivery-demand";
import { formatMoney } from "../../lib/numbers";

const money = formatMoney;

const STAGE_LABELS: Record<string, string> = {
  "first-time": "第一次准备开店",
  "offline-to-takeout": "线下店转外卖",
  "already-running": "外卖店经营中",
};

/** 打印专用报告：确定性经营数据，无 AI 内容；A4 纵向，自动触发打印 */
export default function PrintableReport({ store }: { store: MerchantStore }) {
  if (!isSimulationCalculationReady(store)) {
    return <div className="p-6 text-sm text-muted-foreground">菜单配方、购物篮或活动参数待完成，补齐后可查看报告</div>;
  }
  return <ReadyPrintableReport store={store} />;
}

function ReadyPrintableReport({ store }: { store: MerchantStore }) {
  const sim = useMemo(() => calculateSimulation(store, buildPhases(store)), [store]);
  const annual = useMemo(() => calculateAnnualSummary(store), [store]);
  const opening = sim.openingCapital;
  const loc = store.locations.find((l) => l.selected) ?? store.locations[0];
  const venue = venueMonthlyCosts(store);
  const now = new Date();

  // 页面加载完成后自动打开打印预览（仅一次）
  useEffect(() => {
    document.title = `${store.profile.name || "外卖店"}-经营可行性报告`;
    const timer = window.setTimeout(() => window.print(), 800);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const months = sim.months;

  return (
    <div className="print-report p-6 max-w-[820px] mx-auto bg-white text-black text-sm leading-relaxed">
      {/* 再次打印按钮（不打印） */}
      <div className="print:hidden mb-6 text-right">
        <button
          onClick={() => window.print()}
          className="brutal-btn inline-flex items-center gap-1.5 px-4 py-2 text-sm font-bold bg-primary text-primary-foreground"
        >
          <Printer className="w-4 h-4" /> 再次打印 / 另存为 PDF
        </button>
      </div>

      {/* ── 封面 ── */}
      <div className="border-b-4 border-black pb-4 mb-6">
        <div className="text-[10px] tracking-[0.3em] text-gray-500 mb-1">TAKEOUT BUSINESS FEASIBILITY REPORT</div>
        <h1 className="text-3xl font-black text-black">{store.profile.name || "外卖店"}</h1>
        <div className="text-sm text-gray-700 mt-2">
          {store.profile.category || "品类未定"} · {store.profile.city || "城市未填"} · {STAGE_LABELS[store.profile.stage] || store.profile.stage}
        </div>
        <div className="text-xs text-gray-500 mt-1">
          报告时间：{now.toLocaleDateString("zh-CN")} {now.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}
          {store.profile.openMonth ? ` · 计划开业：${store.profile.openMonth}` : ""}
        </div>
      </div>

      {/* ── 1. 经营目标 ── */}
      <section className="mb-5">
        <h2 className="text-base font-black text-black border-b-2 border-gray-300 pb-1 mb-2">1. 经营目标</h2>
        <table className="w-full border-collapse">
          <tbody>
            <tr className="border-b border-gray-200">
              <td className="py-1.5 pr-4 text-gray-600 w-40">可投入资金</td>
              <td className="py-1.5 font-mono font-bold">{money(store.profile.availableCapital)}</td>
              <td className="py-1.5 pr-4 text-gray-600 w-32">预留周转金</td>
              <td className="py-1.5 font-mono font-bold">{money(store.profile.workingCapital)}</td>
            </tr>
            <tr className="border-b border-gray-200">
              <td className="py-1.5 pr-4 text-gray-600">目标月净利润</td>
              <td className="py-1.5 font-mono font-bold">{money(store.profile.targetNetProfit)}</td>
              <td className="py-1.5 pr-4 text-gray-600">营业时段</td>
              <td className="py-1.5 font-bold">{store.profile.businessHours?.length ? store.profile.businessHours.join("、") : "全天"}</td>
            </tr>
          </tbody>
        </table>
      </section>

      {/* ── 2. 选址与场地 ── */}
      {loc && (
        <section className="mb-5 print-avoid-break">
          <h2 className="text-base font-black text-black border-b-2 border-gray-300 pb-1 mb-2">2. 选址与场地成本</h2>
          <div className="mb-2 text-sm">
            <span className="text-gray-600">{loc.address || loc.name}</span>
            {loc.costs.area > 0 && <span className="ml-2 text-gray-500">{loc.costs.area}㎡</span>}
            {loc.deliveryRadius > 0 && <span className="ml-2 text-gray-500">配送半径 {loc.deliveryRadius}km</span>}
          </div>
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="border-b-2 border-gray-400 text-left text-xs text-gray-600">
                <th className="py-1.5">项目</th>
                <th className="py-1.5 text-right">金额/费用</th>
                <th className="py-1.5">项目</th>
                <th className="py-1.5 text-right">月费用</th>
              </tr>
            </thead>
            <tbody>
              <tr className="border-b border-gray-200">
                <td className="py-1.5">年租金</td>
                <td className="py-1.5 text-right font-mono">{money(loc.costs.annualRent)}</td>
                <td className="py-1.5">月租金（年租/12）</td>
                <td className="py-1.5 text-right font-mono">{money(venue.rent)}</td>
              </tr>
              <tr className="border-b border-gray-200">
                <td className="py-1.5">押金{loc.costs.depositRefundable ? "（可退）" : "（不可退）"}</td>
                <td className="py-1.5 text-right font-mono">{money(loc.costs.deposit)}</td>
                <td className="py-1.5">月水电燃气</td>
                <td className="py-1.5 text-right font-mono">{money(venue.utilities)}</td>
              </tr>
              <tr className="border-b border-gray-200">
                <td className="py-1.5">装修投入</td>
                <td className="py-1.5 text-right font-mono">{money(loc.costs.renovation)}</td>
                <td className="py-1.5">月物业费</td>
                <td className="py-1.5 text-right font-mono">{money(venue.property)}</td>
              </tr>
              <tr className="border-b border-gray-200">
                <td className="py-1.5">中介费</td>
                <td className="py-1.5 text-right font-mono">{money(loc.costs.agencyFee)}</td>
                <td className="py-1.5">月场地成本合计</td>
                <td className="py-1.5 text-right font-mono font-bold">{money(venue.total)}</td>
              </tr>
            </tbody>
          </table>
        </section>
      )}

      {/* ── 3. 开业资金与现金安全 ── */}
      <section className="mb-5 print-avoid-break">
        <h2 className="text-base font-black text-black border-b-2 border-gray-300 pb-1 mb-2">3. 开业资金与现金安全</h2>
        <table className="w-full border-collapse text-sm">
          <tbody>
            <tr className="border-b border-gray-200">
              <td className="py-1.5 pr-4 text-gray-600 w-44">不可回收开办成本</td>
              <td className="py-1.5 font-mono">{money(opening.nonRecoverableCosts)}</td>
              <td className="py-1.5 pr-4 text-gray-600 w-44">开业前现金需求</td>
              <td className="py-1.5 font-mono font-bold">{money(opening.openingCashRequirement)}</td>
            </tr>
            <tr className="border-b border-gray-200">
              <td className="py-1.5 text-gray-600">首期租金</td>
              <td className="py-1.5 font-mono">{money(opening.initialRentPayment)}</td>
              <td className="py-1.5 text-gray-600">开业后现金余额</td>
              <td className="py-1.5 font-mono font-bold">{money(opening.cashAfterOpening)}</td>
            </tr>
            <tr className="border-b border-gray-200">
              <td className="py-1.5 text-gray-600">押金占用</td>
              <td className="py-1.5 font-mono">{money(opening.deposit)}</td>
              <td className="py-1.5 text-gray-600">现金最低点</td>
              <td className="py-1.5 font-mono font-bold">{money(sim.minCash)}</td>
            </tr>
            <tr className="border-b border-gray-200">
              <td className="py-1.5 text-gray-600">周转金安全余量</td>
              <td className="py-1.5 font-mono">{money(sim.minSafetyHeadroom)}</td>
              <td className="py-1.5 text-gray-600">
                {sim.cashRecoveryMonths === null ? "首年内未回收开业现金" : `第 ${sim.cashRecoveryMonths} 个月回收开业现金`}
              </td>
              <td className="py-1.5 font-bold">{sim.cashRecoveryMonths === null ? "—" : `${sim.cashRecoveryMonths} 月`}</td>
            </tr>
          </tbody>
        </table>
      </section>

      {/* ── 4. 人员与固定成本 ── */}
      <section className="mb-5 print-avoid-break">
        <h2 className="text-base font-black text-black border-b-2 border-gray-300 pb-1 mb-2">4. 人员与固定成本</h2>
        {store.staffing.base.length > 0 && (
          <table className="w-full border-collapse text-sm mb-2">
            <thead>
              <tr className="border-b-2 border-gray-400 text-left text-xs text-gray-600">
                <th className="py-1.5">基础岗位</th>
                <th className="py-1.5 text-right">人数</th>
                <th className="py-1.5 text-right">月工资/人</th>
                <th className="py-1.5 text-right">月小计</th>
              </tr>
            </thead>
            <tbody>
              {store.staffing.base.map((m) => (
                <tr key={m.id} className="border-b border-gray-200">
                  <td className="py-1.5">{m.role}</td>
                  <td className="py-1.5 text-right font-mono">{m.count} 人</td>
                  <td className="py-1.5 text-right font-mono">{money(m.monthlySalary)}</td>
                  <td className="py-1.5 text-right font-mono">{money(m.count * m.monthlySalary)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {store.staffing.tiers.length > 0 && (
          <div className="text-xs text-gray-600 mb-2">
            阶梯增员：
            {store.staffing.tiers.map((t, i) => (
              <span key={i}>
                {i > 0 && "；"}
                ≥{t.minMonthlyOrders}单 增 {t.members.reduce((s, m) => s + m.count, 0)} 人
                （+{money(t.members.reduce((s, m) => s + m.count * m.monthlySalary, 0))}/月）
              </span>
            ))}
          </div>
        )}
        <div className="text-sm">
          <span className="text-gray-600">月基础人工：</span>
          <span className="font-mono font-bold">{money(store.staffing.base.reduce((s, m) => s + m.count * m.monthlySalary, 0))}</span>
          <span className="text-gray-600 ml-4">月固定成本：</span>
          <span className="font-mono font-bold">{money(venue.total + store.costs.monthlyFixed.network + store.costs.monthlyFixed.garbage + store.costs.monthlyFixed.other)}</span>
        </div>
      </section>

      {/* ── 5. 菜单与单位经济 ── */}
      <section className="mb-5 print-avoid-break">
        <h2 className="text-base font-black text-black border-b-2 border-gray-300 pb-1 mb-2">5. 菜单与单位经济</h2>
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="border-b-2 border-gray-400 text-left text-xs text-gray-600">
              <th className="py-1.5">商品/套餐</th>
              <th className="py-1.5 text-right">售价</th>
              <th className="py-1.5 text-right">总成本</th>
              <th className="py-1.5 text-right">成本率</th>
              <th className="py-1.5 text-right">包装费</th>
            </tr>
          </thead>
          <tbody>
            {store.products.map((p) => {
              const cost = calculateProductCost(p, store.materials);
              const kind = inferProductKind(p, store.materials);
              const costRate = p.price > 0 ? (cost.totalCost / p.price) * 100 : 0;
              return (
                <tr key={p.id} className="border-b border-gray-200">
                  <td className="py-1.5">
                    {p.name || "未命名"}
                    <span className="text-xs text-gray-500 ml-1">[{kind === "combo" ? "套餐" : "单品"}]</span>
                    {(p.optionGroups ?? []).length > 0 && (
                      <span className="text-xs text-gray-500 ml-1">
                        选项组×{(p.optionGroups ?? []).length}
                      </span>
                    )}
                  </td>
                  <td className="py-1.5 text-right font-mono">{money(p.price)}</td>
                  <td className="py-1.5 text-right font-mono">{money(cost.totalCost)}</td>
                  <td className="py-1.5 text-right font-mono">{costRate.toFixed(1)}%</td>
                  <td className="py-1.5 text-right font-mono">{money(p.packagingFee)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {store.baskets.length > 0 && (
          <table className="w-full border-collapse text-sm mt-3">
            <thead>
              <tr className="border-b-2 border-gray-400 text-left text-xs text-gray-600">
                <th className="py-1.5">典型购物篮</th>
                <th className="py-1.5 text-right">占比</th>
                <th className="py-1.5 text-right">顾客实付</th>
                <th className="py-1.5 text-right">商家结算</th>
                <th className="py-1.5 text-right">贡献利润/单</th>
              </tr>
            </thead>
            <tbody>
              {store.baskets.map((b) => {
                try {
                  const r = calculateBasket(b, store.products, store.materials, store, store.activities);
                  return (
                    <tr key={b.id} className="border-b border-gray-200">
                      <td className="py-1.5">{b.name || "未命名"}</td>
                      <td className="py-1.5 text-right font-mono">{b.orderShare}%</td>
                      <td className="py-1.5 text-right font-mono">{money(r.customerPayment)}</td>
                      <td className="py-1.5 text-right font-mono">{money(r.settlement)}</td>
                      <td className="py-1.5 text-right font-mono font-bold">{money(r.contribution)}</td>
                    </tr>
                  );
                } catch {
                  return (
                    <tr key={b.id} className="border-b border-gray-200 text-gray-400">
                      <td className="py-1.5">{b.name}</td>
                      <td className="py-1.5 text-right">{b.orderShare}%</td>
                      <td colSpan={3} className="py-1.5 text-center">配方不完整</td>
                    </tr>
                  );
                }
              })}
            </tbody>
          </table>
        )}
      </section>

      {/* ── 6. 平台规则与活动 ── */}
      <section className="mb-5 print-avoid-break">
        <h2 className="text-base font-black text-black border-b-2 border-gray-300 pb-1 mb-2">6. 平台规则与活动承担</h2>
        <table className="w-full border-collapse text-sm">
          <tbody>
            <tr className="border-b border-gray-200">
              <td className="py-1.5 pr-4 text-gray-600 w-40">平台扣点</td>
              <td className="py-1.5 font-mono">{((store.platformRules.commissionRate ?? 0) * 100).toFixed(1)}%</td>
              <td className="py-1.5 pr-4 text-gray-600 w-40">固定服务费</td>
              <td className="py-1.5 font-mono">{money(store.platformRules.fixedServiceFee ?? 0)}/单</td>
            </tr>
            <tr className="border-b border-gray-200">
              <td className="py-1.5 text-gray-600">顾客配送费</td>
              <td className="py-1.5 font-mono">{money(store.platformRules.customerDeliveryFee ?? 0)}/单</td>
              <td className="py-1.5 text-gray-600">活动数量</td>
              <td className="py-1.5 font-mono">{store.activities.list.length} 个</td>
            </tr>
          </tbody>
        </table>
        {store.activities.list.length > 0 && (
          <div className="mt-2 text-xs text-gray-600">
            {store.activities.list.map((a, i) => {
              if (a.type === "fullReduction") return `${i > 0 ? "；" : ""}满${a.threshold}减${a.reduction}（商家承担${(a.merchantShare * 100).toFixed(0)}%）`;
              if (a.type === "discount") return `${i > 0 ? "；" : ""}折扣${(a.rate * 100).toFixed(0)}折（商家承担${(a.merchantShare * 100).toFixed(0)}%）`;
              if (a.type === "redPacket") return `${i > 0 ? "；" : ""}红包${a.amount}元（商家承担${(a.merchantShare * 100).toFixed(0)}%）`;
              return `${i > 0 ? "；" : ""}超级吃货卡（门槛${a.threshold}）`;
            })}
          </div>
        )}
      </section>

      {/* ── 7. 年度经营摘要 ── */}
      {annual && (
        <section className="mb-5 print-avoid-break">
          <h2 className="text-base font-black text-black border-b-2 border-gray-300 pb-1 mb-2">7. 年度经营摘要</h2>
          <div className="grid grid-cols-4 gap-3 mb-3">
            <div className="border-2 border-black p-2">
              <div className="text-xs text-gray-600">年度订单量</div>
              <div className="text-xl font-black font-mono">{months.reduce((s, m) => s + m.result.totalOrders, 0).toLocaleString("zh-CN")}</div>
            </div>
            <div className="border-2 border-black p-2">
              <div className="text-xs text-gray-600">年度商品销售额</div>
              <div className="text-xl font-black font-mono">{money(annual.annualRevenue)}</div>
            </div>
            <div className="border-2 border-black p-2 bg-gray-100">
              <div className="text-xs text-gray-600">首年税后净利润</div>
              <div className="text-xl font-black font-mono">{money(annual.annualNetProfit)}</div>
            </div>
            <div className="border-2 border-black p-2">
              <div className="text-xs text-gray-600">净利润率</div>
              <div className="text-xl font-black font-mono">
                {annual.annualRevenue > 0 ? ((annual.annualNetProfit / annual.annualRevenue) * 100).toFixed(1) : "0"}%
              </div>
            </div>
          </div>
          <div className="text-sm text-gray-700">
            最佳月：{annual.bestMonth.label}（{money(annual.bestMonth.netProfit)}） · 最差月：{annual.worstMonth.label}（{money(annual.worstMonth.netProfit)}）
          </div>
        </section>
      )}

      {/* ── 8. 12 个月经营明细 ── */}
      <section className="mb-5 print-avoid-break">
        <h2 className="text-base font-black text-black border-b-2 border-gray-300 pb-1 mb-2">8. 12 个月经营明细</h2>
        <table className="w-full border-collapse text-xs print-fit-table">
          <thead>
            <tr className="border-b-2 border-gray-400 text-left text-gray-600 print-repeat-header">
              <th className="py-1">月份</th>
              <th className="py-1 text-right">总订单</th>
              <th className="py-1 text-right">销售额</th>
              <th className="py-1 text-right">食材+包装</th>
              <th className="py-1 text-right">平台费</th>
              <th className="py-1 text-right">配送费</th>
              <th className="py-1 text-right">推广</th>
              <th className="py-1 text-right">人工</th>
              <th className="py-1 text-right">固定成本</th>
              <th className="py-1 text-right">税后净利</th>
              <th className="py-1 text-right">现金余额</th>
            </tr>
          </thead>
          <tbody>
            {months.map((m, i) => {
              const r = m.result;
              const foodPack = r.foodCost + r.packagingCost + r.lossCost;
              const platformFee = r.commissionCost + r.fixedServiceFeeCost;
              return (
                <tr key={i} className={`border-b border-gray-200 ${r.netProfit < 0 ? "text-red-700" : ""}`}>
                  <td className="py-1 font-bold">{m.label}</td>
                  <td className="py-1 text-right font-mono">{r.totalOrders.toLocaleString("zh-CN")}</td>
                  <td className="py-1 text-right font-mono">{money(r.grossRevenue)}</td>
                  <td className="py-1 text-right font-mono">{money(foodPack)}</td>
                  <td className="py-1 text-right font-mono">{money(platformFee)}</td>
                  <td className="py-1 text-right font-mono">{money(r.deliveryCost)}</td>
                  <td className="py-1 text-right font-mono">{money(r.promotionCost)}</td>
                  <td className="py-1 text-right font-mono">{money(r.laborCost)}</td>
                  <td className="py-1 text-right font-mono">{money(r.fixedCost)}</td>
                  <td className="py-1 text-right font-mono font-bold">{money(r.netProfit)}</td>
                  <td className="py-1 text-right font-mono">{money(sim.cumulativeCash[i])}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <div className="mt-2 text-[10px] text-gray-400">
          注：食材+包装列含食材损耗；平台费列含佣金与固定服务费；配送费列为商家承担部分。
        </div>
      </section>

      {/* ── 9. 配送客群与利润分布（有分析数据时展示） ── */}
      {(() => {
        const dist = calculateProfitDistribution(store);
        if (!dist) return null;
        const demand = currentDeliveryDemand(store);
        const coverage = demand ? demandCoverage(demand.destinations) : null;
        return (
          <section className="mb-5 print-avoid-break">
            <h2 className="text-base font-black text-black border-b-2 border-gray-300 pb-1 mb-2">9. 配送客群与利润分布</h2>
            {coverage && (
              <div className="text-xs text-gray-600 mb-2">
                目的地 {demand?.destinations.filter((d) => d.enabled).length ?? 0} 个 ·
                路线覆盖 {Math.round(coverage.routeCoverage * 100)}% ·
                规模覆盖 {Math.round(coverage.scaleCoverage * 100)}% ·
                可信度 {coverage.confidence === "high" ? "高" : coverage.confidence === "medium" ? "中" : "低"}
              </div>
            )}
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b-2 border-gray-400 text-left text-xs text-gray-600">
                  <th className="py-1">指标（每单）</th>
                  <th className="py-1 text-right">P10</th>
                  <th className="py-1 text-right">P50</th>
                  <th className="py-1 text-right">P90</th>
                  <th className="py-1 text-right">加权平均</th>
                </tr>
              </thead>
              <tbody>
                <tr className="border-b border-gray-200">
                  <td className="py-1">配送费</td>
                  <td className="py-1 text-right font-mono">{money(dist.deliveryFee.p10)}</td>
                  <td className="py-1 text-right font-mono">{money(dist.deliveryFee.p50)}</td>
                  <td className="py-1 text-right font-mono">{money(dist.deliveryFee.p90)}</td>
                  <td className="py-1 text-right font-mono font-bold">{money(dist.deliveryFee.weightedAvg)}</td>
                </tr>
                <tr className="border-b border-gray-200">
                  <td className="py-1">贡献利润</td>
                  <td className="py-1 text-right font-mono">{money(dist.contribution.p10)}</td>
                  <td className="py-1 text-right font-mono">{money(dist.contribution.p50)}</td>
                  <td className="py-1 text-right font-mono">{money(dist.contribution.p90)}</td>
                  <td className="py-1 text-right font-mono font-bold">{money(dist.contribution.weightedAvg)}</td>
                </tr>
                <tr className="border-b border-gray-200">
                  <td className="py-1">最终净利润</td>
                  <td className="py-1 text-right font-mono">{money(dist.finalNet.p10)}</td>
                  <td className="py-1 text-right font-mono">{money(dist.finalNet.p50)}</td>
                  <td className="py-1 text-right font-mono">{money(dist.finalNet.p90)}</td>
                  <td className="py-1 text-right font-mono font-bold">{money(dist.finalNet.weightedAvg)}</td>
                </tr>
              </tbody>
            </table>
            <div className="mt-3 text-sm">
              <span className="text-gray-600">首年经营情景：保守 </span>
              <span className="font-mono font-bold">{money(dist.annualScenarios.conservative)}</span>
              <span className="text-gray-600"> / 基准 </span>
              <span className="font-mono font-bold">{money(dist.annualScenarios.baseline)}</span>
              <span className="text-gray-600"> / 乐观 </span>
              <span className="font-mono font-bold">{money(dist.annualScenarios.optimistic)}</span>
            </div>
            <div className="mt-2 text-[10px] text-gray-400">
              基于 POI、规模与骑行路线的经营情景估算，不等同淘宝闪购真实调度和真实订单分布。
            </div>
          </section>
        );
      })()}

      {/* ── 页脚 ── */}
      <div className="border-t-2 border-gray-300 pt-2 text-[10px] text-gray-400 flex justify-between">
        <span>外卖开店模拟器 · 确定性经营测算</span>
        <span>{store.profile.name || "外卖店"} · {now.toLocaleDateString("zh-CN")}</span>
      </div>
    </div>
  );
}
