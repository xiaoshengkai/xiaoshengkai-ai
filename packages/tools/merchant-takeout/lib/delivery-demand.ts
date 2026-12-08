/**
 * 外卖开店模拟器 — 配送客群与目的地分配纯函数
 * ============================================================================
 * 输入：已确认客群占比 + 需求目的地（POI / 手动补充）+ 规模（精确/大中小/默认）
 * 输出：目的地去重筛选、组内权重分配（规模 × 距离衰减）、自动五档距离分布。
 * 纯函数、无副作用、不调 AI；分析结果先预览，人工确认后才写入店铺。
 */
import type {
  AudienceBucket,
  AudienceMix,
  DemandDestination,
  DemandDestinationKind,
  DeliveryDistanceMix,
} from "./types";

const r2 = (n: number) => Math.round(n * 100) / 100;

/** 类型上限（默认启用数） */
export const DEMAND_KIND_LIMITS: Record<DemandDestinationKind, number> = {
  students: 20,
  residents: 50,
  workers: 8,
  shoppers: 2,
};

/** 总上限（默认启用） */
export const DEMAND_MAX = 80;

/** 路线计算建议上限（超出提示用户分批） */
export const ROUTE_MAX_RECOMMENDED = 100;

// ── POI 分类过滤（排除中小学/幼儿园/培训机构等） ──

/** 明确排除的关键词（这些不是外卖需求来源） */
const EXCLUDE_KEYWORDS = [
  "幼儿园", "小学", "初中", "中学", "高中", "中职", "中专",
  "培训", "辅导", "补习", "驾校", "培训机构",
  "医院", "诊所", "卫生院", "康复",
];

/** 大学生目的地关键词（大学/学院/大学城/学生公寓） */
const STUDENT_KEYWORDS = [
  "大学", "学院", "高等专科", "职业技术", "大学城",
  "学生公寓", "高校宿舍", "大学宿舍", "研究生院",
];

/** 检查名称是否命中排除关键词 */
function isExcludedPoi(name: string): boolean {
  const n = name || "";
  return EXCLUDE_KEYWORDS.some((k) => n.includes(k));
}

/**
 * POI 分类：判断是否应纳入配送需求分析。
 * 返回 null 表示排除（中小学/幼儿园/培训/医院等）。
 * 核心需求：大学+住宅；辅助需求：写字楼+商场。
 */
export function classifyDemandPoi(name: string, amapType: string): DemandDestinationKind | null {
  const n = (name || "").trim();
  if (!n) return null;
  if (isExcludedPoi(n)) return null;

  // 学生：必须明确命中大学/学院关键词（"学生公寓"归学生，"公寓"归居民）
  const isStudent = STUDENT_KEYWORDS.some((k) => n.includes(k));

  // 高德类型辅助判断：141200=学校（含大学和中小学，需名称过滤）
  const isSchoolType = (amapType || "").startsWith("1412");

  if (isStudent) return "students";
  // 学校类型但不是大学 → 排除（中小学）
  if (isSchoolType && !isStudent) return null;

  // 居民：高德 120000（住宅大类）/ 1203 开头（住宅小区），1202 是写字楼要在之前排除
  const t = amapType || "";
  const isResidentialType = t.startsWith("1200") && !t.startsWith("1202");
  if (isResidentialType) return "residents";
  if (n.includes("公寓") && !n.includes("学生公寓")) return "residents";
  if (n.includes("小区") || n.includes("社区")) return "residents";

  // 办公：高德 120200（写字楼）
  const isOfficeType = (amapType || "").startsWith("1202");
  if (isOfficeType) return "workers";
  if (n.includes("写字楼") || n.includes("产业园") || n.includes("科创")) return "workers";

  // 商圈：高德 060100（商场）
  const isMallType = (amapType || "").startsWith("0601");
  if (isMallType) return "shoppers";
  if (n.includes("商场") || n.includes("购物中心") || n.includes("商业街")) return "shoppers";

  // 无法分类 → 排除
  return null;
}

/** 大/中/小规模权重 */
export const SIZE_CLASS_WEIGHTS: Record<"small" | "medium" | "large", number> = {
  small: 1,
  medium: 3,
  large: 6,
};

/** 默认（未填规模）权重 */
export const DEFAULT_SIZE_WEIGHT = 3;

/**
 * 名称规范化（两级）：
 * 1. 去掉括号后缀（东门/西门/一期/二期/1号楼/3栋...）
 * 2. 去掉直接结尾的楼栋/门/期/区后缀（无括号形式）
 */
const PAREN_SUFFIX_RE = /[（(]\s*(?:东门|西门|南门|北门|一期|二期|三期|四期|\d+期|\d+号楼|\d+栋|\d+单元|[东南西北]门|[A-Z]区|[ABCD]区)\s*[）)].*$/;
const TRAILING_SUFFIX_RE = /[\s\-–_]*(?:东门|西门|南门|北门|一期|二期|三期|四期|五期|\d+期|\d+号楼|\d+栋|\d+幢|\d+单元|[东南西北]门|[A-Z]区|[ABCD]区)$/;

/** 规范化名称（去两级后缀 → trim） */
function normalizeName(name: string): string {
  const raw = (name || "").trim();
  if (!raw) return raw;
  let s = raw.replace(PAREN_SUFFIX_RE, "").trim();
  if (!s) s = raw.replace(/[（(].*[）)]$/, "").trim();
  s = s.replace(TRAILING_SUFFIX_RE, "").trim();
  return s || raw;
}

/** 提取主体前缀（取名称前 4~10 字，用于园区级聚合） */
function nameStem(name: string): string {
  const n = normalizeName(name);
  if (n.length <= 6) return n;
  return n.slice(0, Math.min(10, Math.max(6, Math.ceil(n.length * 0.7))));
}

/** 两点平面距离（米） */
export function poiDistanceM(center: { lng: number; lat: number }, p: { lng: number; lat: number }): number {
  const cosLat = Math.cos((center.lat * Math.PI) / 180);
  return Math.hypot((p.lng - center.lng) * 111320 * cosLat, (p.lat - center.lat) * 110540);
}

/**
 * 目的地去重（两级聚合）：
 * 1. amapId 相同 → 同一 POI。
 * 2. 规范化名称相同 + 300 米内 → 同一目的地（园区/校区级聚合，合并楼栋）。
 * 3. 主体前缀相同 + 300 米内 → 同一园区（如"杭电绍兴产业学院1号楼/3号楼"→同一个）。
 * 4. 保留优先级：有规模输入 > 距离更近 > 原始顺序。
 */
export function dedupeDemandDestinations(center: { lng: number; lat: number }, destinations: DemandDestination[]): DemandDestination[] {
  const seen = new Map<string, { dest: DemandDestination; index: number }>();

  for (const d of destinations) {
    if (!d.name.trim() || !Number.isFinite(d.lng) || !Number.isFinite(d.lat)) continue;

    const normalized = normalizeName(d.name);
    const stem = nameStem(d.name);

    // 优先用精确 key，其次用 stem 聚合
    let key = d.amapId ? `id:${d.amapId}` : `n:${normalized}@${(d.lng).toFixed(3)},${(d.lat).toFixed(3)}`;
    let existing = seen.get(key);

    // 尝试 stem 聚合：找已有项中 stem 相同且 300 米内的
    if (!existing) {
      for (const [k, v] of seen) {
        if (nameStem(v.dest.name) === stem && poiDistanceM(v.dest, d) <= 300) {
          key = k;
          existing = v;
          break;
        }
      }
    }

    if (existing) {
      const hasSize = (x: DemandDestination) => x.sizeMode !== "default";
      let shouldReplace = false;
      if (hasSize(d) && !hasSize(existing.dest)) shouldReplace = true;
      else if (hasSize(d) === hasSize(existing.dest) && poiDistanceM(center, d) < poiDistanceM(center, existing.dest)) shouldReplace = true;
      if (shouldReplace) seen.set(key, { dest: d, index: existing.index });
      continue;
    }

    seen.set(key, { dest: d, index: seen.size });
  }

  return [...seen.values()].sort((a, b) => a.index - b.index).map((v) => v.dest);
}

/**
 * 按类型上限筛选目的地（同类内：有规模 > 距离近 > 顺序）。
 * 返回总数不超过 DEMAND_MAX。
 */
export function selectDemandDestinations(
  center: { lng: number; lat: number },
  destinations: DemandDestination[],
): DemandDestination[] {
  const deduped = dedupeDemandDestinations(center, destinations);
  const byKind = new Map<DemandDestinationKind, DemandDestination[]>();

  for (const d of deduped) {
    const list = byKind.get(d.kind);
    if (list) list.push(d);
    else byKind.set(d.kind, [d]);
  }

  // 同类内排序：有规模 > 距离近
  const hasSize = (d: DemandDestination) => d.sizeMode !== "default";
  for (const list of byKind.values()) {
    list.sort((a, b) => {
      if (hasSize(a) !== hasSize(b)) return hasSize(a) ? -1 : 1;
      return poiDistanceM(center, a) - poiDistanceM(center, b);
    });
  }

  // 选取：按上限截取
  const selected: DemandDestination[] = [];
  for (const [kind, list] of byKind) {
    selected.push(...list.slice(0, DEMAND_KIND_LIMITS[kind]));
  }

  // 总上限截取（保序）
  return selected.slice(0, DEMAND_MAX);
}

/** 目的地规模权重：精确值 > 大中小 > 默认中等 */
export function destinationSizeWeight(d: DemandDestination): number {
  if (d.sizeMode === "exact" && Number.isFinite(d.exactSize) && (d.exactSize ?? 0) > 0) {
    return d.exactSize!;
  }
  if (d.sizeMode === "class" && d.sizeClass) {
    return SIZE_CLASS_WEIGHTS[d.sizeClass];
  }
  return DEFAULT_SIZE_WEIGHT;
}

/** 距离衰减权重：1 / (1 + 骑行公里数) */
export function destinationDistanceWeight(routeDistanceKm: number): number {
  const d = Number.isFinite(routeDistanceKm) && routeDistanceKm > 0 ? routeDistanceKm : 0;
  return 1 / (1 + d);
}

export interface DestinationAllocation {
  destination: DemandDestination;
  /** 同类组内占比 0~1 */
  withinGroupShare: number;
  /** 占总订单比例 0~1 */
  totalOrderShare: number;
}

/**
 * 目的地有效距离（用于权重和利润计算）：
 * - 路线成功：实际骑行距离
 * - 路线失败（坐标有效）：直线距离 × 1.25 绕行系数
 * - 坐标无效：回退 2.5km 基础档
 */
export function effectiveDistanceKm(
  center: { lng: number; lat: number },
  dest: { lng: number; lat: number; routeDistanceKm?: number; routeStatus?: string },
): number {
  const route = dest.routeDistanceKm;
  if (dest.routeStatus === "ready" && Number.isFinite(route) && (route ?? 0) > 0) {
    return route!;
  }
  const straight = poiDistanceM(center, dest) / 1000;
  if (straight > 0.05) {
    return r2(straight * 1.25); // 直线 × 绕行系数
  }
  return 2.5; // 坐标无效 → 基础档
}

/**
 * 客群 → 目的地分配：
 * 1. 每类客群按目的地权重（规模 × 距离衰减）归一化到 100%。
 * 2. 总订单占比 = 客群占比 × 组内占比。
 * 3. "other" 客群不分配具体目的地（由调用方回退距离分布）。
 * 4. 路线失败用直线×1.25，不再按 0km 加权。
 */
export function allocateAudienceDestinations(
  audience: AudienceMix,
  destinations: DemandDestination[],
  center?: { lng: number; lat: number },
): DestinationAllocation[] {
  const enabled = destinations.filter((d) => d.enabled);
  const kinds: DemandDestinationKind[] = ["students", "residents", "workers", "shoppers"];
  const result: DestinationAllocation[] = [];
  const origin = center ?? { lng: 0, lat: 0 };

  for (const kind of kinds) {
    const group = enabled.filter((d) => d.kind === kind);
    if (group.length === 0) continue;

    // 计算权重（路线失败→直线×1.25，不再按 0km）
    const weights = group.map((d) => {
      const size = destinationSizeWeight(d);
      const km = effectiveDistanceKm(origin, d);
      return size * destinationDistanceWeight(km);
    });
    const total = weights.reduce((s, w) => s + w, 0);
    if (total <= 0) continue;

    const audienceShare = Math.max(0, audience[kind] ?? 0) / 100;
    for (let i = 0; i < group.length; i++) {
      const withinGroupShare = weights[i] / total;
      result.push({
        destination: group[i],
        withinGroupShare: r2(withinGroupShare),
        totalOrderShare: r2(audienceShare * withinGroupShare),
      });
    }
  }

  return result;
}

/**
 * 自动推导五档距离分布：
 * - 四类已定位客群按目的地订单权重累计。
 * - "other"：有已确认分布按原比例；否则全部进 2~2.5km 基础档。
 * - 路线失败目的地：有确认分布按分布分摊；否则基础档。
 * - 合计严格 100%；confirmed=false 待用户确认。
 */
export function deriveDistanceMix(
  audience: AudienceMix,
  allocations: DestinationAllocation[],
  fallbackMix: DeliveryDistanceMix | undefined,
): DeliveryDistanceMix {
  const mix = { within1Km: 0, within2Km: 0, within2_5Km: 0, from2_5To4Km: 0, beyond4Km: 0 };

  const addAt = (km: number, weight: number) => {
    if (km <= 1) mix.within1Km += weight;
    else if (km <= 2) mix.within2Km += weight;
    else if (km <= 2.5) mix.within2_5Km += weight;
    else if (km <= 4) mix.from2_5To4Km += weight;
    else mix.beyond4Km += weight;
  };

  // 已定位目的地
  for (const alloc of allocations) {
    const km = alloc.destination.routeDistanceKm;
    if (Number.isFinite(km) && (km ?? 0) > 0) {
      addAt(km!, alloc.totalOrderShare);
    } else if (fallbackMix && fallbackMix.confirmed) {
      // 路线失败 → 按已确认分布分摊
      const fb = fallbackMix;
      const fbTotal = fb.within1Km + fb.within2Km + fb.within2_5Km + fb.from2_5To4Km + fb.beyond4Km;
      if (fbTotal > 0) {
        mix.within1Km += (fb.within1Km / fbTotal) * alloc.totalOrderShare;
        mix.within2Km += (fb.within2Km / fbTotal) * alloc.totalOrderShare;
        mix.within2_5Km += (fb.within2_5Km / fbTotal) * alloc.totalOrderShare;
        mix.from2_5To4Km += (fb.from2_5To4Km / fbTotal) * alloc.totalOrderShare;
        mix.beyond4Km += (fb.beyond4Km / fbTotal) * alloc.totalOrderShare;
      } else {
        mix.within2_5Km += alloc.totalOrderShare;
      }
    } else {
      // 无路线无分布 → 基础档
      mix.within2_5Km += alloc.totalOrderShare;
    }
  }

  // "other" 客群
  const otherShare = Math.max(0, audience.other ?? 0) / 100;
  if (otherShare > 0) {
    if (fallbackMix && fallbackMix.confirmed) {
      const fb = fallbackMix;
      const fbTotal = fb.within1Km + fb.within2Km + fb.within2_5Km + fb.from2_5To4Km + fb.beyond4Km;
      if (fbTotal > 0) {
        mix.within1Km += (fb.within1Km / fbTotal) * otherShare;
        mix.within2Km += (fb.within2Km / fbTotal) * otherShare;
        mix.within2_5Km += (fb.within2_5Km / fbTotal) * otherShare;
        mix.from2_5To4Km += (fb.from2_5To4Km / fbTotal) * otherShare;
        mix.beyond4Km += (fb.beyond4Km / fbTotal) * otherShare;
      } else {
        mix.within2_5Km += otherShare;
      }
    } else {
      mix.within2_5Km += otherShare;
    }
  }

  // 归一化到 100（余数归最大项）
  const total = Object.values(mix).reduce((s, n) => s + n, 0);
  if (total <= 0) {
    return { ...mix, within2_5Km: 100, confirmed: false };
  }
  const scaled: DeliveryDistanceMix = { ...mix, confirmed: false };
  let acc = 0;
  const keys: (keyof Omit<DeliveryDistanceMix, "confirmed">)[] = ["within1Km", "within2Km", "within2_5Km", "from2_5To4Km", "beyond4Km"];
  for (const k of keys) {
    scaled[k] = Math.round((mix[k] / total) * 100);
    acc += scaled[k];
  }
  const largest = keys.reduce((a, b) => (scaled[a] >= scaled[b] ? a : b));
  scaled[largest] += 100 - acc;

  return scaled;
}

export interface DemandCoverage {
  routeCoverage: number;
  scaleCoverage: number;
  confidence: "low" | "medium" | "high";
  warnings: string[];
}

/** 计算覆盖率与整体可信度 */
export function demandCoverage(destinations: DemandDestination[]): DemandCoverage {
  const enabled = destinations.filter((d) => d.enabled);
  if (enabled.length === 0) {
    return { routeCoverage: 0, scaleCoverage: 0, confidence: "low", warnings: ["没有启用的目的地"] };
  }

  const routeReady = enabled.filter((d) => d.routeStatus === "ready").length;
  const hasScale = enabled.filter((d) => d.sizeMode !== "default").length;
  const routeCoverage = routeReady / enabled.length;
  const scaleCoverage = hasScale / enabled.length;

  const warnings: string[] = [];
  if (routeCoverage < 1) warnings.push(`${enabled.length - routeReady} 个目的地骑行路线未获取`);
  if (scaleCoverage < 1) warnings.push(`${enabled.length - hasScale} 个目的地未填规模（按中等估算）`);

  let confidence: DemandCoverage["confidence"] = "low";
  if (routeCoverage >= 0.9 && scaleCoverage >= 0.7) confidence = "high";
  else if (routeCoverage >= 0.7 && scaleCoverage >= 0.4) confidence = "medium";

  return { routeCoverage: r2(routeCoverage), scaleCoverage: r2(scaleCoverage), confidence, warnings };
}
