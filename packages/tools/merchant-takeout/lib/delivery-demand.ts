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
  DeliveryDemandModel,
  MerchantStore,
} from "./types";
import { demandDestinationSchema } from "./schema";

const r2 = (n: number) => Math.round(n * 100) / 100;

export type AmapErrorKind = "rate-limit" | "auth" | "quota" | "no-data" | "service-unavailable" | "timeout" | "no-route" | "unknown";
export type AmapAttempt<T> = { ok: true; value: T } | { ok: false; kind: AmapErrorKind; evidence?: unknown };

function amapEvidence(status: unknown, result: unknown): string {
  const detail = typeof result === "string"
    ? result
    : result && typeof result === "object"
      ? [(result as { info?: unknown }).info, (result as { message?: unknown }).message].filter(Boolean).join(" ")
      : "";
  return `${String(status ?? "")} ${detail}`.trim();
}

export function classifyAmapError(status: unknown, result: unknown): AmapErrorKind {
  const text = amapEvidence(status, result).toUpperCase();
  if (/NO_DATA|NODATA/.test(text)) return "no-data";
  if (/ACCESS_TOO_FREQUENT|CUQPS|CKQPS|QPS|RATE.?LIMIT|TOO.?MANY.?REQUEST/.test(text)) return "rate-limit";
  if (/INVALID_USER_|INSUFFICIENT_PRIVILEGES|USERKEY|AUTH|SIGNATURE|SECURITYJS/.test(text)) return "auth";
  if (/DAILY_QUERY|QUOTA_PLAN|QUOTA/.test(text)) return "quota";
  if (/TIMEOUT|TIMED OUT/.test(text)) return "timeout";
  if (/SERVICE_NOT_AVAILABLE|SERVICE.?BUSY|UNAVAILABLE|NETWORK/.test(text)) return "service-unavailable";
  if (/NO_ROUTE|NOROUTE/.test(text)) return "no-route";
  return "unknown";
}

export interface AmapQueueResult<T> {
  state: "success" | "empty" | "failed" | "paused" | "cancelled";
  value?: T;
  kind?: AmapErrorKind;
  evidence?: unknown;
}

export function createAmapRequestQueue(clock: { now: () => number; sleep: (ms: number) => Promise<void> } = {
  now: Date.now,
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}) {
  let tail = Promise.resolve();
  let lastStarted = Number.NEGATIVE_INFINITY;
  let consecutiveServiceFailures = 0;
  let pauseReason: AmapErrorKind | undefined;
  let epoch = 0;

  const run = <T>(
    request: () => Promise<AmapAttempt<T>>,
    options: { signal?: AbortSignal; shouldContinue?: () => boolean } = {},
  ): Promise<AmapQueueResult<T>> => {
    const runEpoch = epoch;
    const canContinue = () => runEpoch === epoch && !options.signal?.aborted && (options.shouldContinue?.() ?? true);
    const execute = async (): Promise<AmapQueueResult<T>> => {
      if (!canContinue()) return { state: "cancelled" };
      if (pauseReason) return { state: "paused", kind: pauseReason };
      for (let attempt = 0; attempt < 2; attempt++) {
        const wait = Math.max(0, lastStarted + (attempt ? 1500 : 600) - clock.now());
        if (wait) await clock.sleep(wait);
        if (!canContinue()) return { state: "cancelled" };
        lastStarted = clock.now();
        const result = await request();
        if (!canContinue()) return { state: "cancelled" };
        if (result.ok) {
          consecutiveServiceFailures = 0;
          return { state: "success", value: result.value };
        }
        if (result.kind === "no-data") {
          consecutiveServiceFailures = 0;
          return { state: "empty", kind: result.kind, evidence: result.evidence };
        }
        if (result.kind === "auth" || result.kind === "quota") {
          pauseReason = result.kind;
          return { state: "paused", kind: result.kind, evidence: result.evidence };
        }
        if ((result.kind === "rate-limit" || result.kind === "timeout" || result.kind === "service-unavailable") && attempt === 0) continue;
        if (result.kind === "rate-limit") {
          pauseReason = result.kind;
          return { state: "paused", kind: result.kind, evidence: result.evidence };
        }
        if (result.kind === "timeout" || result.kind === "service-unavailable") {
          consecutiveServiceFailures++;
          if (consecutiveServiceFailures >= 3) {
            pauseReason = "service-unavailable";
            return { state: "paused", kind: result.kind, evidence: result.evidence };
          }
        } else consecutiveServiceFailures = 0;
        return { state: "failed", kind: result.kind, evidence: result.evidence };
      }
      return { state: "failed", kind: "unknown" };
    };
    const result = tail.then(execute, execute);
    tail = result.then(() => undefined, () => undefined);
    return result;
  };
  const reset = () => {
    epoch++;
    consecutiveServiceFailures = 0;
    pauseReason = undefined;
  };
  return { run, reset, get pauseReason() { return pauseReason; } };
}

export type AmapRequestQueue = ReturnType<typeof createAmapRequestQueue>;
type PoiPageFailure = AmapErrorKind | "incomplete" | "repeated-page";

export async function searchDemandPoiPages<T>(
  kinds: DemandDestinationKind[],
  queue: AmapRequestQueue,
  search: (kind: DemandDestinationKind, page: number) => Promise<AmapAttempt<{ pois: T[]; count?: number }>>,
  options: { signal?: AbortSignal; shouldContinue?: () => boolean } = {},
) {
  const pages: Array<{ kind: DemandDestinationKind; page: number; pois: T[] }> = [];
  const failedByKind = new Map<PoiPageFailure, number>();
  const failedPages: Array<{ kind: DemandDestinationKind; page: number; reason: PoiPageFailure }> = [];
  for (const kind of kinds) {
    let totalPages = Infinity;
    let expectedCount: number | undefined;
    const seen = new Set<string>();
    const fail = (page: number, reason: PoiPageFailure) => {
      failedByKind.set(reason, (failedByKind.get(reason) ?? 0) + 1);
      failedPages.push({ kind, page, reason });
    };
    for (let page = 1; page <= totalPages; page++) {
      const result = await queue.run(() => search(kind, page), options);
      if (result.state === "cancelled") return { pages, failedByKind, failedPages, pauseReason: queue.pauseReason, cancelled: true };
      if (result.state === "paused") {
        failedPages.push({ kind, page, reason: result.kind ?? queue.pauseReason ?? "unknown" });
        return { pages, failedByKind, failedPages, pauseReason: queue.pauseReason, cancelled: false };
      }
      if (result.state === "empty") {
        if (expectedCount !== undefined && seen.size < expectedCount) fail(page, "incomplete");
        break;
      }
      if (result.state === "failed" || !result.value) {
        const reason = result.kind ?? "unknown";
        failedByKind.set(reason, (failedByKind.get(reason) ?? 0) + 1);
        failedPages.push({ kind, page, reason });
        break;
      }
      const { pois, count } = result.value;
      if (expectedCount === undefined && Number.isFinite(count) && count! >= 0) {
        expectedCount = count;
        totalPages = Math.max(1, Math.ceil(count! / 50));
      }
      // POI id 优先；无 id 时用数据特征，重复页/循环页不能冒充全量。
      const fresh = pois.filter((poi) => {
        const id = poi && typeof poi === "object" ? (poi as { id?: unknown }).id : undefined;
        const key = id ? `id:${id}` : `data:${JSON.stringify(poi)}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      if (fresh.length) pages.push({ kind, page, pois: fresh });
      if (pois.length > 0 && fresh.length === 0) {
        fail(page, "repeated-page");
        break;
      }
      if (pois.length < 50 || page === totalPages) {
        if (expectedCount !== undefined && seen.size < expectedCount) fail(page, "incomplete");
        break;
      }
    }
  }
  return { pages, failedByKind, failedPages, pauseReason: queue.pauseReason, cancelled: false };
}

export const isCurrentGeneration = (generation: number, current: number): boolean => generation === current;

/** 居民不限量，其他类型保留默认启用数限制。 */
export const DEMAND_KIND_LIMITS: Record<DemandDestinationKind, number> = {
  students: 20,
  residents: Infinity,
  workers: 8,
  shoppers: 2,
};

/** 路线计算建议数量（只提示耗时，不截断） */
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
  const t = (amapType || "").trim();
  if (!n) return null;
  if (isExcludedPoi(n)) return null;

  // 学生：必须明确命中大学/学院关键词
  const isStudent = STUDENT_KEYWORDS.some((k) => n.includes(k));
  if (isStudent) return "students";

  // 高德 type 是文字描述（如"商务住宅;住宅区;住宅小区"），不是数字代码
  // 学校类型但不是大学 → 排除（中小学）
  if (t.includes("学校") && !isStudent) return null;

  // 办公必须先于泛住宅判断，产业园常被高德同时归入住宅大类。
  if (t.includes("写字楼") || t.includes("产业园区")) return "workers";
  if (n.includes("产业园") || n.includes("科创")) return "workers";

  // 住宅：明确类型、常见名称语义或典型品牌社区，不泛化所有“城”结尾名称。
  if (t.includes("住宅区") || t.includes("住宅小区") || t.includes("宿舍")) return "residents";
  if (["住宅", "小区", "公寓", "社区", "花园", "苑", "家园", "新村", "宿舍", "家属院", "城中村", "碧桂园", "万科城"].some((k) => n.includes(k))) {
    return "residents";
  }

  // 商圈：高德 type 含"商场"/"购物中心" 或 名称含商场/购物中心
  if (t.includes("商场") || t.includes("购物中心")) return "shoppers";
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

/** 两点平面距离（米） */
export function poiDistanceM(center: { lng: number; lat: number }, p: { lng: number; lat: number }): number {
  const cosLat = Math.cos((center.lat * Math.PI) / 180);
  return Math.hypot((p.lng - center.lng) * 111320 * cosLat, (p.lat - center.lat) * 110540);
}

/**
 * 目的地去重：
 * 1. amapId 相同 → 同一 POI。
 * 2. 两边都无 amapId 时，规范化名称相同 + 300 米内 → 同一目的地。
 * 3. 不同非空 amapId 永不合并。
 * 4. 保留优先级：有规模输入 > 距离更近 > 原始顺序。
 */
export function dedupeDemandDestinations(center: { lng: number; lat: number }, destinations: DemandDestination[]): DemandDestination[] {
  const seen: Array<{ dest: DemandDestination; index: number }> = [];

  for (const d of destinations) {
    if (!d.name.trim() || !Number.isFinite(d.lng) || !Number.isFinite(d.lat)) continue;

    const normalized = normalizeName(d.name);
    const existingIndex = seen.findIndex(({ dest }) =>
      d.amapId && dest.amapId
        ? d.amapId === dest.amapId
        : !d.amapId && !dest.amapId && normalizeName(dest.name) === normalized && poiDistanceM(dest, d) <= 300,
    );
    const existing = seen[existingIndex];

    if (existing) {
      const hasSize = (x: DemandDestination) => x.sizeMode !== "default";
      let shouldReplace = false;
      if (hasSize(d) && !hasSize(existing.dest)) shouldReplace = true;
      else if (hasSize(d) === hasSize(existing.dest) && poiDistanceM(center, d) < poiDistanceM(center, existing.dest)) shouldReplace = true;
      if (shouldReplace) seen[existingIndex] = { dest: d, index: existing.index };
      continue;
    }

    seen.push({ dest: d, index: seen.length });
  }

  return seen.sort((a, b) => a.index - b.index).map((v) => v.dest);
}

/**
 * 按类型上限筛选目的地（同类内：有规模 > 距离近 > 顺序）。
 * 居民全部保留，不设总数上限。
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

  return selected;
}

/** 目的地规模权重：精确值 > 大中小 > 默认中等 */
export function destinationSizeWeight(d: DemandDestination): number {
  if (d.sizeMode === "exact" && Number.isFinite(d.exactSize) && (d.exactSize ?? 0) > 0) {
    return d.exactSize!;
  }
  if (d.sizeMode === "class" && d.sizeClass) {
    return SIZE_CLASS_WEIGHTS[d.sizeClass] ?? DEFAULT_SIZE_WEIGHT;
  }
  return DEFAULT_SIZE_WEIGHT;
}

/** 将规模下拉值转换为合法领域状态。 */
export function applyDestinationSizeSelection(
  destination: DemandDestination,
  selection: "small" | "medium" | "large" | "exact",
): DemandDestination {
  return selection === "exact"
    ? { ...destination, sizeMode: "exact", sizeClass: null }
    : { ...destination, sizeMode: "class", sizeClass: selection, exactSize: null };
}

export function patchDemandDestination(destination: DemandDestination, patch: object): DemandDestination {
  return demandDestinationSchema.parse({ ...destination, ...patch });
}

/** 分析结果绑定当前选址、半径和目的地事实，防止确认陈旧结果。 */
export function createDeliveryAnalysisSignature(
  location: { id: string; name: string; address: string; lng: number; lat: number } | undefined,
  radiusKm: number,
  destinations: DemandDestination[],
  audience: AudienceMix | undefined,
): string {
  return JSON.stringify([
    location ? [location.id, location.name, location.address, location.lng, location.lat] : null,
    radiusKm,
    destinations.map((d) => [d.id, d.name, d.kind, d.address, d.lng, d.lat, d.enabled, d.sizeMode, d.exactSize, d.sizeClass]),
    audience ? [audience.students, audience.residents, audience.workers, audience.shoppers, audience.other, audience.confirmed] : null,
  ]);
}

/** 清除依赖选址和客群推导的持久化模型；无数据时保留身份供 effect 幂等调用。 */
export function invalidateDeliveryModel(store: MerchantStore): MerchantStore {
  return store.deliveryDemand === null ? store : { ...store, deliveryDemand: null };
}

function deliveryInputs(store: MerchantStore): string {
  const location = store.locations.find((candidate) => candidate.selected);
  const audience = store.profile.audience;
  return JSON.stringify([
    location ? [location.id, location.name, location.address, location.lng, location.lat] : null,
    audience ? [audience.students, audience.residents, audience.workers, audience.shoppers, audience.other, audience.confirmed] : null,
  ]);
}

export function invalidateChangedDeliveryModel(previous: MerchantStore, next: MerchantStore): MerchantStore {
  return deliveryInputs(previous) === deliveryInputs(next) ? next : invalidateDeliveryModel(next);
}

/** 只返回属于当前选址的配送模型。 */
export function currentDeliveryDemand(store: MerchantStore): NonNullable<MerchantStore["deliveryDemand"]> | undefined {
  const locationId = store.locations.find((location) => location.selected)?.id;
  const demand = store.deliveryDemand;
  return demand && demand.locationId === locationId ? demand : undefined;
}

/** 仅返回绑定当前选址配送模型的距离分布。 */
export function currentDeliveryDistanceMix(store: MerchantStore): DeliveryDistanceMix | undefined {
  return currentDeliveryDemand(store)?.distanceMix;
}

export function applyDeliveryAnalysis(
  store: MerchantStore,
  locationId: string,
  radiusKm: number,
  destinations: DemandDestination[],
  distanceMix: DeliveryDistanceMix,
  analyzedAt = Date.now(),
): MerchantStore {
  if (destinations.some((destination) => destination.enabled && destination.sizeMode === "exact" && !(destination.exactSize !== null && destination.exactSize > 0))) {
    throw new Error("确认分析时精确规模必须大于 0");
  }
  const previous = store.deliveryDemand?.locationId === locationId ? store.deliveryDemand : null;
  return {
    ...store,
    deliveryDemand: {
      locationId, radiusKm, destinations,
      basketPreferences: previous?.basketPreferences ?? null,
      preferencesConfirmed: previous?.preferencesConfirmed ?? false,
      analyzedAt,
      distanceMix,
    },
  };
}

/** 清理绑定到其他选址或缺少 demand 的孤立距离分布。 */
export function invalidateMismatchedDeliveryModel(store: MerchantStore): MerchantStore {
  return store.deliveryDemand && !currentDeliveryDemand(store) ? invalidateDeliveryModel(store) : store;
}

/** 手动目的地先落在店铺坐标；路线计算前明确使用基础距离回退。 */
export function manualDestinationLocation(center: { lng: number; lat: number }): Pick<DemandDestination, "lng" | "lat"> {
  return center;
}

function routePoint(value: unknown): { lng: number; lat: number } | undefined {
  if (typeof value === "string") {
    const [lng, lat] = value.split(",").map(Number);
    return Number.isFinite(lng) && Number.isFinite(lat) ? { lng, lat } : undefined;
  }
  if (Array.isArray(value)) {
    const [lng, lat] = value.map(Number);
    return Number.isFinite(lng) && Number.isFinite(lat) ? { lng, lat } : undefined;
  }
  if (!value || typeof value !== "object") return undefined;
  const p = value as { lng?: number; lat?: number; getLng?: () => number; getLat?: () => number };
  const lng = p.lng ?? p.getLng?.();
  const lat = p.lat ?? p.getLat?.();
  return Number.isFinite(lng) && Number.isFinite(lat) ? { lng: lng!, lat: lat! } : undefined;
}

/** 从高德骑行路线提取点列，兼容少量 steps 返回，去重并抽样到最多 100 点。 */
export function extractRoutePath(route: {
  rides?: Array<{ path?: unknown[] }>;
  steps?: Array<{ path?: unknown[] }>;
} | undefined): Array<{ lng: number; lat: number }> {
  const points: Array<{ lng: number; lat: number }> = [];
  for (const step of route?.rides ?? route?.steps ?? []) {
    for (const value of step.path ?? []) {
      const point = routePoint(value);
      const previous = points.at(-1);
      if (point && (!previous || point.lng !== previous.lng || point.lat !== previous.lat)) points.push(point);
    }
  }
  if (points.length <= 100) return points;
  return Array.from({ length: 100 }, (_, i) => points[Math.round((i * (points.length - 1)) / 99)]);
}

type RidingRoute = { distance: number; duration: number; path: Array<{ lng: number; lat: number }> };

function validRidingRoute(route: RidingRoute): boolean {
  return Number.isFinite(route.distance) && route.distance > 0
    && Number.isFinite(route.duration) && route.duration > 0
    && route.path.length >= 2
    && route.path.every((point) => Number.isFinite(point.lng) && point.lng >= -180 && point.lng <= 180
      && Number.isFinite(point.lat) && point.lat >= -90 && point.lat <= 90);
}

/** 高德回调边界：单位换算保留精度，无效路线只使当前目的地失败。 */
export function parseAmapRidingResult(status: string, result: any): AmapAttempt<RidingRoute> {
  if (status !== "complete") return { ok: false, kind: classifyAmapError(status, result), evidence: amapEvidence(status, result) };
  const route = result?.routes?.[0];
  const value = { distance: route?.distance / 1000, duration: route?.time / 60, path: extractRoutePath(route) };
  return validRidingRoute(value)
    ? { ok: true, value }
    : { ok: false, kind: "no-route", evidence: "complete: invalid route metrics or path" };
}

export function formatRouteDuration(minutes: number): string {
  return minutes < 1 ? "少于1分钟" : `约 ${Math.round(minutes)} 分钟`;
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

function proportionalShares(weights: number[], total: number): number[] {
  const weightTotal = weights.reduce((sum, weight) => sum + weight, 0);
  const result = weights.map((weight) => (weight / weightTotal) * total);
  // 仅修正浮点尾差，不把小份额按展示精度舍为 0。
  const last = result.length - 1;
  const remainder = total - result.slice(0, -1).reduce((sum, value) => sum + value, 0);
  if (remainder > 0 || total === 0) result[last] = remainder;
  else {
    const largest = weights.reduce((best, weight, i) => weight > weights[best] ? i : best, 0);
    result[largest] += total - result.reduce((sum, value) => sum + value, 0);
  }
  return result;
}

/**
 * 目的地有效距离（用于权重和利润计算）：
 * - 路线成功：实际骑行距离
 * - 路线失败（坐标有效）：直线距离 × 1.25 绕行系数
 * - 坐标无效：回退 2.5km 基础档
 */
export function effectiveDistanceKm(
  center: { lng: number; lat: number },
  dest: { lng: number; lat: number; routeDistanceKm?: number | null; routeStatus?: string | null },
): number {
  const route = dest.routeDistanceKm;
  if (dest.routeStatus !== "failed" && Number.isFinite(route) && (route ?? 0) > 0) {
    return route!;
  }
  const straight = poiDistanceM(center, dest) / 1000;
  if (straight > 0.05) {
    return r2(straight * 1.25); // 直线 × 绕行系数
  }
  return 2.5; // 坐标无效 → 基础档
}

export function finalizeRouteResult(
  center: { lng: number; lat: number },
  destination: DemandDestination,
  route: { distance: number; duration: number; path: Array<{ lng: number; lat: number }> },
  fetchedAt = Date.now(),
) {
  if (validRidingRoute(route)) {
    return {
      routeDistanceKm: route.distance, routeDurationMin: route.duration, routeFetchedAt: fetchedAt,
      routeStatus: "ready", routeErrorKind: null, routeError: null, routePath: route.path, routeDistanceSource: "riding",
    };
  }
  const baseFallback = destination.lng === center.lng && destination.lat === center.lat;
  return {
    routeDistanceKm: effectiveDistanceKm(center, { ...destination, routeStatus: "failed" }),
    routeDurationMin: null, routeFetchedAt: fetchedAt, routeStatus: "failed",
    routeErrorKind: "no-route", routeError: "complete: invalid route metrics or path", routePath: null,
    routeDistanceSource: baseFallback ? "base-fallback" : "straight-estimate",
  };
}

function reusableRoute(destination: DemandDestination): boolean {
  return destination.routeStatus === "ready"
    && destination.routeDistanceSource === "riding"
    && Number.isFinite(destination.routeDistanceKm)
    && destination.routeDistanceKm! > 0
    && (destination.routePath?.length ?? 0) >= 2;
}

export async function calculatePendingRoutes(
  center: { lng: number; lat: number },
  destinations: DemandDestination[],
  queue: AmapRequestQueue,
  search: (destination: DemandDestination) => Promise<AmapAttempt<{ distance: number; duration: number; path: Array<{ lng: number; lat: number }> }>>,
  now = Date.now(),
  onProgress?: (done: number, total: number) => void,
  options: { signal?: AbortSignal; shouldContinue?: () => boolean } = {},
) {
  const updated = [...destinations];
  const eligible = destinations.filter((destination) => destination.enabled && destination.name.trim() && Number.isFinite(destination.lng) && Number.isFinite(destination.lat) && (destination.lng !== 0 || destination.lat !== 0));
  const total = eligible.length;
  let done = 0;
  let reused = 0;
  let succeeded = 0;
  let failed = 0;
  let estimated = 0;
  for (let i = 0; i < updated.length; i++) {
    const destination = updated[i];
    if (!eligible.includes(destination)) continue;
    if (reusableRoute(destination)) {
      reused++;
      onProgress?.(++done, total);
      continue;
    }
    const result = await queue.run(() => search(destination), options);
    if (result.state === "cancelled") break;
    if (result.state === "success" && result.value) {
      const finalized = finalizeRouteResult(center, destination, result.value, now);
      if (finalized.routeStatus === "ready") {
        succeeded++;
        updated[i] = patchDemandDestination(destination, finalized);
      } else {
        failed++;
        estimated++;
        updated[i] = patchDemandDestination(destination, finalized);
      }
      onProgress?.(++done, total);
    } else if (result.state === "empty" || result.state === "failed" || result.state === "paused") {
      failed++;
      estimated++;
      const baseFallback = destination.lng === center.lng && destination.lat === center.lat;
      updated[i] = patchDemandDestination(destination, {
        routeDistanceKm: effectiveDistanceKm(center, { ...destination, routeStatus: "failed" }),
        routeDurationMin: null,
        routeFetchedAt: now,
        routeStatus: "failed",
        routePath: null,
        routeDistanceSource: baseFallback ? "base-fallback" : "straight-estimate",
        routeErrorKind: result.state === "empty" ? "no-route" : result.kind ?? "unknown",
        routeError: typeof result.evidence === "string" ? result.evidence : JSON.stringify(result.evidence ?? { kind: result.kind }),
      });
      onProgress?.(++done, total);
      if (result.state === "paused") break;
    }
  }
  const pending = updated.filter((destination) => eligible.some(({ id }) => id === destination.id) && !reusableRoute(destination) && destination.routeStatus !== "failed").length;
  return { destinations: updated, summary: { reused, succeeded, failed, estimated, pending, pauseReason: queue.pauseReason } };
}

export function routeAnalysisPhase(
  summary: { pending: number; pauseReason?: AmapErrorKind; failed?: number },
  poiSearchIncomplete = false,
  destinations: DemandDestination[] = [],
): { phase: "editing" | "done"; confirmable: boolean } {
  const sizesComplete = destinations.every((destination) => !destination.enabled || destination.sizeMode !== "exact" || (destination.exactSize !== null && destination.exactSize > 0));
  const confirmable = !poiSearchIncomplete && !summary.pauseReason && summary.pending === 0 && sizesComplete;
  return { phase: confirmable ? "done" : "editing", confirmable };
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

    const audienceShare = Math.min(1, Math.max(0, audience[kind] ?? 0) / 100);
    const withinShares = proportionalShares(weights, 1);
    const totalShares = proportionalShares(weights, audienceShare);
    for (let i = 0; i < group.length; i++) {
      result.push({
        destination: group[i],
        withinGroupShare: withinShares[i],
        totalOrderShare: totalShares[i],
      });
    }
  }

  return result;
}

/**
 * 自动推导五档距离分布：
 * - 四类已定位客群按目的地订单权重累计。
 * - "other"：有已确认分布按原比例；否则全部进 2~2.5km 基础档。
 * - 路线失败目的地：与分配/利润一致，按直线距离 × 1.25 入档。
 * - 合计严格 100%；confirmed=false 待用户确认。
 */
export function deriveDistanceMix(
  audience: AudienceMix,
  allocations: DestinationAllocation[],
  center: { lng: number; lat: number },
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
    addAt(effectiveDistanceKm(center, alloc.destination), alloc.totalOrderShare);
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
