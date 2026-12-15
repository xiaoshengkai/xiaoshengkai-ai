import test from "node:test";
import assert from "node:assert/strict";
import { createDemandSubjects, allocateAudienceDestinations, groupDemandSubjects, buildDemandSupport } from "../merchant-takeout/lib/delivery-demand";
import { audiencePotential, DEFAULT_AUDIENCE_POTENTIAL } from "../merchant-takeout/lib/audience-potential";
import {
  normalizeSchoolText,
  universityRoot,
  campusToken,
  resolveStudentCampus,
  studentAffiliations,
  isCampusMainPoint,
  isCampusGate,
  pickCampusDeliveryDestination,
} from "../merchant-takeout/lib/school-affiliation";
import { createLocationDraft } from "../merchant-takeout/client/components/location-editor";
import type { DemandDestination, DemandDestinationKind } from "../merchant-takeout/lib/types";

function poi(id: string, name: string, kind: DemandDestinationKind, lng = 120.01, lat = 30): DemandDestination {
  return { id, amapId: null, name, kind, address: "", lng, lat, enabled: true, sizeMode: "default", exactSize: null, sizeClass: null, childPois: null,
    routeStatus: "ready", routeDistanceKm: 1, routeDurationMin: 10, routeFetchedAt: 1, routeErrorKind: null, routeError: null, routePath: [{ lng: 120, lat: 30 }, { lng, lat }], routeDistanceSource: "riding" };
}

test("学校主名/校区/别名/排除识别", () => {
  assert.equal(universityRoot('绍兴职业技术学院I区'), '绍兴职业技术学院');
  assert.equal(normalizeSchoolText("绍兴文理学院南山校区"), "绍兴大学南山校区");
  assert.equal(universityRoot("绍兴大学南山校区建功书院"), "绍兴大学");
  assert.equal(universityRoot("绍兴文理学院商学院"), "绍兴大学");
  assert.equal(universityRoot("绍兴职业技术学院范蠡商学院"), "绍兴职业技术学院");
  assert.equal(universityRoot("浙江越秀外国语学院东方语言学院"), "浙江越秀外国语学院");
  assert.equal(campusToken("绍兴大学(南山校区)医学院"), "南山校区");
  assert.equal(campusToken("绍兴大学河西校区医学院"), "河西校区");
  assert.equal(isCampusMainPoint("绍兴大学(南山校区)", "绍兴大学", "南山校区"), true);
  assert.equal(isCampusMainPoint("绍兴大学南山校区建功书院", "绍兴大学", "南山校区"), false);
  assert.equal(isCampusGate("绍兴大学南门"), true);
});

test('跨校区归组按成员拆成独立需求单元，技术转移中心排除', () => {
  const destinations = ['南山', '河西', '河东'].map((c, i) => poi(String(i), `绍兴大学${c}校区`, 'students'));
  destinations.push(poi('tech', '浙江大学绍兴技术转移中心', 'students'));
  const model = { destinations, subjects: createDemandSubjects(destinations) };
  const merged = { ...model, subjects: [{ ...model.subjects[0], destinationIds: ['0', '1', '2'] }, model.subjects[3]] };
  const resolution = resolveStudentCampus(merged);
  assert.equal(resolution.units.length, 3);
  assert.equal(resolution.excluded.length, 1);
  const location = createLocationDraft({ name: '店', address: '', lng: 120, lat: 30 }, true, 'loc');
  const demand = { ...merged, modelVersion: 2 as const, locationId: 'loc', radiusKm: 3 } as Parameters<typeof audiencePotential>[1];
  const rows = audiencePotential(location, demand).rows;
  assert.equal(rows.length, 3);
  assert.equal(new Set(rows.map(r => r.destination.id)).size, 3);
});

test("同校区多学院归为一个单元，不同校区独立，非学历与泛化学院不计入", () => {
  const destinations = [
    poi("1", "绍兴大学南山校区建功书院", "students"),
    poi("2", "绍兴大学南山校区阳明书院", "students"),
    poi("3", "绍兴大学河西校区医学院", "students"),
    poi("4", "绍兴职业技术学院", "students"),
    poi("5", "绍兴市老年大学", "students"),
    poi("6", "马克思主义学院", "students"),
  ];
  const subjects = createDemandSubjects(destinations);
  const r = resolveStudentCampus({ destinations, subjects });
  assert.deepEqual(r.units.map((u) => u.key).sort(), ["绍兴大学|南山校区", "绍兴大学|河西校区", "绍兴职业技术学院|本校"].sort());
  assert.equal(r.units.find((u) => u.key === "绍兴大学|南山校区")!.subjectIds.length, 2);
  assert.equal(r.excluded.length, 1);
  assert.ok(r.excluded[0].reason.includes("非学历"));
  assert.equal(r.unresolved.length, 1);
  assert.ok(r.unresolved[0].reason.includes("学院"));
});

test("人工归属覆盖自动识别", () => {
  const destinations = [poi("1", "阳光宿舍", "students")];
  const subjects = createDemandSubjects(destinations);
  const before = studentAffiliations({ destinations, subjects }).get(subjects[0].id)!;
  assert.equal(before.unresolved, true);
  subjects[0].affiliation = { university: "绍兴大学", campus: "南山校区", confirmed: true };
  const after = studentAffiliations({ destinations, subjects }).get(subjects[0].id)!;
  assert.equal(after.university, "绍兴大学");
  assert.equal(after.campus, "南山校区");
  assert.equal(after.unresolved, false);
  const r = resolveStudentCampus({ destinations, subjects });
  assert.equal(r.units.length, 1);
  assert.equal(r.units[0].key, "绍兴大学|南山校区");
});

test('人工核对入口优先自动校门候选，禁用后不再使用', () => {
  const destinations = [poi('main', '测试大学南山校区', 'students'), poi('gate', '测试大学南山校区南门', 'students'), poi('pickup', '测试大学南山校区外卖柜', 'students')];
  const subject = { ...createDemandSubjects(destinations)[0], destinationIds: destinations.map(d => d.id), pickupDestinationId: 'pickup' };
  const model = { destinations, subjects: [subject] };
  const unit = resolveStudentCampus(model).units[0];
  assert.equal(pickCampusDeliveryDestination(model, unit, { lng:120, lat:30 }).id, 'pickup');
  destinations[2].enabled = false;
  assert.equal(pickCampusDeliveryDestination(model, unit, { lng:120, lat:30 }).id, 'gate');
});

test("需求按校区聚合：同校区加学院不增人口，跨校区/排除不重复计", () => {
  const location = createLocationDraft({ name: "店", address: "", lng: 120, lat: 30 }, true, "loc");
  const base = [poi("1", "绍兴大学南山校区", "students"), poi("2", "小区A", "residents")];
  const model = { modelVersion: 2 as const, locationId: "loc", radiusKm: 3, destinations: base, subjects: createDemandSubjects(base), basketPreferences: null, preferencesConfirmed: false, analyzedAt: null, distanceMix: { within1Km: 100, within2Km: 0, within2_5Km: 0, from2_5To4Km: 0, beyond4Km: 0, confirmed: false } };
  const before = audiencePotential(location, model).scores.students;
  model.destinations.push(poi("3", "绍兴大学南山校区医学院", "students"));
  model.subjects.push(...createDemandSubjects([model.destinations[2]]));
  assert.equal(audiencePotential(location, model).scores.students, before);
  model.destinations.push(poi("4", "绍兴大学河西校区", "students"));
  model.subjects.push(...createDemandSubjects([model.destinations[3]]));
  assert.ok(audiencePotential(location, model).scores.students > before);
  model.destinations.push(poi("5", "绍兴市社区大学", "students"));
  model.subjects.push(...createDemandSubjects([model.destinations[4]]));
  assert.equal(audiencePotential(location, model).scores.students, audiencePotential(location, { ...model, destinations: model.destinations.slice(0, 4), subjects: model.subjects.slice(0, 4) }).scores.students);
});

test("学生订单只分配到校区代表点，同校区学院不重复分流量", () => {
  const destinations = [
    poi("1", "绍兴大学南山校区", "students", 120.01, 30),
    poi("2", "绍兴大学南山校区医学院", "students", 120.02, 30),
    poi("3", "小区A", "residents", 120.03, 30),
  ];
  const subjects = createDemandSubjects(destinations);
  const allocs = allocateAudienceDestinations({ students: 58, residents: 30, workers: 0, shoppers: 0, other: 12, confirmed: true }, destinations, { lng: 120, lat: 30 }, subjects);
  const student = allocs.filter((a) => a.destination.kind === "students");
  assert.equal(student.length, 1, "同校区多个学院只保留一个学生配送点");
  assert.equal(student[0].destination.name, "绍兴大学南山校区", "优先校区主 POI 作为代表点");
  assert.equal(allocs.filter((a) => a.destination.kind === "residents").length, 1);
});

test("校区配送点非主体代表点时需求支撑仍能匹配主体", () => {
  const destinations = [
    poi("1", "绍兴大学南山校区建功书院", "students", 120.01, 30),
    poi("2", "绍兴大学南山校区", "students", 120.02, 30),
  ];
  const model = { modelVersion: 2 as const, locationId: "loc", radiusKm: 3, destinations, subjects: createDemandSubjects(destinations), basketPreferences: null, preferencesConfirmed: false, analyzedAt: null, distanceMix: { within1Km: 100, within2Km: 0, within2_5Km: 0, from2_5To4Km: 0, beyond4Km: 0, confirmed: false } };
  const merged = groupDemandSubjects(model, model.subjects.map(s => s.id));
  assert.equal(merged.subjects[0].representativeDestinationId, "1");
  const support = buildDemandSupport({ students: 100, residents: 0, workers: 0, shoppers: 0, other: 0, confirmed: true }, merged.destinations, merged.subjects, { lng: 120, lat: 30 }, 1000);
  assert.equal(support.subjects.length, 1);
  assert.equal(support.subjects[0].subject.id, merged.subjects[0].id);
});
