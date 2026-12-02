"use client";

import { useId } from "react";
import type { StoreLoss, StoreTax, TaxBaseKind } from "../../lib/types";
import { roundMoney } from "../../lib/numbers";

const TAX_BASE_LABELS: Record<TaxBaseKind, string> = {
  productRevenue: "商品营业收入",
  platformSettlement: "平台结算收入",
  preTaxProfit: "税前利润",
  custom: "自定义金额",
};

const num = (v: number) => (Number.isFinite(v) ? v : 0);

export default function RiskTaxEditor({
  loss,
  tax,
  onChange,
}: {
  loss: StoreLoss;
  tax: StoreTax;
  onChange: (patch: { loss?: StoreLoss; tax?: StoreTax }) => void;
}) {
  const uid = useId();

  return (
    <div className="space-y-3">
      <div className="brutal bg-card p-3 space-y-3">
        <div className="text-sm font-bold text-foreground">订单损失</div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label htmlFor={`${uid}-lossRate`} className="text-[11px] text-muted-foreground block mb-0.5">订单损失率（%）</label>
            <input
              id={`${uid}-lossRate`}
              type="number"
              min={0}
              max={100}
              value={num(loss.orderLossRate) * 100}
              onChange={(e) => onChange({ loss: { ...loss, orderLossRate: (e.target.value === "" ? 0 : Number(e.target.value)) / 100 } })}
              className="w-full px-2 py-1.5 text-sm font-mono border-2 border-border bg-card"
            />
          </div>
          <div>
            <label htmlFor={`${uid}-lossAmount`} className="text-[11px] text-muted-foreground block mb-0.5">单笔损失金额（元）</label>
            <input
              id={`${uid}-lossAmount`}
              type="number"
              min={0}
              step={0.01}
              value={num(loss.lossAmountPerOrder)}
              onChange={(e) => onChange({ loss: { ...loss, lossAmountPerOrder: e.target.value === "" ? 0 : Number(e.target.value) } })}
              onBlur={(e) => onChange({ loss: { ...loss, lossAmountPerOrder: roundMoney(e.target.value === "" ? 0 : Number(e.target.value)) } })}
              className="w-full px-2 py-1.5 text-sm font-mono border-2 border-border bg-card"
            />
          </div>
        </div>
        <label className="flex items-center gap-2 text-xs text-foreground cursor-pointer">
          <input type="checkbox" checked={loss.confirmed} onChange={(e) => onChange({ loss: { ...loss, confirmed: e.target.checked } })} className="accent-foreground" />
          已确认（含 0 值场景）
        </label>
      </div>

      <div className="brutal bg-card p-3 space-y-3">
        <div className="text-sm font-bold text-foreground">税费</div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label htmlFor={`${uid}-taxRate`} className="text-[11px] text-muted-foreground block mb-0.5">综合税率（%）</label>
            <input
              id={`${uid}-taxRate`}
              type="number"
              min={0}
              max={100}
              value={num(tax.rate) * 100}
              onChange={(e) => onChange({ tax: { ...tax, rate: (e.target.value === "" ? 0 : Number(e.target.value)) / 100 } })}
              className="w-full px-2 py-1.5 text-sm font-mono border-2 border-border bg-card"
            />
          </div>
          <div>
            <label htmlFor={`${uid}-taxBase`} className="text-[11px] text-muted-foreground block mb-0.5">计税基数</label>
            <select
              id={`${uid}-taxBase`}
              value={tax.base}
              onChange={(e) => onChange({ tax: { ...tax, base: e.target.value as TaxBaseKind } })}
              className="w-full px-2 py-1.5 text-sm border-2 border-border bg-card"
            >
              {(Object.keys(TAX_BASE_LABELS) as TaxBaseKind[]).map((k) => (
                <option key={k} value={k}>{TAX_BASE_LABELS[k]}</option>
              ))}
            </select>
          </div>
        </div>
        {tax.base === "custom" && (
          <div>
            <label htmlFor={`${uid}-customBase`} className="text-[11px] text-muted-foreground block mb-0.5">自定义计税基数（元）</label>
            <input
              id={`${uid}-customBase`}
              type="number"
              min={0}
              step={0.01}
              value={num(tax.customBase ?? 0)}
              onChange={(e) => onChange({ tax: { ...tax, customBase: e.target.value === "" ? 0 : Number(e.target.value) } })}
              onBlur={(e) => onChange({ tax: { ...tax, customBase: roundMoney(e.target.value === "" ? 0 : Number(e.target.value)) } })}
              className="w-full px-2 py-1.5 text-sm font-mono border-2 border-border bg-card"
            />
          </div>
        )}
        <label className="flex items-center gap-2 text-xs text-foreground cursor-pointer">
          <input type="checkbox" checked={tax.confirmed} onChange={(e) => onChange({ tax: { ...tax, confirmed: e.target.checked } })} className="accent-foreground" />
          已确认（含 0 值场景）
        </label>
      </div>
    </div>
  );
}
