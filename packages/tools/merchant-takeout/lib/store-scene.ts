/**
 * 外卖开店模拟器 — 3D 店铺场景纯派生层 v3
 * 按真实店铺平面图布局：前厅 / 后厨以隔墙分隔（出餐口传菜窗 + 门洞），
 * 含厕所间、仓库间、堂食区、骑手等候凳；店外延伸人行道（可走出看外观）。
 * 骑手动线严格锁定前厅与店外；店员经门洞往返；网格 A* 统一覆盖内外。
 * 纯函数、无副作用、不读环境；3D 只读投影，不新增持久化字段。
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

/** 场景内直接交互（不弹面板）：浇水/喂猫/落座/擦桌/开关灯/开关门 */
export type FacilityAction = "water" | "feed" | "sit" | "wipe" | "toggle-light" | "toggle-door";

/** 可开关门定义（方向向量驱动，杜绝轴推导歧义） */
export interface DoorDef {
  key: string;
  label: string;
  /** 铰链世界坐标（门板绕此点旋转） */
  hinge: Vec2;
  /** 门板宽（沿门洞方向） */
  width: number;
  /** 闭合方向单位向量：闭合时门板从铰链指向此方向 */
  closedDir: Vec2;
  /** 打开方向单位向量：开门后门板从铰链指向此方向（= closedDir 旋转 ±90°，指向房间内部） */
  openDir: Vec2;
  /** 关闭状态寻路障碍矩形 */
  closedBlock: RectObstacle;
  /** 点击门走到此站位 */
  anchor: Vec2;
}

/** 厕所门（洞 x -1.7..-0.3，z=-6.4）：闭合向 +x 覆盖洞，打开向 -z 进厕所内部 */
export const DOOR_TOILET: DoorDef = {
  key: "toilet-door",
  label: "厕所门",
  hinge: { x: -1.7, z: -6.4 },
  width: 1.4,
  closedDir: { x: 1, z: 0 },
  openDir: { x: 0, z: -1 },
  closedBlock: { x: -1.0, z: -6.4, w: 1.4, d: 0.24 },
  anchor: { x: -1.0, z: -5.9 },
};

/** 仓库门（洞 z 2.9..4.3，x=1.9）：铰链前端 z=4.3，闭合向 -z 覆盖洞，打开向 +x 进仓库内部 */
export const DOOR_WAREHOUSE: DoorDef = {
  key: "warehouse-door",
  label: "仓库门",
  hinge: { x: 1.9, z: 4.3 },
  width: 1.4,
  closedDir: { x: 0, z: -1 },
  openDir: { x: 1, z: 0 },
  closedBlock: { x: 1.9, z: 3.6, w: 0.24, d: 1.4 },
  anchor: { x: 1.4, z: 3.6 },
};

export const DOORS: DoorDef[] = [DOOR_TOILET, DOOR_WAREHOUSE];

/** 门板末端点（闭合/打开状态） */
export function doorEndpoint(def: DoorDef, open: boolean): Vec2 {
  const dir = open ? def.openDir : def.closedDir;
  return { x: def.hinge.x + dir.x * def.width, z: def.hinge.z + dir.z * def.width };
}

/** 门板基础 yaw（three.js Y 轴旋转：本地 +X → (cosθ,0,-sinθ)；对准 dir 即 atan2(-dz,dx)） */
export function doorYaw(def: DoorDef, open: boolean): number {
  const dir = open ? def.openDir : def.closedDir;
  return Math.atan2(-dir.z, dir.x);
}

export interface FacilityDef {
  key: string;
  label: string;
  /** 玩家点击设施后的行走站位（世界坐标） */
  anchor: Vec2;
  /** 到达后动作：关卡表单 / 经营结算 / 任务列表 / 纯说明 */
  jump: FacilityJump;
  /** 场景内直接动作（优先于面板） */
  action?: FacilityAction;
  /** 家具占地（寻路阻挡 + 键盘移动碰撞） */
  blocks?: RectObstacle[];
}

/** 世界尺寸：1 单位 = 0.5m。店内 x -3.5..3.5（3.5m 宽），z -9..9（9m 深）；店外人行道 z 9..12.5 */
export const GRID = { cols: 18, rows: 44, minX: -4.5, minZ: -9, cell: 0.5 } as const;
export const STORE_BOUNDS = { minX: -4.4, maxX: 4.4, minZ: -8.9, maxZ: 12.4 } as const;

/** 玩家出生点：入户门内侧 */
export const SPAWN: Vec2 = { x: 0, z: 8.2 };

/* ── 墙体段（纯矩形，同时作为视觉与寻路障碍；门洞 = 段间空隙） ── */
export const WALLS: RectObstacle[] = [
  // 外墙：后墙 / 左墙 / 右墙（z -9..9）
  { x: 0, z: -9.12, w: 7.4, d: 0.24 },
  { x: -3.62, z: 0, w: 0.24, d: 18.24 },
  { x: 3.62, z: 0, w: 0.24, d: 18.24 },
  // 前墙（z=9）：入户门洞 x -0.9..0.9，两侧橱窗
  { x: -2.2, z: 9.12, w: 2.6, d: 0.24 },
  { x: 2.2, z: 9.12, w: 2.6, d: 0.24 },
  // 后厨隔墙（z=1.4）：出餐口窗台 x -2.6..-1.0（不可穿行），门洞 x 0.2..1.6
  { x: -3.05, z: 1.4, w: 0.9, d: 0.24 },
  { x: -1.8, z: 1.4, w: 1.6, d: 0.24 }, // 出餐口窗台（传菜）
  { x: -0.4, z: 1.4, w: 1.2, d: 0.24 },
  { x: 2.55, z: 1.4, w: 1.9, d: 0.24 },
  // 厕所间（后段左）：右墙 + 前墙（门洞 x -1.7..-0.3）
  { x: -0.3, z: -7.7, w: 0.24, d: 2.6 },
  { x: -2.6, z: -6.4, w: 1.8, d: 0.24 },
  // 仓库间（前厅右）：三面墙（门洞在左墙 z 2.9..4.3）
  { x: 2.7, z: 1.6, w: 1.6, d: 0.24 },
  { x: 2.7, z: 5.2, w: 1.6, d: 0.24 },
  { x: 1.9, z: 2.25, w: 0.24, d: 1.3 },
  { x: 1.9, z: 4.75, w: 0.24, d: 0.9 },
];

/* ── 家具占地 ── */
export const FURNITURE_BLOCKS: RectObstacle[] = [
  // 后厨（右墙一排：灶台 → 水槽 → 工具台；左墙：冰柜、腌制台）
  { x: 2.7, z: -4.2, w: 1.6, d: 3.6 }, // 灶台/炸炉 180×80
  { x: 2.7, z: -1.9, w: 1.6, d: 1.0 }, // 水槽 50×80
  { x: 2.7, z: 0.4, w: 1.6, d: 1.6 }, // 工具台 80×80
  { x: -2.8, z: -2.2, w: 1.4, d: 2.4 }, // 冰柜 120×70
  { x: -2.7, z: 0.35, w: 1.6, d: 1.9 }, // 腌制台 180×80
  { x: -3.1, z: -5.8, w: 0.6, d: 0.6 }, // 后厨绿植
  // 前厅
  { x: -1.7, z: 4.4, w: 3.6, d: 1.2 }, // 收银打包台 180×60
  { x: -1.6, z: 7.1, w: 2.4, d: 2.0 }, // 堂食餐桌 120×100
  { x: 2.9, z: 5.6, w: 0.7, d: 0.7 }, // 骑手凳 1
  { x: 2.9, z: 6.4, w: 0.7, d: 0.7 }, // 骑手凳 2
  { x: 2.9, z: 7.2, w: 0.7, d: 0.7 }, // 骑手凳 3
  { x: 3.1, z: 8.4, w: 0.6, d: 0.6 }, // 前厅绿植
  { x: 3.0, z: 4.4, w: 0.9, d: 1.4 }, // 仓库货架
  // 店外
  { x: -2.8, z: 10.5, w: 0.7, d: 0.5 }, // 门口立牌
  { x: 4.2, z: 10.6, w: 1.0, d: 1.8 }, // 停放的骑手车（示意）
];

export const ALL_OBSTACLES: RectObstacle[] = [...WALLS, ...FURNITURE_BLOCKS];

/** 出餐口位置（隔墙传菜窗中心） */
export const WINDOW_PASS: Vec2 = { x: -1.8, z: 1.4 };
/** 出餐口后厨侧（厨师放餐位） */
export const KITCHEN_PASS: Vec2 = { x: -1.8, z: 0.9 };
/** 出餐口前厅侧（出餐员取餐位） */
export const HALL_PASS: Vec2 = { x: -1.8, z: 2.3 };
/** 收银打包位（出餐员装袋贴单） */
export const PACKING: Vec2 = { x: -1.7, z: 5.5 };
/** 骑手取餐位（收银台前） */
export const RIDER_PICKUP: Vec2 = { x: -1.5, z: 5.7 };
/** 后厨→前厅唯一门洞中心 */
export const KITCHEN_DOOR: Vec2 = { x: 0.9, z: 1.4 };
/** 门洞封堵矩形（骑手/出餐员寻路图中封死后厨） */
export const KITCHEN_DOOR_SEAL: RectObstacle = { x: 0.9, z: 1.4, w: 1.5, d: 0.3 };
/** 入户门中心 */
export const ENTRANCE: Vec2 = { x: 0, z: 9 };

/** 后厨工位路线（接单后依次：冰柜取料→腌制→灶台→出餐口放餐） */
export const COOK_STATIONS: Vec2[] = [
  { x: -1.4, z: -2.2 }, // 冰柜
  { x: -1.3, z: 0.35 }, // 腌制台
  { x: 1.2, z: -4.2 }, // 灶台
  KITCHEN_PASS, // 出餐口后厨侧
];

/** 前厅/后厨分界（z 轴）：骑手永不小于此值 */
export const HALL_DIVIDE_Z = 1.4;

/** 设施清单（含场景直交互动作） */
export const FACILITIES: FacilityDef[] = [
  { key: "taskboard", label: "任务板", anchor: { x: -2.4, z: 2.9 }, jump: "tasks" },
  { key: "sign", label: "门头招牌", anchor: { x: 0, z: 7.4 }, jump: 1 },
  { key: "map", label: "选址地图", anchor: { x: 1.8, z: 7.9 }, jump: 2 },
  { key: "screen", label: "经营看板", anchor: { x: 0, z: 8.0 }, jump: "result" },
  { key: "cashier", label: "收银打包台", anchor: { x: -1.7, z: 5.5 }, jump: 4 },
  { key: "menu", label: "今日菜单", anchor: { x: -1.7, z: 5.5 }, jump: 4 },
  { key: "terminal", label: "接单终端", anchor: { x: -0.6, z: 5.5 }, jump: 5 },
  { key: "window", label: "出餐口", anchor: { x: -1.8, z: 2.3 }, jump: "none" },
  { key: "fridge", label: "冰柜", anchor: { x: -1.4, z: -2.2 }, jump: 4 },
  { key: "prep", label: "腌制台", anchor: { x: -1.3, z: 0.35 }, jump: 4 },
  { key: "stove", label: "灶台", anchor: { x: 1.2, z: -4.2 }, jump: 4 },
  { key: "sink", label: "水槽", anchor: { x: 1.2, z: -1.9 }, jump: "none" },
  { key: "tools", label: "工具台", anchor: { x: 1.2, z: 0.4 }, jump: 3 },
  { key: "schedule", label: "排班板", anchor: { x: 1.4, z: -5.2 }, jump: 3 },
  { key: "warehouse", label: "仓库", anchor: { x: 1.4, z: 3.6 }, jump: 3 },
  { key: "toilet", label: "厕所", anchor: { x: -1.0, z: -5.8 }, jump: "none" },
  { key: "toilet-door", label: "厕所门", anchor: DOOR_TOILET.anchor, jump: "none", action: "toggle-door" },
  { key: "warehouse-door", label: "仓库门", anchor: DOOR_WAREHOUSE.anchor, jump: "none", action: "toggle-door" },
  { key: "lamp", label: "吊灯", anchor: { x: 0.5, z: -1.6 }, jump: "none", action: "toggle-light" },
  { key: "lamp2", label: "吊灯", anchor: { x: 0.5, z: 6.3 }, jump: "none", action: "toggle-light" },
  { key: "plant", label: "绿植", anchor: { x: 2.4, z: 8.4 }, jump: "none", action: "water" },
  { key: "plant2", label: "绿植", anchor: { x: -2.4, z: -5.8 }, jump: "none", action: "water" },
  { key: "table", label: "餐桌", anchor: { x: -1.6, z: 5.5 }, jump: "none", action: "wipe" },
  { key: "stool", label: "凳子", anchor: { x: 1.9, z: 6.4 }, jump: "none", action: "sit" },
  { key: "cat", label: "流浪猫", anchor: { x: 2.4, z: 11.4 }, jump: "none", action: "feed" },
  { key: "parking", label: "骑手停车", anchor: { x: 3.2, z: 10.4 }, jump: "none" },
];

/* ── NPC 动线 ── */
/** 后厨店员巡逻点（全部 z < 1.4，不越隔墙） */
export const KITCHEN_WPS: Vec2[] = [
  { x: 0, z: -5.5 },
  { x: 0.5, z: -3.0 },
  { x: 0, z: -0.5 },
  { x: -1.4, z: -2.2 },
  { x: 1.2, z: -4.2 },
  { x: -1.3, z: 0.35 },
];

/** 出餐员巡逻点（前厅 + 出餐口，不进后厨作业区） */
export const EXPEDITOR_WPS: Vec2[] = [
  { x: -0.6, z: 5.6 },
  { x: -1.8, z: 2.6 },
  { x: 0.5, z: 6.3 },
];

/** 骑手等候凳（前厅右侧） */
export const RIDER_STOOLS: Vec2[] = [
  { x: 2.9, z: 5.6 },
  { x: 2.9, z: 6.4 },
  { x: 2.9, z: 7.2 },
];

/** 骑手站立等候位（出餐口旁） */
export const RIDER_STAND: Vec2 = { x: -1.4, z: 2.8 };

/** 骑手动线（严格前厅 + 店外；含进门/出门路径点） */
export const RIDER_ROUTE = {
  streetIn: { x: 0, z: 10.8 },
  hallIn: { x: 0, z: 8.2 },
  window: { x: -1.8, z: 2.4 },
  streetOut: { x: 0, z: 10.8 },
} as const;

/** 骑手车停放位（店外路边） */
export const PARK_SPOTS: Vec2[] = [
  { x: 4.2, z: 10.6 },
  { x: -4.0, z: 10.6 },
  { x: 4.2, z: 9.8 },
];

/** 街区路人动线（人行道内往返；落在 GRID 可达区、避开立牌与停车区，玩家可走近交谈） */
export const SIDEWALK_ROUTES: Vec2[][] = [
  [{ x: -3.2, z: 9.8 }, { x: 3.2, z: 9.8 }],
  [{ x: -3.2, z: 11.9 }, { x: 3.2, z: 11.9 }],
  [{ x: 1.4, z: 9.8 }, { x: 1.4, z: 11.9 }],
];

const cellKey = (cx: number, cz: number) => `${cx},${cz}`;

export function worldToCell(p: Vec2): { cx: number; cz: number } {
  return {
    cx: Math.min(GRID.cols - 1, Math.max(0, Math.floor((p.x - GRID.minX) / GRID.cell))),
    cz: Math.min(GRID.rows - 1, Math.max(0, Math.floor((p.z - GRID.minZ) / GRID.cell))),
  };
}

export function cellToWorld(cx: number, cz: number): Vec2 {
  return {
    x: GRID.minX + (cx + 0.5) * GRID.cell,
    z: GRID.minZ + (cz + 0.5) * GRID.cell,
  };
}

/** 阻挡格集合：格中心落入（障碍膨胀 inflate）即阻挡 */
export function buildBlockedCells(extra: RectObstacle[] = [], inflate = 0.3): Set<string> {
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
  radius = 0.28,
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
  const tryX = { x: clamped.x, z: p.z };
  if (!obstacles.some((o) => hitsRect(tryX, o, radius))) return tryX;
  const tryZ = { x: p.x, z: clamped.z };
  if (!obstacles.some((o) => hitsRect(tryZ, o, radius))) return tryZ;
  return p;
}

export function hasArrived(p: Vec2, target: Vec2, eps = 0.25): boolean {
  return Math.hypot(p.x - target.x, p.z - target.z) <= eps;
}

/** 点击目标钳制到可行走边界（防止把角色引出寻路网格） */
export function clampWalkTarget(p: Vec2): Vec2 {
  return {
    x: Math.max(STORE_BOUNDS.minX, Math.min(STORE_BOUNDS.maxX, p.x)),
    z: Math.max(STORE_BOUNDS.minZ, Math.min(STORE_BOUNDS.maxZ, p.z)),
  };
}

/** 骑手/出餐员寻路图：封死后厨门洞（保证永不进后厨） */
export function buildHallBlockedCells(): Set<string> {
  return buildBlockedCells([KITCHEN_DOOR_SEAL]);
}

/** 后厨店员寻路图：同样封门（专职厨师不进前厅） */
export function buildKitchenBlockedCells(): Set<string> {
  return buildBlockedCells([KITCHEN_DOOR_SEAL]);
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
    if (b === "lateNight") return h >= 21 || h < 1;
    const [s, e] = HOUR_RANGE[b];
    return h >= s && h < e;
  });
}

const MAX_STAFF_VISUAL = 5;
const MAX_RIDERS_VISUAL = 6;

/** 代表月订单量（12 个月中位数；不足取均值） */
export function representativeMonthlyOrders(store: MerchantStore): number {
  const orders = store.sales.map((p) => (p.naturalOrders || 0) + (p.promotionOrders || 0));
  if (orders.length === 0) return 0;
  const sorted = [...orders].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  return median;
}

/**
 * 3D 可视人员：基础 + 最高已触发档累计成员（与财务 laborCost 口径一致）
 * 代表月中位订单量决定触发档；基础人员为出餐/前厅，档位人员为后厨制作
 */
function staffVisualCount(store: MerchantStore): number {
  const base = store.staffing.base.reduce((s, m) => s + (m.count || 0), 0);
  const orders = representativeMonthlyOrders(store);
  const sorted = [...store.staffing.tiers].sort((a, b) => a.minMonthlyOrders - b.minMonthlyOrders);
  let top: (typeof sorted)[number] | null = null;
  for (const t of sorted) if (t.minMonthlyOrders <= orders) top = t;
  const tierCount = top ? top.members.reduce((s, m) => s + (m.count || 0), 0) : 0;
  return Math.max(0, Math.min(base + tierCount, MAX_STAFF_VISUAL));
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
