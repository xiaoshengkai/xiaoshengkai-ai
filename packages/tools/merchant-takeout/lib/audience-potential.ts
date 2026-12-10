import type { DeliveryDemandModel, StoreLocation, DemandDestinationKind } from './types';
import { activeDemandSubjects, effectiveDistanceKm, destinationDistanceWeight } from './delivery-demand';

import { audiencePotentialSchema,DEFAULT_AUDIENCE_POTENTIAL } from './audience-assumptions';
export { DEFAULT_AUDIENCE_POTENTIAL } from './audience-assumptions';
export type { AudiencePotentialAssumptions } from './audience-assumptions';

/** 只合并名称明确属于同一校区的附属POI；无校区标识不跨院校猜测归属。 */
export function campusKey(name:string):string|null {
  const compact=name.replace(/[\s（）()·]/g,'');
  const match=compact.match(/^(.*?(?:大学|学院|高等专科学校)[A-Za-z]*)([\u4e00-\u9fffA-Za-z]{1,12}校区)/);
  return match?`${match[1]}:${match[2]}`:null;
}

export function audiencePotential(location:StoreLocation,model:DeliveryDemandModel,input=DEFAULT_AUDIENCE_POTENTIAL){
  const assumptions=audiencePotentialSchema.parse(input);
  const warnings:string[]=[];
  const groups=new Map<string,ReturnType<typeof activeDemandSubjects>>();
  for(const row of activeDemandSubjects(model.destinations,model.subjects)){
    const key=row.subject.kind==='students'?campusKey(row.subject.name):null;
    const id=key?`campus:${key}`:row.subject.id;
    groups.set(id,[...(groups.get(id)??[]),row]);
  }
  const rows=[...groups.values()].flatMap(group=>{
    const kind=group[0].subject.kind;
    if(kind==='shoppers'){warnings.push(`${group[0].subject.name}：缺少可比客流资料，未纳入人口模型，请手动校正商圈份额`);return [];}
    const exact=group.filter(r=>r.subject.scale.mode==='exact'&&(r.subject.scale.value??0)>0);
    if(group.length>1)warnings.push(`${group.map(r=>r.subject.name).join(' / ')}：同校区只计一次规模，不累计楼栋人数`);
    const row=[...(exact.length?exact:group)].sort((a,b)=>effectiveDistanceKm(location,a.destination)-effectiveDistanceKm(location,b.destination))[0];
    const s=row.subject; const a=assumptions[kind];
    const known=exact.length>0;
    const sizes=exact.map(r=>r.subject.scale.value!);
    if(new Set(sizes).size>1)warnings.push(`${s.name}：同校区存在数值规模冲突，暂用最近代表点数据，请归组核对`);
    const scale=s.scale.mode==='class'?({small:.4,medium:1,large:2}[s.scale.sizeClass??'medium']):1;
    const units=known?s.scale.value!:a.size*scale;
    const people=kind==='residents'?units*assumptions.householdPeople:units;
    const distance=effectiveDistanceKm(location,row.destination);
    const decay=destinationDistanceWeight(distance);
    const potential=people*a.youngShare*a.frequency*a.reachable*decay;
    return [{id:s.id,name:s.name,kind,people,units,known,distance,potential,youngPeople:people*a.youngShare,groupSize:group.length}];
  });
  const scores={students:0,residents:0,workers:0,shoppers:0,other:0};
  for(const row of rows)scores[row.kind]+=row.potential;
  const total=Object.values(scores).reduce((a,b)=>a+b,0);
  const ranges=Object.fromEntries((['students','residents','workers'] as const).map(kind=>{
    const own=rows.filter(r=>r.kind===kind).reduce((n,r)=>n+r.potential,0);
    // 规模未知0.5–2倍，其余行为参数0.75–1.25倍；独立敏感性边界不是统计置信区间。
    const bounds=(same:boolean,low:boolean)=>rows.filter(r=>(r.kind===kind)===same).reduce((n,r)=>n+r.potential*(r.known?1:low?.5:2)*(low?.75:1.25),0);
    const lo=bounds(true,true),hi=bounds(true,false),otherLo=bounds(false,true),otherHi=bounds(false,false);
    return [kind,{low:lo+otherHi?Math.round(100*lo/(lo+otherHi)):0,high:hi+otherLo?Math.round(100*hi/(hi+otherLo)):0,base:total?100*own/total:0}];
  })) as Record<'students'|'residents'|'workers',{low:number;high:number;base:number}>;
  return {scores,rows:rows.sort((a,b)=>b.potential-a.potential),ranges,warnings:[...new Set(warnings)],assumptions};
}
