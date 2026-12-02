"use client";

import { useState } from "react";
import { Lightbulb } from "lucide-react";
import type { EvidenceTarget, EvidenceSource } from "../../lib/types";
import { useReference } from "./reference-context";
import { resolveReference, getBusinessValue, isEvidenceStale } from "../../lib/reference";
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
      <div className="flex items-center gap-2 text-[11px] font-mono">
        <span>低 {range.low}</span>
        <span className="text-muted-foreground">·</span>
        <span className="font-bold">中 {range.mid}</span>
        <span className="text-muted-foreground">·</span>
        <span>高 {range.high}</span>
        <span className="text-muted-foreground">{range.unit}</span>
      </div>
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
