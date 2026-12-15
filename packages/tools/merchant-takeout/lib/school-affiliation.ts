/**
 * 外卖开店模拟器 — 大学/校区归属识别（纯函数）
 * ============================================================================
 * 目标：把“大学 + 校区”作为学生需求的最小单元，避免每个学院/书院/楼栋被
 * 当成独立大学各按默认 8000 人重复计算。骑手只能送到校门/校区主入口，
 * 因此学生需求的配送距离用校区代表点，不用学院楼内部坐标。
 * 纯函数、无副作用、无 node 依赖；旧名别名字典集中维护（后续可扩展）。
 */
import type { DeliveryDemandModel, DemandDestination, DemandSubject } from "./types";

type DemandModelLike = Pick<DeliveryDemandModel, "destinations" | "subjects">;

/** 学校曾用名/旧名 → 现用名（仅影响识别，不写回真实名称） */
export const UNIVERSITY_ALIASES: Record<string, string> = {
  "绍兴文理学院": "绍兴大学",
};

/** 非学历/非主体机构：不计入学生需求 */
export const STUDENT_EXCLUDE_KEYWORDS = [
  "老年大学", "社区大学", "社区学院", "社区教育", "成人教育", "成教", "函授",
  "自考", "继续教育", "考级", "考点", "考试中心", "实习基地", "教学点",
  "培训中心", "开放大学", "党校",
  "技术转移中心",
];

/** 无法从名称判断归属的“泛化学院”词头（需人工指定校区/大学） */
const GENERIC_COLLEGE_HINTS = [
  "马克思主义", "思想政治", "人文学院", "文学院", "理学院", "工学院", "医学院",
  "法学院", "商学院", "外语", "艺术", "音乐", "体育学院", "教育", "继续", "成人",
  "研究生", "教务", "学生处", "总务", "图书馆", "财务", "后勤", "实训", "实验",
];

const GATE_KEYWORDS = ["校门", "大门", "入口", "门岗", "南门", "北门", "东门", "西门"];

/** 名称规范化：去空白/括号，套用别名字典 */
export function normalizeSchoolText(name: string): string {
  let s = (name || "").replace(/[\s（）()··]/g, "");
  for (const [from, to] of Object.entries(UNIVERSITY_ALIASES)) s = s.split(from).join(to);
  return s;
}

const SCHOOL_SUFFIXES = ["高等专科学校", "职业技术学院", "技师学院", "职业学院", "大学", "学院"];

/** 提取大学主名（第一个学校后缀结束的位置，尾部字母/数字并入主名）；无学校后缀返回 null */
export function universityRoot(text: string): string | null {
  const s = normalizeSchoolText(text);
  let best = -1;
  let end = -1;
  for (const suf of SCHOOL_SUFFIXES) {
    const i = s.indexOf(suf);
    if (i >= 0 && (best === -1 || i < best || (i === best && i + suf.length > end))) {
      best = i;
      end = i + suf.length;
    }
  }
  if (best < 0) return null;
  if (!/^[A-Za-z0-9]+(?:区|期|号楼|栋)/.test(s.slice(end))) {
    while (end < s.length && /[A-Za-z0-9]/.test(s[end])) end++;
  }
  return s.slice(0, end);
}

/** 从名称或地址中提取“XX校区”（去掉大学主名前缀） */
export function campusToken(text: string): string | null {
  const s = normalizeSchoolText(text);
  const i = s.indexOf("校区");
  if (i < 0) return null;
  const root = universityRoot(s);
  const start = root ? root.length : 0;
  if (start >= i) return null;
  return `${s.slice(start, i)}校区`;
}

function looksGenericCollege(root: string): boolean {
  const stripped = root.replace(/(大学|学院|学校)$/, "");
  return GENERIC_COLLEGE_HINTS.some((h) => stripped.includes(h));
}

function distanceKm(a: { lng: number; lat: number }, b: { lng: number; lat: number }): number {
  const cosLat = Math.cos((a.lat * Math.PI) / 180);
  return Math.hypot((b.lng - a.lng) * 111.32 * cosLat, (b.lat - a.lat) * 110.54);
}

interface Anchor {
  university: string;
  campus: string;
  lng: number;
  lat: number;
}

/** 从全部目的地与主体名里收集“大学 + 校区”锚点（用于无校区词主体的就近归属） */
function collectAnchors(model: DemandModelLike): Anchor[] {
  const anchors = new Map<string, Anchor>();
  const add = (name: string, address: string, d: DemandDestination | undefined) => {
    const campus = campusToken(name) ?? campusToken(address);
    const university = universityRoot(name);
    if (!campus || !university || !d || !Number.isFinite(d.lng) || !Number.isFinite(d.lat)) return;
    const key = `${university}|${campus}`;
    if (!anchors.has(key)) anchors.set(key, { university, campus, lng: d.lng, lat: d.lat });
  };
  for (const d of model.destinations) add(d.name, d.address, d);
  for (const s of model.subjects) {
    const d = model.destinations.find((x) => x.id === s.representativeDestinationId);
    add(s.name, "", d);
  }
  return [...anchors.values()];
}

function subjectUniversity(s: DemandSubject, model: DemandModelLike): string | null {
  const manual = s.affiliation?.university;
  if (manual) return normalizeSchoolText(manual);
  const roots = new Set<string>();
  const own = universityRoot(s.name);
  if (own) roots.add(own);
  for (const id of s.destinationIds) {
    const d = model.destinations.find((x) => x.id === id);
    if (!d) continue;
    const r = universityRoot(d.name);
    if (r) roots.add(r);
  }
  return roots.size === 1 ? [...roots][0] : roots.size > 1 ? null : null;
}

export interface StudentAffiliation {
  university: string | null;
  campus: string | null;
  excluded: boolean;
  excludedReason?: string;
  unresolved: boolean;
  unresolvedReason?: string;
  confidence: "manual" | "explicit" | "nearest" | "single";
}

function nearestCampus(
  university: string,
  anchors: Anchor[],
  origin: { lng: number; lat: number },
): { campus: string; ambiguous: boolean } | null {
  const same = anchors.filter((a) => a.university === university);
  if (same.length === 0) return null;
  const sorted = same
    .map((a) => ({ campus: a.campus, km: distanceKm(origin, a) }))
    .sort((a, b) => a.km - b.km);
  if (sorted.length === 1) return { campus: sorted[0].campus, ambiguous: false };
  const nearest = sorted[0];
  const second = sorted[1];
  const ambiguous = nearest.km > 0 && second.km <= nearest.km * 2;
  return { campus: ambiguous ? nearest.campus : nearest.campus, ambiguous };
}

/** 计算单个学生主体的归属（人工覆盖 > 名称/地址校区 > 就近校区锚点 > 单校区） */
export function studentAffiliation(s: DemandSubject, model: DemandModelLike, anchors: Anchor[]): StudentAffiliation {
  const manual = s.affiliation;
  if (manual?.studentExcluded) return { university: null, campus: null, excluded: true, excludedReason: "人工标记不计入", unresolved: false, confidence: "manual" };
  if (manual?.university) {
    return { university: normalizeSchoolText(manual.university), campus: manual.campus ? normalizeSchoolText(manual.campus) : null, excluded: false, unresolved: false, confidence: "manual" };
  }

  const texts = [s.name, ...s.destinationIds.map((id) => model.destinations.find((x) => x.id === id)).filter((d): d is DemandDestination => !!d).flatMap((d) => [d.name, d.address])];
  for (const t of texts) {
    const n = normalizeSchoolText(t);
    if (STUDENT_EXCLUDE_KEYWORDS.some((k) => n.includes(k))) {
      return { university: null, campus: null, excluded: true, excludedReason: "非学历机构不计入", unresolved: false, confidence: "manual" };
    }
  }

  const university = subjectUniversity(s, model);
  if (!university) {
    return { university: null, campus: null, excluded: false, unresolved: true, unresolvedReason: "无法识别学校归属", confidence: "manual" };
  }

  // 显式校区：主体名 / 成员名 / 地址
  for (const t of texts) {
    const campus = campusToken(t);
    if (campus) return { university, campus, excluded: false, unresolved: false, confidence: "explicit" };
  }

  const rep = model.destinations.find((x) => x.id === s.representativeDestinationId);
  const origin = rep && Number.isFinite(rep.lng) && Number.isFinite(rep.lat) ? rep : null;
  if (origin) {
    const nearest = nearestCampus(university, anchors, origin);
    if (nearest && !nearest.ambiguous) return { university, campus: nearest.campus, excluded: false, unresolved: false, confidence: "nearest" };
  }

  // 无任何校区锚点 → 单校区大学（如绍兴职业技术学院）
  const hasAnchor = anchors.some((a) => a.university === university);
  if (!hasAnchor) {
    if (looksGenericCollege(normalizeSchoolText(s.name))) {
      return { university, campus: null, excluded: false, unresolved: true, unresolvedReason: "泛化学院无法确定独立大学", confidence: "manual" };
    }
    return { university, campus: null, excluded: false, unresolved: false, confidence: "single" };
  }

  return { university, campus: null, excluded: false, unresolved: true, unresolvedReason: "校区无法确定，请人工指定", confidence: "manual" };
}

export interface StudentCampusUnit {
  key: string;
  university: string;
  campus: string | null;
  subjectIds: string[];
  destinationIds?: string[];
  splitSubjectIds?: string[];
  confidence: StudentAffiliation["confidence"];
}

export interface StudentCampusResolution {
  units: StudentCampusUnit[];
  excluded: { subjectId: string; reason: string }[];
  unresolved: { subjectId: string; reason: string }[];
}

/** 将启用学生主体按“大学 + 校区”聚合为需求单元 */
export function resolveStudentCampus(model: DemandModelLike): StudentCampusResolution {
  const anchors = collectAnchors(model);
  const units = new Map<string, StudentCampusUnit>();
  const excluded: { subjectId: string; reason: string }[] = [];
  const unresolved: { subjectId: string; reason: string }[] = [];
  for (const s of model.subjects) {
    if (s.kind !== "students") continue;
    const rep = model.destinations.find((d) => d.id === s.representativeDestinationId);
    if (!rep || !rep.enabled) continue;
    // 归组只表示编辑关系，不能让跨校区成员静默变成同一个校区。
    const members = model.destinations.filter(d => s.destinationIds.includes(d.id) && d.enabled);
    const explicit = new Set(members.map(d => campusToken(d.name) ?? campusToken(d.address)).filter(Boolean));
    if (explicit.size > 1 && !s.affiliation?.studentExcluded) {
      for (const d of members) {
        const member = { ...s, name: d.name, destinationIds: [d.id], representativeDestinationId: d.id,
          affiliation: s.affiliation?.university ? { ...s.affiliation, campus: undefined } : undefined };
        const a = studentAffiliation(member, model, anchors);
        if (a.excluded || a.unresolved) continue;
        const key = `${a.university}|${a.campus ?? '本校'}`;
        const unit = units.get(key) ?? { key, university: a.university!, campus: a.campus, subjectIds: [], destinationIds: [], splitSubjectIds: [], confidence: a.confidence };
        if (!unit.subjectIds.includes(s.id)) unit.subjectIds.push(s.id);
        unit.destinationIds = [...new Set([...(unit.destinationIds ?? []), d.id])];
        unit.splitSubjectIds = [...new Set([...(unit.splitSubjectIds ?? []), s.id])];
        units.set(key, unit);
      }
      continue;
    }
    const a = studentAffiliation(s, model, anchors);
    if (a.excluded) { excluded.push({ subjectId: s.id, reason: a.excludedReason ?? "非学历机构不计入" }); continue; }
    if (a.unresolved) { unresolved.push({ subjectId: s.id, reason: a.unresolvedReason ?? "无法确定校区" }); continue; }
    const key = `${a.university}|${a.campus ?? "本校"}`;
    const existing = units.get(key);
    if (existing) {
      existing.subjectIds.push(s.id);
      existing.destinationIds = [...new Set([...(existing.destinationIds ?? []), ...members.map(d => d.id)])];
    } else units.set(key, { key, university: a.university!, campus: a.campus, subjectIds: [s.id], destinationIds: members.map(d => d.id), confidence: a.confidence });
  }
  return { units: [...units.values()], excluded, unresolved };
}

/** 判断某目的地是否为校区主入口/校门（学生需求配送点优先） */
export function isCampusGate(name: string): boolean {
  return GATE_KEYWORDS.some((k) => normalizeSchoolText(name).includes(k));
}

export function isCampusMainPoint(name: string, university: string, campus: string | null): boolean {
  const n = normalizeSchoolText(name);
  if (campus) {
    return n.endsWith(campus) && n.slice(0, n.length - campus.length) === university;
  }
  return n === university;
}

/** 为一个校区单元选择配送代表点：校门 > 校区主 POI > 距店最近成员 */
export function pickCampusDeliveryDestination(
  model: DemandModelLike,
  unit: StudentCampusUnit,
  origin: { lng: number; lat: number },
): DemandDestination {
  const ids = new Set(unit.destinationIds ?? unit.subjectIds.flatMap((id) => model.subjects.find((s) => s.id === id)?.destinationIds ?? []));
  const members = model.destinations.filter((d) => ids.has(d.id) && d.enabled).sort((a, b) => a.id.localeCompare(b.id));
  const confirmedPickup = unit.subjectIds.map(id => model.subjects.find(s => s.id === id)?.pickupDestinationId).filter(Boolean);
  const selected = members.find(d => confirmedPickup.includes(d.id));
  if (selected) return selected;
  const ridingDistance = (d: DemandDestination) => d.routeStatus === 'ready' ? d.routeDistanceKm : Infinity;
  const gate = members.filter((d) => isCampusGate(d.name)).sort((a, b) => ridingDistance(a) - ridingDistance(b) || a.id.localeCompare(b.id))[0];
  if (gate) return gate;
  const main = members.find((d) => isCampusMainPoint(d.name, unit.university, unit.campus));
  if (main) return main;
  const sorted = members
    .filter((d) => Number.isFinite(d.lng) && Number.isFinite(d.lat))
    .sort((a, b) => distanceKm(origin, a) - distanceKm(origin, b) || a.id.localeCompare(b.id));
  return sorted[0] ?? members[0];
}

/** 全部学生主体的归属（用于 UI 展示与手动覆盖） */
export function studentAffiliations(model: DemandModelLike): Map<string, StudentAffiliation> {
  const anchors = collectAnchors(model);
  const map = new Map<string, StudentAffiliation>();
  for (const s of model.subjects) if (s.kind === "students") map.set(s.id, studentAffiliation(s, model, anchors));
  return map;
}

/** 同校同校区尚未归并的主体组建议（供 UI 一键合并） */
export function suggestStudentCampusGroups(model: DemandModelLike): string[][] {
  return resolveStudentCampus(model).units
    .filter((u) => u.subjectIds.length > 1)
    .map((u) => u.subjectIds);
}
