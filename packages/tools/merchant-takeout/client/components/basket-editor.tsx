"use client";

import { useState } from "react";
import { Plus, Trash2, AlertTriangle, ChevronDown, ChevronRight, CheckCircle2 } from "lucide-react";
import type { BasketItem, PlatformRules, StoreActivities, StoreBasket, StoreMaterial, StoreProduct } from "../../lib/types";
import { calculateBasket } from "../../lib/calculate";
import { hasCompleteMenu } from "../../lib/materials";
import { formatMoney } from "../../lib/numbers";
import NumberField from "./number-field";

const uid = () =>
  typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random()}`;

const fmt = formatMoney;

interface BasketEditorProps {
  baskets: StoreBasket[];
  products: StoreProduct[];
  materials: StoreMaterial[];
  platformRules: PlatformRules;
  activities: StoreActivities;
  onChange: (baskets: StoreBasket[]) => void;
}

interface BasketSummary {
  grossProduct: number;
  totalDiscount: number;
  packagingIncome: number;
  deliveryIncome: number;
  customerPayment: number;
  settlement: number;
  foodCost: number;
  lossCost: number;
  packagingCost: number;
  contribution: number;
}

const emptyBasket = (): StoreBasket => ({ id: uid(), name: "", items: [], orderShare: 0 });

/** 典型购物篮：一单买了哪些菜单商品；成本与实付直接复用 calculateBasket（单一真源） */
export default function BasketEditor({ baskets, products, materials, platformRules, activities, onChange }: BasketEditorProps) {
  const [calcError, setCalcError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const toggleExpanded = (id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  const expandAll = () => setExpanded(new Set(baskets.map((b) => b.id)));
  const collapseAll = () => setExpanded(new Set());

  const patch = (id: string, b: Partial<StoreBasket>) =>
    onChange(baskets.map((x) => (x.id === id ? { ...x, ...b } : x)));
  const add = () => {
    const b = emptyBasket();
    setExpanded((prev) => new Set([...prev, b.id])); // 新增自动展开
    onChange([...baskets, b]);
  };
  const remove = (id: string) => onChange(baskets.filter((x) => x.id !== id));

  const addItem = (basketId: string) => {
    const firstProduct = products[0]?.id ?? "";
    onChange(
      baskets.map((b) =>
        b.id === basketId
          ? { ...b, items: [...b.items, { productId: firstProduct, quantity: 1 } as BasketItem] }
          : b,
      ),
    );
  };

  const summary = (b: StoreBasket): { r: BasketSummary | null; error: string | null } => {
    try {
      const res = calculateBasket(b, products, materials, platformRules, activities);
      return {
        r: {
          grossProduct: res.grossProduct,
          totalDiscount: res.totalDiscount,
          packagingIncome: res.packagingIncome,
          deliveryIncome: res.deliveryIncome,
          customerPayment: res.customerPayment,
          settlement: res.settlement,
          foodCost: res.foodCost,
          lossCost: res.lossCost,
          packagingCost: res.packagingCost,
          contribution: res.contribution,
        },
        error: null,
      };
    } catch (e) {
      return { r: null, error: e instanceof Error ? e.message : "计算失败" };
    }
  };

  const menuReady = hasCompleteMenu({ products, materials });
  const shareSum = baskets.reduce((s, b) => s + (b.orderShare || 0), 0);
  const shareDiff = shareSum - 100;

  return (
    <div className="space-y-3">
      {products.length === 0 && (
        <div className="brutal bg-muted/40 p-3 text-xs text-muted-foreground">
          请先在「菜单商品」录入商品，再配置购物篮。
        </div>
      )}

      {baskets.length === 0 ? (
        <div className="brutal bg-card p-3 text-xs text-muted-foreground">
          还没有购物篮。点击「添加购物篮」配置典型下单组合。
        </div>
      ) : (
        <>
          {baskets.length > 1 && (
            <div className="flex justify-end gap-1.5">
              <button type="button" onClick={expandAll} className="brutal-btn px-2 py-1 text-xs font-bold bg-card text-foreground">
                全部展开
              </button>
              <button type="button" onClick={collapseAll} className="brutal-btn px-2 py-1 text-xs font-bold bg-card text-foreground">
                全部收起
              </button>
            </div>
          )}
          <ul className="space-y-2">
          {baskets.map((b) => {
            const s = summary(b);
            return (
              <li key={b.id} className="brutal bg-card p-2.5 space-y-2">
                {/* 摘要行：默认收起只显示一行，点击展开编辑 */}
                <button
                  type="button"
                  onClick={() => toggleExpanded(b.id)}
                  className="w-full flex items-center gap-2 text-left"
                  aria-expanded={expanded.has(b.id)}
                  aria-label={`展开或收起 ${b.name || "未命名购物篮"}`}
                >
                  {expanded.has(b.id) ? (
                    <ChevronDown className="w-4 h-4 text-muted-foreground shrink-0" />
                  ) : (
                    <ChevronRight className="w-4 h-4 text-muted-foreground shrink-0" />
                  )}
                  <span className="flex-1 min-w-0 text-sm font-bold text-foreground truncate">
                    {b.name || "未命名购物篮"}
                  </span>
                  <span className="text-[11px] font-mono text-foreground shrink-0">占比 {b.orderShare}%</span>
                  <span className="text-[11px] font-mono text-muted-foreground shrink-0 hidden sm:inline">{b.items.length} 项商品</span>
                  {s.r ? (
                    <span className="text-[11px] font-mono text-muted-foreground shrink-0 hidden sm:inline">贡献 {fmt(s.r.contribution)}</span>
                  ) : (
                    <span className="text-[11px] text-orange shrink-0 hidden sm:inline">金额待配齐</span>
                  )}
                  {s.r ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-lime shrink-0" />
                  ) : (
                    <AlertTriangle className="w-3.5 h-3.5 text-orange shrink-0" />
                  )}
                </button>

                {expanded.has(b.id) && (
                  <>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={b.name}
                    onChange={(e) => patch(b.id, { name: e.target.value })}
                    placeholder="购物篮名称（如：一人食 / 家庭聚餐）"
                    aria-label="购物篮名称"
                    className="flex-1 px-2 py-1.5 text-sm font-bold border-2 border-border bg-card"
                  />
                  <label htmlFor={`basket-share-${b.id}`} className="text-[11px] text-muted-foreground shrink-0">占比</label>
                  <NumberField
                    id={`basket-share-${b.id}`}
                    value={b.orderShare}
                    onChange={(v) => patch(b.id, { orderShare: v })}
                    className="w-20"
                  />
                  <span className="text-xs text-muted-foreground shrink-0">%</span>
                  <button onClick={() => remove(b.id)} className="brutal-btn p-1.5 text-muted-foreground" aria-label="删除购物篮">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="space-y-1.5">
                  {b.items.map((item, ii) => (
                    <div key={ii} className="grid grid-cols-[1fr_64px_28px] gap-2 items-center">
                      <select
                        value={item.productId}
                        aria-label="商品"
                        onChange={(e) =>
                          patch(b.id, {
                            items: b.items.map((x, i) =>
                              i === ii ? { ...x, productId: e.target.value } : x,
                            ),
                          })
                        }
                        className="w-full px-2 py-1.5 text-sm border-2 border-border bg-card"
                      >
                        {products.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.type === "combo" ? "【套餐】" : ""}{p.name || "未命名商品"}
                          </option>
                        ))}
                      </select>
                      <NumberField
                        value={item.quantity}
                        onChange={(v) =>
                          patch(b.id, {
                            items: b.items.map((x, i) => (i === ii ? { ...x, quantity: v } : x)),
                          })
                        }
                        ariaLabel="数量"
                      />
                      <button
                        onClick={() =>
                          patch(b.id, { items: b.items.filter((_, i) => i !== ii) })
                        }
                        className="brutal-btn p-1.5 text-muted-foreground"
                        aria-label="删除商品"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() => addItem(b.id)}
                    disabled={products.length === 0}
                    className="brutal-btn inline-flex items-center gap-1.5 px-2 py-1 text-[11px] font-bold bg-muted/40 text-foreground disabled:opacity-50"
                  >
                    <Plus className="w-3 h-3" /> 添加商品
                  </button>
                </div>

                {s.error ? (
                  <div className="brutal bg-orange-soft p-2 text-[11px] text-foreground flex items-start gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>{s.error}，补齐配方后显示单笔金额</span>
                  </div>
                 ) : s.r ? (
                  <div className="border-t-2 border-border pt-1.5">
                    <div className="flex flex-wrap items-baseline gap-x-1 gap-y-0.5 text-xs font-mono">
                      <span className="text-muted-foreground">商品原价</span>
                      <span>{fmt(s.r.grossProduct)}</span>
                      <span className="text-muted-foreground mx-0.5">｜</span>
                      <span className="text-muted-foreground">活动优惠</span>
                      <span>-{fmt(s.r.totalDiscount)}</span>
                      <span className="text-muted-foreground mx-0.5">｜</span>
                      <span className="text-muted-foreground">包装费</span>
                      <span>{fmt(s.r.packagingIncome)}</span>
                      <span className="text-muted-foreground mx-0.5">｜</span>
                      <span className="text-muted-foreground">配送费</span>
                      <span>{fmt(s.r.deliveryIncome)}</span>
                      <span className="text-muted-foreground mx-0.5">｜</span>
                      <span className="font-bold text-foreground">顾客实付</span>
                      <span className="font-bold text-primary">{fmt(s.r.customerPayment)}</span>
                      <span className="text-muted-foreground mx-0.5">｜</span>
                      <span className="text-muted-foreground">商家结算</span>
                      <span>{fmt(s.r.settlement)}</span>
                      <span className="text-muted-foreground mx-0.5">｜</span>
                      <span className="text-muted-foreground">成本</span>
                      <span>{fmt(s.r.foodCost + s.r.lossCost + s.r.packagingCost)}</span>
                      <span className="text-muted-foreground mx-0.5">｜</span>
                      <span className="font-bold text-foreground">贡献利润</span>
                      <span className="font-bold text-foreground">{fmt(s.r.contribution)}</span>
                    </div>
                  </div>
                 ) : null}
                  </>
                )}
              </li>
            );
          })}
          </ul>
        </>
      )}

      <button
        type="button"
        onClick={add}
        disabled={products.length === 0}
        className="brutal-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold bg-blue text-white disabled:opacity-50"
      >
        <Plus className="w-3.5 h-3.5" /> 添加购物篮
      </button>

      {baskets.length > 0 && (
        <div className="brutal bg-muted/40 p-3 text-xs font-mono">
          <div className="flex flex-wrap items-baseline gap-x-1">
            <span className="text-muted-foreground">订单占比合计</span>
            <span className={Math.abs(shareDiff) > 1e-9 ? "text-orange font-bold" : "text-lime font-bold"}>
              {shareSum.toFixed(1)}%{Math.abs(shareDiff) > 1e-9 ? `（差额 ${shareDiff > 0 ? "+" : ""}${shareDiff.toFixed(1)}%）` : " ✓"}
            </span>
          </div>
        </div>
      )}

      {calcError && <div className="brutal bg-orange-soft p-2 text-xs">{calcError}</div>}
      {!menuReady && baskets.length > 0 && (
        <div className="text-[11px] text-muted-foreground">提示：菜单配方未完整时，月度利润与报告不生成。</div>
      )}
    </div>
  );
}
