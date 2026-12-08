"use client";

import { useCallback, useState } from "react";
import { Sparkles, Loader2, CheckCircle2 } from "lucide-react";
import { toast } from "sonner";
import { BASE } from "../../../client/base";
import type { MerchantStore, AudienceBasketPreferences } from "../../lib/types";
import NumberField from "./number-field";

const BUCKET_LABELS: Record<string, string> = {
  students: "大学生",
  workers: "上班族",
  residents: "居民",
  shoppers: "商圈",
  other: "其他",
};

interface BasketPrefMatrixProps {
  store: MerchantStore;
  onChange: (store: MerchantStore) => void;
}

/**
 * 客群购物篮偏好矩阵（第 6 关·流量决战）：
 * AI 根据购物篮特征和客群结构建议占比 → 用户确认后参与利润分布计算。
 * 未确认时回退全店购物篮占比。
 */
export default function BasketPrefMatrix({ store, onChange }: BasketPrefMatrixProps) {
  const [prefs, setPrefs] = useState<AudienceBasketPreferences | null>(store.deliveryDemand?.basketPreferences ?? null);
  const [prefsLoading, setPrefsLoading] = useState(false);
  const [prefsConfirmed, setPrefsConfirmed] = useState(store.deliveryDemand?.preferencesConfirmed ?? false);

  const fetchPrefs = useCallback(async () => {
    setPrefsLoading(true);
    try {
      const res = await fetch(`${BASE}/api/tools/merchant-takeout/basket-preference`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ storeId: store.id }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || "获取失败");
      if (data.preferences && Object.keys(data.preferences).length > 0) {
        setPrefs(data.preferences);
        setPrefsConfirmed(false);
        toast("🟢 AI 已生成购物篮偏好建议，请确认后生效");
      } else {
        toast("⚠️ AI 未给出有效建议，请手动调整");
      }
      if (data.notes?.length) data.notes.forEach((n: string) => toast(`ℹ️ ${n}`));
    } catch (e) {
      toast(`🔴 ${e instanceof Error ? e.message : "获取失败"}`);
    } finally {
      setPrefsLoading(false);
    }
  }, [store.id]);

  const setPref = (bucket: string, basketId: string, value: number) => {
    setPrefs((prev) => {
      const next = { ...(prev ?? {}) };
      const bucketPrefs = { ...(next[bucket as keyof AudienceBasketPreferences] ?? {}) };
      bucketPrefs[basketId] = value / 100;
      next[bucket as keyof AudienceBasketPreferences] = bucketPrefs;
      return next;
    });
    setPrefsConfirmed(false);
  };

  const prefTotal = (bucket: string): number => {
    const p = prefs?.[bucket as keyof AudienceBasketPreferences];
    if (!p) return 0;
    return Math.round(Object.values(p).reduce((s, n) => s + n, 0) * 100);
  };

  const applyConfirmed = () => {
    if (!store.deliveryDemand) {
      toast("请先在第 2 关完成配送覆盖分析");
      return;
    }
    onChange({
      ...store,
      deliveryDemand: {
        ...store.deliveryDemand,
        basketPreferences: prefs ?? undefined,
        preferencesConfirmed: prefsConfirmed,
      },
    });
    toast(prefsConfirmed ? "🟢 偏好已确认并写入" : "🟡 偏好已保存但未确认");
  };

  if (store.baskets.length === 0) return null;
  if (!store.deliveryDemand) return null;

  return (
    <div className="brutal bg-card p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-foreground">客群购物篮偏好</h3>
          <p className="text-[11px] text-muted-foreground mt-0.5">
            不同客群偏好的购物篮不同；确认后利润分布按各客群独立计算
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
              onChange={() => setPrefsConfirmed(!prefsConfirmed)}
              className="accent-foreground"
            />
            <span className={prefsConfirmed ? "text-lime font-bold" : "text-muted-foreground"}>
              {prefsConfirmed ? "✓ 已确认" : "待确认"}
            </span>
          </label>
        </div>
      </div>

      {!prefsConfirmed && (
        <div className="text-[10px] text-muted-foreground">
          未确认时利润分布使用全店购物篮占比；确认后每类客群独立使用偏好占比
        </div>
      )}

      {prefs && store.baskets.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
          {(["students", "workers", "residents", "shoppers", "other"] as const).map((bucket) => {
            const bucketPrefs = prefs[bucket];
            if (!bucketPrefs) return null;
            const total = prefTotal(bucket);
            return (
              <div key={bucket} className="brutal bg-muted/20 p-2 space-y-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-bold text-foreground">{BUCKET_LABELS[bucket]}</span>
                  <span className={`font-mono font-bold ${Math.abs(total - 100) < 1 ? "text-lime" : "text-orange"}`}>
                    合计 {total}%
                  </span>
                </div>
                {store.baskets.map((b) => {
                  const pct = Math.round((bucketPrefs[b.id] ?? 0) * 100);
                  return (
                    <div key={b.id} className="flex items-center gap-1.5">
                      <span className="text-[10px] text-muted-foreground truncate flex-1">{b.name}</span>
                      <NumberField
                        value={pct}
                        onChange={(v) => setPref(bucket, b.id, v)}
                        ariaLabel={`${BUCKET_LABELS[bucket]} × ${b.name} 占比`}
                      />
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      )}

      <button
        onClick={applyConfirmed}
        className="brutal-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold bg-primary text-primary-foreground"
      >
        <CheckCircle2 className="w-3.5 h-3.5" /> 保存偏好设置
      </button>
    </div>
  );
}
