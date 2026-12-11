"use client";

import { Plus, Trash2, Flame } from "lucide-react";
import type { Competitor, CompetitorHotProduct } from "../../lib/types";
import NumberField from "./number-field";
import { BASE } from "../../../client/base";

const uid = () =>
  typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random()}`;

export const emptyCompetitor = (): Competitor => ({
  id: uid(),
  name: "",
  distance: 0,
  category: "",
  monthlyOrders: 0,
  avgTicket: 0,
  rating: 0,
  activities: "",
  hours: "",
  note: "",
  hotProducts: [],
});

const emptyHotProduct = (): CompetitorHotProduct => ({
  id: uid(),
  name: "",
  actualPrice: 0,
  monthlySales: 0,
  note: "",
});

function NumInput({
  id,
  value,
  onChange,
  step,
  min,
  max,
  money,
}: {
  id: string;
  value: number;
  onChange: (v: number) => void;
  step?: number;
  min?: number;
  max?: number;
  money?: boolean;
}) {
  return (
    <NumberField id={id} value={value} onChange={onChange} step={step} min={min} max={max} money={money} />
  );
}

function TextInput({
  id,
  value,
  onChange,
  placeholder,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
}) {
  return (
    <input
      id={id}
      type="text"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      className="w-full px-2 py-1.5 text-sm border-2 border-border bg-card"
    />
  );
}

interface CompetitorEditorProps {
  storeId?: string;
  single?: boolean;
  competitors: Competitor[];
  onChange: (competitors: Competitor[]) => void;
}

export default function CompetitorEditor({ competitors, onChange, single = false }: CompetitorEditorProps) {
  const patch = (id: string, p: Partial<Competitor>) =>
    onChange(competitors.map((x) => {
      if (x.id !== id) return x;
      const next = { ...x, ...p };
      if (x.sample && !p.sample) next.sample = { ...x.sample, confirmed: { ...x.sample.confirmed,
        ...Object.fromEntries(Object.entries(p).filter(([k]) => ['name','category','distance','monthlyOrders','avgTicket','rating','activities','hours','note'].includes(k))),
        ...(p.hotProducts ? {hotProducts:p.hotProducts.map(h=>({name:h.name,actualPrice:h.actualPrice||null,monthlySales:h.monthlySales||null,priceText:x.sample!.confirmed.hotProducts.find(o=>o.name===h.name)?.priceText??'',salesText:x.sample!.confirmed.hotProducts.find(o=>o.name===h.name)?.salesText??'',note:h.note}))}:{}) } };
      return next;
    }));

  const add = () => onChange([...competitors, emptyCompetitor()]);
  const remove = (id: string) => onChange(competitors.filter((x) => x.id !== id));

  const patchHot = (cptId: string, hotId: string, p: Partial<CompetitorHotProduct>) =>
    patch(cptId, {
      hotProducts: (competitors.find((x) => x.id === cptId)?.hotProducts ?? []).map((h) =>
        h.id === hotId ? { ...h, ...p } : h,
      ),
    });
  const addHot = (cptId: string) =>
    patch(cptId, { hotProducts: [...(competitors.find((x) => x.id === cptId)?.hotProducts ?? []), emptyHotProduct()] });
  const removeHot = (cptId: string, hotId: string) =>
    patch(cptId, { hotProducts: (competitors.find((x) => x.id === cptId)?.hotProducts ?? []).filter((h) => h.id !== hotId) });

  return (
    <div className="space-y-2">
      {competitors.length === 0 ? (
        <div className="brutal bg-card p-3 text-xs text-muted-foreground">
          还没有结构化竞店。点击「添加竞店」录入月售、客单价、评分等指标。
        </div>
      ) : (
        <ul className="space-y-2">
          {competitors.map((c) => (
            <li key={c.id} className="brutal bg-card p-2.5 space-y-2">
              {c.sample && <details className="text-xs text-muted-foreground"><summary>采样依据：{c.sample.platform} · {c.sample.sampledAt} · {c.sample.confirmed.orderText || '月售原文未提供'} · {c.sample.confirmed.orderKind === 'lower-bound' ? '下限' : c.sample.confirmed.orderKind === 'exact' ? '展示值':'未知口径'}</summary><p>原始截图与识别记录保留；请依据截图核对单位与下限性质，不能把“900+”改成精确展示值。</p><div className="flex gap-2">{c.sample.images.map(t=><a key={t} href={`${BASE}/m/${t}`} target="_blank" rel="noreferrer">查看来源截图</a>)}</div>
                <div className="mt-2 grid grid-cols-2 gap-2"><label>月售性质<select className="w-full border-2 border-border bg-white p-2 text-black" value={c.sample.confirmed.orderKind} onChange={e => patch(c.id, { sample: { ...c.sample!, confirmed: { ...c.sample!.confirmed, orderKind: e.target.value as typeof c.sample.confirmed.orderKind } } })}><option value="unknown">未知</option><option value="exact">精确展示值</option><option value="lower-bound">下限（+）</option></select></label><label>月售单位<select className="w-full border-2 border-border bg-white p-2 text-black" value={c.sample.confirmed.orderUnit} onChange={e => patch(c.id, { sample: { ...c.sample!, confirmed: { ...c.sample!.confirmed, orderUnit: e.target.value as typeof c.sample.confirmed.orderUnit } } })}><option value="unknown">未知</option><option value="orders">订单</option><option value="items">商品件数</option></select></label></div>
              </details>}
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={c.name}
                  onChange={(e) => patch(c.id, { name: e.target.value })}
                  placeholder="竞店名称"
                  aria-label="竞店名称"
                  className="flex-1 px-2 py-1.5 text-sm font-bold border-2 border-border bg-card"
                />
                {!single && <button onClick={() => remove(c.id)} className="brutal-btn p-1.5 text-muted-foreground" aria-label="删除竞店">
                  <Trash2 className="w-3.5 h-3.5" />
                </button>}
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                <div>
                  <label htmlFor={`cpt-dist-${c.id}`} className="text-[11px] text-muted-foreground block mb-0.5">距离（km）</label>
                  <NumInput id={`cpt-dist-${c.id}`} value={c.distance} onChange={(v) => patch(c.id, { distance: v })} step={0.1} />
                </div>
                <div>
                  <label htmlFor={`cpt-cat-${c.id}`} className="text-[11px] text-muted-foreground block mb-0.5">品类</label>
                  <TextInput id={`cpt-cat-${c.id}`} value={c.category} onChange={(v) => patch(c.id, { category: v })} placeholder="如：炸鸡" />
                </div>
                <div>
                  <label htmlFor={`cpt-orders-${c.id}`} className="text-[11px] text-muted-foreground block mb-0.5">月售（单）</label>
                  <NumInput id={`cpt-orders-${c.id}`} value={c.monthlyOrders} onChange={(v) => patch(c.id, { monthlyOrders: v })} />
                </div>
                <div>
                  <label htmlFor={`cpt-ticket-${c.id}`} className="text-[11px] text-muted-foreground block mb-0.5">客单价（元）</label>
                  <NumInput id={`cpt-ticket-${c.id}`} value={c.avgTicket} onChange={(v) => patch(c.id, { avgTicket: v })} money />
                </div>
                <div>
                  <label htmlFor={`cpt-rating-${c.id}`} className="text-[11px] text-muted-foreground block mb-0.5">评分（0~5）</label>
                  <NumInput
                    id={`cpt-rating-${c.id}`}
                    value={c.rating}
                    onChange={(v) => patch(c.id, { rating: Math.min(5, Math.max(0, v)) })}
                    step={0.1}
                    min={0}
                    max={5}
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div>
                  <label htmlFor={`cpt-act-${c.id}`} className="text-[11px] text-muted-foreground block mb-0.5">活动说明</label>
                  <TextInput id={`cpt-act-${c.id}`} value={c.activities} onChange={(v) => patch(c.id, { activities: v })} placeholder="如：满减频繁" />
                </div>
                <div>
                  <label htmlFor={`cpt-hours-${c.id}`} className="text-[11px] text-muted-foreground block mb-0.5">营业时间</label>
                  <TextInput id={`cpt-hours-${c.id}`} value={c.hours} onChange={(v) => patch(c.id, { hours: v })} placeholder="如：10:00-22:00" />
                </div>
                <div>
                  <label htmlFor={`cpt-note-${c.id}`} className="text-[11px] text-muted-foreground block mb-0.5">备注</label>
                  <TextInput id={`cpt-note-${c.id}`} value={c.note} onChange={(v) => patch(c.id, { note: v })} />
                </div>
              </div>

              {/* 热销商品：人工从外卖平台采集（活动后到手价，不含包装/配送） */}
              <div className="border-t-2 border-border pt-2 space-y-1.5">
                <div className="flex items-center gap-1.5">
                  <Flame className="w-3.5 h-3.5 text-orange" />
                  <span className="text-[11px] font-bold text-foreground">热销商品（销量前三；活动后到手价，不含包装/配送）</span>
                </div>
                {(c.hotProducts ?? []).map((h) => (
                    <div key={h.id} className="grid grid-cols-2 sm:grid-cols-[1fr_104px_104px_1fr_28px] gap-2 items-end">
                    <div>
                      <label htmlFor={`hot-name-${h.id}`} className="sr-only">商品名</label>
                      <input
                        id={`hot-name-${h.id}`}
                        type="text"
                        value={h.name}
                        onChange={(e) => patchHot(c.id, h.id, { name: e.target.value })}
                        placeholder="商品名（如：香辣鸡腿饭）"
                        aria-label="热销商品名称"
                        className="w-full px-2 py-1.5 text-sm border-2 border-border bg-card"
                      />
                    </div>
                    <div>
                      <label htmlFor={`hot-price-${h.id}`} className="text-[11px] text-muted-foreground block mb-0.5">到手价（元）</label>
                      <NumberField
                        id={`hot-price-${h.id}`}
                        value={h.actualPrice}
                        onChange={(v) => patchHot(c.id, h.id, { actualPrice: v })}
                        money
                        ariaLabel="活动后到手价"
                      />
                    </div>
                    <div>
                      <label htmlFor={`hot-sales-${h.id}`} className="text-[11px] text-muted-foreground block mb-0.5">月销量（单）</label>
                      <NumberField
                        id={`hot-sales-${h.id}`}
                        value={h.monthlySales}
                        onChange={(v) => patchHot(c.id, h.id, { monthlySales: v })}
                        ariaLabel="月销量"
                      />
                    </div>
                    <div>
                      <label htmlFor={`hot-note-${h.id}`} className="sr-only">备注</label>
                      <input
                        id={`hot-note-${h.id}`}
                        type="text"
                        value={h.note}
                        onChange={(e) => patchHot(c.id, h.id, { note: e.target.value })}
                        placeholder="备注（可见内容/分量等）"
                        aria-label="热销商品备注"
                        className="w-full px-2 py-1.5 text-xs border-2 border-border bg-card"
                      />
                    </div>
                    <button
                      onClick={() => removeHot(c.id, h.id)}
                      className="brutal-btn p-1.5 text-muted-foreground"
                      aria-label="删除热销商品"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() => addHot(c.id)}
                  className="brutal-btn inline-flex items-center gap-1.5 px-2 py-1 text-[11px] font-bold bg-muted/40 text-foreground"
                >
                  <Plus className="w-3 h-3" /> 添加热销商品
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {!single && <button
        type="button"
        onClick={add}
        className="brutal-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold bg-blue text-white"
      >
        <Plus className="w-3.5 h-3.5" /> 添加竞店
      </button>}
    </div>
  );
}
