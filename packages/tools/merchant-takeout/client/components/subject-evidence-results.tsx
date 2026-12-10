"use client";
import type { SubjectEvidence } from "../../lib/subject-evidence";
import type { DemandSubject } from "../../lib/types";
const labels: Record<SubjectEvidence['metric'],string> = { 'planned-households':'规划户数','occupied-households':'入住户数',residents:'常住人口',students:'在校生',workers:'员工','young-people':'年轻人口（按来源年龄口径）' };
export default function SubjectEvidenceResults({subject,candidates,onAdopt}:{subject:DemandSubject;candidates:SubjectEvidence[];onAdopt:(e:SubjectEvidence,asScale:boolean)=>void}) {
  return <div className="space-y-2 text-xs">
    {!candidates.length && <p className="text-muted-foreground">未找到可用规模资料，保持未知，不自动填值。</p>}
    {candidates.length>1 && <p className="text-orange">有多个来源或统计口径，请核对范围、年份与冲突，勿将规划户数当入住户数。</p>}
    {candidates.map((e,i)=><div key={i} className="border-2 border-border p-2 space-y-1">
      <strong>{labels[e.metric]}：{e.value} {e.unit==='households'?'户':'人'}</strong>
      <p>范围：{e.scope} · 时间：{e.date||'未提供'}</p><blockquote>{e.quote}</blockquote>
      <a href={e.sourceUrl} target="_blank" rel="noreferrer" className="underline">查看来源并核对</a>
      <button type="button" className="brutal-btn px-2 py-1 ml-2" onClick={()=>onAdopt(e,false)}>已核对，保存为资料</button>
      {e.metric!=='young-people' && e.unit===subject.scale.unit && ((subject.kind==='residents'&&e.metric==='occupied-households')||(subject.kind==='students'&&e.metric==='students')||(subject.kind==='workers'&&e.metric==='workers')) && <button type="button" className="brutal-btn px-2 py-1 ml-2" onClick={()=>onAdopt(e,true)}>已核对，采用为主体规模</button>}
      {e.metric==='planned-households' && <p>规划容量仅保留为资料，不自动当实际入住规模。</p>}
    </div>)}
  </div>;
}
