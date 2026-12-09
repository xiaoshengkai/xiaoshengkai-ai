"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { BASE } from "../../client/base";
import { toast } from "sonner";
import { Plus, ListChecks } from "lucide-react";
import type { MerchantStore } from "../lib/types";
import StoreList from "./components/store-list";
import StoreSetup from "./components/store-setup";
import StoreCopyDialog from "./components/store-copy-dialog";
import { useToolsUi } from "../../client/ui";
import { merchantErrorMessage, useMerchantApi } from "./components/api";

export default function MerchantTakeoutPage() {
  const router = useRouter();
  const { ConfirmDialog } = useToolsUi();
  const api = useMerchantApi();
  const [stores, setStores] = useState<MerchantStore[]>([]);
  const [loading, setLoading] = useState(true);
  const [createOpen, setCreateOpen] = useState(false);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [copySource, setCopySource] = useState<MerchantStore | null>(null);
  const [batchMode, setBatchMode] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [batchConfirm, setBatchConfirm] = useState(false);
  const [batchBusy, setBatchBusy] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const fetchStores = useCallback(async () => {
    try {
      setLoadError(null);
      const res = await api(`${BASE}/api/tools/merchant-takeout`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || "店铺列表加载失败");
      setStores(data.stores || []);
    } catch (e) {
      setLoadError(merchantErrorMessage(e, "店铺列表加载失败"));
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    fetchStores();
  }, [fetchStores]);

  const handleDelete = useCallback(async () => {
    if (!deleteId) return;
    const id = deleteId;
    setDeleteId(null);
    try {
      const res = await api(`${BASE}/api/tools/merchant-takeout?id=${id}`, { method: "DELETE" });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok) {
        toast("🟢 已删除");
        fetchStores();
      } else {
        toast(`🔴 ${data.error || "删除失败"}`);
      }
    } catch (e) {
      const message = merchantErrorMessage(e, "请求失败");
      if (message) toast(`🔴 ${message}`);
    }
  }, [api, deleteId, fetchStores]);

  const toggleSelect = useCallback((id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const handleBatchDelete = useCallback(async () => {
    const ids = [...selected];
    if (ids.length === 0 || batchBusy) return;
    setBatchBusy(true);
    try {
      const res = await api(`${BASE}/api/tools/merchant-takeout`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || "批量删除失败");
      const deleted: string[] = data.deleted ?? [];
      const failed: string[] = data.failed ?? [];
      if (failed.length === 0) toast(`🟢 已删除 ${deleted.length} 家店铺`);
      else toast(`🟡 删除 ${deleted.length} 家，失败 ${failed.length} 家`);
      setBatchMode(false);
      setSelected(new Set());
      fetchStores();
    } catch (e) {
      const message = merchantErrorMessage(e, "批量删除失败");
      if (message) toast(`🔴 ${message}`);
    } finally {
      setBatchBusy(false);
      setBatchConfirm(false);
    }
  }, [api, selected, batchBusy, fetchStores]);

  return (
    <div className="flex flex-col h-full">
      {/* 头部 */}
      <div className="flex items-center justify-between px-4 py-3 border-b-2 border-border">
        <div>
          <h2 className="text-lg font-bold text-foreground font-heading">外卖开店模拟器</h2>
          <p className="text-xs text-muted-foreground">从品类、选址到平台规则的 AI 外卖店数字沙盘</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => router.push("/tools")}
            className="brutal-btn px-3 py-1.5 text-xs font-bold bg-card text-foreground"
          >
            返回
          </button>
          {stores.length > 0 && !batchMode && (
            <>
              <button
                onClick={() => {
                  setBatchMode(true);
                  setSelected(new Set());
                }}
                className="brutal-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold bg-card text-foreground"
              >
                <ListChecks className="w-3.5 h-3.5" /> 批量管理
              </button>
              <button
                onClick={() => setCreateOpen(true)}
                className="brutal-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold bg-primary text-primary-foreground"
              >
                <Plus className="w-3.5 h-3.5" /> 创建模拟店铺
              </button>
            </>
          )}
        </div>
      </div>

      {/* 批量管理工具栏 */}
      {batchMode && (
        <div className="px-4 py-2 border-b-2 border-border flex items-center gap-2 flex-wrap">
          <span className="text-xs font-bold text-foreground">已选 {selected.size} 家</span>
          <button
            onClick={() => setSelected(new Set(stores.map((s) => s.id)))}
            className="brutal-btn px-2 py-1 text-xs font-bold bg-card text-foreground"
          >
            全选
          </button>
          <button
            onClick={() => setSelected(new Set())}
            className="brutal-btn px-2 py-1 text-xs font-bold bg-card text-foreground"
          >
            取消选择
          </button>
          <button
            onClick={() => setBatchConfirm(true)}
            disabled={selected.size === 0 || batchBusy}
            className="brutal-btn px-2 py-1 text-xs font-bold bg-destructive text-white disabled:opacity-50"
          >
            删除所选（{selected.size}）
          </button>
          <button
            onClick={() => {
              setBatchMode(false);
              setSelected(new Set());
            }}
            className="brutal-btn px-2 py-1 text-xs font-bold bg-card text-foreground"
          >
            退出批量管理
          </button>
        </div>
      )}

      {/* 列表 */}
      <div className="flex-1 overflow-auto p-4">
        {loading ? (
          <div className="flex flex-col items-center justify-center h-full text-muted-foreground gap-2">
            <span className="text-3xl">🏪</span>
            <p className="text-sm">加载中…</p>
          </div>
        ) : loadError ? (
          <div className="flex flex-col items-center justify-center h-full text-muted-foreground gap-2">
            <p className="text-sm text-orange">{loadError}</p>
            <button onClick={() => void fetchStores()} className="brutal-btn px-3 py-1.5 text-xs font-bold bg-card">重试</button>
          </div>
        ) : (
          <StoreList
            stores={stores}
            onOpen={(id) => router.push(`/tools/merchant-takeout/${id}`)}
            onOpenGame={(id) => router.push(`/tools/merchant-takeout/${id}?view=game`)}
            onDelete={setDeleteId}
            onCreate={() => setCreateOpen(true)}
            onCopy={setCopySource}
            batchMode={batchMode}
            selectedIds={selected}
            onToggleSelect={toggleSelect}
          />
        )}
      </div>

      <StoreSetup open={createOpen} onClose={() => setCreateOpen(false)} />

      {copySource && (
        <StoreCopyDialog key={copySource.id} source={copySource} onClose={() => setCopySource(null)} />
      )}

      <ConfirmDialog
        open={!!deleteId}
        onOpenChange={(open) => {
          if (!open) setDeleteId(null);
        }}
        title="删除店铺"
        description="删除后该店铺的所有模拟数据（含报告、快照与助手对话）将一并清除，且不可恢复。确定删除？"
        onConfirm={handleDelete}
      />

      <ConfirmDialog
        open={batchConfirm}
        onOpenChange={(open) => {
          if (!open) setBatchConfirm(false);
        }}
        title="批量删除店铺"
        description={`将删除选中的 ${selected.size} 家店铺，含其报告、快照与助手对话，不可恢复。确定删除？`}
        onConfirm={handleBatchDelete}
      />
    </div>
  );
}
