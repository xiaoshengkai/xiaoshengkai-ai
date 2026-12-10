"use client";

import { useCallback, useState, useRef, type Dispatch, type SetStateAction } from "react";
import { Sparkles, Loader2, CheckCircle2 } from "lucide-react";
import { toast } from "sonner";
import { BASE } from "../../../client/base";
import type { MerchantStore, AudienceBasketPreferences, AudienceBucket } from "../../lib/types";
import NumberField from "./number-field";
import { currentDeliveryDemand } from "../../lib/delivery-demand";
import { merchantErrorMessage, useMerchantApi } from "./api";
import { patchBasketPreferences } from "../../lib/client-state";

const BUCKETS: AudienceBucket[] = ["students", "workers", "residents", "shoppers", "other"];

const BUCKET_LABELS: Record<AudienceBucket, string> = {
  students: "大学生",
  workers: "上班族",
  residents: "居民",
  shoppers: "商圈",
  other: "其他",
};

interface BasketPrefMatrixProps {
  store: MerchantStore;
  onChange: Dispatch<SetStateAction<MerchantStore>>;
}

/** 购物篮摘要：商品名 × 数量（最多 2 个 + 省略） */
function basketSummary(store: MerchantStore, basketId: string): string {
  const b = store.baskets.find((x) => x.id === basketId);
  if (!b) return "";
  return b.items
    .slice(0, 2)
    .map((item) => {
      const p = store.products.find((x) => x.id === item.productId);
      return p ? `${p.name}×${item.quantity}` : "";
    })
    .filter(Boolean)
    .join(" + ") + (b.items.length > 2 ? "…" : "");
}

/**
 * 客群购物篮偏好矩阵（第 6 关·流量决战）：
 * 行 = 购物篮（名称+摘要），列 = 客群；每列表示该客群 100 笔订单的购物篮分配。
 * AI 只给建议；用户逐列调整至 100% 后确认，参与利润分布计算。
 */
export default function BasketPrefMatrix({ store, onChange }: BasketPrefMatrixProps) {
  const signature=JSON.stringify([store.id,store.locations.find(l=>l.selected)?.id,store.baskets,store.products,store.deliveryDemand?.subjects]);
  const signatureRef=useRef(signature);signatureRef.current=signature;
  const demand = currentDeliveryDemand(store);
  const api = useMerchantApi();
  const prefs: AudienceBasketPreferences | null = demand?.basketPreferences ?? null;
  const [prefsLoading, setPrefsLoading] = useState(false);
  const prefsConfirmed = demand?.preferencesConfirmed ?? false;

  const fetchPrefs = useCallback(async () => {
    const requested=signatureRef.current;
    setPrefsLoading(true);
    try {
      const res = await api(`${BASE}/api/tools/merchant-takeout/basket-preference`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ storeId: store.id }),
      });
      const data = await res.json();
      if(requested!==signatureRef.current){toast('菜单或主体已变化，请重新获取偏好建议');return;}
      if (!res.ok || !data.ok) throw new Error(data.error || "获取失败");
      if (data.preferences && Object.keys(data.preferences).length > 0) {
        onChange((current) => patchBasketPreferences(current, data.preferences, false));
        toast("🟢 AI 已生成购物篮偏好建议，请逐列调整至 100% 后确认");
      } else {
        toast("⚠️ AI 未给出有效建议，请手动调整");
      }
    } catch (e) {
      const message = merchantErrorMessage(e, "获取失败");
      if (message) toast(`🔴 ${message}`);
    } finally {
      setPrefsLoading(false);
    }
  }, [api, onChange, store.id]);

  const setPref = (bucket: AudienceBucket, basketId: string, value: number) => {
    onChange((current) => {
      const currentPrefs = current.deliveryDemand?.basketPreferences ?? {};
      return patchBasketPreferences(current, {
        ...currentPrefs,
        [bucket]: { ...(currentPrefs[bucket] ?? {}), [basketId]: value / 100 },
      }, false);
    });
  };

  const prefTotal = (bucket: AudienceBucket): number => {
    const p = prefs?.[bucket];
    if (!p) return 0;
    return Math.round(Object.values(p).reduce((s, n) => s + n, 0) * 100);
  };

  const allComplete = BUCKETS.every((b) => Math.abs(prefTotal(b) - 100) < 1);

  const applyConfirmed = () => {
    onChange((current) => {
      const currentDemand = currentDeliveryDemand(current);
      if (!currentDemand) return current;
      const complete = BUCKETS.every((bucket) => {
        const total = Object.values(currentDemand.basketPreferences?.[bucket] ?? {}).reduce((sum, weight) => sum + weight, 0);
        return Math.abs(Math.round(total * 100) - 100) < 1;
      });
      if (!complete) return current;
      return patchBasketPreferences(current, currentDemand.basketPreferences, true);
    });
  };

  if (store.baskets.length === 0) return null;
  if (!demand) return null;

  return (
    <div className="brutal bg-card p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-foreground">客群购物篮偏好</h3>
          <p className="text-[11px] text-muted-foreground mt-0.5">
            每列表示该客群 100 笔订单如何分配到不同购物篮；确认后利润分布按各客群独立计算
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={() => void fetchPrefs()}
            disabled={prefsLoading}
            className="brutal-btn inline-flex items-center gap-1.5 px-2 py-1 text-[11px] font-bold bg-blue text-white disabled:opacity-50"
          >
            {prefsLoading ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3" />} AI 估算偏好
          </button>
          <label className="flex items-center gap-1 text-[11px] cursor-pointer">
            <input
              type="checkbox"
              checked={prefsConfirmed}
              readOnly
              className="accent-foreground disabled:opacity-40"
            />
            <span className={prefsConfirmed ? "text-lime font-bold" : "text-muted-foreground"}>
              {prefsConfirmed ? "✓ 已确认" : "待确认"}
            </span>
          </label>
        </div>
      </div>

      {!prefsConfirmed && (
        <div className="text-[10px] text-muted-foreground">
          未确认时利润分布使用全店购物篮占比；每列调整至 100% 后可勾选确认
        </div>
      )}

      {prefs && (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-xs min-w-[560px]">
            <thead>
              <tr className="border-b-2 border-border text-left">
                <th className="py-1.5 pr-3 text-[10px] text-muted-foreground sticky left-0 bg-card z-10">
                  购物篮（商品 × 数量）
                </th>
                {BUCKETS.map((bucket) => {
                  const total = prefTotal(bucket);
                  return (
                    <th key={bucket} className="py-1.5 px-1 text-center text-[10px] min-w-[64px]">
                      <div className="font-bold text-foreground">{BUCKET_LABELS[bucket]}</div>
                      <div className={`font-mono ${Math.abs(total - 100) < 1 ? "text-lime" : "text-orange"}`}>
                        {total}%
                      </div>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {store.baskets.map((b) => {
                const summary = basketSummary(store, b.id);
                return (
                  <tr key={b.id} className="border-b border-border">
                    <td className="py-1 pr-3 sticky left-0 bg-card z-10">
                      <div className="font-bold text-foreground text-[11px]">{b.name || "未命名"}</div>
                      {summary && (
                        <div className="text-[9px] text-muted-foreground truncate max-w-[200px]">{summary}</div>
                      )}
                    </td>
                    {BUCKETS.map((bucket) => {
                      const pct = Math.round((prefs[bucket]?.[b.id] ?? 0) * 100);
                      return (
                        <td key={bucket} className="py-1 px-1 text-center">
                          <div className="flex items-center justify-center gap-0.5">
                            <NumberField
                              value={pct}
                              onChange={(v) => setPref(bucket, b.id, v)}
                              ariaLabel={`${BUCKET_LABELS[bucket]} × ${b.name} 占比`}
                            />
                            <span className="text-[9px] text-muted-foreground shrink-0">%</span>
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
              <tr className="border-t-2 border-border">
                <td className="py-1 pr-3 sticky left-0 bg-card z-10">
                  <span className="font-bold text-foreground text-[10px]">合计</span>
                </td>
                {BUCKETS.map((bucket) => {
                  const total = prefTotal(bucket);
                  return (
                    <td key={bucket} className="py-1 px-1 text-center">
                      <span className={`font-mono font-black text-[11px] ${Math.abs(total - 100) < 1 ? "text-lime" : "text-orange"}`}>
                        {total}%
                      </span>
                    </td>
                  );
                })}
              </tr>
            </tbody>
          </table>
        </div>
      )}

      <button
        onClick={applyConfirmed}
        disabled={!allComplete}
        className="brutal-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold bg-primary text-primary-foreground disabled:opacity-50"
      >
        <CheckCircle2 className="w-3.5 h-3.5" /> 确认偏好设置
      </button>
      {!allComplete && (
        <div className="text-[10px] text-orange">
          部分客群占比合计不是 100%，调整后才能确认
        </div>
      )}
    </div>
  );
}
