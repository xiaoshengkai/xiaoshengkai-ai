"use client";

import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import type { StoreActivities, StoreActivity } from "../../lib/types";
import { formatMoney } from "../../lib/numbers";
import { foodieCardTier } from "../../lib/foodie-card";
import NumberField from "./number-field";

const uid = () =>
  typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random()}`;

const TYPE_LABELS: Record<StoreActivity["type"], string> = {
  discount: "折扣",
  fullReduction: "满减",
  redPacket: "红包",
  superFoodieCard: "超级吃货卡",
};

function newActivity(type: StoreActivity["type"], id = uid()): StoreActivity {
  if (type === "discount") return { id, type, rate: 0.9, merchantShare: 1 };
  if (type === "fullReduction") return { id, type, threshold: 0, reduction: 0, merchantShare: 1 };
  if (type === "superFoodieCard") return { id, type, threshold: 20, baseMerchantSubsidy: 5, basePlatformSubsidy: 0, boostMerchantSubsidy: 0 };
  return { id, type, amount: 0, merchantShare: 1 };
}

/** 每行的效果速览 */
function glance(a: StoreActivity): string {
  if (a.type === "discount") return `折后 ${(a.rate * 100).toFixed(0)}%`;
  if (a.type === "fullReduction") return `满 ${formatMoney(a.threshold)} 减 ${formatMoney(a.reduction)}`;
  if (a.type === "redPacket") return `${formatMoney(a.amount)} 红包`;
  const total = a.baseMerchantSubsidy + a.basePlatformSubsidy + a.boostMerchantSubsidy + a.boostMerchantSubsidy / 2;
  const merchant = a.baseMerchantSubsidy + a.boostMerchantSubsidy;
  const platform = a.basePlatformSubsidy + a.boostMerchantSubsidy / 2;
  return `满 ${formatMoney(a.threshold)} 减 ${formatMoney(total)}（商家 ${formatMoney(merchant)} · 平台 ${formatMoney(platform)}）`;
}

interface ActivityEditorProps {
  activities: StoreActivities;
  onChange: (activities: StoreActivities) => void;
}

/** 超级吃货卡 v4 编辑器：基础出资（商家+平台手填）+ 加码出资（商家手填、平台=商家/2）；档位上限按实付选档 */
function FoodieCardEditor({
  card,
  patch,
}: {
  card: Extract<StoreActivity, { type: "superFoodieCard" }>;
  patch: (p: Partial<StoreActivity>) => void;
}) {
  const boostPlatform = Math.round((card.boostMerchantSubsidy / 2) * 100) / 100;
  const merchantTotal = card.baseMerchantSubsidy + card.boostMerchantSubsidy;
  const platformTotal = card.basePlatformSubsidy + boostPlatform;
  const face = merchantTotal + platformTotal;
  const ratio = face > 0 ? Math.round((merchantTotal / face) * 100) : null;

  return (
    <div className="col-span-2 sm:col-span-4 space-y-2">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <div>
          <label htmlFor={`act-threshold-${card.id}`} className="text-[11px] text-muted-foreground block mb-0.5">券使用门槛（元）</label>
          <NumberField id={`act-threshold-${card.id}`} value={card.threshold} onChange={(v) => patch({ threshold: v })} min={0} step={1} />
        </div>
        <div>
          <label htmlFor={`act-bm-${card.id}`} className="text-[11px] text-muted-foreground block mb-0.5">基础·商家出资（元）</label>
          <NumberField id={`act-bm-${card.id}`} value={card.baseMerchantSubsidy} onChange={(v) => patch({ baseMerchantSubsidy: v })} min={0} step={0.5} />
        </div>
        <div>
          <label htmlFor={`act-bp-${card.id}`} className="text-[11px] text-muted-foreground block mb-0.5">基础·平台出资（元）</label>
          <NumberField id={`act-bp-${card.id}`} value={card.basePlatformSubsidy} onChange={(v) => patch({ basePlatformSubsidy: v })} min={0} step={0.5} />
        </div>
        <div>
          <label htmlFor={`act-boost-${card.id}`} className="text-[11px] text-muted-foreground block mb-0.5">加码·商家出资（元）</label>
          <NumberField id={`act-boost-${card.id}`} value={card.boostMerchantSubsidy} onChange={(v) => patch({ boostMerchantSubsidy: v })} min={0} step={0.5} />
        </div>
      </div>
      <div className="brutal bg-muted/40 p-2 text-[11px] font-mono leading-relaxed">
        <div>
          总券面 {formatMoney(face)}（商家 {formatMoney(merchantTotal)} · 平台 {formatMoney(platformTotal)}）
          {ratio !== null && ` · 商家承担 ${ratio}%`}
        </div>
        <div className="text-muted-foreground">
          加码平台 = 商家÷2（2:1 规则自动计算）= {formatMoney(boostPlatform)}
        </div>
      </div>
      <div className="brutal bg-orange-soft p-2 text-[11px] text-muted-foreground leading-relaxed">
        基础出资+加码出资（2:1）；按顾客最终商品实付价选档（6 档：&lt;30/30/50/70/90/120+）。
        实际出资以商家后台为准，档位表仅做上限校。订单未达券门槛时双方出资均为 0。
      </div>
    </div>
  );
}

export default function ActivityEditor({ activities, onChange }: ActivityEditorProps) {
  const emit = (list: StoreActivity[]) => onChange({ list, stackOrder: list.map((a) => a.id) });
  const patch = (id: string, p: Partial<StoreActivity>) =>
    emit(activities.list.map((a) => (a.id === id ? ({ ...a, ...p } as StoreActivity) : a)));
  const add = () => emit([...activities.list, newActivity("discount")]);
  const remove = (id: string) => emit(activities.list.filter((a) => a.id !== id));
  const move = (index: number, dir: -1 | 1) => {
    const next = [...activities.list];
    const target = index + dir;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    emit(next);
  };
  const setType = (id: string, type: StoreActivity["type"]) =>
    emit(activities.list.map((a) => (a.id === id ? newActivity(type, a.id) : a)));

  return (
    <div className="space-y-3">
      <div className="text-[11px] text-muted-foreground">
        列表顺序即叠加顺序（上方先应用）；商家承担比例默认 100%
      </div>

      {activities.list.length === 0 ? (
        <div className="brutal bg-card p-3 text-xs text-muted-foreground">
          还没有活动。点击「添加活动」配置折扣 / 满减 / 红包。
        </div>
      ) : (
        <ul className="space-y-2">
          {activities.list.map((a, i) => (
            <li key={a.id} className="brutal bg-card p-2.5 space-y-2">
              <div className="flex items-center gap-2">
                <span className="text-[11px] text-muted-foreground font-mono shrink-0">#{i + 1}</span>
                <select
                  value={a.type}
                  onChange={(e) => setType(a.id, e.target.value as StoreActivity["type"])}
                  className="px-2 py-1.5 text-sm border-2 border-border bg-card"
                >
                  {(Object.keys(TYPE_LABELS) as StoreActivity["type"][]).map((t) => (
                    <option key={t} value={t}>
                      {TYPE_LABELS[t]}
                    </option>
                  ))}
                </select>
                <span className="text-xs text-muted-foreground flex-1">{glance(a)}</span>
                <button
                  onClick={() => move(i, -1)}
                  disabled={i === 0}
                  className="brutal-btn p-1.5 text-muted-foreground disabled:opacity-30"
                  title="上移（先应用）"
                  aria-label="上移"
                >
                  <ArrowUp className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={() => move(i, 1)}
                  disabled={i === activities.list.length - 1}
                  className="brutal-btn p-1.5 text-muted-foreground disabled:opacity-30"
                  title="下移（后应用）"
                  aria-label="下移"
                >
                  <ArrowDown className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={() => remove(a.id)}
                  className="brutal-btn p-1.5 text-muted-foreground"
                  aria-label="删除活动"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {a.type === "discount" && (
                  <div>
                    <label htmlFor={`act-discount-${a.id}`} className="text-[11px] text-muted-foreground block mb-0.5">折扣率（%，90=打9折）</label>
                    <NumberField
                      id={`act-discount-${a.id}`}
                      value={Number.isFinite(a.rate) ? a.rate : 0}
                      onChange={(v) => patch(a.id, { rate: v })}
                      percent
                      max={100}
                    />
                  </div>
                )}
                {a.type === "fullReduction" && (
                  <>
                    <div>
                      <label htmlFor={`act-threshold-${a.id}`} className="text-[11px] text-muted-foreground block mb-0.5">门槛（元）</label>
                      <NumberField
                        id={`act-threshold-${a.id}`}
                        value={Number.isFinite(a.threshold) ? a.threshold : 0}
                        onChange={(v) => patch(a.id, { threshold: v })}
                        money
                      />
                    </div>
                    <div>
                      <label htmlFor={`act-reduction-${a.id}`} className="text-[11px] text-muted-foreground block mb-0.5">减免（元）</label>
                      <NumberField
                        id={`act-reduction-${a.id}`}
                        value={Number.isFinite(a.reduction) ? a.reduction : 0}
                        onChange={(v) => patch(a.id, { reduction: v })}
                        money
                      />
                    </div>
                  </>
                )}
                {a.type === "redPacket" && (
                  <div>
                    <label htmlFor={`act-amount-${a.id}`} className="text-[11px] text-muted-foreground block mb-0.5">红包金额（元）</label>
                    <NumberField
                      id={`act-amount-${a.id}`}
                      value={Number.isFinite(a.amount) ? a.amount : 0}
                      onChange={(v) => patch(a.id, { amount: v })}
                      money
                    />
                  </div>
                )}
                {a.type === "superFoodieCard" && (
                  <FoodieCardEditor key={a.id} card={a} patch={(p) => patch(a.id, p)} />
                )}
                {a.type !== "superFoodieCard" && (
                  <div>
                    <label htmlFor={`act-share-${a.id}`} className="text-[11px] text-muted-foreground block mb-0.5">商家承担（%）</label>
                    <NumberField
                      id={`act-share-${a.id}`}
                      value={Number.isFinite(a.merchantShare) ? a.merchantShare : 1}
                      onChange={(v) => patch(a.id, { merchantShare: v })}
                      percent
                      max={100}
                    />
                  </div>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      <button
        type="button"
        onClick={add}
        className="brutal-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold bg-blue text-white"
      >
        <Plus className="w-3.5 h-3.5" /> 添加活动
      </button>
    </div>
  );
}
