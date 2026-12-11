"use client";

import { useId } from "react";
import type { StoreLocation } from "../../lib/types";
import CompetitorEditor from "./competitor-editor";

export default function CompetitorSection({ storeId, location, onChange }: { storeId?: string; location: StoreLocation; onChange: (patch: Partial<StoreLocation>) => void }) {
  const competitorsId = useId();
  return (
    <div className="space-y-3">
      <div>
        <div className="text-xs font-bold text-foreground mb-1.5">竞店说明</div>
        <label htmlFor={competitorsId} className="text-xs text-muted-foreground block mb-1">
          代表竞店的月售/评分/价格/活动等说明
        </label>
        <textarea
          id={competitorsId}
          value={location.competitors}
          onChange={(e) => onChange({ competitors: e.target.value })}
          rows={3}
          placeholder="如：500m 内一家月售 2000+ 的同品类店，客单价 ¥25，满减活动频繁…"
          className="w-full px-2 py-1.5 text-sm border-2 border-border bg-card"
        />
      </div>

      <div>
        <div className="text-xs font-bold text-foreground mb-1.5">竞店卡片</div>
        <CompetitorEditor
          storeId={storeId}
          competitors={location.competitorList ?? []}
          onChange={(list) => onChange({ competitorList: list })}
        />
      </div>
    </div>
  );
}
