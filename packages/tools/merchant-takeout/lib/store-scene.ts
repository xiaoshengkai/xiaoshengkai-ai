/**
 * 外卖开店模拟器 — 3D 店铺场景纯派生层
 * 把 MerchantStore 投影为 3D 展示所需的最小描述，不做任何 Three 渲染。
 * 纯函数、无副作用、不读环境。六区位置固定，不随业务数据重排。
 * 3D 只读投影，不新增持久化字段。
 */
import type { MerchantStore, MerchantLevelId } from "./types";
import { getLevelReadiness, getEffectiveCompletedLevels } from "./game";

export interface Vec2 {
  x: number;
  z: number;
}

export interface SceneZone {
  level: MerchantLevelId;
  key: string;
  label: string;
  /** 店铺地平面稳定坐标（x 横向，z 纵向，原点在店中心） */
  position: Vec2;
  size: Vec2;
  ready: boolean;
  completed: boolean;
  completedTasks: number;
  totalTasks: number;
  missing: string[];
}

export interface StoreScene {
  /** 六区恒为 6 个，顺序即关卡顺序 */
  zones: SceneZone[];
  /** 有效通关关卡（资料被删会回退） */
  effectiveLevels: MerchantLevelId[];
  /** 0~6 店铺成长阶段 */
  growthStage: number;
  /** 人员/商品/订单的可视化数量上限，防止无限 3D 实体 */
  caps: { staff: number; riders: number };
}

/** 六区稳定布局：门头→选址→后厨→菜单→接单→出餐，坐落在 24×16 的店平面内 */
const ZONE_LAYOUT: Array<{
  level: MerchantLevelId;
  key: string;
  label: string;
  position: Vec2;
  size: Vec2;
}> = [
  { level: 1, key: "front", label: "定位起航", position: { x: -6, z: 5.5 }, size: { x: 9, z: 3.5 } },
  { level: 2, key: "address", label: "黄金选址", position: { x: 6, z: 5.5 }, size: { x: 9, z: 3.5 } },
  { level: 3, key: "kitchen", label: "成本防线", position: { x: -6, z: -1 }, size: { x: 9, z: 5 } },
  { level: 4, key: "menu", label: "菜单炼金", position: { x: 0, z: 1 }, size: { x: 9, z: 5 } },
  { level: 5, key: "terminal", label: "平台攻坚", position: { x: 6, z: -1 }, size: { x: 9, z: 5 } },
  { level: 6, key: "dispatch", label: "流量决战", position: { x: 0, z: -5.5 }, size: { x: 9, z: 3.5 } },
];

const MAX_STAFF_VISUAL = 8;
const MAX_RIDERS_VISUAL = 6;

/** 人员可视数量：基础人员总数封顶（避免人数异常放大人群） */
function staffVisualCount(store: MerchantStore): number {
  const total = store.staffing.base.reduce((s, m) => s + (m.count || 0), 0);
  return Math.max(0, Math.min(total, MAX_STAFF_VISUAL));
}

/** 骑手可视数量：由月订单量派生，封顶（订单越多出餐口越忙） */
function riderVisualCount(store: MerchantStore): number {
  if (store.sales.length === 0) return 0;
  const peak = store.sales.reduce((a, p) => Math.max(a, (p.naturalOrders || 0) + (p.promotionOrders || 0)), 0);
  if (peak <= 0) return 0;
  // 每 200 单约 1 名骑手同屏，封顶 MAX_RIDERS_VISUAL
  return Math.max(0, Math.min(Math.ceil(peak / 200), MAX_RIDERS_VISUAL));
}

export function deriveStoreScene(store: MerchantStore): StoreScene {
  const effective = getEffectiveCompletedLevels(store);
  const done = new Set(effective);

  const zones: SceneZone[] = ZONE_LAYOUT.map((z) => {
    const readiness = getLevelReadiness(store, z.level);
    return {
      level: z.level,
      key: z.key,
      label: z.label,
      position: z.position,
      size: z.size,
      ready: readiness.ready,
      completed: done.has(z.level),
      completedTasks: readiness.completedTasks,
      totalTasks: readiness.totalTasks,
      missing: readiness.missing,
    };
  });

  return {
    zones,
    effectiveLevels: effective,
    growthStage: effective.length,
    caps: {
      staff: staffVisualCount(store),
      riders: riderVisualCount(store),
    },
  };
}

/** 第二阶段的导航边界（店平面边界与静态障碍），纯数据、可测试 */
export const STORE_BOUNDS = {
  minX: -12,
  maxX: 12,
  minZ: -8,
  maxZ: 8,
} as const;

export interface RectObstacle {
  x: number;
  z: number;
  w: number;
  d: number;
}

/** 固定静态障碍（柜台/设备），角色不可穿越；第一阶段点选模式不参与 */
export const STORE_OBSTACLES: RectObstacle[] = [
  { x: 0, z: 3.5, w: 3, d: 1 }, // 中央展示柜
  { x: 0, z: -3.5, w: 3, d: 1 }, // 出餐台
];

/** 把角色位置约束到店边界内（矩形裁剪，含边界容差） */
export function clampToBounds(p: Vec2): Vec2 {
  return {
    x: Math.max(STORE_BOUNDS.minX, Math.min(STORE_BOUNDS.maxX, p.x)),
    z: Math.max(STORE_BOUNDS.minZ, Math.min(STORE_BOUNDS.maxZ, p.z)),
  };
}

/** 角色是否与某矩形障碍相交（点 vs 矩形，按角色半径近似） */
function hitsRect(p: Vec2, r: RectObstacle, radius: number): boolean {
  const halfW = r.w / 2;
  const halfD = r.d / 2;
  return (
    p.x > r.x - halfW - radius &&
    p.x < r.x + halfW + radius &&
    p.z > r.z - halfD - radius &&
    p.z < r.z + halfD + radius
  );
}

export interface MoveInput {
  x: number; // -1..1 横向
  z: number; // -1..1 纵向
}

/** 下一帧位置：归一化斜向输入（避免斜走更快）+ 边界裁剪 + 静态障碍阻挡 */
export function nextPosition(p: Vec2, input: MoveInput, speed: number, delta: number, radius = 0.5): Vec2 {
  const len = Math.hypot(input.x, input.z) || 1;
  const scale = len > 1 ? 1 / len : 1;
  const dx = input.x * scale;
  const dz = input.z * scale;

  const step = Math.min(delta, 0.05) * speed; // 上限 50ms，防切后台回来穿墙
  let nx = p.x + dx * step;
  let nz = p.z + dz * step;

  const next = clampToBounds({ x: nx, z: nz });
  for (const o of STORE_OBSTACLES) {
    if (hitsRect(next, o, radius)) {
      // 碰撞回退：退回原位置，后续可细化成分轴滑动
      return p;
    }
  }
  return next;
}

/** 角色附近可进入的关卡；距离冲突按 level 升序稳定选择 */
export function nearestZone(p: Vec2, zones: SceneZone[], activationRadius = 2.5): MerchantLevelId | null {
  let best: SceneZone | null = null;
  let bestDist = Infinity;
  for (const z of zones) {
    const halfW = z.size.x / 2;
    const halfD = z.size.z / 2;
    // 点到矩形距离（含矩形内部 = 0）
    const cx = Math.max(z.position.x - halfW, Math.min(p.x, z.position.x + halfW));
    const cz = Math.max(z.position.z - halfD, Math.min(p.z, z.position.z + halfD));
    const d = Math.hypot(p.x - cx, p.z - cz);
    if (d <= activationRadius && (d < bestDist || (d === bestDist && best && z.level < best.level))) {
      best = z;
      bestDist = d;
    }
  }
  return best ? best.level : null;
}
