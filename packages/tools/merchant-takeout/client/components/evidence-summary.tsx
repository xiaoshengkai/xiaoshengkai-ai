"use client";

import { AlertTriangle, CheckCircle2 } from "lucide-react";
import type { MerchantStore } from "../../lib/types";
import { getEvidenceSummary } from "../../lib/reference";

const TRUST_META = {
  high: { label: "可信度高", cls: "bg-lime-soft", icon: CheckCircle2 },
  medium: { label: "可信度中", cls: "bg-yellow-soft", icon: AlertTriangle },
  low: { label: "可信度低", cls: "bg-orange-soft", icon: AlertTriangle },
} as const;

export default function EvidenceSummary({ store }: { store: MerchantStore }) {
  const s = getEvidenceSummary(store);
  const meta = TRUST_META[s.trust];
  const Icon = meta.icon;

  return (
    <div className="brutal bg-card p-3">
      <div className="flex items-center justify-between gap-2 mb-1.5">
        <span className="text-xs font-bold text-foreground">数据可信度</span>
        <span className={`brutal-chip px-2 py-0.5 text-[11px] ${meta.cls} inline-flex items-center gap-1`}>
          <Icon className="w-3 h-3" /> {meta.label}
        </span>
      </div>
      <div className="text-[11px] text-muted-foreground font-mono">
        关键数据 {s.total} 项：{s.user} 实填 · {s.preset} 参考 · {s.web} 联网 · {s.ai} AI
        {s.unmarked > 0 && ` · ${s.unmarked} 待确认`}
        {s.stale > 0 && ` · ${s.stale} 已过期`}
      </div>
      {s.reviewTargets.length > 0 && (
        <div className="text-[11px] text-orange mt-1">
          建议优先复核 {s.reviewTargets.length} 项关键数据
        </div>
      )}
    </div>
  );
}
