"use client";

import { useState } from "react";
import { Lightbulb } from "lucide-react";
import type { EvidenceTarget } from "../../lib/types";
import { useReference } from "./reference-context";
import { resolveReference, getBusinessValue } from "../../lib/reference";
import NumberField from "./number-field";

interface ReferenceFieldProps {
  target: EvidenceTarget;
  label?: string;
  money?: boolean;
  percent?: boolean;
  step?: number;
  compact?: boolean;
}

export default function ReferenceField({ target, label, money, percent, step, compact }: ReferenceFieldProps) {
  const { store, setUserValue, applyBand } = useReference();
  const [open, setOpen] = useState(false);

  const raw = getBusinessValue(store, target);
  const range = resolveReference(store, target);

  const bulb = range && (
    <button
      type="button"
      onClick={() => setOpen((v) => !v)}
      title="查看行业参考"
      className="brutal-btn p-1.5 shrink-0 text-muted-foreground relative"
      aria-label={`${label ?? ""}行业参考`}
    >
      <Lightbulb className="w-3.5 h-3.5" />
    </button>
  );

  const popover = open && range && (
    <div className="brutal bg-muted/40 p-2 mt-1.5 space-y-1.5">
      <div className="text-[11px] text-muted-foreground">{range.basis}</div>
      <div className="text-[11px] font-mono">
        行业参考：低 {range.low} · 常见 {range.mid} · 高 {range.high} {range.unit}
      </div>
      <div className="flex items-center gap-1.5">
        <button type="button" onClick={() => applyBand(target, "low")} className="brutal-btn px-2 py-1 text-[11px] font-bold bg-card text-foreground">
          填入低值 {range.low}
        </button>
        <button type="button" onClick={() => applyBand(target, "mid")} className="brutal-btn px-2 py-1 text-[11px] font-bold bg-card text-foreground">
          填入常见值 {range.mid}
        </button>
        <button type="button" onClick={() => applyBand(target, "high")} className="brutal-btn px-2 py-1 text-[11px] font-bold bg-card text-foreground">
          填入高值 {range.high}
        </button>
      </div>
      <div className="text-[10px] text-muted-foreground">
        参考值仅作辅助，你可以直接在上方输入任意数值。
      </div>
    </div>
  );

  const input = (
    <NumberField
      value={raw === null ? 0 : raw}
      onChange={(v) => setUserValue(target, v)}
      step={step}
      money={money}
      percent={percent}
      ariaLabel={label}
    />
  );

  if (compact) {
    return (
      <div className="min-w-0">
        <div className="flex items-center gap-1.5">
          {input}
          {bulb}
        </div>
        {popover}
      </div>
    );
  }

  return (
    <div className="min-w-0">
      <div className="flex items-center justify-between gap-2 mb-0.5">
        <label className="text-xs text-muted-foreground">{label}</label>
      </div>
      <div className="flex items-center gap-1.5">
        {input}
        {bulb}
      </div>
      {popover}
    </div>
  );
}
