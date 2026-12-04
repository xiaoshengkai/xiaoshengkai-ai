"use client";

import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import type { StoreActivities, StoreActivity } from "../../lib/types";
import { formatMoney } from "../../lib/numbers";
import { foodieMerchantCap, foodiePlatformCap, foodieCardAmounts } from "../../lib/foodie-card";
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
  if (type === "superFoodieCard") return { id, type, threshold: 20, merchantSubsidy: 5, platformSubsidy: 0 };
  return { id, type, amount: 0, merchantShare: 1 };
}

/** 每行的效果速览 */
function glance(a: StoreActivity): string {
  if (a.type === "discount") return `折后 ${(a.rate * 100).toFixed(0)}%`;
  if (a.type === "fullReduction") return `满 ${formatMoney(a.threshold)} 减 ${formatMoney(a.reduction)}`;
  if (a.type === "redPacket") return `${formatMoney(a.amount)} 红包`;
  const amounts = foodieCardAmounts(a, Number.POSITIVE_INFINITY);
  const face = a.merchantSubsidy + a.platformSubsidy;
  return `满 ${formatMoney(a.threshold)} 减 ${formatMoney(face)}（商家 ${formatMoney(amounts.merchant)} · 平台 ${formatMoney(amounts.platform)}）`;
}

interface ActivityEditorProps {
  activities: StoreActivities;
  onChange: (activities: StoreActivities) => void;
}

/** 超级吃货卡 v2 编辑器：券门槛 → 商家档位上限；商家补满档位平台才跟补（上限 min(档位,12)） */
function FoodieCardEditor({
  card,
  patch,
}: {
  card: Extract<StoreActivity, { type: "superFoodieCard" }>;
  patch: (p: Partial<StoreActivity>) => void;
}) {
  const merchantCap = foodieMerchantCap(card.threshold);
  const platformCap = foodiePlatformCap(card.threshold);
  const merchant = Math.min(Math.max(0, card.merchantSubsidy || 0), merchantCap);
  const merchantFull = merchant >= merchantCap;
  const platform = merchantFull ? Math.min(Math.max(0, card.platformSubsidy || 0), platformCap) : 0;
  const face = merchant + platform;
  const ratio = face > 0 ? Math.round((merchant / face) * 100) : null;

  return (
    <div className="col-span-2 sm:col-span-4 space-y-2">
      <div className="grid grid-cols-3 gap-2">
        <div>
          <label htmlFor={`act-threshold-${card.id}`} className="text-[11px] text-muted-foreground block mb-0.5">券门槛（元，满此金额可用）</label>
          <NumberField
            id={`act-threshold-${card.id}`}
            value={card.threshold}
            onChange={(v) => {
              // 门槛变化 → 档位上限变化，同步钳制双方补贴
              const cap = foodieMerchantCap(v);
              const pc = foodiePlatformCap(v);
              const m = Math.min(Math.max(0, card.merchantSubsidy || 0), cap);
              const full = m >= cap;
              patch({ threshold: v, merchantSubsidy: m, platformSubsidy: full ? Math.min(Math.max(0, card.platformSubsidy || 0), pc) : 0 });
            }}
            min={0}
            step={1}
          />
        </div>
        <div>
          <label htmlFor={`act-merchant-${card.id}`} className="text-[11px] text-muted-foreground block mb-0.5">
            商家补贴（元，档位上限 {merchantCap}）
          </label>
          <NumberField
            id={`act-merchant-${card.id}`}
            value={card.merchantSubsidy}
            onChange={(v) => {
              const m = Math.min(Math.max(0, v), merchantCap);
              patch({ merchantSubsidy: m, platformSubsidy: m >= merchantCap ? card.platformSubsidy : 0 });
            }}
            min={0}
            max={merchantCap}
            step={0.5}
          />
        </div>
        <div>
          <label htmlFor={`act-platform-${card.id}`} className="text-[11px] text-muted-foreground block mb-0.5">
            平台跟补（元，上限 {platformCap}）
          </label>
          <NumberField
            id={`act-platform-${card.id}`}
            value={card.platformSubsidy}
            onChange={(v) => {
              if (!merchantFull) {
                patch({ platformSubsidy: 0 });
                return;
              }
              patch({ platformSubsidy: Math.min(Math.max(0, v), platformCap) });
            }}
            min={0}
            max={platformCap}
            step={0.5}
          />
        </div>
      </div>
      <div className="brutal bg-muted/40 p-2 text-[11px] font-mono leading-relaxed">
        <div>
          总券面 {formatMoney(face)}（商家 {formatMoney(merchant)} · 平台 {formatMoney(platform)}）
          {ratio !== null && ` · 商家承担 ${ratio}%`}
        </div>
        <div className="text-muted-foreground">
          {merchantFull
            ? "商家已补满档位，平台可跟补（实际金额以后台/结算单为准）"
            : `商家未补满 ${merchantCap} 元档，平台不会跟补（当前平台补贴按 0 计）`}
        </div>
      </div>
      <div className="brutal bg-orange-soft p-2 text-[11px] text-muted-foreground leading-relaxed">
        商家为主、平台为辅：券门槛决定商家档位上限（20 以下 5 元 → 满 128 档 22 元）；
        平台跟补上限 = min(商家档位, 12 元)，且商家补满档位才触发。订单未达券门槛时双方补贴均为 0。
        佣金仍按券前原价计算，以结算单为准。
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
