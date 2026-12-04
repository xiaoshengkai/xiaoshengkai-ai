"use client";

import { useState } from "react";
import { Plus, Trash2, X, Database, Pencil, Check } from "lucide-react";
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

/** 物料行：默认查看态 → 点铅笔 → 编辑态 → 点✓完成 */
function MaterialRow({
  material,
  isNew,
  products,
  onPatch,
  onRemove,
  onDone,
}: {
  material: StoreMaterial;
  isNew: boolean;
  products: StoreProduct[];
  onPatch: (m: Partial<StoreMaterial>) => void;
  onRemove: () => void;
  onDone: () => void;
}) {
  const [editing, setEditing] = useState(isNew);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const withLoss = material.unitCost * (1 + (material.lossRate || 0));
  const unitOptions = COMMON_UNITS.includes(material.unit) ? COMMON_UNITS : [...COMMON_UNITS, material.unit];

  const handleRemove = () => {
    const usedBy = productsUsingMaterial(material.id, products);
    if (usedBy.length > 0) {
      const names = usedBy.map((p) => `「${p.name || "未命名商品"}」`).join("、");
      setDeleteError(`正在被 ${names} 引用，请先移除`);
      return;
    }
    onRemove();
  };

  if (!editing) {
    // ── 查看态：紧凑只读行 ──
    return (
      <li className="brutal bg-card p-2 flex items-center gap-2 group relative">
        <span className={`brutal-chip px-1.5 py-0.5 text-[10px] shrink-0 ${material.kind === "packaging" ? "bg-blue-soft" : "bg-lime-soft"}`}>
          {material.kind === "packaging" ? "耗材" : "食材"}
        </span>
        <span className="text-sm font-bold text-foreground min-w-0 flex-1 truncate">
          {material.name || "未命名"}
        </span>
        <span className="text-xs font-mono text-foreground/80 shrink-0">
          {formatMoney(material.unitCost)}/{material.unit || "个"}
        </span>
        {material.lossRate > 0 && (
          <span className="text-[10px] font-mono text-muted-foreground shrink-0">
            损{formatMoney(withLoss)}
          </span>
        )}
        <button
          onClick={() => setEditing(true)}
          className="brutal-btn p-1.5 text-muted-foreground shrink-0 opacity-60 group-hover:opacity-100 transition-opacity"
          aria-label={`编辑${material.name || "物料"}`}
        >
          <Pencil className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={handleRemove}
          className="brutal-btn p-1.5 text-muted-foreground shrink-0 opacity-0 group-hover:opacity-100 transition-opacity"
          aria-label={`删除${material.name || "物料"}`}
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
        {deleteError && (
          <div className="absolute left-2 right-2 top-full mt-1 brutal bg-orange-soft p-1.5 text-[10px] z-10">
            {deleteError}
          </div>
        )}
      </li>
    );
  }

  // ── 编辑态：完整表单 ──
  return (
    <li className="brutal bg-yellow-soft/30 p-2.5 space-y-2 relative">
      <div className="flex items-center gap-2">
        <select
          value={material.kind}
          onChange={(e) => onPatch({ kind: e.target.value as StoreMaterial["kind"] })}
          aria-label="物料类型"
          className="px-2 py-1.5 text-xs font-bold border-2 border-border bg-card shrink-0"
        >
          <option value="ingredient">食材</option>
          <option value="packaging">包装耗材</option>
        </select>
        <input
          type="text"
          value={material.name}
          onChange={(e) => onPatch({ name: e.target.value })}
          placeholder="名称（如：翅根 / 无骨 / 餐盒）"
          aria-label="物料名称"
          className="flex-1 min-w-0 px-2 py-1.5 text-sm font-bold border-2 border-border bg-card"
          autoFocus
        />
        <button
          onClick={() => { onDone(); setEditing(false); }}
          className="brutal-btn p-1.5 bg-lime text-white shrink-0"
          aria-label="完成编辑"
          title="完成"
        >
          <Check className="w-3.5 h-3.5" />
        </button>
        <button onClick={handleRemove} className="brutal-btn p-1.5 text-muted-foreground shrink-0" aria-label="删除物料">
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      </div>
      {deleteError && <div className="brutal bg-orange-soft p-2 text-xs text-foreground">{deleteError}</div>}
      <div className="grid grid-cols-2 gap-2 @xl:grid-cols-4">
        <div className="min-w-0">
          <label htmlFor={`mat-unit-${material.id}`} className="text-[11px] text-muted-foreground block mb-0.5">单位</label>
          <select
            id={`mat-unit-${material.id}`}
            value={unitOptions.includes(material.unit) ? material.unit : COMMON_UNITS[0]}
            onChange={(e) => onPatch({ unit: e.target.value })}
            aria-label="物料单位"
            className="w-full px-2 py-1.5 text-sm border-2 border-border bg-card"
          >
            {unitOptions.map((u) => (
              <option key={u} value={u}>{u}</option>
            ))}
          </select>
        </div>
        <div className="min-w-0">
          <label htmlFor={`mat-cost-${material.id}`} className="text-[11px] text-muted-foreground block mb-0.5">单位成本（元）</label>
          <NumberField id={`mat-cost-${material.id}`} value={material.unitCost} onChange={(v) => onPatch({ unitCost: v })} money />
        </div>
        <div className="min-w-0">
          <label htmlFor={`mat-loss-${material.id}`} className="text-[11px] text-muted-foreground block mb-0.5">损耗率（%）</label>
          <NumberField id={`mat-loss-${material.id}`} value={material.lossRate} onChange={(v) => onPatch({ lossRate: v })} percent step={0.1} />
        </div>
        <div className="min-w-0 flex items-end">
          <div className="text-xs font-mono text-muted-foreground w-full pb-1.5">
            含损耗 <span className="text-foreground font-bold">{formatMoney(withLoss)}</span>/{material.unit || "个"}
          </div>
        </div>
      </div>
      <input
        type="text"
        placeholder="自定义单位（输入后按回车，如：串）"
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            const v = e.currentTarget.value.trim();
            if (v) {
              onPatch({ unit: v });
              e.currentTarget.value = "";
            }
          }
        }}
        aria-label="自定义物料单位"
        className="w-full px-2 py-1.5 text-xs border-2 border-border bg-card"
      />
    </li>
  );
}

/** 食材与耗材库：主页面只显示摘要入口，点击打开右侧抽屉编辑 */
export default function MaterialEditor({ materials, products, onChange }: MaterialEditorProps) {
  const [open, setOpen] = useState(false);
  const [newIds, setNewIds] = useState<Set<string>>(new Set());
  const ingredientCount = materials.filter((m) => m.kind === "ingredient").length;
  const packagingCount = materials.filter((m) => m.kind === "packaging").length;

  const add = () => {
    const m = emptyMaterial();
    setNewIds((prev) => new Set([...prev, m.id]));
    onChange([...materials, m]);
  };

  const remove = (id: string) => {
    setNewIds((prev) => { const n = new Set(prev); n.delete(id); return n; });
    onChange(materials.filter((x) => x.id !== id));
  };

  const done = (id: string) =>
    setNewIds((prev) => { const n = new Set(prev); n.delete(id); return n; });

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
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={add}
                  className="brutal-btn inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold bg-blue text-white shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" /> 添加
                </button>
                <button onClick={() => setOpen(false)} className="brutal-btn p-1 bg-card" aria-label="关闭物料库">
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {materials.length === 0 ? (
              <div className="brutal bg-muted/40 p-3 text-xs text-muted-foreground">
                还没有物料。点击右上角「添加」录入翅根、无骨、鸡米花、餐盒等。
              </div>
            ) : (
              <ul className="space-y-1.5">
                {materials.map((m) => (
                  <MaterialRow
                    key={m.id}
                    material={m}
                    isNew={newIds.has(m.id)}
                    products={products}
                    onPatch={(p) => onChange(materials.map((x) => (x.id === m.id ? { ...x, ...p } : x)))}
                    onRemove={() => remove(m.id)}
                    onDone={() => done(m.id)}
                  />
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </>
  );
}
