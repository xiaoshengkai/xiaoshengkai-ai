/**
 * 外卖开店模拟器 — 附近真实街区纯派生层
 * 输入为高德周边搜索返回的餐饮 POI，输出压缩映射后的 3D 街区建筑与路人身份。
 * 纯函数、无副作用、不读环境；真实 POI 不持久化，刷新后由前端重新查询。
 * 明确不生成高德未提供的经营数据（月售/客单价/活动等）。
 */
import type { AudienceBucket, AudienceMix, MerchantStore, StoreLocation } from "./types";
import { inferAudienceMix, isMixComplete } from "./audience";

/** 附近真实商铺类型（仅影响视觉标识与均衡选取，不影响任何经营数据） */
export type NeighborhoodKind =
  | "food"
  | "retail"
  | "beauty"
  | "health"
  | "service"
  | "pet-flower-stationery"
  | "finance";

/** 高德周边搜索原始 POI（已由前端规范化） */
export interface NearbyPoi {
  id: string;
  name: string;
  category: string;
  address: string;
  lng: number;
  lat: number;
  distanceM: number;
  kind: NeighborhoodKind;
}

/** 压缩映射后的街区建筑（含 3D 世界坐标） */
export interface NeighborhoodShop extends NearbyPoi {
  sceneX: number;
  sceneZ: number;
}

/** 街区路人 NPC（身份 + 路线索引 + 相位，仅当前会话内存态） */
export interface StreetNpc {
  id: string;
  audience: AudienceBucket;
  label: string;
  routeIndex: number;
  phase: number;
}

export function npcIdentitySignature(npc: StreetNpc): string {
  return JSON.stringify([npc.id, npc.audience, npc.label]);
}

/** 街区最多展示的商铺数（分类均衡后） */
export const NEARBY_MAX = 24;
export const NEARBY_RADIUS_M = 500;
/** 高德查询组（大类 typecode；细分类型由 classifyKind 按类型字符串归类） */
export const NEIGHBORHOOD_SEARCH_GROUPS: ReadonlyArray<{ kind: NeighborhoodKind; type: string; label: string }> = [
  { kind: "food", type: "050000", label: "餐饮" },
  { kind: "retail", type: "060000", label: "购物零售" },
  { kind: "service", type: "070000", label: "生活服务" },
  { kind: "health", type: "090000", label: "医药健康" },
  { kind: "finance", type: "160000", label: "银行" },
];
/** 均衡选取：单类最多展示家数 */
const KIND_CAP = 6;

const KIND_LABELS: Record<NeighborhoodKind, string> = {
  food: "餐饮",
  retail: "零售便利",
  beauty: "美发美容",
  health: "医药",
  service: "生活服务",
  "pet-flower-stationery": "宠物花艺文具",
  finance: "银行",
};

export const NEIGHBORHOOD_KIND_LABELS = KIND_LABELS;

/** 类型字符串关键词 → 商铺类型（未命中回退到查询组的 fallback） */
const BEAUTY_KEYS = ["美发", "理发", "美容", "美甲", "美体", "造型"];
const HEALTH_KEYS = ["药店", "药房", "诊所", "医疗", "保健", "医院", "体检", "牙科"];
const PET_FLOWER_KEYS = ["宠物", "花店", "花卉", "文具", "礼品", "照相", "冲印"];
const RETAIL_KEYS = ["便利", "超市", "百货", "购物", "水果", "零售", "烟酒", "茶叶", "书店"];

export function classifyKind(typeStr: string, fallback: NeighborhoodKind): NeighborhoodKind {
  const t = String(typeStr || "");
  if (BEAUTY_KEYS.some((k) => t.includes(k))) return "beauty";
  if (HEALTH_KEYS.some((k) => t.includes(k))) return "health";
  if (PET_FLOWER_KEYS.some((k) => t.includes(k))) return "pet-flower-stationery";
  if (RETAIL_KEYS.some((k) => t.includes(k))) return "retail";
  if (t.includes("银行") || t.includes("ATM") || t.includes("自动提款")) return "finance";
  return fallback;
}

/** 本地平面距离（米）：经纬度差 × 纬度余弦近似 */
export function poiDistanceMeters(center: { lng: number; lat: number }, p: { lng: number; lat: number }): number {
  const cosLat = Math.cos((center.lat * Math.PI) / 180);
  return Math.hypot((p.lng - center.lng) * M_PER_DEG_LNG_EQUATOR * cosLat, (p.lat - center.lat) * M_PER_DEG_LAT);
}

/**
 * 分类均衡选取：
 * 1. 按 id（缺省 name@坐标）跨类别去重，保留首个分类。
 * 2. 各类内按距离升序，轮询（每类每轮 1 家）选取——前两轮即"每类优先 2 家"。
 * 3. 单类封顶 KIND_CAP、总数封顶 NEARBY_MAX；不足则全保留。
 */
export function selectBalancedPois(center: { lng: number; lat: number }, pois: NearbyPoi[]): NearbyPoi[] {
  const seen = new Set<string>();
  const unique: NearbyPoi[] = [];
  for (const p of pois) {
    if (!p || typeof p.name !== "string" || !p.name.trim()) continue;
    const key = p.id || `${p.name.trim()}@${p.lng.toFixed(6)},${p.lat.toFixed(6)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(p);
  }

  const byKind = new Map<NeighborhoodKind, NearbyPoi[]>();
  for (const p of unique) {
    const list = byKind.get(p.kind);
    if (list) list.push(p);
    else byKind.set(p.kind, [p]);
  }
  for (const list of byKind.values()) {
    list.sort((a, b) => poiDistanceMeters(center, a) - poiDistanceMeters(center, b));
  }

  const kinds = [...byKind.keys()];
  const ptr = new Map<NeighborhoodKind, number>();
  const taken = new Map<NeighborhoodKind, number>();
  const selected: NearbyPoi[] = [];
  let progressed = true;
  while (selected.length < NEARBY_MAX && progressed) {
    progressed = false;
    for (const k of kinds) {
      if (selected.length >= NEARBY_MAX) break;
      if ((taken.get(k) ?? 0) >= KIND_CAP) continue;
      const list = byKind.get(k)!;
      const i = ptr.get(k) ?? 0;
      if (i >= list.length) continue;
      selected.push(list[i]);
      ptr.set(k, i + 1);
      taken.set(k, (taken.get(k) ?? 0) + 1);
      progressed = true;
    }
  }
  return selected;
}
/** 建筑最小间距（3D 世界单位，1 单位 = 0.5m） */
export const NEARBY_MIN_SPACING = 4.5;
/** 路人聊天约束（客户端/服务端共用；放这里保证客户端 import 不带进 ai SDK） */
export const NPC_MAX_MESSAGE_LEN = 500;
export const NPC_MAX_TURNS = 12;
export const NPC_MAX_NEARBY = 12;
/** 压缩环带半径：22（贴加长街区）.. 48（远端），店铺与街区互不拥挤 */
const RING_MIN = 22;
const RING_MAX = 48;
/** 场景边界（钳制用） */
const SCENE_LIMIT = 54;
/** 店后河流走廊（z -21.6..-9.2）：建筑落位避开（近北 POI 跳过，远北跨河安置） */
const RIVER_BAND = { minZ: -21.6, maxZ: -9.2 };

const M_PER_DEG_LAT = 110540;
const M_PER_DEG_LNG_EQUATOR = 111320;
/** 与店址重合的判定半径（米）：视为店址自身，排除 */
const SELF_RADIUS_M = 2;

const NPC_ROUTE_COUNT = 3;

const AUDIENCE_LABELS: Record<AudienceBucket, string> = {
  students: "附近大学生",
  workers: "附近上班族",
  residents: "周边居民",
  shoppers: "商圈顾客",
  other: "附近路人",
};

export const NPC_LABELS = AUDIENCE_LABELS;

/** 确定性 PRNG（mulberry32）：街区布局跨会话稳定、可测试 */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** 是否落在店后河流走廊（水/草坡带上，建筑不可占） */
const inRiverBand = (z: number) => z > RIVER_BAND.minZ && z < RIVER_BAND.maxZ;

/**
 * 构建附近街区：
 * 1. 过滤无名称/非法坐标/店址自身/超 500 米，按 id（缺省 name@坐标）去重。
 * 2. 经纬度差 × 纬度余弦近似本地平面米，保留真实方位。
 * 3. 距离非线性压缩到环带 [RING_MIN, RING_MAX]（sqrt 保序：近的仍更近）。
 * 4. 落位避开店后河流走廊与既有建筑（顺序角度避让保证最小间距）；距离按坐标重算，不信任入参 distanceM。
 */
export function buildNeighborhood(center: { lng: number; lat: number }, pois: NearbyPoi[]): NeighborhoodShop[] {
  if (!Number.isFinite(center?.lng) || !Number.isFinite(center?.lat)) return [];
  const cosLat = Math.cos((center.lat * Math.PI) / 180);

  const seen = new Set<string>();
  const items: { poi: NearbyPoi; east: number; north: number; dist: number }[] = [];
  for (const p of pois) {
    if (!p || typeof p.name !== "string" || !p.name.trim()) continue;
    if (!Number.isFinite(p.lng) || !Number.isFinite(p.lat)) continue;
    const key = p.id || `${p.name.trim()}@${p.lng.toFixed(6)},${p.lat.toFixed(6)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const east = (p.lng - center.lng) * M_PER_DEG_LNG_EQUATOR * cosLat;
    const north = (p.lat - center.lat) * M_PER_DEG_LAT;
    const dist = Math.hypot(east, north);
    if (dist < SELF_RADIUS_M || dist > NEARBY_RADIUS_M) continue;
    items.push({ poi: p, east, north, dist });
  }

  items.sort((a, b) => a.dist - b.dist);
  const placed: NeighborhoodShop[] = [];

  for (const item of items.slice(0, NEARBY_MAX)) {
    const radius = RING_MIN + (RING_MAX - RING_MIN) * Math.sqrt(item.dist / NEARBY_RADIUS_M);
    let angle = Math.atan2(item.north, item.east);
    let x = radius * Math.cos(angle);
    let z = -radius * Math.sin(angle);
    // 顺序角度避让：同位置/过近/落河带建筑逐步旋转直至满足间距且避开河流走廊
    let ok = false;
    for (let attempt = 0; attempt < 60; attempt++) {
      if (!inRiverBand(z) && placed.every((s) => Math.hypot(s.sceneX - x, s.sceneZ - z) >= NEARBY_MIN_SPACING)) {
        ok = true;
        break;
      }
      angle += 0.12;
      x = radius * Math.cos(angle);
      z = -radius * Math.sin(angle);
    }
    if (!ok) continue; // 旋转一周仍无合法位置（密集河带边缘）：放弃该家
    placed.push({
      ...item.poi,
      name: item.poi.name.trim(),
      distanceM: Math.round(item.dist),
      sceneX: round2(Math.max(-SCENE_LIMIT, Math.min(SCENE_LIMIT, x))),
      sceneZ: round2(Math.max(-SCENE_LIMIT, Math.min(SCENE_LIMIT, z))),
    });
  }
  return placed;
}

/** NPC 客群权重：已确认的 profile.audience 原样优先，否则复用 POI 推断 */
export function resolveNpcAudience(store: MerchantStore, location: StoreLocation | undefined): AudienceMix {
  const confirmed = store.profile?.audience;
  if (confirmed?.confirmed && isMixComplete(confirmed)) return confirmed;
  return inferAudienceMix(location, store.profile?.category ?? "").audience;
}

/** 按 mix 权重生成本次会话的路人 NPC（数量钳制 6..10，确定性分配） */
export function buildStreetNpcs(mix: AudienceMix, count = 8): StreetNpc[] {
  const n = Math.max(6, Math.min(10, Math.floor(count) || 8));
  const keys: AudienceBucket[] = ["students", "workers", "residents", "shoppers", "other"];
  const weights = keys.map((k) => Math.max(0, mix?.[k] ?? 0));
  const total = weights.reduce((s, w) => s + w, 0);
  const rng = mulberry32(20261204);

  const npcs: StreetNpc[] = [];
  for (let i = 0; i < n; i++) {
    let audience: AudienceBucket = "other";
    if (total > 0) {
      let pick = rng() * total;
      for (let k = 0; k < keys.length; k++) {
        pick -= weights[k];
        if (pick <= 0) {
          audience = keys[k];
          break;
        }
      }
    }
    npcs.push({
      id: `npc-${i + 1}`,
      audience,
      label: AUDIENCE_LABELS[audience],
      routeIndex: i % NPC_ROUTE_COUNT,
      phase: round2(rng()),
    });
  }
  return npcs;
}
