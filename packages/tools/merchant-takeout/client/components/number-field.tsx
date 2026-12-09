"use client";

import { useState } from "react";
import { roundMoney } from "../../lib/numbers";

interface NumberFieldProps {
  id?: string;
  value: number;
  onChange: (v: number) => void;
  className?: string;
  placeholder?: string;
  step?: number;
  min?: number;
  max?: number;
  ariaLabel?: string;
  /** 失焦时按金额收口到 2 位小数 */
  money?: boolean;
  /** 模型存 0~1 小数，界面按百分比输入显示（如输入 6.6 存 0.066） */
  percent?: boolean;
  disabled?: boolean;
}

/**
 * 统一数字输入：值为 0 时显示空串（免删 0 直接输入）；
 * percent 模式按 ×100 显示并回写 /100；money 模式失焦收口两位小数。
 * 输入过程中显示草稿原文（不随模型四舍五入跳变），失焦回到模型值。
 */
export default function NumberField({
  id,
  value,
  onChange,
  className,
  placeholder,
  step,
  min,
  max,
  ariaLabel,
  money,
  percent,
  disabled,
}: NumberFieldProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const model = Number.isFinite(value) ? value : 0;
  const shown = percent ? model * 100 : model;
  const display = draft ?? (shown === 0 ? "" : String(shown));

  const commit = (raw: string) => {
    if (raw.trim() === "") {
      onChange(0);
      return;
    }
    let n = Number(raw);
    if (!Number.isFinite(n)) n = 0;
    if (money) n = roundMoney(n);
    onChange(percent ? n / 100 : n);
  };

  return (
    <input
      id={id}
      type="number"
      min={min ?? 0}
      max={max}
      step={step ?? (money ? 0.01 : undefined)}
      value={display}
      onChange={(e) => {
        setDraft(e.target.value);
        commit(e.target.value);
      }}
      onBlur={() => {
        if (draft !== null) {
          commit(draft);
          setDraft(null);
        }
      }}
      placeholder={placeholder ?? "0"}
      aria-label={ariaLabel}
      disabled={disabled}
      className={`px-2 py-1.5 text-sm font-mono border-2 border-border bg-card ${className ?? "w-full"}`}
    />
  );
}
