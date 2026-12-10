"use client";

import type { MerchantStore } from "../../lib/types";
import { buildDemandSupport, currentDeliveryDemand } from "../../lib/delivery-demand";
import { buildPhases, calculateSimulation } from "../../lib/calculate";

export default function DemandSupportPanel({ store }: { store: MerchantStore }) {
  const demand = currentDeliveryDemand(store);
  const location = store.locations.find(l => l.selected);
  const audience = store.profile.audience;
  if (!demand || !location || !audience?.confirmed || !store.sales.length) return <section className="brutal p-3 text-xs"><h3 className="font-bold">需求支撑</h3>资料不足，无法判断：需要选址、主体、已确认客群和月订单。</section>;
  const months = calculateSimulation(store, buildPhases(store)).months;
  return <section className="brutal p-3 space-y-3 text-xs">
    <h3 className="font-bold">需求支撑（只拆解现有订单，不调整销量）</h3>
    {!demand.distanceMix.confirmed && <p className="text-orange">主体模型待重新推导确认，以下仅为草稿需求拆解。</p>}
    {months.map((month, index) => {
      const support = buildDemandSupport(audience, demand.destinations, demand.subjects, location, month.result.totalOrders);
      return <details key={index} open={index === 0} className="border-2 border-border p-2">
        <summary>第 {index + 1} 月 · {month.result.totalOrders.toFixed(0)} 单</summary>
        {support.audiences.map(a => <p key={a.kind}>{a.kind}：{a.orders.toFixed(0)} 单
          {a.ordersPerUnit !== null ? ` · 所需订单强度 ${a.ordersPerUnit.toFixed(2)} 单/${a.unit === "households" ? "户" : "人"}/月（非渗透率）` : " · 缺少完整同单位数值规模，无法判断订单强度"}</p>)}
        <p>最大主体集中度：{support.concentration === null ? "无法判断" : `${(support.concentration * 100).toFixed(1)}%`} · 4km 以外份额：{support.farShare === null ? "资料不足，无法判断" : `${(support.farShare * 100).toFixed(1)}%`}</p>
        {support.subjects.slice(0, 5).map(r => <p key={r.subject.id}>{r.subject.name}：{r.orders.toFixed(0)} 单（{(r.share * 100).toFixed(1)}%）</p>)}
        {support.warnings.map(w => <p key={w} className="text-orange">{w}</p>)}
      </details>;
    })}
  </section>;
}
