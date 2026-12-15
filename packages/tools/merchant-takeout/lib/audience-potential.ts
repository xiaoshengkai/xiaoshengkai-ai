import type { DeliveryDemandModel, StoreLocation, DemandDestinationKind } from './types';
import { activeDemandSubjects, effectiveDistanceKm, destinationDistanceWeight } from './delivery-demand';
import { resolveStudentCampus, pickCampusDeliveryDestination } from './school-affiliation';

import { audiencePotentialSchema,DEFAULT_AUDIENCE_POTENTIAL } from './audience-assumptions';
export { DEFAULT_AUDIENCE_POTENTIAL } from './audience-assumptions';
export type { AudiencePotentialAssumptions } from './audience-assumptions';

export function audiencePotential(location:StoreLocation,model:DeliveryDemandModel,input=DEFAULT_AUDIENCE_POTENTIAL){
  const assumptions=audiencePotentialSchema.parse(input);
  const warnings:string[]=[];
  const students = resolveStudentCampus(model);
  for (const x of students.excluded) {
    const s = model.subjects.find(s => s.id === x.subjectId);
    if (s) warnings.push(`${s.name}：${x.reason}`);
  }
  for (const x of students.unresolved) {
    const s = model.subjects.find(s => s.id === x.subjectId);
    if (s) warnings.push(`${s.name}：${x.reason}，未计入学生需求`);
  }
  const rows: {
    id: string; name: string; kind: DemandDestinationKind; people: number; units: number;
    destination: DeliveryDemandModel['destinations'][number];
    known: boolean; distance: number; potential: number; youngPeople: number; groupSize: number;
  }[] = [];

  // 学生：按“大学 + 校区”聚合，每校区只计一次规模，配送点取校门/主入口
  for (const unit of students.units) {
    const subjects = unit.subjectIds.map(id => model.subjects.find(s => s.id === id)!).filter(Boolean);
    const exact = subjects.filter(s => !unit.splitSubjectIds?.includes(s.id) && s.scale.mode === 'exact' && (s.scale.value ?? 0) > 0);
    if (unit.splitSubjectIds?.length) warnings.push(`${unit.university}·${unit.campus}：原主体跨校区，按成员独立识别；未将跨校区总人数复制到每个校区，请分校区核对规模`);
    // 冲突时取较小精确值；同档按稳定ID选取，不依赖列表顺序。
    const carrier = [...(exact.length ? exact : subjects)].sort((a, b) =>
      (exact.length ? a.scale.value! - b.scale.value! : 0) || a.id.localeCompare(b.id))[0];
    const known = exact.length > 0;
    const sizes = exact.map(s => s.scale.value!);
    if (new Set(sizes).size > 1) warnings.push(`${unit.university}${unit.campus ? '·' + unit.campus : ''}：同校区存在数值规模冲突，请核对`);
    if (subjects.length > 1) warnings.push(`${unit.university}${unit.campus ? '·' + unit.campus : ''}：同校同校区 ${subjects.length} 个主体只计一次规模，不累计学院/楼栋`);
    const a = assumptions.students;
    const scale = carrier.scale.mode === 'class' ? ({ small: .4, medium: 1, large: 2 }[carrier.scale.sizeClass ?? 'medium']) : 1;
    const units = known ? carrier.scale.value! : a.size * scale;
    const people = units;
    const delivery = pickCampusDeliveryDestination(model, unit, location);
    const distance = effectiveDistanceKm(location, delivery);
    const decay = destinationDistanceWeight(distance);
    const potential = people * a.youngShare * a.frequency * a.reachable * decay;
    rows.push({ destination: delivery, id: unit.key, name: `${unit.university}${unit.campus ? '·' + unit.campus : ''}`, kind: 'students', people, units, known, distance, potential, youngPeople: people * a.youngShare, groupSize: subjects.length });
  }

  // 居民/办公/商圈：维持按主体逐个计算
  for (const row of activeDemandSubjects(model.destinations, model.subjects)) {
    const kind = row.subject.kind;
    if (kind === 'students') continue;
    if (kind === 'shoppers') { warnings.push(`${row.subject.name}：缺少可比客流资料，未纳入人口模型，请手动校正商圈份额`); continue; }
    const s = row.subject; const a = assumptions[kind];
    const known = s.scale.mode === 'exact' && (s.scale.value ?? 0) > 0;
    const scale = s.scale.mode === 'class' ? ({ small: .4, medium: 1, large: 2 }[s.scale.sizeClass ?? 'medium']) : 1;
    const units = known ? s.scale.value! : a.size * scale;
    const people = kind === 'residents' ? units * assumptions.householdPeople : units;
    const distance = effectiveDistanceKm(location, row.destination);
    const decay = destinationDistanceWeight(distance);
    const potential = people * a.youngShare * a.frequency * a.reachable * decay;
    rows.push({ destination: row.destination, id: s.id, name: s.name, kind, people, units, known, distance, potential, youngPeople: people * a.youngShare, groupSize: 1 });
  }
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
