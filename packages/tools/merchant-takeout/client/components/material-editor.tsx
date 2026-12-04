"use client";

import { useState } from "react";
import { Plus, Trash2, X, Database } from "lucide-react";
import type { StoreMaterial, StoreProduct } from "../../lib/types";
import { productsUsingMaterial } from "../../lib/materials";
import { formatMoney } from "../../lib/numbers";
import NumberField from "./number-field";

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

interface MaterialEditorProps {
  materials: StoreMaterial[];
  products: StoreProduct[];
  onChange: (materials: StoreMaterial[]) => void;
}

/** 物料列表（抽屉内部复用） */
function MaterialList({ materials, products, onChange }: MaterialEditorProps) {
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
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[11px] text-muted-foreground">录入每种食材/耗材的单位成本与损耗，菜单配方按此计算</p>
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
                    <NumberField id={`mat-cost-${m.id}`} value={m.unitCost} onChange={(v) => patch(m.id, { unitCost: v })} money />
                  </div>
                  <div className="min-w-0">
                    <label htmlFor={`mat-loss-${m.id}`} className="text-[11px] text-muted-foreground block mb-0.5">损耗率（%）</label>
                    <NumberField id={`mat-loss-${m.id}`} value={m.lossRate} onChange={(v) => patch(m.id, { lossRate: v })} percent step={0.1} />
                  </div>
                  <div className="min-w-0 flex items-end">
                    <div className="text-xs font-mono text-muted-foreground w-full pb-1.5">
                      含损耗 <span className="text-foreground font-bold">{formatMoney(withLoss)}</span>/{m.unit || "个"}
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

/** 食材与耗材库：主页面只显示摘要入口，点击打开右侧抽屉编辑 */
export default function MaterialEditor({ materials, products, onChange }: MaterialEditorProps) {
  const [open, setOpen] = useState(false);
  const ingredientCount = materials.filter((m) => m.kind === "ingredient").length;
  const packagingCount = materials.filter((m) => m.kind === "packaging").length;

  return (
    <>
      <div className="brutal bg-card p-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 border-2 border-border flex items-center justify-center shrink-0 bg-yellow-soft">
            <Database className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-bold text-foreground">食材与耗材库</div>
            <div className="text-[11px] text-muted-foreground">
              {materials.length > 0 ? `${materials.length} 项（${ingredientCount} 食材 / ${packagingCount} 耗材）` : "尚未配置物料"}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="brutal-btn px-3 py-1.5 text-xs font-bold bg-card shrink-0"
        >
          管理
        </button>
      </div>

      {open && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/30" onClick={() => setOpen(false)}>
          <div
            className="brutal bg-card border-l-[3px] border-border w-full sm:w-[min(680px,94vw)] h-full overflow-auto pointer-events-auto p-4 @container"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2 mb-3 sticky top-0 bg-card z-10 pb-2 border-b-2 border-border">
              <h3 className="text-base font-black font-heading">食材与耗材库</h3>
              <button onClick={() => setOpen(false)} className="brutal-btn p-1 bg-card" aria-label="关闭物料库">
                <X className="w-4 h-4" />
              </button>
            </div>
            <MaterialList materials={materials} products={products} onChange={onChange} />
          </div>
        </div>
      )}
    </>
  );
}
