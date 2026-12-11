"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { BASE } from "../../../client/base";
import { toast } from "sonner";
import { X, Loader2, MapPin } from "lucide-react";
import type { MerchantStoreSummary } from "../../lib/types";
import { merchantErrorMessage, useMerchantApi } from "./api";

interface StoreCopyDialogProps {
  source: MerchantStoreSummary | null;
  onClose: () => void;
}

/** 快速店铺：复制已有店铺的 1/3/4/5 关经营配置，重置黄金选址与流量决战，成功后直达第 2 关 */
export default function StoreCopyDialog({ source, onClose }: StoreCopyDialogProps) {
  const router = useRouter();
  const api = useMerchantApi();
  const [name, setName] = useState(source ? `${source.profile.name} - 副本` : "");
  const [busy, setBusy] = useState(false);
  const fieldId = "store-copy-name";

  if (!source) return null;

  const canSubmit = name.trim().length > 0 && !busy;

  const handleSubmit = async () => {
    setBusy(true);
    try {
      const res = await api(`${BASE}/api/tools/merchant-takeout`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim(), copyFromId: source.id }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || "复制失败");
      toast("🟢 快速店铺创建成功");
      router.push(`/tools/merchant-takeout/${data.store.id}?level=2`);
    } catch (e) {
      const message = merchantErrorMessage(e, "复制失败");
      if (message) toast(`🔴 ${message}`);
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4" onClick={busy ? undefined : onClose}>
      <div className="brutal bg-card w-[440px] max-h-[85vh] overflow-auto" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-4 py-3 border-b-2 border-border">
          <h3 className="text-sm font-bold text-foreground font-heading">快速店铺</h3>
          <button onClick={onClose} className="text-muted-foreground/70 hover:text-muted-foreground" aria-label="关闭">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3">
          <p className="text-xs text-muted-foreground leading-relaxed">
            复制「{source.profile.name}」的经营配置（品类成本、菜单购物篮、平台规则），不复制黄金选址和流量决战，创建后重新选址。
          </p>

          <div>
            <label htmlFor={fieldId} className="text-xs text-muted-foreground block mb-1">新店铺名称 *</label>
            <input
              id={fieldId}
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="例如：老王家常菜 - 副本"
              className="w-full px-2 py-1.5 text-sm border-2 border-border"
            />
          </div>

          <div className="flex gap-2 justify-end pt-1">
            <button
              onClick={onClose}
              disabled={busy}
              className="brutal-btn px-3 py-1.5 text-xs font-bold bg-card text-foreground"
            >
              取消
            </button>
            <button
              onClick={handleSubmit}
              disabled={!canSubmit}
              className={`brutal-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold ${
                canSubmit ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
              }`}
            >
              {busy ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" /> 复制中…
                </>
              ) : (
                <>
                  创建并重新选址 <MapPin className="w-3.5 h-3.5" />
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
