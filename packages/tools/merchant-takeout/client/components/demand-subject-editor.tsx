"use client";

import { useState, useRef } from "react";
import type { DeliveryDemandModel, DemandSubject } from "../../lib/types";
import { allocateAudienceDestinations, groupDemandSubjects, suggestDemandSubjectGroups, ungroupDemandSubject, updateDemandSubject } from "../../lib/delivery-demand";
import { studentAffiliations, suggestStudentCampusGroups, resolveStudentCampus, pickCampusDeliveryDestination } from "../../lib/school-affiliation";
import { BASE } from "../../../client/base";
import { useMerchantApi } from "./api";
import type { SubjectEvidence } from "../../lib/subject-evidence";
import SubjectEvidenceResults from "./subject-evidence-results";
import type { DemandDestination } from "../../lib/types";

const inputCls = "h-8 min-w-0 border-2 border-border bg-card px-2 text-xs text-foreground outline-none focus:ring-2 focus:ring-primary/30 disabled:opacity-50";
const selectCls = `${inputCls} pr-6`;
const btnBase = "brutal-btn inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-xs font-bold disabled:cursor-not-allowed disabled:opacity-40";
const btnCard = `${btnBase} bg-card text-foreground`;
const btnPrimary = `${btnBase} bg-blue text-white`;
const fieldLabel = "flex items-center gap-1.5 text-[11px] text-muted-foreground whitespace-nowrap";
const KIND_LABELS: Record<DemandSubject["kind"], string> = { students: "大学/学生", residents: "住宅小区", workers: "办公/园区", shoppers: "商圈" };

function routeSummary(d?: DemandDestination) {
  if (d?.routeStatus === "ready") return `真实骑行 ${d.routeDistanceKm! < 1 ? `${Math.round(d.routeDistanceKm! * 1000)}m` : `${d.routeDistanceKm!.toFixed(2)}km`} · 约${Math.round((d.routeDurationMin ?? 0) * 60)}秒`;
  return d?.routeStatus === "failed" ? `估算 ${d.routeDistanceKm?.toFixed(2)}km（骑行失败）` : "骑行待计算";
}

export default function DemandSubjectEditor({ model, origin, onChange, disabled = false, storeId, onPatchDestination, onRemoveDestination }: {
  model: DeliveryDemandModel; origin: { lng: number; lat: number }; onChange: (model: DeliveryDemandModel) => void; disabled?: boolean;
  storeId?: string; onPatchDestination?: (id: string, patch: Partial<DemandDestination>) => void; onRemoveDestination?: (id: string) => void;
}) {
  const api = useMerchantApi();
  const latest = useRef(model); latest.current = model;
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [searching, setSearching] = useState(false);
  const [progress, setProgress] = useState("");
  const [results, setResults] = useState<Record<string, { candidates: SubjectEvidence[]; error?: string }>>({});
  const [selected, setSelected] = useState<string[]>([]);
  const [filter, setFilter] = useState("all");
  const [kindFilter, setKindFilter] = useState("all");
  const [batchSize, setBatchSize] = useState<"small" | "medium" | "large">("medium");
  const suggestions = suggestDemandSubjectGroups(model.destinations, model.subjects);
  const affiliations = studentAffiliations(model);
  const campusGroups = suggestStudentCampusGroups(model);
  const weights = allocateAudienceDestinations({ residents: 25, students: 25, workers: 25, shoppers: 25, other: 0, confirmed: true }, model.destinations, origin, model.subjects);
  const campusUnits = resolveStudentCampus(model).units;
  const share = (s: DemandSubject) => {
    const direct = weights.find(a => a.destination.id === s.representativeDestinationId);
    if (direct) return direct.withinGroupShare;
    const member = weights.find(a => s.destinationIds.includes(a.destination.id));
    if (member) return member.withinGroupShare;
    if (s.kind === "students") {
      const unit = campusUnits.find(u => u.subjectIds.includes(s.id));
      if (unit) {
        const delivery = pickCampusDeliveryDestination(model, unit, origin);
        return weights.find(a => a.destination.id === delivery.id)?.withinGroupShare ?? 0;
      }
    }
    return 0;
  };
  const q = query.trim();
  const memberMatches = (s: DemandSubject) => s.destinationIds.some(id => {
    const d = model.destinations.find(x => x.id === id);
    return !!d && (d.name.includes(q) || d.address.includes(q));
  });
  const rows = [...model.subjects].filter(s => (s.name.includes(q) || memberMatches(s)) && (kindFilter === "all" || s.kind === kindFilter) && (filter !== "missing" || s.scale.mode === "default" || (s.scale.mode === "exact" && !(s.scale.value! > 0))))
    .sort((a, b) => filter === "weight" ? share(b) - share(a) : 0);
  const patch = (s: DemandSubject, p: Partial<DemandSubject>) => onChange(updateDemandSubject(model, s.id, p));
  const selectedSubjects = model.subjects.filter(s => selected.includes(s.id));
  const selectedKinds = [...new Set(selectedSubjects.map(s => s.kind))];
  const mergeable = selectedSubjects.length > 1 && selectedKinds.length === 1;
  const mergeHint = selectedSubjects.length < 2
    ? "至少选择 2 个主体后合并"
    : selectedKinds.length > 1
      ? `只能合并同类型主体（当前含：${selectedKinds.map(k => KIND_LABELS[k] ?? k).join("、")}）`
      : "合并后保留全部成员 POI，规模按合并后的主体填写";
  const merge = (ids: string[]) => { onChange(groupDemandSubjects(model, ids)); setSelected([]); };
  const allFilteredSelected = rows.length > 0 && rows.every(s => selected.includes(s.id));
  const currentPage = Math.max(1, Math.min(page, Math.ceil(rows.length / 20) || 1));
  const searchEvidence = async (ids: string[]) => {
    if (!storeId || searching) return; setSearching(true);
    try {
      for (let i = 0; i < ids.length; i++) {
        const id = ids[i]; const current = latest.current.subjects.find(s => s.id === id); if (!current) continue;
        setProgress(`${i + 1}/${ids.length} ${current.name}`);
        try {
          const res = await api(`${BASE}/api/tools/merchant-takeout/subject-evidence`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ storeId, subjectId: id }) });
          const data = await res.json();
          if (!res.ok || !data.ok) throw new Error(data.error || "搜索失败");
          setResults(old => ({ ...old, [id]: { candidates: data.candidates } }));
        } catch (e) {
          setResults(old => ({ ...old, [id]: { candidates: [], error: e instanceof Error ? e.message : "搜索失败" } }));
        }
      }
    } finally { setSearching(false); setProgress(""); }
  };
  const adopt = (id: string, e: SubjectEvidence, asScale: boolean) => {
    const current = latest.current; const subject = current.subjects.find(s => s.id === id); if (!subject) return;
    const evidence = [...(subject.evidence ?? []).filter(x => JSON.stringify(x) !== JSON.stringify(e)), e].slice(-12);
    onChange(updateDemandSubject(current, id, { evidence, ...(asScale ? { scale: { ...subject.scale, mode: "exact", sizeClass: null, value: e.value, basis: "verified" } } : {}) }));
  };
  const stats = {
    default: model.subjects.filter(s => s.scale.basis === "default").length,
    estimated: model.subjects.filter(s => s.scale.basis === "estimated").length,
    verified: model.subjects.filter(s => s.scale.basis === "verified").length,
  };

  return <fieldset disabled={disabled} className="brutal bg-card p-4 space-y-4 text-xs">
    <legend className="px-1 text-sm font-bold">需求主体管理</legend>

    {/* 搜索 */}
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex min-w-0 flex-1 items-center gap-2 sm:flex-none">
          <span className="shrink-0 font-bold text-foreground">搜索主体</span>
          <input aria-label="搜索需求主体" value={query} onChange={e => { setQuery(e.target.value); setPage(1); }} placeholder="主体名或成员 POI、地址" className={`${inputCls} w-full sm:w-64`} />
        </label>
        {storeId && (
          <button type="button" disabled={searching || !selected.length || disabled} className={btnPrimary} onClick={() => void searchEvidence(model.subjects.filter(s => selected.includes(s.id) && s.scale.mode === "default" && !s.evidence?.length).map(s => s.id))}>
            搜索所选缺资料主体
          </button>
        )}
      </div>
      {searching && <p role="status" className="border-2 border-border bg-blue-soft/50 px-2 py-1.5 text-[11px]">资料检索 {progress}；只展示候选，不自动填写</p>}
      <details className="border-2 border-border/60 bg-muted/20 px-3 py-2 text-[11px] text-muted-foreground">
        <summary className="cursor-pointer font-bold text-foreground">主体归组与规模说明</summary>
        <div className="mt-2 space-y-1">
          <p>同一小区/学校多个 POI 可手动归组；规模只在主体填写。拆组后规模重置，避免复制同一总人口。</p>
          <p>无需逐项填写：默认按同类相对中档与距离模拟，不代表真实户数/人数。优先调整熟悉的大型主体即可。数值规模仅在同类全部具备有效同单位数值时参与组内比例。</p>
        </div>
      </details>
    </div>

    {/* 筛选与选择 */}
    <div className="space-y-2 border-2 border-border/60 bg-muted/20 p-3">
      <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
        <label className={fieldLabel}>类型筛选
          <select aria-label="主体类型筛选" value={kindFilter} onChange={e => setKindFilter(e.target.value)} className={selectCls}>
            <option value="all">全部类型</option><option value="students">大学/学生</option><option value="residents">住宅小区</option><option value="workers">办公/园区</option><option value="shoppers">商圈</option>
          </select>
        </label>
        <label className={fieldLabel}>排序筛选
          <select aria-label="主体筛选" value={filter} onChange={e => setFilter(e.target.value)} className={selectCls}>
            <option value="all">全部主体</option><option value="missing">优先未填写</option><option value="weight">高权重优先</option>
          </select>
        </label>
        <span className="ml-auto text-[11px] text-muted-foreground">已选 <b className="text-foreground">{selected.length}</b> · 当前筛选 <b className="text-foreground">{rows.length}</b></span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={btnCard} onClick={() => setSelected(allFilteredSelected ? [] : rows.map(s => s.id))}>
          {allFilteredSelected ? `取消全选当前筛选（${rows.length}）` : `全选当前筛选（${rows.length}）`}
        </button>
        <button type="button" className={btnCard} disabled={!selected.length} onClick={() => setSelected([])}>取消全选</button>
        {selected.length > 0 && <span className="text-[11px] text-muted-foreground">已选 {selected.length} 个主体（当前页筛选 {rows.length} 个）</span>}
      </div>
    </div>

    {/* 批量操作 */}
    <div className="space-y-2 border-2 border-border/60 bg-muted/20 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <label className={fieldLabel}>批量相对档位
          <select aria-label="批量规模档" value={batchSize} onChange={e => setBatchSize(e.target.value as typeof batchSize)} className={selectCls}>
            <option value="small">小</option><option value="medium">中</option><option value="large">大</option>
          </select>
        </label>
        <button type="button" disabled={!selected.length} className={btnCard} onClick={() => {
          let next = model;
          for (const s of model.subjects.filter(s => selected.includes(s.id) && s.scale.basis !== "verified" && s.scale.mode !== "exact")) next = updateDemandSubject(next, s.id, { scale: { ...s.scale, mode: "class", sizeClass: batchSize, value: null, basis: "estimated" } });
          onChange(next);
        }}>应用到所选（保留已核实/数值规模）</button>
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <button type="button" disabled={!mergeable || disabled} title={mergeHint} className={btnPrimary} onClick={() => merge(selected)}>合并所选同类主体</button>
        <span className={`text-[11px] ${mergeable ? "text-muted-foreground" : "text-orange"}`}>{mergeHint}</span>
        <span className="ml-auto flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
          <span className="rounded border border-border bg-card px-1.5 py-0.5">默认 {stats.default}</span>
          <span className="rounded border border-border bg-card px-1.5 py-0.5">人工估计 {stats.estimated}</span>
          <span className="rounded border border-border bg-card px-1.5 py-0.5">已核实 {stats.verified}</span>
        </span>
      </div>
    </div>

    {/* 归并建议 */}
    <div className="grid gap-2 sm:grid-cols-2">
      <details className="border-2 border-border/60 p-2.5">
        <summary className="cursor-pointer font-bold">疑似重复建议（{suggestions.length}组，点击展开）</summary>
        <div className="mt-2 space-y-2">
          {suggestions.map(ids => <div key={ids.join()} className="space-y-1.5 border-t border-border pt-2 text-orange">
            <p>疑似重复（仅建议）：{ids.map(id => model.subjects.find(s => s.id === id)?.name).join(" / ")}</p>
            <button type="button" className={btnCard} onClick={() => merge(ids)}>确认归组</button>
          </div>)}
          {!suggestions.length && <p className="text-muted-foreground">暂无</p>}
        </div>
      </details>
      <details className="border-2 border-border/60 p-2.5">
        <summary className="cursor-pointer font-bold">同校同校区归并建议（{campusGroups.length}组，点击展开）</summary>
        <div className="mt-2 space-y-2">
          {campusGroups.map(ids => { const aff = affiliations.get(ids[0]); return <div key={ids.join()} className="space-y-1.5 border-t border-border pt-2 text-orange">
            <p>同校同校区（{aff?.university}{aff?.campus ? ` · ${aff.campus}` : ""}）：{ids.map(id => model.subjects.find(s => s.id === id)?.name).join(" / ")}</p>
            <button type="button" className={btnCard} onClick={() => merge(ids)}>合并为同一校区主体</button>
          </div>; })}
          {!campusGroups.length && <p className="text-muted-foreground">暂无</p>}
        </div>
      </details>
    </div>

    {/* 分页 */}
    <div className="flex flex-wrap items-center gap-3">
      <button type="button" className={btnCard} disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}>上一页</button>
      <span className="text-[11px] text-muted-foreground">{currentPage}/{Math.ceil(rows.length / 20) || 1} 页 · {rows.length} 个主体 · 每页 20</span>
      <button type="button" className={btnCard} disabled={currentPage * 20 >= rows.length} onClick={() => setPage(currentPage + 1)}>下一页</button>
    </div>

    {/* 主体列表 */}
    <div className="space-y-2">
      {rows.slice((currentPage - 1) * 20, currentPage * 20).map(s => <details key={s.id} className={`border-2 p-3 space-y-2.5 ${selected.includes(s.id) ? "border-primary bg-primary/5" : "border-border"}`}>
        <summary className="cursor-pointer">
          <input type="checkbox" aria-label={`批量选择 ${s.name}`} checked={selected.includes(s.id)} onClick={e => e.stopPropagation()} onChange={e => setSelected(e.target.checked ? [...selected, s.id] : selected.filter(id => id !== s.id))} className="mr-2 accent-foreground" />
          <span className="font-bold text-foreground">{s.name || "未命名主体"}</span>
          <span className="ml-2 inline-flex flex-wrap gap-1 align-middle">
            <span className="rounded border border-border bg-muted/30 px-1.5 py-0.5 text-[10px] text-muted-foreground">{KIND_LABELS[s.kind] ?? s.kind}</span>
            <span className="rounded border border-border bg-card px-1.5 py-0.5 text-[10px] text-muted-foreground">
              {s.scale.mode === "class" ? ({ small: "小", medium: "中", large: "大" }[s.scale.sizeClass ?? "medium"]) : s.scale.mode === "exact" ? `${s.scale.value ?? "未填"} ${s.scale.unit === "households" ? "户" : "人"}` : "规模未知 · 模拟暂按中档"}
            </span>
            <span className="rounded border border-border bg-card px-1.5 py-0.5 text-[10px] text-muted-foreground">
              {s.scale.basis === "verified" ? "已核实" : s.scale.basis === "estimated" ? "估计" : "无规模资料"}
            </span>
          </span>
          <span className="mt-1 block font-mono text-[11px] text-primary">代表点：{routeSummary(model.destinations.find(d => d.id === s.representativeDestinationId))}</span>
        </summary>

        <p className="font-mono text-[11px] text-muted-foreground">{(() => { const d = model.destinations.find(d => d.id === s.representativeDestinationId); return d?.routeStatus === "ready" ? `代表点真实骑行 ${d.routeDistanceKm! < 1 ? `${Math.round(d.routeDistanceKm! * 1000)}m` : `${d.routeDistanceKm!.toFixed(2)}km`} · 约${Math.round((d.routeDurationMin ?? 0) * 60)}秒` : d?.routeStatus === "failed" ? `路线失败 · 估算 ${d.routeDistanceKm?.toFixed(2)}km` : "骑行路线待计算"; })()}</p>
        {q && !s.name.includes(q) && memberMatches(s) && <p className="border-2 border-border bg-orange-soft/40 px-2 py-1 text-[11px] text-orange">匹配成员 POI：{s.destinationIds.map(id => model.destinations.find(d => d.id === id)).filter(d => d && (d.name.includes(q) || d.address.includes(q))).map(d => d!.name).join(" / ")}</p>}

        {/* 主体信息 */}
        <div className="grid gap-x-3 gap-y-2 border-t border-border pt-2.5 sm:grid-cols-2">
          <label className="flex min-w-0 items-center gap-1.5 text-[11px] text-muted-foreground">主体名称
            <input aria-label="主体名称" value={s.name} onChange={e => patch(s, { name: e.target.value })} className={`${inputCls} flex-1`} />
          </label>
          {s.kind === 'students' && <label className="flex min-w-0 items-center gap-1.5 text-[11px] text-muted-foreground">已核对取餐入口<select aria-label="校园取餐入口" value={s.pickupDestinationId ?? ''} onChange={e => patch(s, { pickupDestinationId: e.target.value || undefined })} className={`${selectCls} flex-1`}><option value="">未核对，使用候选点</option>{model.destinations.filter(d => s.destinationIds.includes(d.id) && d.enabled).map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>}
          <label className="flex min-w-0 items-center gap-1.5 text-[11px] text-muted-foreground">代表点
            <select aria-label="主体代表点" value={s.representativeDestinationId} onChange={e => patch(s, { representativeDestinationId: e.target.value })} className={`${selectCls} flex-1`}>
              {s.destinationIds.map(id => <option key={id} value={id} disabled={!model.destinations.find(d => d.id === id)?.enabled}>{model.destinations.find(d => d.id === id)?.name || "未命名 POI"}</option>)}
            </select>
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
          <span>{KIND_LABELS[s.kind] ?? s.kind} · {s.destinationIds.length} 个 POI</span>
          <input type="checkbox" aria-label={`选择主体 ${s.name}`} checked={selected.includes(s.id)} onChange={e => setSelected(e.target.checked ? [...selected, s.id] : selected.filter(id => id !== s.id))} className="accent-foreground" />
          <span>加入批量操作</span>
          {s.destinationIds.length > 1 && <button type="button" className={btnCard} onClick={() => onChange(ungroupDemandSubject(model, s.id))}>拆组</button>}
        </div>

        {/* 学生归属 */}
        {s.kind === "students" && (() => {
          const a = affiliations.get(s.id);
          const university = s.affiliation?.university ?? "";
          const campus = s.affiliation?.campus ?? "";
          const excluded = !!s.affiliation?.studentExcluded;
          const apply = () => patch(s, { affiliation: { university: university.trim() || undefined, campus: campus.trim() || null, studentExcluded: excluded, confirmed: true } });
          const clear = () => patch(s, { affiliation: undefined });
          return <div className="space-y-2 border-2 border-border/60 bg-muted/20 p-2.5">
            <p className="text-muted-foreground">自动归属：{a?.excluded ? "不计入学生需求" : a?.unresolved ? "校区待核对（不计入）" : `${a?.university ?? "未知"}${a?.campus ? ` · ${a.campus}` : ""}`}</p>
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground">大学
                <input aria-label="大学归属" value={university} onChange={e => patch(s, { affiliation: { ...s.affiliation, university: e.target.value } })} placeholder={a?.university ?? "学校名"} className={`${inputCls} flex-1`} />
              </label>
              <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground">校区
                <input aria-label="校区归属" value={campus} onChange={e => patch(s, { affiliation: { ...s.affiliation, campus: e.target.value } })} placeholder={a?.campus ?? "如南山校区"} className={`${inputCls} flex-1`} />
              </label>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground"><input type="checkbox" checked={excluded} onChange={e => patch(s, { affiliation: { ...s.affiliation, studentExcluded: e.target.checked } })} className="accent-foreground" />不计入学生需求</label>
              <button type="button" className={btnCard} onClick={apply}>应用归属</button>
              <button type="button" className={btnCard} onClick={clear}>清除人工覆盖</button>
            </div>
          </div>;
        })()}

        {/* 规模 */}
        <div className="grid gap-2 border-t border-border pt-2.5 sm:grid-cols-3">
          <label className={fieldLabel}>规模模式
            <select aria-label="主体规模模式" value={s.scale.mode} onChange={e => {
              const mode = e.target.value as DemandSubject["scale"]["mode"];
              patch(s, { scale: { ...s.scale, mode, sizeClass: mode === "class" ? "medium" : null, value: null, basis: mode === "default" ? "default" : "estimated" } });
            }} className={`${selectCls} flex-1`}>
              <option value="default">未填写（相对中档）</option><option value="class">相对档位</option>{s.kind !== "shoppers" && <option value="exact">数值规模</option>}
            </select>
          </label>
          {s.scale.mode === "class" && <label className={fieldLabel}>规模档
            <select aria-label="主体规模档" value={s.scale.sizeClass ?? "medium"} onChange={e => patch(s, { scale: { ...s.scale, sizeClass: e.target.value as "small" | "medium" | "large" } })} className={`${selectCls} flex-1`}>
              <option value="small">小（1）</option><option value="medium">中（3）</option><option value="large">大（6）</option>
            </select>
          </label>}
          {s.scale.mode === "exact" && <label className={fieldLabel}>规模数值
            <input aria-label="主体规模数值" type="number" min="0" value={s.scale.value ?? ""} onChange={e => patch(s, { scale: { ...s.scale, value: e.target.value === "" ? null : Math.max(0, Number(e.target.value)) } })} className={`${inputCls} w-24`} />
            <span>{s.scale.unit === "households" ? "户" : "人"}</span>
          </label>}
          <label className={fieldLabel}>资料依据
            <select aria-label="主体资料依据" value={s.scale.basis} onChange={e => patch(s, { scale: { ...s.scale, basis: e.target.value as DemandSubject["scale"]["basis"] } })} className={`${selectCls} flex-1`}>
              <option value="default">未提供</option><option value="estimated">估计</option><option value="verified">已核实</option>
            </select>
          </label>
        </div>

        {storeId && <button type="button" disabled={searching || disabled} className={btnCard} onClick={() => void searchEvidence([s.id])}>搜索规模资料：{s.name}</button>}
        {results[s.id]?.error && <p role="alert" className="border-2 border-border bg-orange-soft/40 px-2 py-1 text-orange">{results[s.id].error}（原有规模未改变）</p>}
        {results[s.id] && !results[s.id].error && <SubjectEvidenceResults subject={s} candidates={results[s.id].candidates} onAdopt={(e, asScale) => adopt(s.id, e, asScale)} />}
        {!!s.evidence?.length && <details className="border-2 border-border/60 p-2"><summary className="cursor-pointer text-[11px] text-muted-foreground">已采用来源资料（{s.evidence.length}条）</summary>{s.evidence.map((e, i) => <p key={i} className="mt-1 text-[11px]">{e.scope} · {e.value}{e.unit === "people" ? "人" : "户"} · {e.date || "时间未知"} · <a className="underline" href={e.sourceUrl} target="_blank" rel="noreferrer">{e.quote}</a></p>)}</details>}

        {/* 成员 POI */}
        <details className="border-2 border-border/60 p-2">
          <summary className="cursor-pointer text-[11px] text-muted-foreground">成员 POI 与路线（{s.destinationIds.length}，点击展开）</summary>
          <div className="mt-2 space-y-2">
            {s.destinationIds.map(id => {
              const d = model.destinations.find(d => d.id === id);
              return d && <div key={id} className="space-y-1.5 border-t border-border pt-2 first:border-t-0 first:pt-0">
                <div className="flex flex-wrap items-center gap-2">
                  <strong>{d.name || "未命名 POI"}</strong>
                  <label className="flex items-center gap-1 text-[11px] text-muted-foreground"><input type="checkbox" checked={d.enabled} onChange={e => onPatchDestination?.(id, { enabled: e.target.checked })} className="accent-foreground" />启用目的地</label>
                  {onRemoveDestination && <button type="button" aria-label="删除目的地" className={`${btnBase} bg-orange-soft text-foreground`} onClick={() => onRemoveDestination(id)}>删除目的地</button>}
                </div>
                {d.address && <p className="text-[11px] text-muted-foreground">{d.address}</p>}
                <p className="font-mono text-[11px] text-muted-foreground">{d.routeStatus === "ready" ? `真实骑行 ${d.routeDistanceKm}km · ${d.routeDurationMin}分钟` : d.routeStatus === "failed" ? `估算 ${d.routeDistanceKm}km（骑行失败）` : "路线待计算"}</p>
                {onPatchDestination && <div className="grid gap-2 sm:grid-cols-3">
                  <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground">名称
                    <input aria-label="目的地名称" value={d.name} onChange={e => onPatchDestination(id, { name: e.target.value })} className={`${inputCls} flex-1`} />
                  </label>
                  <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground">经度
                    <input type="number" value={d.lng} step="0.000001" onChange={e => onPatchDestination(id, { lng: Number(e.target.value) })} className={`${inputCls} w-28`} />
                  </label>
                  <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground">纬度
                    <input type="number" value={d.lat} step="0.000001" onChange={e => onPatchDestination(id, { lat: Number(e.target.value) })} className={`${inputCls} w-28`} />
                  </label>
                </div>}
              </div>;
            })}
          </div>
        </details>
      </details>)}
      {!rows.length && <p className="border-2 border-dashed border-border p-4 text-center text-muted-foreground">没有符合条件的主体</p>}
    </div>
  </fieldset>;
}
