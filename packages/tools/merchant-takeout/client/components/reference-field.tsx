"use client";

import { useState } from "react";
import { Lightbulb } from "lucide-react";
import type { EvidenceTarget, EvidenceSource, ReferenceRange, MerchantStore } from "../../lib/types";
import { useReference } from "./reference-context";
import { resolveReference, getBusinessValue, getComparableReferenceValue, isEvidenceStale } from "../../lib/reference";
import { roundMoney } from "../../lib/numbers";

const SOURCE_META: Record<EvidenceSource, { label: string; cls: string }> = {
  user: { label: "用户实填", cls: "bg-lime-soft" },
  preset: { label: "参考估算", cls: "bg-yellow-soft" },
  web: { label: "联网参考", cls: "bg-blue-soft" },
  ai: { label: "AI 预测", cls: "bg-purple-soft" },
};

interface ReferenceFieldProps {
  target: EvidenceTarget;
  label?: string;
  money?: boolean;
  percent?: boolean;
  step?: number;
  compact?: boolean;
}

const DOT_CLS: Record<EvidenceSource, string> = {
  user: "bg-lime",
  preset: "bg-yellow",
  web: "bg-blue",
  ai: "bg-purple",
};

function BulletChart({
  store,
  target,
  range,
}: {
  store: MerchantStore;
  target: EvidenceTarget;
  range: ReferenceRange;
}) {
  const current = getComparableReferenceValue(store, target);
  const width = range.high - range.low;
  const hasRange = width > 0;
  const pos = hasRange && current !== null ? (current - range.low) / width : null;

  let color = "#16A34A";
  if (pos !== null) {
    const exceed = Math.max(0, -pos, pos - 1);
    const ratio = hasRange ? exceed / 1 : 0;
    if (ratio > 0.3) color = "#FF8C00";
    else if (exceed > 0) color = "#FFE135";
  }

  return (
    <div>
      {hasRange && (
        <div className="relative h-4 mb-1">
          <div className="absolute inset-x-0 top-1/2 -translate-y-1/2 h-1.5 border border-border bg-card" />
          <div
            className="absolute top-1/2 -translate-y-1/2 h-2.5 border border-border"
            style={{ left: "0%", width: "100%", background: "#F5F5F5", opacity: 0.6 }}
          />
          <div
            className="absolute top-1/2 -translate-y-1/2 w-0.5 h-4 border border-border"
            style={{ left: `${((range.mid - range.low) / width) * 100}%`, background: "#0A0A0A" }}
          />
          {pos !== null && (
            <div
              className="absolute top-0 -translate-x-1/2 w-1.5 h-4 border border-border"
              style={{
                left: `${Math.min(100, Math.max(0, pos * 100))}%`,
                background: color,
              }}
              title={`当前 ${current}`}
            />
          )}
        </div>
      )}
      <div className="flex items-center gap-2 text-[11px] font-mono">
        <span>低 {range.low}</span>
        <span className="text-muted-foreground">·</span>
        <span className="font-bold">中 {range.mid}</span>
        <span className="text-muted-foreground">·</span>
        <span>高 {range.high}</span>
        <span className="text-muted-foreground">{range.unit}</span>
        {current !== null && (
          <span className="ml-auto" style={{ color }}>
            当前 {Number(current.toFixed(2))}
          </span>
        )}
      </div>
    </div>
  );
}

export default function ReferenceField({ target, label, money, percent, step, compact }: ReferenceFieldProps) {
  const { store, setUserValue, applyPreset, getEvidence } = useReference();
  const [open, setOpen] = useState(false);

  const raw = getBusinessValue(store, target);
  const displayValue = raw === null ? 0 : percent ? raw * 100 : raw;
  const evidence = getEvidence(target);
  const stale = evidence ? isEvidenceStale(store, target, evidence) : false;
  const range = resolveReference(store, target);

  const onInput = (v: string) => {
    const n = v === "" ? 0 : Number(v);
    const value = percent ? n / 100 : n;
    setUserValue(target, money ? roundMoney(value) : value);
  };

  const badge = evidence ? SOURCE_META[evidence.source] : null;

  const bulb = range && (
    <button
      type="button"
      onClick={() => setOpen((v) => !v)}
      title={badge ? `${badge.label}${stale ? "（已过期）" : ""} · 查看参考区间` : "查看参考区间"}
      className="brutal-btn p-1.5 shrink-0 text-muted-foreground relative"
      aria-label={`${label ?? ""}参考区间`}
    >
      <Lightbulb className="w-3.5 h-3.5" />
      {evidence && <span className={`absolute top-0.5 right-0.5 w-1.5 h-1.5 rounded-full ${DOT_CLS[evidence.source]}`} />}
    </button>
  );

  const popover = open && range && (
    <div className="brutal bg-muted/40 p-2 mt-1.5 space-y-1.5">
      <div className="text-[11px] text-muted-foreground">{range.basis}</div>
      <BulletChart target={target} range={range} store={store} />
      <button
        type="button"
        onClick={() => applyPreset(target)}
        className="brutal-btn px-2 py-1 text-[11px] font-bold bg-blue text-white"
      >
        采用中位值
      </button>
    </div>
  );

  const input = (
    <input
      type="number"
      min={0}
      step={money ? 0.01 : step}
      value={Number.isFinite(displayValue) ? displayValue : 0}
      onChange={(e) => onInput(e.target.value)}
      onBlur={money ? (e) => onInput(e.target.value) : undefined}
      placeholder="0"
      aria-label={label}
      className="w-full px-2 py-1.5 text-sm font-mono border-2 border-border bg-card"
    />
  );

  if (compact) {
    return (
      <div>
        <div className="flex items-center gap-1.5">
          {input}
          {bulb}
        </div>
        {popover}
      </div>
    );
  }

  return (
    <div>
      <div className="flex items-center justify-between gap-2 mb-0.5">
        <label className="text-xs text-muted-foreground">{label}</label>
        {badge && (
          <span className={`brutal-chip px-1.5 py-0 text-[10px] ${badge.cls}`}>
            {badge.label}
            {stale ? "·已过期" : ""}
          </span>
        )}
      </div>
      <div className="flex items-center gap-1.5">
        {input}
        {bulb}
      </div>
      {popover}
    </div>
  );
}
