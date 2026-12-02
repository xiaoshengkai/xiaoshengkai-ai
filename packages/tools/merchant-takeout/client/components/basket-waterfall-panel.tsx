"use client";

import { useState } from "react";
import type { MerchantStore } from "../../lib/types";
import { buildBasketWaterfall } from "../../lib/chart-data";
import BasketWaterfallChart from "./charts/basket-waterfall-chart";
import ChartFrame from "./charts/chart-frame";

export default function BasketWaterfallPanel({ store }: { store: MerchantStore }) {
  const baskets = store.baskets;
  const defaultId =
    baskets.length > 0
      ? [...baskets].sort((a, b) => (b.orderShare || 0) - (a.orderShare || 0))[0].id
      : "";
  const [basketId, setBasketId] = useState(defaultId);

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
      <BasketWaterfallChart steps={steps} />
      <div className="text-[11px] text-muted-foreground mt-1">顾客支付/平台结算口径 ≠ 商家最终利润</div>
    </ChartFrame>
  );
}
