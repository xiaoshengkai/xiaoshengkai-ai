"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Camera, Copy, Trash2, Loader2 } from "lucide-react";
import type { MerchantStore, StoreSnapshot } from "../../lib/types";
import { BASE } from "../../../client/base";
import { useToolsUi } from "../../../client/ui";
import { merchantErrorMessage, useMerchantApi } from "./api";
import { buildCreateSnapshotRequest } from "../snapshot-request";

const fmtDate = (ts: number) =>
  new Date(ts).toLocaleString("zh-CN", { hour12: false });

export default function SnapshotPanel({ store }: { store: MerchantStore }) {
  const router = useRouter();
  const { ConfirmDialog } = useToolsUi();
  const api = useMerchantApi();
  const [snapshots, setSnapshots] = useState<StoreSnapshot[]>([]);
  const [label, setLabel] = useState("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<StoreSnapshot | null>(null);
  const [deleting, setDeleting] = useState(false);

  const refresh = async () => {
    setLoading(true);
    try {
      const res = await api(`${BASE}/api/tools/merchant-takeout/snapshots?storeId=${store.id}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || "快照加载失败");
      setSnapshots(data.snapshots ?? []);
    } catch (e) {
      const message = merchantErrorMessage(e, "快照加载失败");
      if (message) toast.error(message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store.id]);

  const saveSnapshot = async () => {
    setSaving(true);
    try {
      const res = await api(`${BASE}/api/tools/merchant-takeout/snapshots`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildCreateSnapshotRequest(store, label)),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        toast.error(data.error || "快照保存失败，请重试");
        return;
      }
      toast.success("快照保存成功");
      setLabel("");
      await refresh();
    } catch (e) {
      const message = merchantErrorMessage(e, "网络请求失败，请重试");
      if (message) toast.error(message);
    } finally {
      setSaving(false);
    }
  };

  const copySnapshot = async (s: StoreSnapshot) => {
    try {
      const res = await api(`${BASE}/api/tools/merchant-takeout/snapshots?copy=1`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: s.id, name: `${s.label} (复制)` }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok || !data.store) throw new Error(data.error || "复制失败");
      router.push(`/tools/merchant-takeout/${data.store.id}`);
    } catch (e) {
      const message = merchantErrorMessage(e, "复制失败");
      if (message) toast.error(message);
    }
  };

  const doDelete = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      const res = await api(`${BASE}/api/tools/merchant-takeout/snapshots?id=${pendingDelete.id}`, {
        method: "DELETE",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || "删除失败");
      setPendingDelete(null);
      await refresh();
    } catch (e) {
      const message = merchantErrorMessage(e, "删除失败");
      if (message) toast.error(message);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <input
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          placeholder="快照名称（可选）"
          className="flex-1 px-3 py-1.5 text-sm border-2 border-border bg-card"
        />
        <button
          onClick={() => void saveSnapshot()}
          disabled={saving}
          className="brutal-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold bg-foreground text-background disabled:opacity-60"
        >
          {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Camera className="w-3.5 h-3.5" />}
          保存当前方案为快照
        </button>
      </div>

      {loading && <div className="text-xs text-muted-foreground">加载中…</div>}

      {!loading && snapshots.length === 0 && (
        <div className="text-xs text-muted-foreground">还没有保存的方案快照</div>
      )}

      {snapshots.map((s) => (
        <div key={s.id} className="brutal bg-card p-3 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-sm font-bold text-foreground truncate">{s.label}</div>
            <div className="text-[11px] text-muted-foreground font-mono">{fmtDate(s.createdAt)}</div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => void copySnapshot(s)}
              className="brutal-btn inline-flex items-center gap-1 px-2 py-1 text-xs font-bold bg-blue text-white"
            >
              <Copy className="w-3.5 h-3.5" /> 复制为新方案
            </button>
            <button
              onClick={() => setPendingDelete(s)}
              className="brutal-btn inline-flex items-center gap-1 px-2 py-1 text-xs font-bold bg-card text-foreground"
            >
              <Trash2 className="w-3.5 h-3.5" /> 删除
            </button>
          </div>
        </div>
      ))}

      <ConfirmDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => !open && setPendingDelete(null)}
        title="删除方案快照"
        description={`确认删除「${pendingDelete?.label ?? ""}」？此操作不可撤销。`}
        confirmLabel="删除"
        loading={deleting}
        onConfirm={() => void doDelete()}
      />
    </div>
  );
}
