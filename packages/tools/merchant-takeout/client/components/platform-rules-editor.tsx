"use client";

import { useEffect, useId, useRef, useState } from "react";
import { AlertTriangle, Loader2, Globe } from "lucide-react";
import { toast } from "sonner";
import { BASE } from "../../../client/base";
import type { CommissionBase, PlatformRules, MerchantStore, PriceCharge } from "../../lib/types";
import { COMMISSION_BASE_LABELS, describeRuleSource, PLATFORM_LABELS, deliveryBaseFeeForCity } from "../../lib/platform";
import { roundMoney } from "../../lib/numbers";
import { useMerchantApi } from "./api";
import ReferenceField from "./reference-field";
import { useReference } from "./reference-context";

const fmtPct = (v?: number) => (Number.isFinite(v) ? (v as number) * 100 : 0);

/** 价格收费默认档（版本 A 多城通用）：25 以下免费；25-50 每 3 元 +0.57；50 以上每 3 元 +0.54 */
const VERSION_A_PRICE_CHARGE: PriceCharge = {
  freeBelow: 25,
  tiers: [
    { upTo: 50, perAmount: 3, fee: 0.57 },
    { upTo: null, perAmount: 3, fee: 0.54 },
  ],
};

function NumInput({
  id,
  value,
  onChange,
  suffix,
  money,
  step,
}: {
  id?: string;
  value: number;
  onChange: (v: number) => void;
  suffix?: string;
  money?: boolean;
  step?: number;
}) {
  const toNum = (v: string) => (v === "" ? 0 : Number(v));
  return (
    <div className="flex items-center gap-1.5">
      <input
        id={id}
        type="number"
        min={0}
        step={step ?? (money ? 0.01 : undefined)}
        value={Number.isFinite(value) ? value : 0}
        onChange={(e) => onChange(toNum(e.target.value))}
        onBlur={money ? (e) => onChange(roundMoney(toNum(e.target.value))) : undefined}
        placeholder="0"
        className="w-full px-2 py-1.5 text-sm font-mono border-2 border-border bg-card"
      />
      {suffix && <span className="text-xs text-muted-foreground shrink-0">{suffix}</span>}
    </div>
  );
}

interface PlatformRulesEditorProps {
  rules: PlatformRules;
  onChange: (rules: PlatformRules) => void;
  city?: string;
}

export default function PlatformRulesEditor({ rules, onChange, city }: PlatformRulesEditorProps) {
  const [fetching, setFetching] = useState(false);
  const uid = useId();
  const api = useMerchantApi();
  const { store, updateStore } = useReference();
  const patch = (p: Partial<PlatformRules>) => onChange({ ...rules, ...p });
  const patchBase = (p: Partial<CommissionBase>) =>
    onChange({ ...rules, commissionBase: { ...rules.commissionBase, ...p } });
  const pricing = rules.deliveryPricing ?? { mode: "fixed" as const, feePerOrder: rules.merchantDeliveryFee ?? 0 };

  // 按营业时段推导：勾选夜宵时段且未设置深夜占比时，默认 25%（时段收费 = 0.5 × 占比）
  const hasLateNight = store.profile.businessHours?.includes("lateNight") ?? false;
  const nightInitRef = useRef(false);
  useEffect(() => {
    if (hasLateNight && rules.nightOrderShare === undefined && !nightInitRef.current) {
      nightInitRef.current = true;
      patch({ nightOrderShare: 0.25 });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasLateNight, rules.nightOrderShare]);

  const fetchReferences = async () => {
    setFetching(true);
    try {
      const res = await api(`${BASE}/api/tools/merchant-takeout/platform-rules`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ city, rules }),
      });
      const data = await res.json();
      if (!data.ok || !data.rules) {
        toast.error(data.error || "联网检索失败");
        return;
      }
      if (!Array.isArray(data.references) || data.references.length === 0) {
        toast("未找到可靠参考来源，请按商家后台手动填写");
        return;
      }
      const fe: MerchantStore["fieldEvidence"] = { ...(store.fieldEvidence ?? {}) };
      if (data.rules.commissionRate != null) {
        fe["platform:commissionRate"] = { source: "web", status: "confirmed", appliedValue: data.rules.commissionRate, confirmedAt: Date.now() };
      }
      if (data.rules.merchantDeliveryFee != null) {
        fe["platform:merchantDeliveryFee"] = { source: "web", status: "confirmed", appliedValue: data.rules.merchantDeliveryFee, confirmedAt: Date.now() };
      }
      updateStore({ ...store, platformRules: data.rules, fieldEvidence: fe });
      toast("已填充 AI 参考规则，请核对商家后台");
    } catch {
      toast.error("联网检索失败，请稍后重试");
    } finally {
      setFetching(false);
    }
  };

  const baseKeys = Object.keys(COMMISSION_BASE_LABELS) as (keyof CommissionBase)[];
  const hasSource = !!(
    rules.source?.sourceUrl ||
    rules.source?.publishedAt ||
    rules.source?.fetchedAt ||
    rules.source?.region ||
    rules.source?.confidence ||
    rules.source?.conflictNote
  );

  return (
    <div className="space-y-4">
      <div className="brutal bg-muted/40 px-3 py-2 text-xs flex items-center gap-2">
        <span className="text-muted-foreground">平台</span>
        <span className="font-bold text-foreground">{PLATFORM_LABELS[rules.platform] ?? rules.platform}</span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <ReferenceField target="platform:commissionRate" label="平台扣点（%）" percent step={0.1} />
        <div>
          <label htmlFor={`${uid}-fixed`} className="text-xs text-muted-foreground block mb-1">平台固定服务费（元/单）</label>
          <NumInput id={`${uid}-fixed`} value={rules.fixedServiceFee ?? 0} onChange={(v) => patch({ fixedServiceFee: v })} suffix="元" money />
        </div>
        <div>
          <label htmlFor={`${uid}-customerFee`} className="text-xs text-muted-foreground block mb-1">向顾客收取配送费（元/单）</label>
          <NumInput id={`${uid}-customerFee`} value={rules.customerDeliveryFee ?? 0} onChange={(v) => patch({ customerDeliveryFee: v })} suffix="元" money />
        </div>
        <div>
          <label htmlFor={`${uid}-minCommission`} className="text-xs text-muted-foreground block mb-1">佣金保底（元/单）</label>
          <NumInput id={`${uid}-minCommission`} value={rules.minCommission ?? 0} onChange={(v) => patch({ minCommission: v })} suffix="元" money />
          <div className="text-[10px] text-muted-foreground/70">2026 新合同普遍 1.49 元/单</div>
        </div>
      </div>

      {/* 商家配送计价 */}
      <div className="space-y-3">
        <div className="text-xs font-bold text-foreground">商家配送计价方式（签约价，以商家后台为准）</div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => patch({ deliveryPricing: { mode: "fixed", feePerOrder: rules.merchantDeliveryFee ?? 0 } })}
            className={`brutal-btn px-3 py-1.5 text-xs font-bold ${pricing.mode === "fixed" ? "bg-blue text-white" : "bg-card text-muted-foreground"}`}
          >
            固定每单
          </button>
          <button
            type="button"
            onClick={() =>
              patch({
                deliveryPricing: {
                  mode: "distance",
                  baseDistanceKm: 2.5,
                  baseFee: deliveryBaseFeeForCity(city ?? "") ?? 2,
                  extraStepKm: 0.1,
                  extraFeePerStep: 0.16,
                  maxDistanceKm: 3,
                  roundMode: "ceil",
                },
              })
            }
            className={`brutal-btn px-3 py-1.5 text-xs font-bold ${pricing.mode === "distance" ? "bg-blue text-white" : "bg-card text-muted-foreground"}`}
          >
            按距离阶梯
          </button>
        </div>

        {pricing.mode === "fixed" ? (
          <div>
            <label htmlFor={`${uid}-deliveryFixed`} className="text-xs text-muted-foreground block mb-1">商家承担配送费（元/单）</label>
            <NumInput id={`${uid}-deliveryFixed`} value={pricing.feePerOrder} onChange={(v) => patch({ deliveryPricing: { mode: "fixed", feePerOrder: v }, merchantDeliveryFee: v })} suffix="元" money />
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            <div>
              <label className="text-xs text-muted-foreground block mb-1">基础距离（km）</label>
              <NumInput value={pricing.baseDistanceKm} onChange={(v) => patch({ deliveryPricing: { ...pricing, baseDistanceKm: v } })} step={0.1} />
            </div>
            <div>
              <label className="text-xs text-muted-foreground block mb-1">基础配送费（元）</label>
              <NumInput value={pricing.baseFee} onChange={(v) => patch({ deliveryPricing: { ...pricing, baseFee: v } })} money />
            </div>
            <div>
              <label className="text-xs text-muted-foreground block mb-1">超距步长（km）</label>
              <NumInput value={pricing.extraStepKm} onChange={(v) => patch({ deliveryPricing: { ...pricing, extraStepKm: v } })} step={0.01} />
            </div>
            <div>
              <label className="text-xs text-muted-foreground block mb-1">每步加价（元）</label>
              <NumInput value={pricing.extraFeePerStep} onChange={(v) => patch({ deliveryPricing: { ...pricing, extraFeePerStep: v } })} money />
            </div>
            <div>
              <label className="text-xs text-muted-foreground block mb-1">最大半径（km）</label>
              <NumInput value={pricing.maxDistanceKm} onChange={(v) => patch({ deliveryPricing: { ...pricing, maxDistanceKm: v } })} step={0.1} />
            </div>
          </div>
        )}
      </div>

      {/* 价格收费 */}
      <div className="space-y-2">
        <div className="text-xs font-bold text-foreground flex items-center justify-between gap-2">
          <span>价格收费（按活动前原价阶梯加价）</span>
          <button
            type="button"
            onClick={() => patch({ priceCharge: rules.priceCharge ? undefined : VERSION_A_PRICE_CHARGE })}
            className={`brutal-btn px-2 py-1 text-[11px] font-bold ${rules.priceCharge ? "bg-lime text-white" : "bg-card text-muted-foreground"}`}
          >
            {rules.priceCharge ? "已启用" : "启用"}
          </button>
        </div>
        {rules.priceCharge && (
          <div className="brutal bg-card p-2 space-y-2">
            <div className="flex items-center gap-2">
              <label className="text-xs text-muted-foreground shrink-0">免费门槛（元）</label>
              <NumInput value={rules.priceCharge.freeBelow} onChange={(v) => patch({ priceCharge: { ...rules.priceCharge!, freeBelow: v } })} money />
            </div>
            {rules.priceCharge.tiers.map((tier, i) => {
              const prevUp = i === 0 ? rules.priceCharge!.freeBelow : rules.priceCharge!.tiers[i - 1].upTo;
              const range = tier.upTo === null ? `${prevUp} 元以上` : `${prevUp}–${tier.upTo} 元`;
              const setTier = (p: Partial<typeof tier>) => {
                const tiers = rules.priceCharge!.tiers.map((t, j) => (j === i ? { ...t, ...p } : t));
                patch({ priceCharge: { ...rules.priceCharge!, tiers } });
              };
              return (
                <div key={i} className="flex items-center gap-2">
                  <span className="text-[11px] text-muted-foreground w-24 shrink-0">{range}</span>
                  <span className="text-[10px] text-muted-foreground shrink-0">每满</span>
                  <NumInput value={tier.perAmount} onChange={(v) => setTier({ perAmount: v })} step={0.01} />
                  <span className="text-[10px] text-muted-foreground shrink-0">元 +</span>
                  <NumInput value={tier.fee} onChange={(v) => setTier({ fee: v })} money />
                  <span className="text-[10px] text-muted-foreground shrink-0">元</span>
                </div>
              );
            })}
            <div className="text-[10px] text-muted-foreground/70">版本 A（多城通用）：25 以下免费；满减让利仍按原价计收价格收费</div>
          </div>
        )}
      </div>

      {/* 时段收费 */}
      <div className="space-y-1.5">
        <div className="text-xs font-bold text-foreground">时段收费（夜间加价）</div>
        {store.profile.businessHours?.includes("lateNight") ? (
          <>
            <div className="flex items-center gap-2">
              <label className="text-xs text-muted-foreground shrink-0">深夜（21-24点）订单占比（%）</label>
              <NumInput value={Math.round((rules.nightOrderShare ?? 0.25) * 100)} onChange={(v) => patch({ nightOrderShare: v / 100 })} step={1} />
            </div>
            <div className="text-[10px] text-muted-foreground/70">时段收费 = 0.5 元 × 深夜占比；00:00-06:00 档暂不建模</div>
          </>
        ) : (
          <div className="text-[10px] text-muted-foreground/70">未勾选夜宵营业时段，无夜间加价（时段在「流量决战」关确认）</div>
        )}
      </div>

      {/* 扣点基数 */}
      <div>
        <div className="text-xs font-bold text-foreground mb-1.5">扣点基数（计入平台扣点的收入项）</div>
        <div className="flex flex-wrap gap-2">
          {baseKeys.map((key) => (
            <label key={key} className="brutal bg-card px-3 py-1.5 text-xs flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={rules.commissionBase[key]}
                onChange={(e) => patchBase({ [key]: e.target.checked } as Partial<CommissionBase>)}
              />
              {COMMISSION_BASE_LABELS[key]}
            </label>
          ))}
        </div>
      </div>

      {/* 优惠扣点先后 */}
      <label className="brutal bg-card px-3 py-1.5 text-xs flex items-center gap-1.5 cursor-pointer w-fit">
        <input
          type="checkbox"
          checked={rules.discountBeforeCommission}
          onChange={(e) => patch({ discountBeforeCommission: e.target.checked })}
        />
        优惠在扣点前扣除
      </label>

      {/* 来源 */}
      <div className="brutal bg-muted/40 p-3 text-xs">
        <div className="font-bold text-foreground mb-1 flex items-center justify-between gap-2">
          <span>AI 参考来源</span>
          <button
            type="button"
            onClick={fetchReferences}
            disabled={fetching}
            className="brutal bg-card px-2 py-1 flex items-center gap-1.5 text-xs font-bold disabled:opacity-50"
          >
            {fetching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Globe className="w-3.5 h-3.5" />}
            {fetching ? "检索中…" : "联网获取参考规则"}
          </button>
        </div>
        {hasSource ? (
          <div className="text-muted-foreground break-all">{describeRuleSource(rules.source)}</div>
        ) : (
          <div className="text-muted-foreground/70">暂无 AI 参考来源（点击右上角联网拉取）</div>
        )}
      </div>

      {/* 确认 */}
      <label className="brutal bg-card px-3 py-2 text-xs flex items-center gap-2 cursor-pointer">
        <input
          type="checkbox"
          checked={rules.confirmed}
          onChange={(e) => patch({ confirmed: e.target.checked })}
        />
        <span className="font-bold">我已核对商家后台并确认以上平台规则</span>
      </label>

      {!rules.confirmed && (
        <div className="brutal bg-orange-soft p-3 text-xs flex items-center gap-2 text-foreground">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          规则未确认，仅可预览，不能生成正式报告
        </div>
      )}
    </div>
  );
}
