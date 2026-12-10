"use client";

import { AlertTriangle, CheckCircle2, Sparkles } from "lucide-react";
import type { MerchantStore, StoreProfile, AudienceBucket } from "../../lib/types";
import { canConfirmAudience, inferAudienceMix, normalizeAudience } from "../../lib/audience";
import NumberField from "./number-field";

const BUCKETS: { key: AudienceBucket; label: string }[] = [
  { key: "students", label: "大学生" },
  { key: "workers", label: "上班族" },
  { key: "residents", label: "居民" },
  { key: "shoppers", label: "商圈客流" },
  { key: "other", label: "其他" },
];

export default function AudienceMixEditor({
  store,
  onChange,
}: {
  store: MerchantStore;
  onChange: (profile: StoreProfile) => void;
}) {
  const loc = store.locations.find((l) => l.selected) ?? store.locations[0];
  const inferred = inferAudienceMix(loc, store.profile.category, store.deliveryDemand ?? undefined);
  const audience = store.profile.audience ?? {
    students: 0, workers: 0, residents: 0, shoppers: 0, other: 0, confirmed: false,
  };

  const total = BUCKETS.reduce((s, b) => s + (audience[b.key] || 0), 0);
  const complete = canConfirmAudience(audience);

  const setBucket = (key: AudienceBucket, value: number) => {
    onChange({ ...store.profile, audience: normalizeAudience({ ...audience, [key]: value }) });
  };
  const applyInfer = () => {
    onChange({ ...store.profile, audience: { ...inferred.audience, confirmed: false } });
  };
  const toggleConfirmed = () => {
    onChange({ ...store.profile, audience: normalizeAudience({ ...audience, confirmed: !audience.confirmed }) });
  };

  return (
    <div className="space-y-3">
      <button
        type="button"
        onClick={applyInfer}
        className="brutal-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold bg-blue text-white"
      >
        <Sparkles className="w-3.5 h-3.5" /> 按周边主体生成客群建议
      </button>

      {inferred.basis.length > 0 && (
        <ul className="space-y-0.5 text-[11px] text-muted-foreground">
          {inferred.basis.map((b) => (
            <li key={b}>· {b}</li>
          ))}
        </ul>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
        {BUCKETS.map((b) => (
          <div key={b.key}>
            <label className="text-[11px] text-muted-foreground block mb-0.5">{b.label}（%）</label>
            <NumberField
              value={audience[b.key] || 0}
              onChange={(v) => setBucket(b.key, v)}
              max={100}
            />
          </div>
        ))}
      </div>

      <div className="flex items-center justify-between gap-2 text-xs">
        <span className={`font-mono font-bold ${complete ? "text-lime" : "text-orange"}`}>合计 {total}%</span>
        <span className="text-muted-foreground">占比合计需为 100%</span>
      </div>

      <label className="flex items-center gap-2 text-xs text-foreground cursor-pointer">
        <input type="checkbox" checked={audience.confirmed} disabled={!complete} onChange={toggleConfirmed} className="accent-foreground disabled:cursor-not-allowed" />
        我已结合实际情况确认客群构成
      </label>

      {!complete && (
        <div className="flex items-center gap-2 text-[11px] text-orange">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" /> 客群占比合计不是 100%，无法生成预测
        </div>
      )}
      {complete && audience.confirmed && (
        <div className="flex items-center gap-2 text-[11px] text-lime">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> 客群构成已确认
        </div>
      )}
    </div>
  );
}
