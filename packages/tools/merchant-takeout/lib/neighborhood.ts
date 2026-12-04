/**
 * 外卖开店模拟器 — 附近真实街区纯派生层
 * 输入为高德周边搜索返回的餐饮 POI，输出压缩映射后的 3D 街区建筑与路人身份。
 * 纯函数、无副作用、不读环境；真实 POI 不持久化，刷新后由前端重新查询。
 * 明确不生成高德未提供的经营数据（月售/客单价/活动等）。
 */
import type { AudienceBucket, AudienceMix, MerchantStore, StoreLocation } from "./types";
import { inferAudienceMix, isMixComplete } from "./audience";

/** 高德周边搜索原始 POI（已由前端规范化） */
export interface NearbyPoi {
  id: string;
  name: string;
  category: string;
  address: string;
  lng: number;
  lat: number;
  distanceM: number;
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

export const NEARBY_MAX = 12;
export const NEARBY_RADIUS_M = 500;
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
  return inferAudienceMix(location).audience;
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
