"use client";

import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import type { StoreMaterial, StoreProduct } from "../../lib/types";
import { productsUsingMaterial } from "../../lib/materials";
import { roundMoney, formatMoney } from "../../lib/numbers";

const uid = () =>
  typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random()}`;

const COMMON_UNITS = ["个", "块", "份", "克", "千克", "毫升", "包", "盒", "袋", "只"];

const emptyMaterial = (): StoreMaterial => ({
  id: uid(),
  name: "",
  kind: "ingredient",
  unit: "个",
  unitCost: 0,
  lossRate: 0,
});

function toNum(v: string): number {
  return v === "" ? 0 : Number(v);
}

interface MaterialEditorProps {
  materials: StoreMaterial[];
  products: StoreProduct[];
  onChange: (materials: StoreMaterial[]) => void;
}

/** 食材与耗材库：每家店独立维护；被菜单引用的物料禁止删除 */
export default function MaterialEditor({ materials, products, onChange }: MaterialEditorProps) {
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const patch = (id: string, m: Partial<StoreMaterial>) =>
    onChange(materials.map((x) => (x.id === id ? { ...x, ...m } : x)));

  const add = () => {
    setDeleteError(null);
    onChange([...materials, emptyMaterial()]);
  };

  const remove = (id: string) => {
    const usedBy = productsUsingMaterial(id, products);
    if (usedBy.length > 0) {
      const names = usedBy.map((p) => `「${p.name || "未命名商品"}」`).join("、");
      setDeleteError(`无法删除：正在被 ${names} 的配方引用，请先在菜单中移除该物料`);
      return;
    }
    setDeleteError(null);
    onChange(materials.filter((x) => x.id !== id));
  };

  return (
    <div className="brutal bg-card p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-foreground">食材与耗材库</h3>
          <p className="text-[11px] text-muted-foreground mt-0.5">录入每种食材/耗材的单位成本与损耗，菜单配方按此计算</p>
        </div>
        <button
          type="button"
          onClick={add}
          className="brutal-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold bg-blue text-white shrink-0"
        >
          <Plus className="w-3.5 h-3.5" /> 添加物料
        </button>
      </div>

      {deleteError && <div className="brutal bg-orange-soft p-2 text-xs text-foreground">{deleteError}</div>}

      {materials.length === 0 ? (
        <div className="brutal bg-muted/40 p-3 text-xs text-muted-foreground">
          还没有物料。先添加翅根、无骨、鸡米花、餐盒等常用物料。
        </div>
      ) : (
        <ul className="space-y-2">
          {materials.map((m) => {
            const withLoss = m.unitCost * (1 + (m.lossRate || 0));
            const unitOptions = COMMON_UNITS.includes(m.unit) ? COMMON_UNITS : [...COMMON_UNITS, m.unit];
            return (
              <li key={m.id} className="brutal bg-card p-2.5 space-y-2">
                <div className="flex items-center gap-2">
                  <select
                    value={m.kind}
                    onChange={(e) => patch(m.id, { kind: e.target.value as StoreMaterial["kind"] })}
                    aria-label="物料类型"
                    className="px-2 py-1.5 text-xs font-bold border-2 border-border bg-card shrink-0"
                  >
                    <option value="ingredient">食材</option>
                    <option value="packaging">包装耗材</option>
                  </select>
                  <input
                    type="text"
                    value={m.name}
                    onChange={(e) => patch(m.id, { name: e.target.value })}
                    placeholder="名称（如：翅根 / 无骨 / 餐盒）"
                    aria-label="物料名称"
                    className="flex-1 min-w-0 px-2 py-1.5 text-sm font-bold border-2 border-border bg-card"
                  />
                  <button onClick={() => remove(m.id)} className="brutal-btn p-1.5 text-muted-foreground shrink-0" aria-label="删除物料">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-2 @xl:grid-cols-4">
                  <div className="min-w-0">
                    <label htmlFor={`mat-unit-${m.id}`} className="text-[11px] text-muted-foreground block mb-0.5">单位</label>
                    <select
                      id={`mat-unit-${m.id}`}
                      value={unitOptions.includes(m.unit) ? m.unit : COMMON_UNITS[0]}
                      onChange={(e) => patch(m.id, { unit: e.target.value })}
                      aria-label="物料单位"
                      className="w-full px-2 py-1.5 text-sm border-2 border-border bg-card"
                    >
                      {unitOptions.map((u) => (
                        <option key={u} value={u}>{u}</option>
                      ))}
                    </select>
                  </div>
                  <div className="min-w-0">
                    <label htmlFor={`mat-cost-${m.id}`} className="text-[11px] text-muted-foreground block mb-0.5">单位成本（元）</label>
                    <input
                      id={`mat-cost-${m.id}`}
                      type="number"
                      min={0}
                      step={0.01}
                      value={m.unitCost}
                      onChange={(e) => patch(m.id, { unitCost: toNum(e.target.value) })}
                      onBlur={(e) => patch(m.id, { unitCost: roundMoney(toNum(e.target.value)) })}
                      aria-label="单位成本"
                      className="w-full px-2 py-1.5 text-sm font-mono border-2 border-border bg-card"
                    />
                  </div>
                  <div className="min-w-0">
                    <label htmlFor={`mat-loss-${m.id}`} className="text-[11px] text-muted-foreground block mb-0.5">损耗率（%）</label>
                    <input
                      id={`mat-loss-${m.id}`}
                      type="number"
                      min={0}
                      step={0.1}
                      value={m.lossRate}
                      onChange={(e) => patch(m.id, { lossRate: toNum(e.target.value) / 100 })}
                      aria-label="损耗率"
                      className="w-full px-2 py-1.5 text-sm font-mono border-2 border-border bg-card"
                    />
                  </div>
                  <div className="min-w-0 flex items-end">
                    <div className="text-xs font-mono text-muted-foreground w-full pb-1.5">
                      含损耗成本 <span className="text-foreground font-bold">{formatMoney(withLoss)}</span>/{m.unit || "个"}
                    </div>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <input
        type="text"
        placeholder="自定义单位（输入后按回车，如：串）"
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            const v = e.currentTarget.value.trim();
            if (v && materials.length > 0) {
              patch(materials[materials.length - 1].id, { unit: v });
              e.currentTarget.value = "";
            }
          }
        }}
        aria-label="自定义物料单位"
        className="w-full px-2 py-1.5 text-xs border-2 border-border bg-card"
      />
    </div>
  );
}
