"use client";

import { useState } from "react";
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronRight } from "lucide-react";
import type { MerchantStore } from "../../lib/types";
import { getEvidenceSummary } from "../../lib/reference";
import EvidenceReviewList from "./evidence-review-list";

const TRUST_META = {
  high: { label: "可信度高", cls: "bg-lime-soft", icon: CheckCircle2 },
  medium: { label: "可信度中", cls: "bg-yellow-soft", icon: AlertTriangle },
  low: { label: "可信度低", cls: "bg-orange-soft", icon: AlertTriangle },
} as const;

const SEG = [
  { key: "user", label: "实填", color: "#16A34A" },
  { key: "web", label: "联网", color: "#00BFFF" },
  { key: "preset", label: "参考", color: "#FFE135" },
  { key: "ai", label: "AI", color: "#A855F7" },
  { key: "unmarked", label: "待确认", color: "#FF8C00" },
] as const;

export default function EvidenceSummary({
  store,
  onUpdate,
}: {
  store: MerchantStore;
  onUpdate: (next: MerchantStore) => void;
}) {
  const s = getEvidenceSummary(store);
  const meta = TRUST_META[s.trust];
  const Icon = meta.icon;
  const [open, setOpen] = useState(false);

  const counts: Record<string, number> = {
    user: s.user,
    web: s.web,
    preset: s.preset,
    ai: s.ai,
    unmarked: s.unmarked,
  };

  return (
    <div className="brutal bg-card p-3">
      <div className="flex items-center justify-between gap-2 mb-1.5">
        <span className="text-xs font-bold text-foreground">数据可信度</span>
        <span className={`brutal-chip px-2 py-0.5 text-[11px] ${meta.cls} inline-flex items-center gap-1`}>
          <Icon className="w-3 h-3" /> {meta.label}
        </span>
      </div>

      <div className="flex h-3 w-full border-2 border-border overflow-hidden mb-1.5">
        {SEG.map((seg) =>
          counts[seg.key] > 0 ? (
            <div
              key={seg.key}
              title={`${seg.label} ${counts[seg.key]}`}
              style={{ width: `${(counts[seg.key] / s.total) * 100}%`, background: seg.color }}
            />
          ) : null,
        )}
      </div>

      <div className="flex items-center justify-between gap-2">
        <div className="text-[11px] text-muted-foreground font-mono">
          关键数据 {s.total} 项：{s.user} 实填 · {s.preset} 参考 · {s.web} 联网 · {s.ai} AI
          {s.unmarked > 0 && ` · ${s.unmarked} 待确认`}
          {s.stale > 0 && ` · ${s.stale} 已过期`}
        </div>
        {s.reviewTargets.length > 0 && (
          <button
            onClick={() => setOpen((v) => !v)}
            className="brutal-btn inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-bold bg-card text-foreground shrink-0"
          >
            {open ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
            建议优先复核 {s.reviewTargets.length} 项
          </button>
        )}
      </div>

      {open && s.reviewTargets.length > 0 && (
        <div className="mt-2">
          <EvidenceReviewList store={store} onUpdate={onUpdate} />
        </div>
      )}
    </div>
  );
}
