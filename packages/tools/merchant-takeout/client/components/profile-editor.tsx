"use client";

import { useId } from "react";
import type { StoreProfile } from "../../lib/types";
import { CATEGORIES } from "./meta";
import { roundMoney } from "../../lib/numbers";

function MoneyField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
}) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="text-xs text-muted-foreground block mb-1">{label}（元）</label>
      <input
        id={id}
        type="number"
        min={0}
        step={0.01}
        value={Number.isFinite(value) ? value : 0}
        onChange={(e) => onChange(e.target.value === "" ? 0 : Number(e.target.value))}
        onBlur={(e) => onChange(roundMoney(e.target.value === "" ? 0 : Number(e.target.value)))}
        placeholder="0"
        className="w-full px-2 py-1.5 text-sm font-mono border-2 border-border bg-card"
      />
    </div>
  );
}

interface ProfileEditorProps {
  profile: StoreProfile;
  onChange: (profile: StoreProfile) => void;
}

export default function ProfileEditor({ profile, onChange }: ProfileEditorProps) {
  const id = useId();
  const patch = (p: Partial<StoreProfile>) => onChange({ ...profile, ...p });

  return (
    <div className="space-y-4">
      <div>
        <div className="text-xs font-bold text-foreground mb-1.5">主营品类</div>
        <div className="flex flex-wrap gap-1.5">
          {CATEGORIES.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => patch({ category: c })}
              className={`brutal-chip px-2 py-1 text-[11px] ${profile.category === c ? "bg-yellow-soft" : "bg-card"}`}
            >
              {c}
            </button>
          ))}
        </div>
      </div>

      <div>
        <label htmlFor={`${id}-city`} className="text-xs text-muted-foreground block mb-1">城市</label>
        <input
          id={`${id}-city`}
          type="text"
          value={profile.city}
          onChange={(e) => patch({ city: e.target.value })}
          placeholder="例如：杭州"
          className="w-full px-2 py-1.5 text-sm border-2 border-border bg-card"
        />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        <MoneyField label="可投入资金" value={profile.availableCapital} onChange={(v) => patch({ availableCapital: v })} />
        <MoneyField label="预留周转金" value={profile.workingCapital} onChange={(v) => patch({ workingCapital: v })} />
        <MoneyField label="目标月净利润" value={profile.targetNetProfit} onChange={(v) => patch({ targetNetProfit: v })} />
      </div>

      <MoneyField label="月推广预算上限（0=不设限制）" value={profile.promotionBudgetCap || 0} onChange={(v) => patch({ promotionBudgetCap: v })} />

      <div>
        <label htmlFor={`${id}-tags`} className="text-xs text-muted-foreground block mb-1">辅助标签（逗号分隔）</label>
        <input
          id={`${id}-tags`}
          type="text"
          value={profile.tags.join(",")}
          onChange={(e) =>
            patch({
              tags: e.target.value.split(/[,，、\s]+/).filter((t) => t.trim()),
            })
          }
          placeholder="例如：现炒、川湘口味"
          className="w-full px-2 py-1.5 text-sm border-2 border-border bg-card"
        />
      </div>

      <div>
        <label htmlFor={`${id}-experience`} className="text-xs text-muted-foreground block mb-1">经营经验</label>
        <input
          id={`${id}-experience`}
          type="text"
          value={profile.experience}
          onChange={(e) => patch({ experience: e.target.value })}
          placeholder="例如：3 年餐饮经验，无外卖经验"
          className="w-full px-2 py-1.5 text-sm border-2 border-border bg-card"
        />
      </div>
    </div>
  );
}
