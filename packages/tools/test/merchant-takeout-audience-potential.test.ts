import test from 'node:test';
import assert from 'node:assert/strict';
import { audiencePotential,DEFAULT_AUDIENCE_POTENTIAL } from '../merchant-takeout/lib/audience-potential';
import { campusToken, resolveStudentCampus } from '../merchant-takeout/lib/school-affiliation';
import { createLocationDraft } from '../merchant-takeout/client/components/location-editor';
import { createDemandSubjects } from '../merchant-takeout/lib/delivery-demand';
import type { DeliveryDemandModel, DemandDestination } from '../merchant-takeout/lib/types';
function fixture(){
  const location=createLocationDraft({name:'店',address:'',lng:120,lat:30},true,'loc');
  const destinations:DemandDestination[]=[['大学A(绍兴校区)','students'],['小区A','residents']].map(([name,kind],i)=>({id:String(i),amapId:null,name,kind:kind as 'students'|'residents',address:'',lng:120.01,lat:30,enabled:true,sizeMode:'default',sizeClass:null,exactSize:null,childPois:null,routeStatus:'pending',routeDistanceKm:null,routeDurationMin:null,routeFetchedAt:null,routeErrorKind:null,routeError:null,routePath:null,routeDistanceSource:null}));
  const model:DeliveryDemandModel={modelVersion:2,locationId:'loc',radiusKm:3,destinations,subjects:createDemandSubjects(destinations),basketPreferences:null,preferencesConfirmed:false,analyzedAt:null,distanceMix:{within1Km:100,within2Km:0,within2_5Km:0,from2_5To4Km:0,beyond4Km:0,confirmed:false}};
  return {location,model};
}
test('默认月频次为大学生2.5、居民1.2、办公1.5',()=>{
  assert.equal(DEFAULT_AUDIENCE_POTENTIAL.students.frequency,2.5);
  assert.equal(DEFAULT_AUDIENCE_POTENTIAL.residents.frequency,1.2);
  assert.equal(DEFAULT_AUDIENCE_POTENTIAL.workers.frequency,1.5);
});
test('大学与小区不同人口口径，真实规模覆盖假设，年龄和配送可达性影响潜力',()=>{
  const {location,model}=fixture();
  const first=audiencePotential(location,model);
  assert.ok(first.scores.students>first.scores.residents);
  model.subjects[0].scale={mode:'exact',value:12000,sizeClass:null,unit:'people',basis:'verified'};
  const known=audiencePotential(location,model);
  assert.equal(known.rows.find(r=>r.kind==='students')!.people,12000);
  assert.ok(known.scores.students>first.scores.students);
  const closed=audiencePotential(location,model,{...DEFAULT_AUDIENCE_POTENTIAL,students:{...DEFAULT_AUDIENCE_POTENTIAL.students,reachable:0}});
  assert.equal(closed.scores.students,0);
  assert.equal(model.subjects[1].scale.value,null,'假设不写回真实规模');
});
test('同校区增加学院楼栋不增加人口，不同校区保持独立',()=>{
  const {location,model}=fixture();
  const before=audiencePotential(location,model).scores.students;
  const extra={...model.destinations[0],id:'extra',name:'大学A(绍兴校区)产业学院3号楼'};
  model.destinations.push(extra);model.subjects.push(...createDemandSubjects([extra]));
  assert.equal(campusToken(extra.name),campusToken('大学A(绍兴校区)'));
  assert.equal(audiencePotential(location,model).scores.students,before);
  assert.equal(resolveStudentCampus(model).units.length,1);
  extra.name='大学A(杭州校区)';model.subjects.at(-1)!.name=extra.name;
  assert.ok(audiencePotential(location,model).scores.students>before);
  assert.equal(resolveStudentCampus(model).units.length,2);
});
