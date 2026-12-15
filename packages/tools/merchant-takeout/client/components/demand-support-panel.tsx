"use client";

import type { MerchantStore } from "../../lib/types";
import { buildDemandSupport, currentDeliveryDemand } from "../../lib/delivery-demand";
import { buildPhases, calculateSimulation } from "../../lib/calculate";
import { isForecastStale } from '../../lib/forecast-utils';
import { demandFlow } from '../../lib/demand-flow';

const labels:Record<string,string>={students:'大学生',residents:'居民',workers:'上班族',shoppers:'商圈客流',other:'其他'};
const colors:Record<string,string>={students:'#2563eb',residents:'#16a34a',workers:'#ea580c',shoppers:'#9333ea',other:'#64748b'};
export default function DemandSupportPanel({ store }: { store: MerchantStore }) {
  const demand = currentDeliveryDemand(store);
  const location = store.locations.find(l => l.selected);
  const audience = store.annualForecast?.months[0].demandFlow?.audience ?? demandFlow(store).audience;
  const ready=!!demand&&!!location&&!!audience?.confirmed&&!!store.sales.length;
  const months=ready?calculateSimulation(store,buildPhases(store)).months:[];
  return <details className="brutal bg-card p-4 text-xs">
    <summary className="cursor-pointer font-bold text-sm">需求支撑明细 <span className="font-normal text-muted-foreground ml-2">仅拆解现有订单，不调整销量 · 点击展开</span></summary>
    {!ready?<p className="mt-3 text-muted-foreground">需要选址、主体、已确认客群和月订单后才能查看。</p>:<div className="mt-4 space-y-3">
       {!demand!.distanceMix.confirmed&&<p className="rounded bg-orange-soft p-2 text-orange">主体模型待重新确认，以下为草稿订单拆解。</p>}
       {store.annualForecast&&isForecastStale(store)&&<p className="text-orange">预测依据已变化，请重新生成。新预测沿用生成时的主体与路线快照；无分配快照的历史预测使用当前主体拆解。</p>}
      {months.map((month,index)=>{
        const sale=store.sales.find(s=>s.monthIndex===month.monthIndex) ?? store.sales[index];
        const calendar=sale?.calendarMonth;
        const monthNum=calendar?Number(calendar.split('-')[1]):null;
        const { audience: mix, allocations } = demandFlow(store, monthNum ?? undefined, month.monthIndex);
        const support=buildDemandSupport(mix,demand!.destinations,demand!.subjects,location!,month.result.totalOrders, allocations);
        return <details key={index} className="border border-border p-3" open={index===0}>
          <summary className="cursor-pointer font-bold">{calendar??`第 ${index+1} 月`}{monthNum&&[1,2,7,8].includes(monthNum)?' · 寒暑假情景':''} <span className="ml-2 font-mono text-primary">{Math.round(month.result.totalOrders).toLocaleString('zh-CN')} 单</span></summary>
          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
            <div><p className="text-muted-foreground">最大主体集中度</p><p className="text-lg font-bold tabular-nums">{support.concentration===null?'未知':`${(support.concentration*100).toFixed(1)}%`}</p></div>
            <div><p className="text-muted-foreground">4km 外订单份额</p><p className="text-lg font-bold tabular-nums">{support.farShare===null?'未知':`${(support.farShare*100).toFixed(1)}%`}</p></div>
            <div><p className="text-muted-foreground">资料提醒</p><p className="text-lg font-bold tabular-nums text-orange">{support.warnings.length} 项</p></div>
          </div>
          <div className="mt-4 space-y-2">{support.audiences.filter(a=>a.orders>0).map(a=><div key={a.kind} className="grid grid-cols-[64px_1fr_72px] items-center gap-2"><span>{labels[a.kind]}</span><div className="h-2 overflow-hidden rounded bg-muted"><div className="h-full rounded" style={{width:`${month.result.totalOrders?a.orders/month.result.totalOrders*100:0}%`,background:colors[a.kind]}}/></div><span className="text-right font-mono">{Math.round(a.orders).toLocaleString('zh-CN')} 单</span></div>)}</div>
          <details className="mt-4"><summary className="cursor-pointer text-muted-foreground">主体贡献、订单强度与资料缺口</summary><div className="mt-2 space-y-2">{support.subjects.slice(0,5).map(r=><div key={r.subject.id} className="flex justify-between gap-3 border-b border-border py-1"><span className="min-w-0 break-words">{r.subject.name}</span><span className="shrink-0 font-mono">{Math.round(r.orders)} 单 · {(r.share*100).toFixed(1)}%</span></div>)}{support.audiences.filter(a=>a.ordersPerUnit!==null).map(a=><p key={a.kind}>{labels[a.kind]}：{a.ordersPerUnit!.toFixed(2)} 单/{a.unit==='households'?'户':'人'}/月（所需强度，非渗透率）</p>)}<p className="text-muted-foreground">数值规模不完整的客群不计算订单强度，不等于没有需求。</p>{support.warnings.map(w=><p key={w} className="text-orange">· {w}</p>)}</div></details>
        </details>;
      })}
    </div>}
  </details>;
}
