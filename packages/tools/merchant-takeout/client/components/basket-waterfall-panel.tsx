"use client";

import { useMemo, useState } from "react";
import type { MerchantStore } from "../../lib/types";
import { buildBasketWaterfall } from "../../lib/chart-data";
import { calculateBasket, calculateSimulation, buildPhases, isBasketCalculationReady, isSimulationCalculationReady } from "../../lib/calculate";
import { formatMoney } from "../../lib/numbers";
import BasketWaterfallChart from "./charts/basket-waterfall-chart";
import ChartFrame from "./charts/chart-frame";

const fmt = formatMoney;

interface SummaryItem {
  label: string;
  value: number;
  text?: string; // 覆盖默认 fmt 展示（如不可算的 "—"）
  tone?: "strong" | "muted";
}

export default function BasketWaterfallPanel({ store }: { store: MerchantStore }) {
  const baskets = store.baskets;
  const defaultId =
    baskets.length > 0
      ? [...baskets].sort((a, b) => (b.orderShare || 0) - (a.orderShare || 0))[0].id
      : "";
  const [basketId, setBasketId] = useState(defaultId);

  const menuReady = isBasketCalculationReady(store);

  /** 单笔净利润估算的月度负担来源：配置了销量时取中间月（人工+固定+订单损失+税费 的单均） */
  const burdenPerOrder = useMemo(() => {
    if (store.sales.length === 0 || !isSimulationCalculationReady(store)) return null;
    try {
      const sim = calculateSimulation(store, buildPhases(store));
      const mid = sim.months[Math.floor(sim.months.length / 2)];
      const r = mid?.result;
      if (!r || r.totalOrders <= 0) return null;
      return (r.laborCost + r.fixedCost + r.orderLossCost + r.tax) / r.totalOrders;
    } catch {
      return null;
    }
  }, [store]);

  const summary: { items: SummaryItem[]; error: string | null } = useMemo(() => {
    const basket = baskets.find((b) => b.id === basketId);
    if (!basket || !menuReady) return { items: [], error: null };
    try {
      const r = calculateBasket(basket, store.products, store.materials, store, store.activities);
      const netPerOrder = burdenPerOrder !== null ? r.contribution - burdenPerOrder : null;
      return {
        items: [
          { label: "商品原价", value: r.grossProduct, tone: "muted" },
          { label: "活动优惠", value: -r.totalDiscount, tone: "muted" },
          { label: "顾客包装费", value: r.packagingIncome, tone: "muted" },
          { label: "顾客配送费", value: r.deliveryIncome, tone: "muted" },
          { label: "顾客实际支付", value: r.customerPayment, tone: "strong" },
          { label: "商家承担优惠", value: r.merchantDiscountCost, tone: "muted" },
          { label: "平台补贴", value: r.platformSubsidy, tone: "muted" },
          { label: "商家结算", value: r.settlement, tone: "strong" },
          { label: "单笔贡献利润（未扣人工和固定成本）", value: r.contribution, tone: "strong" },
          {
            label: "单笔净利润（估算，已扣人工/固定/税费）",
            value: netPerOrder ?? 0,
            text: netPerOrder === null ? "—" : undefined,
            tone: "strong",
          },
        ],
        error: null,
      };
    } catch (e) {
      return { items: [], error: e instanceof Error ? e.message : "计算失败" };
    }
  }, [basketId, baskets, menuReady, burdenPerOrder, store.products, store.materials, store.platformRules, store.activities]);

  if (baskets.length === 0) {
    return (
      <ChartFrame
        title="单笔订单利润拆解"
        description="看顾客付的钱最后剩多少"
        ariaLabel="单笔订单利润瀑布图"
        empty
        emptyText="完善购物篮后可查看"
      />
    );
  }

  if (!menuReady) {
    return (
      <ChartFrame
        title="单笔订单利润拆解"
        description="看顾客付的钱最后剩多少"
        ariaLabel="单笔订单利润瀑布图"
        empty
        emptyText="菜单配方或活动参数待完成，请先补齐再查看单笔利润"
      />
    );
  }

  const steps = buildBasketWaterfall(store, basketId);

  return (
    <ChartFrame
      title="单笔订单利润拆解"
      description="看顾客付的钱最后剩多少"
      ariaLabel="单笔订单利润瀑布图"
      empty={steps.length === 0}
      legend={
        baskets.length > 1 ? (
          <select
            value={basketId}
            onChange={(e) => setBasketId(e.target.value)}
            className="mt-2 px-2 py-1 text-xs border-2 border-border bg-card"
            aria-label="选择购物篮"
          >
            {baskets.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        ) : undefined
      }
    >
      {summary.error ? (
        <div className="brutal bg-orange-soft p-2 text-xs">{summary.error}</div>
      ) : (
        <div className="grid grid-cols-3 gap-1.5 mb-2 @xl:grid-cols-3">
          {summary.items.map((s) => (
            <div
              key={s.label}
              className={`brutal px-2 py-1.5 ${s.tone === "strong" ? "bg-yellow-soft" : "bg-card"}`}
            >
              <div className="text-[10px] text-muted-foreground truncate">{s.label}</div>
        <div className={`text-sm font-mono font-bold truncate ${s.tone === "strong" ? "text-foreground" : "text-foreground/80"}`}>
          {s.text ?? fmt(s.value)}
        </div>
            </div>
          ))}
        </div>
      )}
      <BasketWaterfallChart steps={steps} />
      <div className="text-[11px] text-muted-foreground mt-1">顾客实付/平台结算口径 ≠ 商家最终利润；单笔净利润按代表月的人工/固定/税费单均估算</div>
    </ChartFrame>
  );
}
