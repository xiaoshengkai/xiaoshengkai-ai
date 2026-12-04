"use client";

import { useState } from "react";
import { Plus, Trash2, AlertTriangle } from "lucide-react";
import type { BasketItem, PlatformRules, StoreActivities, StoreBasket, StoreMaterial, StoreProduct } from "../../lib/types";
import { calculateBasket } from "../../lib/calculate";
import { hasCompleteMenu } from "../../lib/materials";
import { formatMoney } from "../../lib/numbers";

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

  const patch = (id: string, b: Partial<StoreBasket>) =>
    onChange(baskets.map((x) => (x.id === id ? { ...x, ...b } : x)));
  const add = () => onChange([...baskets, emptyBasket()]);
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
        <ul className="space-y-2">
          {baskets.map((b) => {
            const s = summary(b);
            return (
              <li key={b.id} className="brutal bg-card p-2.5 space-y-2">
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
                  <input
                    id={`basket-share-${b.id}`}
                    type="number"
                    min={0}
                    value={b.orderShare}
                    onChange={(e) => patch(b.id, { orderShare: e.target.value === "" ? 0 : Number(e.target.value) })}
                    className="w-20 px-2 py-1.5 text-sm font-mono border-2 border-border bg-card"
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
                      <input
                        type="number"
                        min={0}
                        aria-label="数量"
                        value={item.quantity}
                        onChange={(e) =>
                          patch(b.id, {
                            items: b.items.map((x, i) =>
                              i === ii ? { ...x, quantity: e.target.value === "" ? 0 : Number(e.target.value) } : x,
                            ),
                          })
                        }
                        className="w-full px-2 py-1.5 text-sm font-mono border-2 border-border bg-card"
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
                  <div className="text-xs font-mono space-y-0.5 border-t-2 border-border pt-1.5">
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">商品原价</span>
                      <span>{fmt(s.r.grossProduct)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">活动优惠</span>
                      <span>-{fmt(s.r.totalDiscount)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">顾客包装费</span>
                      <span>{fmt(s.r.packagingIncome)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">顾客配送费</span>
                      <span>{fmt(s.r.deliveryIncome)}</span>
                    </div>
                    <div className="flex justify-between font-bold">
                      <span>顾客实际支付</span>
                      <span className="text-primary">{fmt(s.r.customerPayment)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">商家结算</span>
                      <span>{fmt(s.r.settlement)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">成本（食材+损耗+包装）</span>
                      <span>{fmt(s.r.foodCost + s.r.lossCost + s.r.packagingCost)}</span>
                    </div>
                    <div className="flex justify-between font-bold">
                      <span>单笔贡献利润</span>
                      <span>{fmt(s.r.contribution)}</span>
                    </div>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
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
        <div className="brutal bg-muted/40 p-3 text-xs font-mono flex items-center justify-between">
          <span className="text-muted-foreground">订单占比合计</span>
          <span className={Math.abs(shareDiff) > 1e-9 ? "text-orange font-bold" : "text-lime font-bold"}>
            {shareSum.toFixed(1)}%{Math.abs(shareDiff) > 1e-9 ? `（差额 ${shareDiff > 0 ? "+" : ""}${shareDiff.toFixed(1)}%）` : " ✓"}
          </span>
        </div>
      )}

      {calcError && <div className="brutal bg-orange-soft p-2 text-xs">{calcError}</div>}
      {!menuReady && baskets.length > 0 && (
        <div className="text-[11px] text-muted-foreground">提示：菜单配方未完整时，月度利润与报告不生成。</div>
      )}
    </div>
  );
}
