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

function routeSummary(d?:DemandDestination) {
  if(d?.routeStatus==='ready')return `真实骑行 ${d.routeDistanceKm!<1?`${Math.round(d.routeDistanceKm!*1000)}m`:`${d.routeDistanceKm!.toFixed(2)}km`} · 约${Math.round((d.routeDurationMin??0)*60)}秒`;
  return d?.routeStatus==='failed'?`估算 ${d.routeDistanceKm?.toFixed(2)}km（骑行失败）`:'骑行待计算';
}

export default function DemandSubjectEditor({ model, origin, onChange, disabled = false, storeId, onPatchDestination, onRemoveDestination }: {
  model: DeliveryDemandModel; origin: { lng: number; lat: number }; onChange: (model: DeliveryDemandModel) => void; disabled?: boolean;
  storeId?:string; onPatchDestination?:(id:string,patch:Partial<DemandDestination>)=>void; onRemoveDestination?:(id:string)=>void;
}) {
  const api=useMerchantApi();
  const latest=useRef(model); latest.current=model;
  const [query,setQuery]=useState('');
  const [page,setPage]=useState(1);
  const [searching,setSearching]=useState(false);
  const [progress,setProgress]=useState('');
  const [results,setResults]=useState<Record<string,{candidates:SubjectEvidence[];error?:string}>>({});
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
  const mergeable = selected.length > 1 && new Set(model.subjects.filter(s => selected.includes(s.id)).map(s => s.kind)).size === 1;
  const merge = (ids: string[]) => { onChange(groupDemandSubjects(model, ids)); setSelected([]); };
  const currentPage=Math.max(1,Math.min(page,Math.ceil(rows.length/20)||1));
  const searchEvidence=async(ids:string[])=>{
    if(!storeId||searching)return;setSearching(true);
    try { for(let i=0;i<ids.length;i++) {
      const id=ids[i];const current=latest.current.subjects.find(s=>s.id===id);if(!current)continue;
      setProgress(`${i+1}/${ids.length} ${current.name}`);
      try {const res=await api(`${BASE}/api/tools/merchant-takeout/subject-evidence`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({storeId,subjectId:id})});const data=await res.json();
        if(!res.ok||!data.ok)throw new Error(data.error||'搜索失败');
        setResults(old=>({...old,[id]:{candidates:data.candidates}}));
      } catch(e) {setResults(old=>({...old,[id]:{candidates:[],error:e instanceof Error?e.message:'搜索失败'}}));}
    }}finally{setSearching(false);setProgress('');}
  };
  const adopt=(id:string,e:SubjectEvidence,asScale:boolean)=>{
    const current=latest.current;const subject=current.subjects.find(s=>s.id===id);if(!subject)return;
    const evidence=[...(subject.evidence??[]).filter(x=>JSON.stringify(x)!==JSON.stringify(e)),e].slice(-12);
    onChange(updateDemandSubject(current,id,{evidence,...(asScale?{scale:{...subject.scale,mode:'exact',sizeClass:null,value:e.value,basis:'verified'}}:{})}));
  };
  return <fieldset disabled={disabled} className="brutal p-3 space-y-3 text-xs">
    <legend className="font-bold">需求主体管理</legend>
    <label>搜索主体<input aria-label="搜索需求主体" value={query} onChange={e=>{setQuery(e.target.value);setPage(1);}} placeholder="小区、学校名称" className="ml-2 border-2 border-border bg-card p-1"/></label>
    {storeId && <button type="button" disabled={searching||!selected.length||disabled} className="brutal-btn px-2 py-1 ml-2" onClick={()=>void searchEvidence(model.subjects.filter(s=>selected.includes(s.id)&&s.scale.mode==='default'&&!s.evidence?.length).map(s=>s.id))}>搜索所选缺资料主体</button>}
    {searching&&<p role="status">资料检索 {progress}；只展示候选，不自动填写</p>}
    <p>同一小区/学校多个 POI 可手动归组；规模只在主体填写。拆组后规模重置，避免复制同一总人口。</p>
    <p className="text-muted-foreground">无需逐项填写：默认按同类相对中档与距离模拟，不代表真实户数/人数。优先调整熟悉的大型主体即可。数值规模仅在同类全部具备有效同单位数值时参与组内比例。</p>
    <label>类型筛选<select aria-label="主体类型筛选" value={kindFilter} onChange={e=>setKindFilter(e.target.value)}><option value="all">全部类型</option><option value="students">大学/学生</option><option value="residents">住宅小区</option><option value="workers">办公/园区</option><option value="shoppers">商圈</option></select></label>
    <select aria-label="主体筛选" value={filter} onChange={e => setFilter(e.target.value)}>
      <option value="all">全部主体</option><option value="missing">优先未填写</option><option value="weight">高权重优先</option>
    </select>
    <button type="button" className="brutal-btn px-2 py-1" onClick={()=>setSelected(rows.map(s=>s.id))}>全选当前筛选（{rows.length}）</button>
    <button type="button" onClick={()=>setSelected([])}>清空选择</button>
    <label>批量相对档位<select aria-label="批量规模档" value={batchSize} onChange={e=>setBatchSize(e.target.value as typeof batchSize)}><option value="small">小</option><option value="medium">中</option><option value="large">大</option></select></label>
    <button type="button" disabled={!selected.length} className="brutal-btn px-2 py-1" onClick={()=>{
      let next = model;
      for (const s of model.subjects.filter(s=>selected.includes(s.id) && s.scale.basis !== 'verified' && s.scale.mode !== 'exact')) next = updateDemandSubject(next,s.id,{scale:{...s.scale,mode:'class',sizeClass:batchSize,value:null,basis:'estimated'}});
      onChange(next);
    }}>应用到所选（保留已核实/数值规模）</button>
    <p>默认 {model.subjects.filter(s=>s.scale.basis==='default').length} · 人工估计 {model.subjects.filter(s=>s.scale.basis==='estimated').length} · 已核实 {model.subjects.filter(s=>s.scale.basis==='verified').length}</p>
    <button type="button" disabled={!mergeable || disabled} onClick={() => merge(selected)} className="brutal-btn px-2 py-1">合并所选同类主体</button>
    <details><summary>疑似重复建议（{suggestions.length}组，点击展开）</summary>{suggestions.map(ids => <div key={ids.join()} className="text-orange">疑似重复（仅建议）：{ids.map(id => model.subjects.find(s => s.id === id)?.name).join(" / ")}
      <button type="button" className="brutal-btn px-2 py-1" onClick={() => merge(ids)}>确认归组</button>
    </div>)}</details>
    <details><summary>同校同校区归并建议（{campusGroups.length}组，点击展开）</summary>{campusGroups.map(ids => { const aff = affiliations.get(ids[0]); return <div key={ids.join()} className="text-orange">同校同校区（{aff?.university}{aff?.campus ? ' · ' + aff.campus : ''}）：{ids.map(id => model.subjects.find(s => s.id === id)?.name).join(" / ")}
      <button type="button" className="brutal-btn px-2 py-1" onClick={() => merge(ids)}>合并为同一校区主体</button>
    </div>; })}</details>
    <div className="flex gap-3 items-center"><button type="button" disabled={currentPage<=1} onClick={()=>setPage(currentPage-1)}>上一页</button><span>{currentPage}/{Math.ceil(rows.length/20)||1} 页 · {rows.length} 个主体 · 每页20</span><button type="button" disabled={currentPage*20>=rows.length} onClick={()=>setPage(currentPage+1)}>下一页</button></div>
    {rows.slice((currentPage-1)*20,currentPage*20).map(s => <details key={s.id} className="border-2 border-border p-2 space-y-2">
      <summary className="cursor-pointer"><input type="checkbox" aria-label={`批量选择 ${s.name}`} checked={selected.includes(s.id)} onClick={e=>e.stopPropagation()} onChange={e=>setSelected(e.target.checked?[...selected,s.id]:selected.filter(id=>id!==s.id))} className="mr-2"/>{s.name} · {s.kind} · {s.scale.mode === 'class' ? ({small:'小',medium:'中',large:'大'}[s.scale.sizeClass ?? 'medium']) : s.scale.mode === 'exact' ? `${s.scale.value ?? '未填'} ${s.scale.unit === 'households' ? '户':'人'}` : '规模未知 · 模拟暂按中档'} · {s.scale.basis === 'verified' ? '已核实' : s.scale.basis === 'estimated' ? '估计' : '无规模资料'}<span className="block mt-1 font-mono text-primary">代表点：{routeSummary(model.destinations.find(d=>d.id===s.representativeDestinationId))}</span></summary>
      <p className="font-mono">{(()=>{const d=model.destinations.find(d=>d.id===s.representativeDestinationId);return d?.routeStatus==='ready'?`代表点真实骑行 ${d.routeDistanceKm!<1?`${Math.round(d.routeDistanceKm!*1000)}m`:`${d.routeDistanceKm!.toFixed(2)}km`} · 约${Math.round((d.routeDurationMin??0)*60)}秒`:d?.routeStatus==='failed'?`路线失败 · 估算 ${d.routeDistanceKm?.toFixed(2)}km`:'骑行路线待计算';})()}</p>
      {q && !s.name.includes(q) && memberMatches(s) && <p className="text-orange">匹配成员 POI：{s.destinationIds.map(id => model.destinations.find(d => d.id === id)).filter(d => d && (d.name.includes(q) || d.address.includes(q))).map(d => d!.name).join(" / ")}</p>}
      <div className="flex flex-wrap gap-2 items-center">
        <input type="checkbox" aria-label={`选择主体 ${s.name}`} checked={selected.includes(s.id)} onChange={e => setSelected(e.target.checked ? [...selected, s.id] : selected.filter(id => id !== s.id))} />
        <input aria-label="主体名称" value={s.name} onChange={e => patch(s, { name: e.target.value })} className="border-2 border-border bg-card" />
        <span>{s.kind} · {s.destinationIds.length} 个 POI</span>
        {s.destinationIds.length > 1 && <button type="button" className="brutal-btn px-2 py-1" onClick={() => onChange(ungroupDemandSubject(model, s.id))}>拆组</button>}
      </div>
      <label>代表点 <select aria-label="主体代表点" value={s.representativeDestinationId} onChange={e => patch(s, { representativeDestinationId: e.target.value })}>
        {s.destinationIds.map(id => <option key={id} value={id} disabled={!model.destinations.find(d => d.id === id)?.enabled}>{model.destinations.find(d => d.id === id)?.name || "未命名 POI"}</option>)}
      </select></label>
      {s.kind === "students" && (() => {
        const a = affiliations.get(s.id);
        const university = s.affiliation?.university ?? "";
        const campus = s.affiliation?.campus ?? "";
        const excluded = !!s.affiliation?.studentExcluded;
        const apply = () => patch(s, { affiliation: { university: university.trim() || undefined, campus: campus.trim() || null, studentExcluded: excluded, confirmed: true } });
        const clear = () => patch(s, { affiliation: undefined });
        return <div className="border-t border-border pt-2 space-y-1">
          <p className="text-muted-foreground">自动归属：{a?.excluded ? "不计入学生需求" : a?.unresolved ? "校区待核对（不计入）" : `${a?.university ?? "未知"}${a?.campus ? " · " + a.campus : ""}`}</p>
          <div className="flex flex-wrap gap-2 items-center">
            <label className="text-[11px]">大学<input aria-label="大学归属" value={university} onChange={e => patch(s, { affiliation: { ...s.affiliation, university: e.target.value } })} placeholder={a?.university ?? "学校名"} className="ml-1 w-28 border-2 border-border bg-card p-1" /></label>
            <label className="text-[11px]">校区<input aria-label="校区归属" value={campus} onChange={e => patch(s, { affiliation: { ...s.affiliation, campus: e.target.value } })} placeholder={a?.campus ?? "如南山校区"} className="ml-1 w-24 border-2 border-border bg-card p-1" /></label>
            <label className="text-[11px]"><input type="checkbox" checked={excluded} onChange={e => patch(s, { affiliation: { ...s.affiliation, studentExcluded: e.target.checked } })} />不计入学生需求</label>
            <button type="button" className="brutal-btn px-2 py-1" onClick={apply}>应用归属</button>
            <button type="button" className="brutal-btn px-2 py-1" onClick={clear}>清除人工覆盖</button>
          </div>
        </div>;
      })()}
      {storeId&&<button type="button" disabled={searching||disabled} className="brutal-btn px-2 py-1" onClick={()=>void searchEvidence([s.id])}>搜索规模资料：{s.name}</button>}
      {results[s.id]?.error&&<p role="alert" className="text-orange">{results[s.id].error}（原有规模未改变）</p>}
      {results[s.id]&&!results[s.id].error&&<SubjectEvidenceResults subject={s} candidates={results[s.id].candidates} onAdopt={(e,asScale)=>adopt(s.id,e,asScale)}/>}
      {!!s.evidence?.length&&<details><summary>已采用来源资料（{s.evidence.length}条）</summary>{s.evidence.map((e,i)=><p key={i}>{e.scope} · {e.value}{e.unit==='people'?'人':'户'} · {e.date||'时间未知'} · <a className="underline" href={e.sourceUrl} target="_blank" rel="noreferrer">{e.quote}</a></p>)}</details>}
      <div className="flex flex-wrap gap-2 items-center">
        <label>规模模式 <select aria-label="主体规模模式" value={s.scale.mode} onChange={e => {
          const mode = e.target.value as DemandSubject["scale"]["mode"];
          patch(s, { scale: { ...s.scale, mode, sizeClass: mode === "class" ? "medium" : null, value: null, basis: mode === "default" ? "default" : "estimated" } });
        }}><option value="default">未填写（相对中档）</option><option value="class">相对档位</option>{s.kind !== "shoppers" && <option value="exact">数值规模</option>}</select></label>
        {s.scale.mode === "class" && <select aria-label="主体规模档" value={s.scale.sizeClass ?? "medium"} onChange={e => patch(s, { scale: { ...s.scale, sizeClass: e.target.value as "small" | "medium" | "large" } })}>
          <option value="small">小（1）</option><option value="medium">中（3）</option><option value="large">大（6）</option>
        </select>}
        {s.scale.mode === "exact" && <input aria-label="主体规模数值" type="number" min="0" value={s.scale.value ?? ""} onChange={e => patch(s, { scale: { ...s.scale, value: e.target.value === "" ? null : Math.max(0, Number(e.target.value)) } })} className="w-24 border-2 border-border bg-card" />}
        {s.scale.mode === 'exact' && <span>{s.scale.unit === "households" ? "户" : "人"}</span>}
        <label>资料依据 <select aria-label="主体资料依据" value={s.scale.basis} onChange={e => patch(s, { scale: { ...s.scale, basis: e.target.value as DemandSubject["scale"]["basis"] } })}>
          <option value="default">未提供</option><option value="estimated">估计</option><option value="verified">已核实</option>
        </select></label>
      </div>
      <details><summary>成员 POI 与路线（{s.destinationIds.length}）</summary>{s.destinationIds.map(id=>{const d=model.destinations.find(d=>d.id===id);return d&&<div key={id} className="border-t border-border py-2 space-y-1"><strong>{d.name}</strong><p>{d.address}</p><p>{d.routeStatus==='ready'?`真实骑行 ${d.routeDistanceKm}km · ${d.routeDurationMin}分钟`:d.routeStatus==='failed'?`估算 ${d.routeDistanceKm}km（骑行失败）`:'路线待计算'}</p>{onPatchDestination&&<><label><input type="checkbox" checked={d.enabled} onChange={e=>onPatchDestination(id,{enabled:e.target.checked})}/>启用目的地</label><input aria-label="目的地名称" value={d.name} onChange={e=>onPatchDestination(id,{name:e.target.value})} className="border-2 border-border bg-card"/><label>经度<input type="number" value={d.lng} step="0.000001" onChange={e=>onPatchDestination(id,{lng:Number(e.target.value)})} className="w-32 border bg-card"/></label><label>纬度<input type="number" value={d.lat} step="0.000001" onChange={e=>onPatchDestination(id,{lat:Number(e.target.value)})} className="w-32 border bg-card"/></label></>}{onRemoveDestination&&<button type="button" aria-label="删除目的地" onClick={()=>onRemoveDestination(id)}>删除目的地</button>}</div>;})}</details>
    </details>)}
  </fieldset>;
}
