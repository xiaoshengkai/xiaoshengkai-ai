/**
 * 外卖开店模拟器 — 3D 店铺场景纯派生层 v2
 * 设施布局 + 网格 A* 寻路 + 六关状态派生 + 营业时段判定。
 * 纯函数、无副作用、不读环境。3D 只读投影：不新增持久化字段；
 * 人物坐标/镜头/动画/NPC 均为页面内存态，刷新即重置。
 */
import type { MerchantStore, MerchantLevelId, BusinessHour } from "./types";
import { LEVELS, getLevelReadiness, getEffectiveCompletedLevels } from "./game";

export interface Vec2 {
  x: number;
  z: number;
}

export interface RectObstacle {
  x: number;
  z: number;
  w: number;
  d: number;
}

export type FacilityJump = MerchantLevelId | "result" | "tasks" | "none";

export interface FacilityDef {
  key: string;
  label: string;
  /** 玩家点击设施后的行走站位（世界坐标） */
  anchor: Vec2;
  /** 到达后动作：关卡表单 / 经营结算 / 任务列表 / 纯说明或场景内交互 */
  jump: FacilityJump;
  /** 家具占地（寻路阻挡 + 键盘移动碰撞） */
  blocks?: RectObstacle[];
}

/** 店平面：x -12..12（24 格），z -8..8（16 格），z+ 为门口方向 */
export const GRID = { cols: 24, rows: 16, minX: -12, minZ: -8 } as const;
export const STORE_BOUNDS = { minX: -12, maxX: 12, minZ: -8, maxZ: 8 } as const;

/** 玩家出生点：店门内侧 */
export const SPAWN: Vec2 = { x: 0, z: 6.5 };

/** 设施布局（坐标为店平面；挂墙件不占地） */
export const FACILITIES: FacilityDef[] = [
  { key: "taskboard", label: "任务板", anchor: { x: -9, z: 6.1 }, jump: "tasks", blocks: [{ x: -9, z: 7.5, w: 1.2, d: 0.6 }] },
  { key: "sign", label: "门头招牌", anchor: { x: 0, z: 6.8 }, jump: 1 },
  { key: "map", label: "选址地图", anchor: { x: 9, z: 5.9 }, jump: 2, blocks: [{ x: 9, z: 7.3, w: 1.2, d: 0.7 }] },
  { key: "fridge", label: "冰箱", anchor: { x: -10, z: -5.8 }, jump: 4, blocks: [{ x: -10, z: -7, w: 1.8, d: 1.4 }] },
  { key: "fryer", label: "炸炉", anchor: { x: -7.5, z: -5.8 }, jump: 4, blocks: [{ x: -7.5, z: -7, w: 2.2, d: 1.4 }] },
  { key: "stove", label: "灶台", anchor: { x: -5, z: -5.8 }, jump: 3, blocks: [{ x: -5, z: -7, w: 2, d: 1.4 }] },
  { key: "schedule", label: "排班板", anchor: { x: -2.8, z: -5.8 }, jump: 3 },
  { key: "sink", label: "洗菜池", anchor: { x: -2.8, z: -5.8 }, jump: "none", blocks: [{ x: -2.8, z: -7, w: 1.6, d: 1.4 }] },
  { key: "menu", label: "菜单台", anchor: { x: -0.5, z: 2.4 }, jump: 4, blocks: [{ x: -0.5, z: 1, w: 8, d: 1 }] },
  { key: "terminal", label: "接单终端", anchor: { x: 7.5, z: 2.7 }, jump: 5, blocks: [{ x: 7.5, z: 1.5, w: 0.9, d: 0.9 }] },
  { key: "shelf", label: "取餐架", anchor: { x: 6, z: 3.7 }, jump: 6, blocks: [{ x: 6, z: 5, w: 3, d: 1 }] },
  { key: "screen", label: "经营看板", anchor: { x: 1, z: -6.2 }, jump: "result" },
  { key: "lamp", label: "吊灯", anchor: { x: -4, z: -1.1 }, jump: "none" },
];

/** 纯装饰占地（绿植），不参与点击 */
export const DECOR_BLOCKS: RectObstacle[] = [
  { x: -11.3, z: 7.3, w: 0.8, d: 0.8 },
  { x: 11.3, z: -7.3, w: 0.8, d: 0.8 },
];

/** 全部碰撞矩形（设施 + 装饰），键盘直移用 */
export const ALL_OBSTACLES: RectObstacle[] = [
  ...FACILITIES.flatMap((f) => f.blocks ?? []),
  ...DECOR_BLOCKS,
];

const cellKey = (cx: number, cz: number) => `${cx},${cz}`;

export function worldToCell(p: Vec2): { cx: number; cz: number } {
  return {
    cx: Math.min(GRID.cols - 1, Math.max(0, Math.floor(p.x - GRID.minX))),
    cz: Math.min(GRID.rows - 1, Math.max(0, Math.floor(p.z - GRID.minZ))),
  };
}

export function cellToWorld(cx: number, cz: number): Vec2 {
  return { x: cx + GRID.minX + 0.5, z: cz + GRID.minZ + 0.5 };
}

/** 阻挡格集合：格中心落入（家具占地膨胀 inflate）即阻挡 */
export function buildBlockedCells(extra: RectObstacle[] = [], inflate = 0.45): Set<string> {
  const rects = [...ALL_OBSTACLES, ...extra];
  const blocked = new Set<string>();
  for (let cx = 0; cx < GRID.cols; cx++) {
    for (let cz = 0; cz < GRID.rows; cz++) {
      const c = cellToWorld(cx, cz);
      if (rects.some((r) => Math.abs(c.x - r.x) <= r.w / 2 + inflate && Math.abs(c.z - r.z) <= r.d / 2 + inflate)) {
        blocked.add(cellKey(cx, cz));
      }
    }
  }
  return blocked;
}

/** 被阻挡时环形扩散找最近可行走格 */
export function nearestFreeCell(cell: { cx: number; cz: number }, blocked: Set<string>): { cx: number; cz: number } | null {
  if (!blocked.has(cellKey(cell.cx, cell.cz))) return cell;
  for (let r = 1; r < Math.max(GRID.cols, GRID.rows); r++) {
    for (let dx = -r; dx <= r; dx++) {
      for (let dz = -r; dz <= r; dz++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
        const cx = cell.cx + dx;
        const cz = cell.cz + dz;
        if (cx < 0 || cz < 0 || cx >= GRID.cols || cz >= GRID.rows) continue;
        if (!blocked.has(cellKey(cx, cz))) return { cx, cz };
      }
    }
  }
  return null;
}

const DIRS: Array<[number, number]> = [
  [1, 0], [-1, 0], [0, 1], [0, -1],
  [1, 1], [1, -1], [-1, 1], [-1, -1],
];

/** A* 网格寻路：8 向（禁止切角），返回世界坐标路径点；不可达返回 [] */
export function findPath(from: Vec2, to: Vec2, blocked: Set<string>): Vec2[] {
  const startCell = nearestFreeCell(worldToCell(from), blocked);
  const goalCell = nearestFreeCell(worldToCell(to), blocked);
  if (!startCell || !goalCell) return [];

  const goalKey = cellKey(goalCell.cx, goalCell.cz);
  const startKey = cellKey(startCell.cx, startCell.cz);
  if (startKey === goalKey) return [{ x: to.x, z: to.z }];

  const h = (cx: number, cz: number) => Math.hypot(cx - goalCell.cx, cz - goalCell.cz);
  const gScore = new Map<string, number>([[startKey, 0]]);
  const cameFrom = new Map<string, string>();
  const open: Array<{ cx: number; cz: number; f: number }> = [{ cx: startCell.cx, cz: startCell.cz, f: h(startCell.cx, startCell.cz) }];

  while (open.length > 0) {
    let bi = 0;
    for (let i = 1; i < open.length; i++) if (open[i].f < open[bi].f) bi = i;
    const cur = open.splice(bi, 1)[0];
    const ck = cellKey(cur.cx, cur.cz);
    if (ck === goalKey) {
      const cells: Vec2[] = [];
      let k: string | undefined = ck;
      while (k) {
        const [cx, cz] = k.split(",").map(Number);
        cells.unshift(cellToWorld(cx, cz));
        k = cameFrom.get(k);
      }
      cells[0] = { x: from.x, z: from.z };
      const toCell = worldToCell(to);
      if (toCell.cx === goalCell.cx && toCell.cz === goalCell.cz) {
        cells[cells.length - 1] = { x: to.x, z: to.z };
      }
      return cells;
    }
    const curG = gScore.get(ck)!;
    for (const [dx, dz] of DIRS) {
      const nx = cur.cx + dx;
      const nz = cur.cz + dz;
      if (nx < 0 || nz < 0 || nx >= GRID.cols || nz >= GRID.rows) continue;
      const nk = cellKey(nx, nz);
      if (blocked.has(nk)) continue;
      if (dx !== 0 && dz !== 0) {
        if (blocked.has(cellKey(cur.cx + dx, cur.cz)) || blocked.has(cellKey(cur.cx, cur.cz + dz))) continue;
      }
      const ng = curG + (dx !== 0 && dz !== 0 ? Math.SQRT2 : 1);
      if (ng < (gScore.get(nk) ?? Infinity)) {
        gScore.set(nk, ng);
        cameFrom.set(nk, ck);
        open.push({ cx: nx, cz: nz, f: ng + h(nx, nz) });
      }
    }
  }
  return [];
}

function hitsRect(p: Vec2, r: RectObstacle, radius: number): boolean {
  return (
    Math.abs(p.x - r.x) <= r.w / 2 + radius &&
    Math.abs(p.z - r.z) <= r.d / 2 + radius
  );
}

/** 键盘直移：归一化斜向 + 边界裁剪 + 障碍碰撞（分轴滑动） */
export function nextPosition(
  p: Vec2,
  input: { x: number; z: number },
  speed: number,
  delta: number,
  obstacles: RectObstacle[],
  radius = 0.32,
): Vec2 {
  const len = Math.hypot(input.x, input.z);
  const scale = len > 1 ? 1 / len : 1;
  const step = Math.min(delta, 0.05) * speed;
  const nx = p.x + input.x * scale * step;
  const nz = p.z + input.z * scale * step;
  const clamped = {
    x: Math.max(STORE_BOUNDS.minX, Math.min(STORE_BOUNDS.maxX, nx)),
    z: Math.max(STORE_BOUNDS.minZ, Math.min(STORE_BOUNDS.maxZ, nz)),
  };
  if (!obstacles.some((o) => hitsRect(clamped, o, radius))) return clamped;
  // 分轴滑动：撞上障碍时保留无碰撞的那一轴
  const tryX = { x: clamped.x, z: p.z };
  if (!obstacles.some((o) => hitsRect(tryX, o, radius))) return tryX;
  const tryZ = { x: p.x, z: clamped.z };
  if (!obstacles.some((o) => hitsRect(tryZ, o, radius))) return tryZ;
  return p;
}

export function hasArrived(p: Vec2, target: Vec2, eps = 0.25): boolean {
  return Math.hypot(p.x - target.x, p.z - target.z) <= eps;
}

/** 营业时段：lunch 10-14 / dinner 17-21 / lateNight 21-1；未配置默认营业 */
const HOUR_RANGE: Record<BusinessHour, [number, number]> = {
  lunch: [10, 14],
  dinner: [17, 21],
  lateNight: [21, 25],
};

export function isBusinessHour(hours: BusinessHour[] | undefined, hour: number): boolean {
  if (!hours || hours.length === 0) return true;
  const h = ((hour % 24) + 24) % 24;
  return hours.some((b) => {
    const [s, e] = HOUR_RANGE[b];
    if (b === "lateNight") return h >= 21 || h < 1;
    return h >= s && h < e;
  });
}

const MAX_STAFF_VISUAL = 5;
const MAX_RIDERS_VISUAL = 6;

function staffVisualCount(store: MerchantStore): number {
  const total = store.staffing.base.reduce((s, m) => s + (m.count || 0), 0);
  return Math.max(0, Math.min(total, MAX_STAFF_VISUAL));
}

function riderVisualCount(store: MerchantStore): number {
  if (store.sales.length === 0) return 0;
  const peak = store.sales.reduce((a, p) => Math.max(a, (p.naturalOrders || 0) + (p.promotionOrders || 0)), 0);
  if (peak <= 0) return 0;
  return Math.max(0, Math.min(Math.ceil(peak / 200), MAX_RIDERS_VISUAL));
}

export interface LevelStatus {
  level: MerchantLevelId;
  name: string;
  goal: string;
  ready: boolean;
  completed: boolean;
  completedTasks: number;
  totalTasks: number;
  missing: string[];
}

export interface StoreScene {
  /** 六关任务状态（任务板 / HUD / 场景道具阶段共用） */
  levels: LevelStatus[];
  effectiveLevels: MerchantLevelId[];
  growthStage: number;
  caps: { staff: number; riders: number };
}

export function deriveStoreScene(store: MerchantStore): StoreScene {
  const effective = getEffectiveCompletedLevels(store);
  const done = new Set(effective);
  const levels: LevelStatus[] = LEVELS.map((meta) => {
    const r = getLevelReadiness(store, meta.id);
    return {
      level: meta.id,
      name: meta.name,
      goal: meta.goal,
      ready: r.ready,
      completed: done.has(meta.id),
      completedTasks: r.completedTasks,
      totalTasks: r.totalTasks,
      missing: r.missing,
    };
  });
  return {
    levels,
    effectiveLevels: effective,
    growthStage: effective.length,
    caps: { staff: staffVisualCount(store), riders: riderVisualCount(store) },
  };
}
