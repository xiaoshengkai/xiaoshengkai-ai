"use client";

import { useState } from "react";
import { Sparkles, Loader2, CheckCircle2, AlertTriangle, Flame } from "lucide-react";
import { BASE } from "../../../client/base";
import { toast } from "sonner";
import type { MerchantStore } from "../../lib/types";
import type { MarketBand, MenuProposalItem } from "../../lib/market-menu";
import { applyMenuProposal, redistributeBasketShares } from "../../lib/market-menu";
import { formatMoney } from "../../lib/numbers";
import { inferProductKind } from "../../lib/materials";
import NumberField from "./number-field";
import { merchantErrorMessage, useMerchantApi } from "./api";

interface ProposalDto {
  product: MerchantStore["products"][number];
  weight: number;
  reason: string;
  contribution: number;
  cost: number;
}

interface GenerateResponse {
  ok: boolean;
  market: MarketBand | null;
  proposals: ProposalDto[];
  suggestedShare: number;
  notes: string[];
  error?: string;
}

/**
 * 按周边价格设计菜单：竞店热销价格带 + 现有食材 → AI 提案 → 勾选采用（追加商品与购物篮，不覆盖已有内容）。
 * 价格带/占比重排由确定性代码计算；AI 只出创意，服务端已校验配方与盈利。
 */
export default function MenuAssistantPanel({
  store,
  onChange,
}: {
  store: MerchantStore;
  onChange: (store: MerchantStore) => void;
}) {
  const api = useMerchantApi();
  const [count, setCount] = useState(5);
  const [share, setShare] = useState(30);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<GenerateResponse | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const hasIngredients = (store.materials ?? []).some((m) => m.kind === "ingredient");
  const hasHotProducts = (store.locations ?? []).some(
    (l) => (l.competitorList ?? []).some((c) => (c.hotProducts ?? []).length > 0),
  );

  const generate = async () => {
    setBusy(true);
    try {
      const res = await api(`${BASE}/api/tools/merchant-takeout/menu-proposal`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ storeId: store.id, count }),
      });
      const data = (await res.json()) as GenerateResponse;
      if (!res.ok || !data.ok) throw new Error(data.error || "生成失败");
      setResult(data);
      setShare(data.suggestedShare || 30);
      setSelected(new Set(data.proposals.map((p) => p.product.id)));
      if (data.proposals.length === 0) toast("⚠️ 没有可用的提案，请看说明");
    } catch (e) {
      const message = merchantErrorMessage(e, "生成失败");
      if (message) toast(`🔴 ${message}`);
    } finally {
      setBusy(false);
    }
  };

  const toggle = (id: string) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelected(next);
  };

  const selectedItems: MenuProposalItem[] = (result?.proposals ?? [])
    .filter((p) => selected.has(p.product.id))
    .map((p) => ({ product: p.product, weight: p.weight }));

  const preview =
    selectedItems.length > 0 ? redistributeBasketShares(store.baskets, selectedItems, share) : null;

  const apply = () => {
    if (selectedItems.length === 0) return;
    const { store: next } = applyMenuProposal(store, selectedItems, share);
    onChange(next);
    toast(`🟢 已采用 ${selectedItems.length} 个商品，购物篮占比已重排`);
    setResult(null);
    setSelected(new Set());
  };

  const market = result?.market ?? null;

  return (
    <div className="brutal bg-card p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-foreground">按周边价格设计菜单</h3>
          <p className="text-[11px] text-muted-foreground mt-0.5">
            用竞店热销实付价判断周边可接受价位，结合现有食材生成菜单提案；确认后追加商品与购物篮，不覆盖已有内容
          </p>
        </div>
      </div>

      {/* 市场价格带 */}
      {market && (
        <div className="brutal bg-muted/40 p-2.5 flex flex-wrap items-baseline gap-x-1 gap-y-0.5 text-xs font-mono">
          <span className="text-muted-foreground">周边价格带（销量加权）</span>
          <span className="font-bold text-foreground">
            低价 ¥{market.p25.toFixed(1)} ｜ 主力 ¥{market.p50.toFixed(1)} ｜ 高价 ¥{market.p75.toFixed(1)}
          </span>
          <span className="text-muted-foreground mx-0.5">｜</span>
          <span className="text-muted-foreground">有效商品 {market.validProducts} · 竞店 {market.stores} 家 · 可信度 {market.confidence}</span>
        </div>
      )}

      {!hasHotProducts && (
        <div className="brutal bg-orange-soft p-2 text-[11px] text-foreground flex items-start gap-1.5">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span>还没有竞店热销商品数据。先在第 2 关竞店卡片录入「热销商品」（销量前三、活动后到手价），价格分析会更可靠。</span>
        </div>
      )}

      <div className="flex items-end gap-2 flex-wrap">
        <div className="w-32">
          <label className="text-[11px] text-muted-foreground block mb-0.5">生成数量（1~10）</label>
          <NumberField value={count} onChange={(v) => setCount(Math.min(10, Math.max(1, v)))} min={1} max={10} />
        </div>
        <button
          type="button"
          onClick={generate}
          disabled={busy || !hasIngredients}
          className="brutal-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold bg-blue text-white disabled:opacity-50"
        >
          {busy ? (
            <>
              <Loader2 className="w-3.5 h-3.5 animate-spin" /> 生成中…
            </>
          ) : (
            <>
              <Sparkles className="w-3.5 h-3.5" /> 生成菜单提案
            </>
          )}
        </button>
        {!hasIngredients && <span className="text-[11px] text-muted-foreground">请先录入食材</span>}
      </div>

      {result && result.notes.length > 0 && (
        <ul className="space-y-0.5 text-[11px] text-muted-foreground">
          {result.notes.map((n, i) => (
            <li key={i}>· {n}</li>
          ))}
        </ul>
      )}

      {/* 提案列表 */}
      {result && result.proposals.length > 0 && (
        <div className="space-y-2">
          <ul className="space-y-2">
            {result.proposals.map((p) => {
              const matMap = new Map(store.materials.map((m) => [m.id, m]));
              const on = selected.has(p.product.id);
              return (
                <li key={p.product.id} className={`brutal p-2.5 space-y-1.5 ${on ? "bg-lime-soft" : "bg-card"}`}>
                  <div className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={on}
                      onChange={() => toggle(p.product.id)}
                      className="accent-foreground shrink-0"
                      aria-label={`采用 ${p.product.name}`}
                    />
                    <span className={`brutal-chip px-1.5 py-0.5 text-[10px] shrink-0 ${inferProductKind(p.product, store.materials) === "combo" ? "bg-blue-soft" : "bg-card"}`}>
                      {inferProductKind(p.product, store.materials) === "combo" ? "套餐" : "单品"}
                    </span>
                    <span className="text-sm font-bold text-foreground truncate flex-1">{p.product.name}</span>
                    <span className="text-xs font-mono font-bold text-foreground shrink-0">售价 {formatMoney(p.product.price)}</span>
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    配方：
                    {p.product.recipe.map((r, i) => (
                      <span key={i}>
                        {matMap.get(r.materialId)?.name || r.materialId} ×{r.quantity}
                        {i < p.product.recipe.length - 1 ? "、" : ""}
                      </span>
                    ))}
                  </div>
                  {(p.product.optionGroups ?? []).map((g) => (
                    <div key={g.id} className="text-[11px] text-muted-foreground">
                      {g.name || "选项组"}任选 {g.selectCount}：
                      {g.options.map((o, i) => (
                        <span key={o.id}>
                          {o.name}
                          {i < g.options.length - 1 ? "、" : ""}
                        </span>
                      ))}
                    </div>
                  ))}
                  <div className="flex flex-wrap items-baseline gap-x-1 gap-y-0.5 text-xs font-mono">
                    <span className="text-muted-foreground">成本</span>
                    <span>{formatMoney(p.cost)}</span>
                    <span className="text-muted-foreground mx-0.5">｜</span>
                    <span className="text-muted-foreground">贡献利润</span>
                    <span className="font-bold text-lime">{formatMoney(p.contribution)}/单</span>
                    <span className="text-muted-foreground mx-0.5">｜</span>
                    <span className="text-muted-foreground">人气权重</span>
                    <span>{p.weight}</span>
                  </div>
                  {p.reason && <div className="text-[11px] text-muted-foreground leading-relaxed">{p.reason}</div>}
                </li>
              );
            })}
          </ul>

          {/* 占比调整与预览 */}
          <div className="brutal bg-muted/40 p-2.5 space-y-2">
            <div className="flex items-center gap-3 flex-wrap">
              <div className="w-44">
                <label className="text-[11px] text-muted-foreground block mb-0.5">新菜单占总订单（10%~50%）</label>
                <NumberField value={share} onChange={(v) => setShare(Math.min(50, Math.max(10, v)))} min={10} max={50} />
              </div>
              <span className="text-[11px] text-muted-foreground">AI 建议 {result.suggestedShare}%，可手动调整</span>
            </div>

            {preview && (
              <div className="space-y-0.5 text-[11px] font-mono">
                <div className="text-[11px] font-bold text-foreground flex items-center gap-1.5">
                  <Flame className="w-3 h-3 text-orange" /> 采用后购物篮占比（合计 100%）
                </div>
                {preview.baskets.map((b, i) => (
                  <div key={b.id || i} className="flex items-baseline gap-1.5">
                    {preview.newBasketNames.includes(b.name) && <span className="text-lime font-bold">新</span>}
                    <span className={preview.newBasketNames.includes(b.name) ? "text-foreground font-bold" : "text-muted-foreground"}>
                      {b.name || "未命名购物篮"}
                    </span>
                    <span className="font-bold text-foreground">{b.orderShare.toFixed(1)}%</span>
                  </div>
                ))}
              </div>
            )}

            <button
              type="button"
              onClick={apply}
              disabled={selectedItems.length === 0}
              className="brutal-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold bg-primary text-primary-foreground disabled:opacity-50"
            >
              <CheckCircle2 className="w-3.5 h-3.5" /> 采用所选（{selectedItems.length}）
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
