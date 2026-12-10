"use client";

import { useState } from "react";
import type { DeliveryDemandModel, DemandSubject } from "../../lib/types";
import { allocateAudienceDestinations, groupDemandSubjects, suggestDemandSubjectGroups, ungroupDemandSubject, updateDemandSubject } from "../../lib/delivery-demand";

export default function DemandSubjectEditor({ model, origin, onChange, disabled = false }: {
  model: DeliveryDemandModel; origin: { lng: number; lat: number }; onChange: (model: DeliveryDemandModel) => void; disabled?: boolean;
}) {
  const [selected, setSelected] = useState<string[]>([]);
  const [filter, setFilter] = useState("all");
  const suggestions = suggestDemandSubjectGroups(model.destinations, model.subjects);
  const weights = allocateAudienceDestinations({ residents: 25, students: 25, workers: 25, shoppers: 25, other: 0, confirmed: true }, model.destinations, origin, model.subjects);
  const share = (s: DemandSubject) => weights.find(a => a.destination.id === s.representativeDestinationId)?.withinGroupShare ?? 0;
  const rows = [...model.subjects].filter(s => filter !== "missing" || s.scale.mode === "default" || (s.scale.mode === "exact" && !(s.scale.value! > 0)))
    .sort((a, b) => filter === "weight" ? share(b) - share(a) : 0);
  const patch = (s: DemandSubject, p: Partial<DemandSubject>) => onChange(updateDemandSubject(model, s.id, p));
  const mergeable = selected.length > 1 && new Set(model.subjects.filter(s => selected.includes(s.id)).map(s => s.kind)).size === 1;
  const merge = (ids: string[]) => { onChange(groupDemandSubjects(model, ids)); setSelected([]); };
  return <fieldset disabled={disabled} className="brutal p-3 space-y-3 text-xs">
    <legend className="font-bold">需求主体管理</legend>
    <p>同一小区/学校多个 POI 可手动归组；规模只在主体填写。拆组后规模重置，避免复制同一总人口。</p>
    <select aria-label="主体筛选" value={filter} onChange={e => setFilter(e.target.value)}>
      <option value="all">全部主体</option><option value="missing">优先未填写</option><option value="weight">高权重优先</option>
    </select>
    <button type="button" disabled={!mergeable || disabled} onClick={() => merge(selected)} className="brutal-btn px-2 py-1">合并所选同类主体</button>
    {suggestions.map(ids => <div key={ids.join()} className="text-orange">疑似重复（仅建议）：{ids.map(id => model.subjects.find(s => s.id === id)?.name).join(" / ")}
      <button type="button" className="brutal-btn px-2 py-1" onClick={() => merge(ids)}>确认归组</button>
    </div>)}
    {rows.map(s => <div key={s.id} className="border-2 border-border p-2 space-y-2">
      <div className="flex flex-wrap gap-2 items-center">
        <input type="checkbox" aria-label={`选择主体 ${s.name}`} checked={selected.includes(s.id)} onChange={e => setSelected(e.target.checked ? [...selected, s.id] : selected.filter(id => id !== s.id))} />
        <input aria-label="主体名称" value={s.name} onChange={e => patch(s, { name: e.target.value })} className="border-2 border-border bg-card" />
        <span>{s.kind} · {s.destinationIds.length} 个 POI</span>
        {s.destinationIds.length > 1 && <button type="button" className="brutal-btn px-2 py-1" onClick={() => onChange(ungroupDemandSubject(model, s.id))}>拆组</button>}
      </div>
      <label>代表点 <select aria-label="主体代表点" value={s.representativeDestinationId} onChange={e => patch(s, { representativeDestinationId: e.target.value })}>
        {s.destinationIds.map(id => <option key={id} value={id} disabled={!model.destinations.find(d => d.id === id)?.enabled}>{model.destinations.find(d => d.id === id)?.name || "未命名 POI"}</option>)}
      </select></label>
      <div className="flex flex-wrap gap-2 items-center">
        <label>规模模式 <select aria-label="主体规模模式" value={s.scale.mode} onChange={e => {
          const mode = e.target.value as DemandSubject["scale"]["mode"];
          patch(s, { scale: { ...s.scale, mode, sizeClass: mode === "class" ? "medium" : null, value: null, basis: mode === "default" ? "default" : "estimated" } });
        }}><option value="default">未填写（相对中档）</option><option value="class">相对档位</option>{s.kind !== "shoppers" && <option value="exact">数值规模</option>}</select></label>
        {s.scale.mode === "class" && <select aria-label="主体规模档" value={s.scale.sizeClass ?? "medium"} onChange={e => patch(s, { scale: { ...s.scale, sizeClass: e.target.value as "small" | "medium" | "large" } })}>
          <option value="small">小（1）</option><option value="medium">中（3）</option><option value="large">大（6）</option>
        </select>}
        {s.scale.mode === "exact" && <input aria-label="主体规模数值" type="number" min="0" value={s.scale.value ?? ""} onChange={e => patch(s, { scale: { ...s.scale, value: e.target.value === "" ? null : Math.max(0, Number(e.target.value)) } })} className="w-24 border-2 border-border bg-card" />}
        <span>{s.scale.unit === "households" ? "户" : s.scale.unit === "people" ? "人" : "相对档位"}</span>
        <label>资料依据 <select aria-label="主体资料依据" value={s.scale.basis} onChange={e => patch(s, { scale: { ...s.scale, basis: e.target.value as DemandSubject["scale"]["basis"] } })}>
          <option value="default">未提供</option><option value="estimated">估计</option><option value="verified">已核实</option>
        </select></label>
      </div>
    </div>)}
  </fieldset>;
}
