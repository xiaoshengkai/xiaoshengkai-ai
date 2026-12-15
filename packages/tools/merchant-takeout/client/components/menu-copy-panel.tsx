"use client";

import { useState } from "react";
import { Copy, X, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { BASE } from "../../../client/base";
import type { MerchantStore, MerchantStoreSummary } from "../../lib/types";
import { merchantErrorMessage, useMerchantApi } from "./api";

interface MenuCopyPanelProps {
  store: MerchantStore;
  onApply: (source: MerchantStore) => void;
}

/** 从其他店铺复制菜单：读取来源店已保存的物料/商品/购物篮，整菜单覆盖当前店。 */
export default function MenuCopyPanel({ store, onApply }: MenuCopyPanelProps) {
  const api = useMerchantApi();
  const [open, setOpen] = useState(false);
  const [stores, setStores] = useState<MerchantStoreSummary[]>([]);
  const [loadingStores, setLoadingStores] = useState(false);
  const [selectedId, setSelectedId] = useState("");
  const [source, setSource] = useState<MerchantStore | null>(null);
  const [loadingSource, setLoadingSource] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const openPanel = async () => {
    setOpen(true);
    setError("");
    setSource(null);
    setSelectedId("");
    setLoadingStores(true);
    try {
      const res = await api(`${BASE}/api/tools/merchant-takeout`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || "店铺列表加载失败");
      setStores((data.stores || []).filter((s: MerchantStoreSummary) => s.id !== store.id));
    } catch (e) {
      const message = merchantErrorMessage(e, "店铺列表加载失败");
      if (message) setError(message);
    } finally {
      setLoadingStores(false);
    }
  };

  const select = async (id: string) => {
    setSelectedId(id);
    setSource(null);
    setError("");
    if (!id) return;
    setLoadingSource(true);
    try {
      const res = await api(`${BASE}/api/tools/merchant-takeout?id=${id}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok || !data.store) throw new Error(data.error || "店铺菜单读取失败");
      setSelectedId((current) => {
        if (current === id) setSource(data.store as MerchantStore);
        return current;
      });
    } catch (e) {
      const message = merchantErrorMessage(e, "店铺菜单读取失败");
      if (message) setError(message);
    } finally {
      setLoadingSource(false);
    }
  };

  const copyable = !!source && source.products.length > 0;

  const apply = () => {
    if (!source || !copyable || busy) return;
    setBusy(true);
    onApply(source);
    toast(`🟢 已从「${source.profile.name}」复制菜单（${source.materials.length} 物料 / ${source.products.length} 商品 / ${source.baskets.length} 购物篮）`);
    setBusy(false);
    setOpen(false);
  };

  return (
    <>
      <div className="brutal bg-card p-4 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-foreground">从其他店铺复制菜单</h3>
            <p className="text-[11px] text-muted-foreground mt-0.5">
              用另一家店铺已保存的物料、菜单商品和购物篮整体覆盖本店菜单；不改变选址、成本与平台规则。
            </p>
          </div>
          <button
            type="button"
            onClick={() => void openPanel()}
            className="brutal-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold bg-card text-foreground shrink-0"
          >
            <Copy className="w-3.5 h-3.5" /> 选择来源店铺
          </button>
        </div>
      </div>

      {open && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4" onClick={() => { if (!busy && !loadingSource) setOpen(false); }}>
          <div className="brutal bg-card w-[440px] max-h-[85vh] overflow-auto" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between px-4 py-3 border-b-2 border-border">
              <h3 className="text-sm font-bold text-foreground font-heading">复制其他店铺菜单</h3>
              <button onClick={() => setOpen(false)} disabled={busy} className="text-muted-foreground/70 hover:text-muted-foreground" aria-label="关闭">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-3">
              <div>
                <label className="text-xs text-muted-foreground block mb-1">来源店铺（已保存数据）</label>
                {loadingStores ? (
                  <div className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="w-3.5 h-3.5 animate-spin" /> 加载店铺列表…</div>
                ) : (
                  <select
                    value={selectedId}
                    onChange={(e) => void select(e.target.value)}
                    className="w-full border-2 border-border bg-card px-2 py-1.5 text-sm"
                  >
                    <option value="">请选择</option>
                    {stores.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.profile.name}{s.profile.category ? ` · ${s.profile.category}` : ""}{s.profile.city ? ` · ${s.profile.city}` : ""}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {loadingSource && <div className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="w-3.5 h-3.5 animate-spin" /> 读取菜单…</div>}

              {source && (
                <div className="brutal bg-muted/40 p-2.5 text-xs space-y-1">
                  <p>将覆盖本店菜单，复制内容：</p>
                  <p className="font-mono">物料 {source.materials.length} · 商品 {source.products.length} · 购物篮 {source.baskets.length}</p>
                  <p className="text-muted-foreground">客群购物篮偏好会被清空，需重新确认；既有年度预测将标记为待重新测算。</p>
                  {!copyable && <p className="text-orange">该店铺没有菜单商品，无法复制。</p>}
                </div>
              )}

              {error && <p className="text-xs text-red-700">{error}</p>}

              <div className="flex gap-2 justify-end pt-1">
                <button onClick={() => setOpen(false)} disabled={busy} className="brutal-btn px-3 py-1.5 text-xs font-bold bg-card text-foreground">取消</button>
                <button
                  onClick={apply}
                  disabled={!copyable || busy}
                  className={`brutal-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold ${copyable ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}
                >
                  {busy ? <><Loader2 className="w-3.5 h-3.5 animate-spin" /> 复制中…</> : "确认复制并覆盖"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
