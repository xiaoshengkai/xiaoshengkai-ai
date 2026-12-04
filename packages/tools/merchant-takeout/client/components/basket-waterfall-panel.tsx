"use client";

import { useMemo, useState } from "react";
import type { MerchantStore } from "../../lib/types";
import { buildBasketWaterfall } from "../../lib/chart-data";
import { calculateBasket } from "../../lib/calculate";
import { hasCompleteMenu } from "../../lib/materials";
import { formatMoney } from "../../lib/numbers";
import BasketWaterfallChart from "./charts/basket-waterfall-chart";
import ChartFrame from "./charts/chart-frame";

const fmt = formatMoney;

interface SummaryItem {
  label: string;
  value: number;
  tone?: "strong" | "muted";
}

export default function BasketWaterfallPanel({ store }: { store: MerchantStore }) {
  const baskets = store.baskets;
  const defaultId =
    baskets.length > 0
      ? [...baskets].sort((a, b) => (b.orderShare || 0) - (a.orderShare || 0))[0].id
      : "";
  const [basketId, setBasketId] = useState(defaultId);

  const menuReady = hasCompleteMenu(store);

  const summary: { items: SummaryItem[]; error: string | null } = useMemo(() => {
    const basket = baskets.find((b) => b.id === basketId);
    if (!basket || !menuReady) return { items: [], error: null };
    try {
      const r = calculateBasket(basket, store.products, store.materials, store.platformRules, store.activities);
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
          { label: "单笔贡献利润", value: r.contribution, tone: "strong" },
        ],
        error: null,
      };
    } catch (e) {
      return { items: [], error: e instanceof Error ? e.message : "计算失败" };
    }
  }, [basketId, baskets, menuReady, store.products, store.materials, store.platformRules, store.activities]);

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
        emptyText="请先补齐所有菜单配方，再查看单笔利润"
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
                {fmt(s.value)}
              </div>
            </div>
          ))}
        </div>
      )}
      <BasketWaterfallChart steps={steps} />
      <div className="text-[11px] text-muted-foreground mt-1">顾客实付/平台结算口径 ≠ 商家最终利润</div>
    </ChartFrame>
  );
}
