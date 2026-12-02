"use client";

import { useRouter } from "next/navigation";
import { Check, ArrowRight } from "lucide-react";
import type { MerchantStore, EvidenceTarget } from "../../lib/types";
import { getEvidenceReviewItems, type EvidenceReviewItem } from "../../lib/evidence-review";
import { confirmEvidenceTargets } from "../../lib/reference";
import { formatMoney } from "../../lib/numbers";

function fmtValue(item: EvidenceReviewItem): string {
  if (item.value === null) return "—";
  switch (item.format) {
    case "money":
      return formatMoney(item.value);
    case "percent":
      return `${(item.value * 100).toFixed(1)}%`;
    case "count":
      return item.value.toLocaleString("zh-CN");
    case "cost-per-order":
      return `${item.value.toFixed(2)} 元/单`;
  }
}

export default function EvidenceReviewList({
  store,
  onUpdate,
}: {
  store: MerchantStore;
  onUpdate: (next: MerchantStore) => void;
}) {
  const router = useRouter();
  const items = getEvidenceReviewItems(store);
  if (items.length === 0) return null;

  const grouped = new Map<number, EvidenceReviewItem[]>();
  for (const it of items) {
    const arr = grouped.get(it.levelId) ?? [];
    arr.push(it);
    grouped.set(it.levelId, arr);
  }

  const confirm = (targets: EvidenceTarget[]) => onUpdate(confirmEvidenceTargets(store, targets));
  const goLevel = (levelId: number) => router.push(`/tools/merchant-takeout/${store.id}?level=${levelId}`);

  const aiTargets = items.filter((i) => i.status === "ai").map((i) => i.target);

  return (
    <div className="space-y-2">
      {aiTargets.length > 0 && (
        <button
          onClick={() => confirm(aiTargets)}
          className="brutal-btn inline-flex items-center gap-1.5 px-2 py-1 text-[11px] font-bold bg-lime text-foreground"
        >
          <Check className="w-3 h-3" /> 确认全部 AI 预测（{aiTargets.length} 项）
        </button>
      )}

      {[...grouped.entries()].map(([levelId, list]) => (
        <div key={levelId} className="brutal bg-card p-2">
          <div className="flex items-center justify-between gap-2 mb-1">
            <span className="text-xs font-bold text-foreground">
              {String(levelId).padStart(2, "0")} {list[0].groupLabel} · {list.length} 项
            </span>
            <button
              onClick={() => goLevel(levelId)}
              className="brutal-btn inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-bold bg-card text-foreground"
            >
              去修改 <ArrowRight className="w-3 h-3" />
            </button>
          </div>
          <ul className="space-y-1.5">
            {list.map((it) => (
              <li key={it.target} className="flex items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <span className="text-foreground font-bold">
                    {it.entityLabel && <>{it.entityLabel} · </>}
                    {it.fieldLabel}
                  </span>
                  <span className="text-muted-foreground font-mono ml-2">当前 {fmtValue(it)}</span>
                  <div className="text-[10px] text-muted-foreground">
                    {it.sourceLabel} · {it.reason}
                  </div>
                </div>
                {(it.status === "ai" || it.status === "unmarked") && (
                  <button
                    onClick={() => confirm([it.target])}
                    className="brutal-btn inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-bold bg-card text-foreground shrink-0"
                  >
                    <Check className="w-3 h-3" /> 确认
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
