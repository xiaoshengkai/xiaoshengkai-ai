"use client";

import { useState } from "react";
import { Plus, Trash2, AlertTriangle, Layers, ChevronDown, ChevronRight, Sparkles, Loader2, CheckCircle2 } from "lucide-react";
import { toast } from "sonner";
import { BASE } from "../../../client/base";
import type { ProductOption, ProductOptionGroup, ProductRecipeItem, StoreBasket, StoreMaterial, StoreProduct } from "../../lib/types";
import { basketsUsingProduct, calculateProductCost, validateProductRecipe, inferProductKind } from "../../lib/materials";
import { formatMoney } from "../../lib/numbers";
import NumberField from "./number-field";
import { merchantErrorMessage, useMerchantApi } from "./api";

const uid = () =>
  typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random()}`;

interface RenameTargetDto {
  id: string;
  oldName: string;
  newName: string;
}

interface RenameResponse {
  ok: boolean;
  renames?: RenameTargetDto[];
  notes?: string[];
  error?: string;
}

export const emptyProduct = (): StoreProduct => ({
  id: uid(),
  name: "",
  price: 0,
  packagingFee: 0,
  recipe: [],
  optionGroups: [],
});

const emptyOptionGroup = (): ProductOptionGroup => ({
  id: uid(),
  name: "",
  selectCount: 1,
  options: [],
});

const emptyOption = (): ProductOption => ({
  id: uid(),
  name: "",
  recipe: [],
});

interface ProductEditorProps {
  storeId: string;
  materials: StoreMaterial[];
  products: StoreProduct[];
  baskets: StoreBasket[];
  onChange: (products: StoreProduct[]) => void;
}

/** 菜单商品 + 物料配方（成本派生，类型自动判断）+ 任选选项组 + AI 名称优化；默认收起、点摘要展开 */
export default function ProductEditor({ storeId, materials, products, baskets, onChange }: ProductEditorProps) {
  const api = useMerchantApi();
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [renames, setRenames] = useState<RenameTargetDto[] | null>(null);
  const [selectedRenames, setSelectedRenames] = useState<Set<string>>(new Set());
  const [renaming, setRenaming] = useState(false);
  const [renameHint, setRenameHint] = useState("");

  const toggleExpanded = (id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  const expandAll = () => setExpanded(new Set(products.map((p) => p.id)));
  const collapseAll = () => setExpanded(new Set());

  const patch = (id: string, p: Partial<StoreProduct>) =>
    onChange(products.map((x) => (x.id === id ? { ...x, ...p } : x)));

  const add = () => {
    setDeleteError(null);
    const p = emptyProduct();
    setExpanded((prev) => new Set([...prev, p.id])); // 新增自动展开
    onChange([...products, p]);
  };

  const remove = (id: string) => {
    const usedBy = basketsUsingProduct(id, baskets);
    if (usedBy.length > 0) {
      const names = usedBy.map((b) => `「${b.name || "未命名购物篮"}」`).join("、");
      setDeleteError(`无法删除：正在被 ${names} 引用，请先在购物篮中移除该商品`);
      return;
    }
    setDeleteError(null);
    onChange(products.filter((x) => x.id !== id));
  };

  const patchRecipe = (productId: string, recipe: ProductRecipeItem[]) =>
    patch(productId, { recipe });

  // ── 选项组编辑 ──
  const patchGroups = (productId: string, groups: ProductOptionGroup[]) =>
    patch(productId, { optionGroups: groups });

  const patchGroup = (productId: string, groupId: string, p: Partial<ProductOptionGroup>) =>
    patchGroups(
      productId,
      (products.find((x) => x.id === productId)?.optionGroups ?? []).map((g) =>
        g.id === groupId ? { ...g, ...p } : g,
      ),
    );

  const addGroup = (productId: string) =>
    patchGroups(productId, [...(products.find((x) => x.id === productId)?.optionGroups ?? []), emptyOptionGroup()]);

  const removeGroup = (productId: string, groupId: string) =>
    patchGroups(productId, (products.find((x) => x.id === productId)?.optionGroups ?? []).filter((g) => g.id !== groupId));

  const patchOption = (productId: string, groupId: string, optionId: string, p: Partial<ProductOption>) => {
    const group = (products.find((x) => x.id === productId)?.optionGroups ?? []).find((g) => g.id === groupId);
    if (!group) return;
    patchGroup(productId, groupId, {
      options: group.options.map((o) => (o.id === optionId ? { ...o, ...p } : o)),
    });
  };

  const addOption = (productId: string, groupId: string) => {
    const group = (products.find((x) => x.id === productId)?.optionGroups ?? []).find((g) => g.id === groupId);
    if (!group) return;
    patchGroup(productId, groupId, { options: [...group.options, emptyOption()] });
  };

  const removeOption = (productId: string, groupId: string, optionId: string) => {
    const group = (products.find((x) => x.id === productId)?.optionGroups ?? []).find((g) => g.id === groupId);
    if (!group) return;
    patchGroup(productId, groupId, { options: group.options.filter((o) => o.id !== optionId) });
  };

  // ── AI 名称优化：提案只改名称（按稳定 id 定位），勾选后一次性覆盖 ──
  const fetchRenames = async () => {
    setRenaming(true);
    try {
      const res = await api(`${BASE}/api/tools/merchant-takeout/menu-proposal`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ storeId, action: "rename", requirement: renameHint.trim() }),
      });
      const data = (await res.json()) as RenameResponse;
      if (!res.ok || !data.ok) throw new Error(data.error || "生成失败");
      setRenames(data.renames ?? []);
      setSelectedRenames(new Set());
      if ((data.renames ?? []).length === 0) toast("⚠️ 没有可用的改名提案");
    } catch (e) {
      const message = merchantErrorMessage(e, "生成失败");
      if (message) toast(`🔴 ${message}`);
    } finally {
      setRenaming(false);
    }
  };

  const toggleRename = (id: string) => {
    setSelectedRenames((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const applyRenames = () => {
    if (!renames) return;
    const byId = new Map(renames.filter((r) => selectedRenames.has(r.id)).map((r) => [r.id, r.newName]));
    if (byId.size === 0) return;
    const next = products.map((p) => ({
      ...p,
      name: byId.get(p.id) ?? p.name,
      optionGroups: (p.optionGroups ?? []).map((g) => ({
        ...g,
        name: byId.get(g.id) ?? g.name,
        options: g.options.map((o) => ({ ...o, name: byId.get(o.id) ?? o.name })),
      })),
    }));
    onChange(next);
    toast(`🟢 已覆盖 ${byId.size} 个名称`);
    setRenames(null);
    setSelectedRenames(new Set());
  };

  return (
    <div className="brutal bg-card p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-foreground">菜单商品（单品 / 套餐自动判断）</h3>
          <p className="text-[11px] text-muted-foreground mt-0.5">
            成本由配方自动计算：修改物料价格，全部菜单同步更新；2 种以上食材或有任选选项即套餐
          </p>
        </div>
        <div className="flex min-w-0 max-w-full items-center gap-1.5 flex-wrap sm:justify-end">
          {products.length > 1 && (
            <>
              <button
                type="button"
                onClick={expandAll}
                className="brutal-btn px-2 py-1.5 text-xs font-bold bg-card text-foreground"
              >
                全部展开
              </button>
              <button
                type="button"
                onClick={collapseAll}
                className="brutal-btn px-2 py-1.5 text-xs font-bold bg-card text-foreground"
              >
                全部收起
              </button>
            </>
          )}
          {products.length > 0 && (
            <input
              type="text"
              value={renameHint}
              onChange={(e) => setRenameHint(e.target.value)}
              placeholder="命名要求（可选，如：带地域特色、突出分量）"
              aria-label="AI 命名要求"
              className="px-2 py-1.5 text-xs border-2 border-border bg-card w-full sm:w-56"
              maxLength={200}
            />
          )}
          {products.length > 0 && (
            <button
              type="button"
              onClick={fetchRenames}
              disabled={renaming}
              className="brutal-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold bg-blue text-white disabled:opacity-50"
            >
              {renaming ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />} AI 优化名称
            </button>
          )}
          <button
            type="button"
            onClick={add}
            className="brutal-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold bg-primary text-primary-foreground"
          >
            <Plus className="w-3.5 h-3.5" /> 添加商品
          </button>
        </div>
      </div>

      {deleteError && <div className="brutal bg-orange-soft p-2 text-xs text-foreground">{deleteError}</div>}

      {/* AI 名称提案：勾选后覆盖（只改名称，不动价格/配方/引用） */}
      {renames && (
        <div className="brutal bg-yellow-soft/50 p-2.5 space-y-1.5">
          <div className="text-[11px] font-bold text-foreground">AI 名称提案（勾选后覆盖，只改名称）</div>
          {renames.length === 0 && <div className="text-[11px] text-muted-foreground">没有可用提案</div>}
          {products.map((p) => {
            const pTarget = renames.find((r) => r.id === p.id);
            const groupTargets = (p.optionGroups ?? [])
              .map((g) => ({ g, t: renames.find((r) => r.id === g.id) }))
              .filter((x) => x.t);
            const optionTargets = (p.optionGroups ?? []).flatMap((g) =>
              g.options.map((o) => ({ o, g, t: renames.find((r) => r.id === o.id) })).filter((x) => x.t),
            );
            if (!pTarget && groupTargets.length === 0 && optionTargets.length === 0) return null;
            return (
              <div key={p.id} className="bg-card border-2 border-border p-1.5 space-y-0.5">
                {pTarget && (
                  <label className="flex items-center gap-1.5 text-xs cursor-pointer">
                    <input type="checkbox" checked={selectedRenames.has(p.id)} onChange={() => toggleRename(p.id)} className="accent-foreground" />
                    <span className="text-muted-foreground">商品</span>
                    <span className="font-bold text-foreground truncate">{pTarget.oldName || "未命名"} → {pTarget.newName}</span>
                  </label>
                )}
                {groupTargets.map(({ g, t }) => (
                  <label key={g.id} className="flex items-center gap-1.5 text-[11px] cursor-pointer pl-4">
                    <input type="checkbox" checked={selectedRenames.has(g.id)} onChange={() => toggleRename(g.id)} className="accent-foreground" />
                    <span className="text-muted-foreground">选项组</span>
                    <span className="text-foreground truncate">{t!.oldName} → {t!.newName}</span>
                  </label>
                ))}
                {optionTargets.map(({ o, t }) => (
                  <label key={o.id} className="flex items-center gap-1.5 text-[11px] cursor-pointer pl-8">
                    <input type="checkbox" checked={selectedRenames.has(o.id)} onChange={() => toggleRename(o.id)} className="accent-foreground" />
                    <span className="text-muted-foreground">选项</span>
                    <span className="text-foreground truncate">{t!.oldName} → {t!.newName}</span>
                  </label>
                ))}
              </div>
            );
          })}
          <div className="flex gap-2 justify-end pt-0.5">
            <button
              type="button"
              onClick={() => { setRenames(null); setSelectedRenames(new Set()); }}
              className="brutal-btn px-3 py-1 text-xs font-bold bg-card text-foreground"
            >
              取消
            </button>
            <button
              type="button"
              onClick={applyRenames}
              disabled={selectedRenames.size === 0}
              className="brutal-btn inline-flex items-center gap-1.5 px-3 py-1 text-xs font-bold bg-primary text-primary-foreground disabled:opacity-50"
            >
              <CheckCircle2 className="w-3.5 h-3.5" /> 覆盖所选（{selectedRenames.size}）
            </button>
          </div>
        </div>
      )}

      {materials.length === 0 && products.length === 0 && (
        <div className="brutal bg-muted/40 p-3 text-xs text-muted-foreground">
          请先在「食材与耗材库」录入物料，再配置菜单配方。
        </div>
      )}

      {products.length === 0 ? (
        materials.length > 0 && (
          <div className="brutal bg-muted/40 p-3 text-xs text-muted-foreground">
            还没有商品。点击「添加商品」创建单品或套餐。
          </div>
        )
      ) : (
        <ul className="space-y-2">
          {products.map((p) => {
            const cost = calculateProductCost(p, materials);
            const validation = validateProductRecipe(p, materials);
            const matMap = new Map(materials.map((m) => [m.id, m]));
            const kind = inferProductKind(p, materials);
            return (
              <li key={p.id} className="brutal bg-card p-2.5 space-y-2">
                {/* 摘要行：默认收起只显示一行，点击展开编辑 */}
                <button
                  type="button"
                  onClick={() => toggleExpanded(p.id)}
                  className="w-full flex items-center gap-2 text-left"
                  aria-expanded={expanded.has(p.id)}
                  aria-label={`展开或收起 ${p.name || "未命名商品"}`}
                >
                  {expanded.has(p.id) ? (
                    <ChevronDown className="w-4 h-4 text-muted-foreground shrink-0" />
                  ) : (
                    <ChevronRight className="w-4 h-4 text-muted-foreground shrink-0" />
                  )}
                  <span className={`brutal-chip px-1.5 py-0.5 text-[10px] shrink-0 ${kind === "combo" ? "bg-blue-soft" : "bg-lime-soft"}`}>
                    {kind === "combo" ? "套餐" : "单品"}
                  </span>
                  <span className="flex-1 min-w-0 text-sm font-bold text-foreground truncate">
                    {p.name || "未命名商品"}
                  </span>
                  <span className="text-[11px] font-mono text-foreground shrink-0">售价 {formatMoney(p.price)}</span>
                  <span className="text-[11px] font-mono text-muted-foreground shrink-0 hidden sm:inline">成本 {formatMoney(cost.totalCost)}</span>
                  {validation.valid ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-lime shrink-0" />
                  ) : (
                    <AlertTriangle className="w-3.5 h-3.5 text-orange shrink-0" />
                  )}
                </button>

                {expanded.has(p.id) && (
                  <>
                <div className="flex items-center gap-2">
                  <span className={`brutal-chip px-1.5 py-0.5 text-[10px] shrink-0 ${kind === "combo" ? "bg-blue-soft" : "bg-lime-soft"}`}>
                    {kind === "combo" ? "套餐" : "单品"}
                  </span>
                  <input
                    type="text"
                    value={p.name}
                    onChange={(e) => patch(p.id, { name: e.target.value })}
                    placeholder="名称（如：香辣炸鸡 / 主推套餐）"
                    aria-label="商品名称"
                    className="flex-1 min-w-0 px-2 py-1.5 text-sm font-bold border-2 border-border bg-card"
                  />
                  <button onClick={() => remove(p.id)} className="brutal-btn p-1.5 text-muted-foreground shrink-0" aria-label="删除商品">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-2 @xl:grid-cols-2">
                  <div className="min-w-0">
                    <label htmlFor={`product-price-${p.id}`} className="text-[11px] text-muted-foreground block mb-0.5">售价（元）</label>
                    <NumberField id={`product-price-${p.id}`} value={p.price} onChange={(v) => patch(p.id, { price: v })} money />
                  </div>
                  <div className="min-w-0">
                    <label htmlFor={`product-packfee-${p.id}`} className="text-[11px] text-muted-foreground block mb-0.5">顾客包装费（元/份）</label>
                    <NumberField id={`product-packfee-${p.id}`} value={p.packagingFee} onChange={(v) => patch(p.id, { packagingFee: v })} money />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="text-[11px] font-bold text-foreground">配方（至少 1 项食材，耗材可选）</div>
                  {p.recipe.length === 0 && (
                    <div className="text-[11px] text-muted-foreground px-1">
                      {p.name ? `「${p.name}」` : "该商品"}还没有配方，从下方添加物料
                    </div>
                  )}
                  {p.recipe.map((item, ri) => {
                    const m = matMap.get(item.materialId);
                    return (
                      <div key={ri} className="grid grid-cols-[1fr_96px_auto] gap-2 items-center">
                        <select
                          value={item.materialId}
                          aria-label="配方物料"
                          onChange={(e) => {
                            if (p.recipe.some((x, i) => i !== ri && x.materialId === e.target.value)) return;
                            patchRecipe(
                              p.id,
                              p.recipe.map((x, i) => (i === ri ? { ...x, materialId: e.target.value } : x)),
                            );
                          }}
                          className="w-full px-2 py-1.5 text-sm border-2 border-border bg-card"
                        >
                          {materials.length === 0 && <option value={item.materialId}>（请先录入物料）</option>}
                          {materials.map((m2) => (
                            <option key={m2.id} value={m2.id} disabled={p.recipe.some((x, i) => i !== ri && x.materialId === m2.id)}>
                              {m2.name || "未命名物料"}（{m2.kind === "packaging" ? "耗材" : "食材"} · {m2.unit}）
                            </option>
                          ))}
                          {m === undefined && <option value={item.materialId}>⚠ 失效物料</option>}
                        </select>
                        <NumberField
                          value={item.quantity}
                          onChange={(v) =>
                            patchRecipe(
                              p.id,
                              p.recipe.map((x, i) => (i === ri ? { ...x, quantity: v } : x)),
                            )
                          }
                          step={0.001}
                          ariaLabel="数量"
                        />
                        <button
                          onClick={() => patchRecipe(p.id, p.recipe.filter((_, i) => i !== ri))}
                          className="brutal-btn p-1.5 text-muted-foreground"
                          aria-label="删除配方行"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })}
                  {materials.some((m) => !p.recipe.some((item) => item.materialId === m.id)) && (
                    <button
                      type="button"
                      onClick={() => {
                        const unused = materials.filter((m) => !p.recipe.some((item) => item.materialId === m.id));
                        const firstIngredient = unused.find((m) => m.kind === "ingredient") ?? unused[0];
                        patchRecipe(p.id, [...p.recipe, { materialId: firstIngredient.id, quantity: 1 }]);
                      }}
                      className="brutal-btn inline-flex items-center gap-1.5 px-2 py-1 text-[11px] font-bold bg-muted/40 text-foreground"
                    >
                      <Plus className="w-3 h-3" /> 添加配方项
                    </button>
                  )}
                </div>

                {/* 选项组（任选 N 种，组内不可重复；成本按等概率平均估算） */}
                <div className="space-y-1.5">
                  <div className="flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5 text-muted-foreground" />
                    <span className="text-[11px] font-bold text-foreground">选项组（勾选小食生成选项；选择数量 = 顾客任选几样；不加价）</span>
                  </div>
                  {(p.optionGroups ?? []).map((g) => {
                    const groupCosts = g.options.map((o) => calculateProductCost({ ...p, recipe: o.recipe, optionGroups: [] }, materials).totalCost);
                    const avg = groupCosts.length > 0 ? groupCosts.reduce((s, c) => s + c, 0) / groupCosts.length : 0;
                    /** 单物料选项（快速勾选生成的）：配方只有 1 行 */
                    const singleMaterialOf = (o: ProductOption): string | null => (o.recipe.length === 1 ? o.recipe[0].materialId : null);
                    return (
                      <div key={g.id} className="brutal bg-muted/20 p-2 space-y-1.5">
                        <div className="grid grid-cols-[1fr_88px_auto] gap-2 items-end">
                          <input
                            type="text"
                            value={g.name}
                            onChange={(e) => patchGroup(p.id, g.id, { name: e.target.value })}
                            placeholder="选项组名（如：小食任选）"
                            aria-label="选项组名称"
                            className="w-full px-2 py-1.5 text-xs font-bold border-2 border-border bg-card"
                          />
                          <div>
                            <label htmlFor={`group-count-${g.id}`} className="text-[11px] text-muted-foreground block mb-0.5">选择数量</label>
                            <NumberField
                              id={`group-count-${g.id}`}
                              value={g.selectCount}
                              onChange={(v) => patchGroup(p.id, g.id, { selectCount: Math.round(v) })}
                              min={1}
                              max={g.options.length || 1}
                              ariaLabel="选项选择数量"
                            />
                          </div>
                          <button
                            onClick={() => removeGroup(p.id, g.id)}
                            className="brutal-btn p-1.5 text-muted-foreground"
                            aria-label="删除选项组"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        {/* 快速勾选：勾一种物料 = 生成一个同名单物料选项；取消勾选 = 删除该选项 */}
                        {materials.length > 0 && (
                          <div className="bg-card border-2 border-border p-1.5 space-y-1">
                            <div className="text-[10px] text-muted-foreground">快速勾选（勾一种 = 一个选项，可再改名/加用料）</div>
                            <div className="flex flex-wrap gap-x-3 gap-y-1">
                              {materials.map((m) => {
                                const opt = g.options.find((o) => singleMaterialOf(o) === m.id);
                                return (
                                  <label key={m.id} className="flex items-center gap-1 text-[11px] cursor-pointer text-foreground">
                                    <input
                                      type="checkbox"
                                      checked={!!opt}
                                      onChange={() => {
                                        if (opt) removeOption(p.id, g.id, opt.id);
                                        else
                                          patchGroup(p.id, g.id, {
                                            options: [...g.options, { id: uid(), name: m.name, recipe: [{ materialId: m.id, quantity: 1 }] }],
                                          });
                                      }}
                                      className="accent-foreground"
                                      aria-label={`勾选 ${m.name} 为选项`}
                                    />
                                    <span>{m.name || "未命名物料"}</span>
                                    <span className="text-muted-foreground font-mono">{formatMoney(m.unitCost)}/{m.unit}</span>
                                  </label>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        {g.options.map((o, oi) => (
                          <div key={o.id} className="space-y-1 bg-card border-2 border-border p-1.5">
                            <div className="flex items-center gap-2">
                              <input
                                type="text"
                                value={o.name}
                                onChange={(e) => patchOption(p.id, g.id, o.id, { name: e.target.value })}
                                placeholder="一种可选小食（如：薯条）"
                                aria-label="选项名称"
                                className="flex-1 min-w-0 px-2 py-1 text-xs font-bold border-2 border-border bg-card"
                              />
                              <span className="text-[11px] font-mono text-muted-foreground shrink-0">单份 {formatMoney(groupCosts[oi])}</span>
                              <button
                                onClick={() => removeOption(p.id, g.id, o.id)}
                                className="brutal-btn p-1 text-muted-foreground shrink-0"
                                aria-label="删除选项"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                            {o.recipe.map((item, ri) => (
                              <div key={ri} className="grid grid-cols-[1fr_88px_28px] gap-1.5 items-center">
                                <select
                                  value={item.materialId}
                                  aria-label="选项配方物料"
                                  onChange={(e) => {
                                    if (o.recipe.some((x, i) => i !== ri && x.materialId === e.target.value)) return;
                                    patchOption(p.id, g.id, o.id, {
                                      recipe: o.recipe.map((x, i) => (i === ri ? { ...x, materialId: e.target.value } : x)),
                                    });
                                  }}
                                  className="w-full px-1.5 py-1 text-xs border-2 border-border bg-card"
                                >
                                  {materials.map((m2) => (
                                    <option key={m2.id} value={m2.id} disabled={o.recipe.some((x, i) => i !== ri && x.materialId === m2.id)}>
                                      {m2.name || "未命名物料"}（{m2.kind === "packaging" ? "耗材" : "食材"} · {m2.unit}）
                                    </option>
                                  ))}
                                </select>
                                <NumberField
                                  value={item.quantity}
                                  onChange={(v) =>
                                    patchOption(p.id, g.id, o.id, {
                                      recipe: o.recipe.map((x, i) => (i === ri ? { ...x, quantity: v } : x)),
                                    })
                                  }
                                  step={0.001}
                                  ariaLabel="数量"
                                />
                                <button
                                  onClick={() => patchOption(p.id, g.id, o.id, { recipe: o.recipe.filter((_, i) => i !== ri) })}
                                  className="brutal-btn p-1 text-muted-foreground"
                                  aria-label="删除选项配方行"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </div>
                            ))}
                            {materials.some((m) => !o.recipe.some((item) => item.materialId === m.id)) && (
                              <button
                                type="button"
                                onClick={() => {
                                  const unused = materials.filter((m) => !o.recipe.some((item) => item.materialId === m.id));
                                  const first = unused.find((m) => m.kind === "ingredient") ?? unused[0];
                                  patchOption(p.id, g.id, o.id, { recipe: [...o.recipe, { materialId: first.id, quantity: 1 }] });
                                }}
                                className="brutal-btn px-1.5 py-0.5 text-[10px] font-bold bg-muted/40 text-foreground"
                              >
                                <Plus className="w-2.5 h-2.5 inline" /> 用料
                              </button>
                            )}
                          </div>
                        ))}
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex flex-wrap items-baseline gap-x-1 text-[11px] font-mono text-muted-foreground">
                            <span>平均 {formatMoney(avg)}</span>
                            <span>×{g.selectCount}</span>
                            <span className="font-bold text-foreground">= {formatMoney(avg * g.selectCount)} 计入成本</span>
                          </div>
                          <button
                            type="button"
                            onClick={() => addOption(p.id, g.id)}
                            className="brutal-btn inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-bold bg-muted/40 text-foreground"
                          >
                            <Plus className="w-2.5 h-2.5" /> 添加选项
                          </button>
                        </div>
                      </div>
                    );
                  })}
                  <button
                    type="button"
                    onClick={() => addGroup(p.id)}
                    className="brutal-btn inline-flex items-center gap-1.5 px-2 py-1 text-[11px] font-bold bg-muted/40 text-foreground"
                  >
                    <Plus className="w-3 h-3" /> 添加选项组
                  </button>
                </div>

                {!validation.valid && (
                  <div className="brutal bg-orange-soft p-2 text-[11px] text-foreground flex items-start gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>{validation.errors.join("；")}</span>
                  </div>
                )}

                <div className="border-t-2 border-border pt-1.5">
                  <div className="flex flex-wrap items-baseline gap-x-1 gap-y-0.5 text-xs font-mono">
                    <span className="text-muted-foreground">食材</span>
                    <span>{formatMoney(cost.foodCost)}</span>
                    <span className="text-muted-foreground mx-0.5">｜</span>
                    <span className="text-muted-foreground">损耗</span>
                    <span>{formatMoney(cost.lossCost)}</span>
                    <span className="text-muted-foreground mx-0.5">｜</span>
                    <span className="text-muted-foreground">包装</span>
                    <span>{formatMoney(cost.packagingCost)}</span>
                    <span className="text-muted-foreground mx-0.5">｜</span>
                    <span className="font-bold text-foreground">总计</span>
                    <span className="font-bold text-foreground">{formatMoney(cost.totalCost)}</span>
                  </div>
                </div>
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
