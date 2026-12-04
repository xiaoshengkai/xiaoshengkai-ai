"use client";

import { useEffect, useRef } from "react";
import * as THREE from "three";
import type { MerchantStore, SceneProgress } from "../../lib/types";
import {
  ALL_OBSTACLES,
  COOK_STATIONS,
  DOORS,
  doorYaw,
  EXPEDITOR_WPS,
  FACILITIES,
  HALL_PASS,
  KITCHEN_PASS,
  KITCHEN_WPS,
  PACKING,
  PARK_SPOTS,
  RIDER_PICKUP,
  RIDER_STAND,
  RIDER_STOOLS,
  SIDEWALK_ROUTES,
  SPAWN,
  WALLS,
  WINDOW_PASS,
  buildBlockedCells,
  clampWalkTarget,
  KITCHEN_DOOR_SEAL,
  deriveStoreScene,
  findPath,
  isBusinessHour,
  nextPosition,
  type Vec2,
} from "../../lib/store-scene";
import type { NeighborhoodShop, StreetNpc } from "../../lib/neighborhood";
import * as P from "./scene-props";

export interface OrderStats {
  making: number;
  packing: number;
  waitingPickup: number;
  riders: number;
}

export interface StoreScene3DProps {
  store: MerchantStore;
  /** 表单抽屉/面板打开时禁用场景输入 */
  interactive: boolean;
  /** 走到设施后的回调（面板/表单） */
  onOpenFacility: (key: string) => void;
  onHover?: (label: string | null) => void;
  onWebglError?: () => void;
  onOrderStats?: (stats: OrderStats) => void;
  onFirstInteract?: () => void;
  /** 趣味进度持久化回调（喂猫/浇水完成后由 Workbench 走 setStore→自动保存） */
  onSceneProgress?: (updater: (prev: SceneProgress) => SceneProgress) => void;
  /** 附近真实街区（高德 POI 压缩映射，仅当前会话内存态） */
  neighborhood?: NeighborhoodShop[];
  /** 街区路人（身份来自客群构成/POI 推断） */
  streetNpcs?: StreetNpc[];
  /** 走到路人后打开聊天 */
  onOpenNpc?: (npc: StreetNpc) => void;
  /** 聊天中的路人（暂停行走） */
  activeNpcId?: string | null;
}

/* ── 订单 ── */
type OrderPhase =
  | "received" // 已接单待制作
  | "cooking" // 后厨制作中
  | "atWindow" // 已放到出餐口（后厨侧）
  | "packing" // 出餐员取餐打包中
  | "ready" // 已放到收银台待骑手取
  | "pickedUp" // 骑手已取袋
  | "completed"; // 骑手离场，订单完结

interface GameOrder {
  id: number;
  phase: OrderPhase;
  rider: RiderNpc | null;
  /** 炸制后段生成骑手的时刻 */
  riderSpawnAt?: number;
}

/* ── NPC 路由步骤 ── */
type NpcMap = "kitchen" | "hall" | "full";

interface RouteStep {
  target: Vec2;
  workMs: number;
  map: NpcMap;
  onWorkDone?: (order: GameOrder) => void;
}

interface StaffNpc {
  parts: P.CharacterParts;
  pos: Vec2;
  /** null = 本步尚未寻路；[] = 不可达（原地完成，绝不穿墙） */
  path: Vec2[] | null;
  pathIdx: number;
  speed: number;
  phase: "idle" | "walk" | "work";
  route: RouteStep[];
  routeIdx: number;
  workUntil: number;
  order: GameOrder | null;
  idleTarget: Vec2 | null;
  /** 单人店：同一人完成后厨 + 出餐打包 */
  solo: boolean;
  /** 专职出餐员（只在前厅） */
  expeditor: boolean;
}

interface RiderNpc {
  root: THREE.Group;
  scooter: THREE.Group;
  wheels: THREE.Mesh[];
  parts: P.CharacterParts;
  pos: Vec2;
  path: Vec2[];
  pathIdx: number;
  bag: THREE.Mesh;
  phase: "ridingIn" | "walkIn" | "waiting" | "pickup" | "walkOut" | "ridingOut";
  streetWps: Vec2[];
  workUntil: number;
  wheelRot: number;
  stool: number;
  spotIdx: number;
  order: GameOrder;
  parkedScooter: THREE.Group | null;
}

/** 街区路人（走完一条人行道直接消失，随机路线/方向再次出现；被点击/聊天时暂停） */
interface WalkerNpcState {
  npc: StreetNpc;
  parts: P.CharacterParts;
  pos: Vec2;
  /** 本次行走的路线（可为反转副本，重生时随机重选） */
  route: Vec2[];
  /** 当前目标路点下标 */
  wpIdx: number;
  speed: number;
  /** walking → gone（走完直接消失，等待重生）→ walking */
  phase: "walking" | "gone";
  nextSpawnAt: number;
}

interface PlantState {
  group: THREE.Group;
  foliage: THREE.Mesh;
  pos: Vec2;
  wilted: boolean;
  key: "hall" | "kitchen";
}

interface CatState {
  group: THREE.Group;
  head: THREE.Group;
  tail: THREE.Mesh;
  active: boolean;
  state: "sit" | "eat" | "lie";
  stateUntil: number;
}

type ViewMode = "interior" | "exterior";

interface DoorState {
  def: (typeof DOORS)[number];
  pivot: THREE.Group;
  open: boolean;
  /** 手动固定状态（点击后保持），null = 回到自动模式 */
  pinned: boolean | null;
  /** 当前开合旋转量（0=闭合 …1=全开，乘 π/2） */
  t: number;
  /** 开门旋转符号（+1 / -1，由 closedDir→openDir 的旋转方向决定） */
  swingSign: number;
}

interface Engine {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  raycaster: THREE.Raycaster;
  clickables: THREE.Object3D[];
  staticClickables: THREE.Object3D[];
  blockers: THREE.Object3D[]; // 墙体/屋顶：射线遮挡
  dynamics: THREE.Group;
  floorMeshes: THREE.Mesh[];
  roof: THREE.Group;
  player: P.CharacterParts;
  targetRing: THREE.Mesh;
  steam: THREE.Mesh[];
  steamAnchor: THREE.Vector3;
  waterDrops: THREE.Mesh[];
  fridgeDoor: THREE.Group;
  fryBasket: THREE.Group;
  windowBags: THREE.Group;
  diningTrash: THREE.Group;
  cat: CatState;
  bowl: THREE.Group;
  plants: PlantState[];
  staffs: StaffNpc[]; // 含出餐员/厨师/单人兼任
  riders: RiderNpc[];
  orders: GameOrder[];
  nextOrderId: number;
  hemi: THREE.HemisphereLight;
  sun: THREE.DirectionalLight;
  interiorLights: THREE.PointLight[];
  lampMats: THREE.MeshLambertMaterial[];
  streetLampMats: THREE.MeshLambertMaterial[];
  shopWindowMats: THREE.MeshLambertMaterial[];
  windowMats: THREE.MeshLambertMaterial[];
  glowMats: THREE.MeshLambertMaterial[];
  signMat: THREE.MeshLambertMaterial | null;
  viewMode: ViewMode;
  orbit: { theta: number; phi: number; radius: number };
  extOrbit: { theta: number; phi: number; radius: number };
  clock: { last: number; walkT: number };
  simNow: number; // 模拟时钟：仅在可见帧推进
  orderSpawnAt: number;
  ambientNextAt: number;
  lightsOverride: boolean | null;
  playerSitting: boolean;
  playerActionUntil: number;
  playerAction: string | null;
  reduced: boolean;
  disposed: boolean;
  stats: OrderStats;
  dynSig: string | null;
  staffCount: number;
  fullBlocked: Set<string>;
  hallBlocked: Set<string>;
  kitchenBlocked: Set<string>;
  doors: DoorState[];
  /** 骑手/猫的临时气泡（一次性显示） */
  bubbles: Array<{ group: THREE.Group; mat: THREE.MeshLambertMaterial; until: number }>;
  /** 接单终端小票（每次接单打印一次） */
  receipt: THREE.Group | null;
  /** 餐盒（后厨→出餐口交接视觉） */
  foodBox: THREE.Group;
  /** 附近真实街区（店铺组 + 大地面 + 夜间橱窗发光材质；签名驱动按需重建） */
  neighborhood: THREE.Group;
  neighborhoodGround: THREE.Mesh;
  defaultFarShops: THREE.Object3D[];
  /** 仅真实街区加载时显示的远景（挂街区大地面，降级时悬空故隐藏） */
  neighborhoodOnlyScenery: THREE.Object3D[];
  neighborhoodSig: string | null;
  neighborhoodGlowMats: THREE.MeshLambertMaterial[];
  /** 街区路人（组 + 状态列表；签名驱动按需重建） */
  walkersGroup: THREE.Group;
  walkers: WalkerNpcState[];
  streetNpcSig: string | null;
  /** 玩家正在走向的路人（点击后锁定，防其走开；到达或改道时清空） */
  pendingNpcId: string | null;
}

interface Controller {
  pos: Vec2;
  facing: number;
  path: Vec2[];
  pending: string | null;
  pendingStool: number;
  keys: Set<string>;
  downX: number;
  downY: number;
  dragging: boolean;
  pointers: Map<number, { x: number; y: number }>;
  pinchDist: number;
  walkT: number;
  interacted: boolean;
}

const PLAYER_SPEED = 5.0;
const DEFAULT_ORBIT = { theta: 0, phi: 1.05, radius: 11 };
const EXT_TARGET = new THREE.Vector3(0, 1.7, 2.2);
const DEFAULT_EXT_ORBIT = { theta: 0, phi: 0.42, radius: 16 };

/* 后厨工序时长（随机区间）：冰柜取料 / 腌制 / 灶台烹饪 / 出餐口放置 */
const COOK_WORK_RANGE: Array<[number, number]> = [
  [2000, 3000], // 取料 2-3s
  [3000, 5000], // 腌制 3-5s
  [6000, 10000], // 炸制 6-10s
  [1000, 2000], // 出餐口交接 1-2s
];
/* 出餐员工序（随机区间）：出餐口取餐 / 收银台打包 */
const EXP_WORK_RANGE: Array<[number, number]> = [
  [1000, 2000], // 取餐 1-2s
  [2000, 4000], // 打包贴单 2-4s
];
/* 骑手取袋 */
const PICKUP_WORK_MS = 900;
const randMs = (r: [number, number]) => r[0] + Math.random() * (r[1] - r[0]);

/** 昼夜关键帧：[小时, 天空色, 半球光, 主光, 主光色, 主光位, 夜光因子] */
const DAY_STOPS: Array<[number, number, number, number, number, THREE.Vector3, number]> = [
  [0, 0x0e1a30, 0.3, 0.06, 0x7aa2ff, new THREE.Vector3(0, 20, -10), 1],
  [5, 0x0e1a30, 0.3, 0.06, 0x7aa2ff, new THREE.Vector3(0, 20, -10), 1],
  [7, 0xf5c99a, 0.52, 0.65, 0xffd9a0, new THREE.Vector3(10, 8, 8), 0.35],
  [9, 0xbcd7ee, 0.85, 1.2, 0xfff4e0, new THREE.Vector3(8, 20, 8), 0.05],
  [16, 0xbcd7ee, 0.85, 1.2, 0xfff4e0, new THREE.Vector3(8, 20, 8), 0.05],
  [18, 0xe8a06a, 0.56, 0.8, 0xff9a4d, new THREE.Vector3(-10, 7, 5), 0.45],
  [19.5, 0x26304d, 0.36, 0.18, 0x8fa8d8, new THREE.Vector3(-8, 16, -8), 0.9],
  [21, 0x0e1a30, 0.3, 0.06, 0x7aa2ff, new THREE.Vector3(0, 20, -10), 1],
  [24, 0x0e1a30, 0.3, 0.06, 0x7aa2ff, new THREE.Vector3(0, 20, -10), 1],
];

function lerpAngle(a: number, b: number, t: number): number {
  const d = ((b - a) % (Math.PI * 2) + Math.PI * 3) % (Math.PI * 2) - Math.PI;
  return a + d * t;
}

const dayColorA = new THREE.Color();
const dayColorB = new THREE.Color();
const daySunColor = new THREE.Color();
const daySunPos = new THREE.Vector3();

function daylight(hour: number) {
  const h = ((hour % 24) + 24) % 24;
  let i = 0;
  while (i < DAY_STOPS.length - 1 && DAY_STOPS[i + 1][0] < h) i++;
  const a = DAY_STOPS[i];
  const b = DAY_STOPS[i + 1] ?? DAY_STOPS[i];
  const span = Math.max(0.001, b[0] - a[0]);
  const t = Math.min(1, Math.max(0, (h - a[0]) / span));
  dayColorA.setHex(a[1]);
  dayColorB.setHex(b[1]);
  dayColorA.lerp(dayColorB, t);
  daySunColor.setHex(a[4]);
  daySunColor.lerp(dayColorB.setHex(b[4]), t);
  daySunPos.lerpVectors(a[5], b[5], t);
  return {
    sky: dayColorA,
    hemi: a[2] + (b[2] - a[2]) * t,
    sun: a[3] + (b[3] - a[3]) * t,
    sunColor: daySunColor,
    sunPos: daySunPos,
    glow: a[6] + (b[6] - a[6]) * t,
  };
}

function walkStep(pos: Vec2, target: Vec2, speed: number, dt: number): { pos: Vec2; arrived: boolean } {
  const dx = target.x - pos.x;
  const dz = target.z - pos.z;
  const d = Math.hypot(dx, dz);
  if (d < 0.12) return { pos: { ...target }, arrived: true };
  const step = Math.min(Math.min(dt, 0.05) * speed, d);
  return { pos: { x: pos.x + (dx / d) * step, z: pos.z + (dz / d) * step }, arrived: step >= d };
}

/** 按 phase（0..1）落位到路线某点，返回位置与下一目标路点（路人初始相位） */
function poseOnRoute(route: Vec2[], phase: number): { pos: Vec2; wpIdx: number } {
  if (route.length < 2) return { pos: { ...(route[0] ?? { x: 0, z: 10.5 }) }, wpIdx: 0 };
  let total = 0;
  const segs: number[] = [];
  for (let i = 1; i < route.length; i++) {
    const d = Math.hypot(route[i].x - route[i - 1].x, route[i].z - route[i - 1].z);
    segs.push(d);
    total += d;
  }
  let dist = Math.max(0, Math.min(0.999, phase)) * total;
  for (let i = 0; i < segs.length; i++) {
    if (dist <= segs[i]) {
      const t = segs[i] > 0 ? dist / segs[i] : 0;
      return {
        pos: { x: route[i].x + (route[i + 1].x - route[i].x) * t, z: route[i].z + (route[i + 1].z - route[i].z) * t },
        wpIdx: i + 1,
      };
    }
    dist -= segs[i];
  }
  return { pos: { ...route[route.length - 1] }, wpIdx: route.length - 1 };
}

export default function StoreScene3D({
  store,
  interactive,
  onOpenFacility,
  onHover,
  onWebglError,
  onOrderStats,
  onFirstInteract,
  onSceneProgress,
  neighborhood = [],
  streetNpcs = [],
  onOpenNpc,
  activeNpcId = null,
}: StoreScene3DProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<Engine | null>(null);
  const controllerRef = useRef<Controller>({
    pos: { ...SPAWN },
    facing: Math.PI,
    path: [],
    pending: null,
    pendingStool: -1,
    keys: new Set(),
    downX: -1,
    downY: -1,
    dragging: false,
    pointers: new Map(),
    pinchDist: 0,
    walkT: 0,
    interacted: false,
  });
  const storeRef = useRef(store);
  storeRef.current = store;
  const interactiveRef = useRef(interactive);
  interactiveRef.current = interactive;
  const onOpenFacilityRef = useRef(onOpenFacility);
  onOpenFacilityRef.current = onOpenFacility;
  const onHoverRef = useRef(onHover);
  onHoverRef.current = onHover;
  const onWebglErrorRef = useRef(onWebglError);
  onWebglErrorRef.current = onWebglError;
  const onOrderStatsRef = useRef(onOrderStats);
  onOrderStatsRef.current = onOrderStats;
  const onFirstInteractRef = useRef(onFirstInteract);
  onFirstInteractRef.current = onFirstInteract;
  const onSceneProgressRef = useRef(onSceneProgress);
  onSceneProgressRef.current = onSceneProgress;
  const onOpenNpcRef = useRef(onOpenNpc);
  onOpenNpcRef.current = onOpenNpc;
  const activeNpcIdRef = useRef<string | null>(activeNpcId);
  activeNpcIdRef.current = activeNpcId;

  /* ════════ 初始化（一次） ════════ */
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true });
    } catch {
      onWebglErrorRef.current?.();
      return;
    }
    renderer.domElement.addEventListener("webglcontextlost", (e) => {
      e.preventDefault();
      onWebglErrorRef.current?.();
    });

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xbcd7ee);
    const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 160);

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    renderer.domElement.style.display = "block";
    renderer.domElement.style.touchAction = "none";
    container.appendChild(renderer.domElement);

    const reduced =
      typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    // 灯光
    const hemi = new THREE.HemisphereLight(0xfff8e7, 0xb8a890, 0.8);
    scene.add(hemi);
    const sun = new THREE.DirectionalLight(0xfff4e0, 1.1);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    // 覆盖压缩街区环带（半径 ≤48 + 建筑进深）
    sun.shadow.camera.left = -56;
    sun.shadow.camera.right = 56;
    sun.shadow.camera.top = 60;
    sun.shadow.camera.bottom = -60;
    sun.shadow.camera.near = 1;
    sun.shadow.camera.far = 110;
    sun.shadow.bias = -0.0004;
    sun.position.set(8, 20, 8);
    scene.add(sun);
    // 两盏吊灯各自的点光源（位置跟随灯泡世界坐标，不用中心单光源）
    const kitchenLampLight = new THREE.PointLight(0xfff3d6, 0, 8, 1.6);
    kitchenLampLight.position.set(0, P.WALL_H - 1.1, -2.5);
    scene.add(kitchenLampLight);
    const hallLampLight = new THREE.PointLight(0xffd9a0, 0, 8, 1.6);
    hallLampLight.position.set(0, P.WALL_H - 1.1, 6.5);
    scene.add(hallLampLight);

    // 地面 / 墙体 / 屋顶
    const { floorHall, floorKitchen, street, outside } = P.buildFloors();
    scene.add(floorHall, floorKitchen, street, outside);
    const streetLampMats = (outside as unknown as { lampHeadMats: THREE.MeshLambertMaterial[] }).lampHeadMats;
    const shopWindowMats = (outside as unknown as { shopWindowMats: THREE.MeshLambertMaterial[] }).shopWindowMats;
    // 附近真实街区：大地面（默认隐藏）+ 店铺组 + 路人组；默认远景小店在真实街区就绪后隐藏
    const defaultFarShops: THREE.Object3D[] = [];
    outside.children.forEach((o) => {
      if (o.userData?.defaultFarShop) defaultFarShops.push(o);
    });
    const neighborhoodOnlyScenery: THREE.Object3D[] = [];
    outside.children.forEach((o) => {
      if (o.userData?.neighborhoodOnly) neighborhoodOnlyScenery.push(o);
    });
    const neighborhoodGround = P.buildNeighborhoodGround();
    neighborhoodGround.visible = false;
    scene.add(neighborhoodGround);
    const neighborhoodGroup = new THREE.Group();
    scene.add(neighborhoodGroup);
    const walkersGroup = new THREE.Group();
    scene.add(walkersGroup);
    const { group: wallGroup, windowMats } = P.buildWalls(WALLS);
    scene.add(wallGroup);
    const roof = P.buildRoof();
    roof.visible = false;
    scene.add(roof);
    // 墙体与屋顶作为射线遮挡物
    const markOccluder = (o: THREE.Object3D) => o.traverse((x) => (x.userData.occluder = true));
    markOccluder(wallGroup);
    markOccluder(roof);

    // 后厨固定设施
    const fridge = P.buildFridge();
    scene.add(fridge.group);
    const stove = P.buildStove();
    scene.add(stove.group);
    const sink = P.buildSink();
    scene.add(sink.group);
    const prep = P.buildWorktable(false);
    prep.position.set(-2.7, 0, 0.35);
    scene.add(prep);
    const toolsTable = P.buildWorktable(true);
    toolsTable.position.set(2.7, 0, 0.4);
    scene.add(toolsTable);

    // 房间 / 餐桌 / 凳（初始一处待清理垃圾：开门即有擦桌体验）
    const toiletGroup = P.buildToiletRoom();
    const warehouseGroup = P.buildWarehouse();
    scene.add(toiletGroup, warehouseGroup);
    const dining = P.buildDiningTable();
    dining.trash.visible = true;
    scene.add(dining.group);
    const stools: THREE.Group[] = [];
    for (const sz of RIDER_STOOLS) {
      const stool = P.buildWaitStool();
      stool.position.set(sz.x, 0, sz.z);
      scene.add(stool);
      stools.push(stool);
    }

    // 吊灯
    const lampMats: THREE.MeshLambertMaterial[] = [];
    const lampGroups: THREE.Group[] = [];
    for (const [lz, lkey] of [[-2.5, "lamp"], [6.5, "lamp2"]] as Array<[number, string]>) {
      const { group: lg, bulbMat } = P.buildPendantLamp();
      lg.position.set(0, P.WALL_H, lz);
      lg.userData.__lampKey = lkey;
      scene.add(lg);
      lampMats.push(bulbMat);
      lampGroups.push(lg);
    }

    // 绿植 ×2（前厅盆初始缺水：开门即有一次浇水体验）
    const plants: PlantState[] = [];
    for (const pp of [
      { x: 3.1, z: 8.4, wilted: true, key: "hall" as const },
      { x: -3.1, z: -5.8, wilted: false, key: "kitchen" as const },
    ]) {
      const { group, foliage } = P.buildPlant();
      group.position.set(pp.x, 0, pp.z);
      scene.add(group);
      plants.push({ group, foliage, pos: { x: pp.x, z: pp.z }, wilted: pp.wilted, key: pp.key });
      if (pp.wilted) {
        foliage.rotation.z = 0.45;
        (foliage.material as THREE.MeshLambertMaterial).color.setHex(0x7a9368);
      }
    }

    // 猫：开门即可见（门外常驻低亲近度猫；高亲近度后主动靠近店门）
    const cat = P.buildCat();
    cat.group.position.set(2.4, 0, 11.4);
    cat.group.rotation.y = Math.PI / 2;
    scene.add(cat.group);
    const catState: CatState = { ...cat, active: true, state: "sit", stateUntil: Infinity };
    const bowl = P.buildFoodBowl();
    bowl.position.set(2.0, 0, 11.4);
    bowl.visible = false;
    scene.add(bowl);

    // 店外装饰：立牌（随店铺重建）；停车区用隐形命中盒（骑手车按订单动态来去，无常驻车）


    // 出餐口隐形命中盒（静态）
    const windowHit = new THREE.Mesh(
      new THREE.BoxGeometry(1.8, 1.3, 0.7),
      new THREE.MeshBasicMaterial({ visible: false }),
    );
    windowHit.position.set(WINDOW_PASS.x, 1.35, WINDOW_PASS.z);
    scene.add(windowHit);

    // 停车区隐形命中盒（骑手车随订单动态停放，无常驻展示车）
    const parkingHit = new THREE.Mesh(
      new THREE.BoxGeometry(3.4, 1.2, 1.6),
      new THREE.MeshBasicMaterial({ visible: false }),
    );
    parkingHit.position.set(0.1, 0.8, 10.6);
    scene.add(parkingHit);

    // 静态设施注册 facilityKey（v4 回归修复）
    const registerStatic = (key: string, obj: THREE.Object3D) => {
      obj.traverse((o) => {
        o.userData.facilityKey = key;
      });
    };
    registerStatic("fridge", fridge.group);
    registerStatic("stove", stove.group);
    registerStatic("sink", sink.group);
    registerStatic("prep", prep);
    registerStatic("tools", toolsTable);
    registerStatic("toilet", toiletGroup);
    registerStatic("warehouse", warehouseGroup);
    registerStatic("table", dining.group);
    stools.forEach((st) => registerStatic("stool", st));
    registerStatic("plant", plants[0].group);
    registerStatic("plant2", plants[1].group);
    registerStatic("cat", cat.group);
    lampGroups.forEach((lg) => registerStatic(lg.userData.__lampKey as string, lg));
    registerStatic("window", windowHit);
    registerStatic("parking", parkingHit);

    const engine_staticDoorClickables: THREE.Object3D[] = [];
    // 铰链门（厕所 / 仓库）：默认闭合；baseYaw 对准闭合方向
    const doorStates: DoorState[] = [];
    for (const def of DOORS) {
      // closedDir → openDir 的 pivot 旋转符号（叉积；Y 轴旋转右手系下与直觉相反）
      const cross = def.closedDir.x * def.openDir.z - def.closedDir.z * def.openDir.x;
      const swingSign = cross < 0 ? -1 : 1;
      const baseYaw = doorYaw(def, false);
      const { group, pivot } = P.buildHingedDoor(def.width, baseYaw);
      group.position.set(def.hinge.x, 0, def.hinge.z);
      scene.add(group);
      registerStatic(def.key, group);
      doorStates.push({ def, pivot, open: false, pinned: null, t: 0, swingSign });
      engine_staticDoorClickables.push(group);
    }

    // 玩家
    const player = P.buildCharacter({ shirt: P.PALETTE.brand, cap: P.PALETTE.orange, apron: 0xf08c3a });
    player.group.position.set(SPAWN.x, 0, SPAWN.z);
    scene.add(player.group);

    const targetRing = P.buildTargetRing();
    scene.add(targetRing);

    const steam = P.buildSteamPuffs(stove.steamPos);
    for (const s of steam) scene.add(s);
    const waterDrops = P.buildWaterDrops(new THREE.Vector3(3.1, 0.9, 8.4));
    for (const d of waterDrops) scene.add(d);

    // 待取外卖袋（收银台上，视觉）
    const windowBags = new THREE.Group();
    windowBags.position.set(PACKING.x, 0, PACKING.z + 0.35);
    scene.add(windowBags);

    // 餐盒（出餐口交接视觉，随订单显示/隐藏）
    const foodBox = P.buildFoodBox();
    foodBox.position.set(WINDOW_PASS.x, 1.05, WINDOW_PASS.z + 0.15);
    foodBox.visible = false;
    scene.add(foodBox);

    const dynamics = new THREE.Group();
    scene.add(dynamics);

    const engine: Engine = {
      renderer,
      scene,
      camera,
      raycaster: new THREE.Raycaster(),
      clickables: [],
      staticClickables: [
        fridge.group, stove.group, sink.group, prep, toolsTable,
        toiletGroup, warehouseGroup, dining.group, ...stools,
        ...plants.map((pl) => pl.group), cat.group,
        ...lampGroups, windowHit, parkingHit,
        ...engine_staticDoorClickables,
      ],
      blockers: [wallGroup, roof],
      dynamics,
      floorMeshes: [floorHall, floorKitchen, street],
      roof,
      player,
      targetRing,
      steam,
      steamAnchor: stove.steamPos,
      waterDrops,
      fridgeDoor: fridge.door,
      fryBasket: stove.basket,
      windowBags,
      diningTrash: dining.trash,
      cat: catState,
      bowl,
      plants,
      staffs: [],
      riders: [],
      orders: [],
      nextOrderId: 1,
      hemi,
      sun,
      interiorLights: [kitchenLampLight, hallLampLight],
      lampMats,
      streetLampMats,
      shopWindowMats,
      windowMats,
      glowMats: [],
      signMat: null,
      viewMode: "interior",
      orbit: { ...DEFAULT_ORBIT },
      extOrbit: { ...DEFAULT_EXT_ORBIT },
      clock: { last: performance.now(), walkT: 0 },
      simNow: 0,
      orderSpawnAt: 20000 + Math.random() * 10000,
      ambientNextAt: 60000,
      lightsOverride: null,
      playerSitting: false,
      playerActionUntil: 0,
      playerAction: null,
      reduced,
      disposed: false,
      stats: { making: 0, packing: 0, waitingPickup: 0, riders: 0 },
      dynSig: null,
      staffCount: -1,
      fullBlocked: buildBlockedCells(DOORS.map((d) => d.closedBlock)),
      hallBlocked: buildBlockedCells([...DOORS.map((d) => d.closedBlock), KITCHEN_DOOR_SEAL]),
      kitchenBlocked: buildBlockedCells([...DOORS.map((d) => d.closedBlock), KITCHEN_DOOR_SEAL]),
      doors: doorStates,
      bubbles: [],
      receipt: null,
      foodBox,
      neighborhood: neighborhoodGroup,
      neighborhoodGround,
      defaultFarShops,
      neighborhoodOnlyScenery,
      neighborhoodSig: null,
      neighborhoodGlowMats: [],
      walkersGroup,
      walkers: [],
      streetNpcSig: null,
      pendingNpcId: null,
    };
    engine.clickables = [...engine.staticClickables];
    engineRef.current = engine;

    const fit = () => {
      const w = container.clientWidth || 1;
      const h = container.clientHeight || 1;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(container);

    /* ── 输入 ── */
    const pointer = new THREE.Vector2();
    const setPointer = (e: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    };
    const markInteract = () => {
      const c = controllerRef.current;
      if (!c.interacted) {
        c.interacted = true;
        onFirstInteractRef.current?.();
      }
    };

    /* ── 门：开关 + 寻路障碍联动（setDoor 存 engine 供 onArrive 调用） ── */
    /** 角色是否站在门板扫掠区内（铰链→末端线段附近 0.35） */
    const doorBlockedByActor = (def: (typeof DOORS)[number]): boolean => {
      const R = 0.35;
      const pts: Vec2[] = [controllerRef.current.pos];
      for (const n of engine.staffs) pts.push(n.pos);
      for (const r of engine.riders) pts.push(r.pos);
      for (const p of pts) {
        // 点到铰链→末端（闭合线段）距离
        const ex = def.hinge.x + def.closedDir.x * def.width;
        const ez = def.hinge.z + def.closedDir.z * def.width;
        const vx = ex - def.hinge.x;
        const vz = ez - def.hinge.z;
        const len2 = vx * vx + vz * vz || 1e-6;
        let tt = ((p.x - def.hinge.x) * vx + (p.z - def.hinge.z) * vz) / len2;
        tt = Math.max(0, Math.min(1, tt));
        const cx = def.hinge.x + vx * tt;
        const cz = def.hinge.z + vz * tt;
        if (Math.hypot(p.x - cx, p.z - cz) <= R) return true;
      }
      return false;
    };
    const rebuildBlockedMaps = () => {
      const closed = engine.doors.filter((d) => !d.open).map((d) => d.def.closedBlock);
      engine.fullBlocked = buildBlockedCells(closed);
      engine.hallBlocked = buildBlockedCells([...closed, KITCHEN_DOOR_SEAL]);
      engine.kitchenBlocked = buildBlockedCells([...closed, KITCHEN_DOOR_SEAL]);
    };
    void rebuildBlockedMaps;
    const setDoor = (door: DoorState, open: boolean): boolean => {
      if (open === door.open) return true;
      if (!open && doorBlockedByActor(door.def)) return false; // 有人站在门洞内，禁止关门
      door.open = open;
      rebuildBlockedMaps();
      return true;
    };
    (engine as unknown as { setDoor?: typeof setDoor }).setDoor = setDoor;
    const updateDoors = (dt: number) => {
      const autoNear = (def: (typeof DOORS)[number]) => {
        const p = controllerRef.current.pos;
        const b = def.closedBlock;
        return Math.abs(p.x - b.x) <= b.w / 2 + 1.6 && Math.abs(p.z - b.z) <= b.d / 2 + 1.6;
      };
      for (const d of engine.doors) {
        // 未固定的门：靠近自动开，离开自动关
        if (d.pinned === null) {
          const want = autoNear(d.def);
          if (want !== d.open) setDoor(d, want);
        }
        // 动画插值（t: 0=闭合 …1=全开）
        const target = d.open ? 1 : 0;
        const speed = engine.reduced ? 1 : Math.min(1, dt * 9);
        d.t += (target - d.t) * speed;
        if (Math.abs(target - d.t) < 0.01) d.t = target;
        d.pivot.rotation.y = -d.swingSign * d.t * (Math.PI / 2);
      }
    };
    const mapFor = (m: NpcMap): Set<string> =>
      m === "kitchen" ? engine.kitchenBlocked : m === "hall" ? engine.hallBlocked : engine.fullBlocked;

    const walkTo = (target: Vec2, pending: string | null, stoolIdx = -1) => {
      const c = controllerRef.current;
      const t = clampWalkTarget(target);
      const path = findPath(c.pos, t, engine.fullBlocked);
      if (path.length === 0) return false;
      c.path = path;
      c.pending = pending;
      c.pendingStool = stoolIdx;
      // 改道时解除"正在走向的路人"锁定（npc: 前缀则转移锁定）
      engine.pendingNpcId = pending?.startsWith("npc:") ? pending.slice(4) : null;
      targetRing.visible = true;
      targetRing.position.set(t.x, 0.06, t.z);
      return true;
    };

    let lastMoveX = 0;
    let lastMoveY = 0;
    let hoverAt = 0;
    let hoverLabel: string | null = null;

    const firstVisibleHit = (rc: THREE.Raycaster, objects: THREE.Object3D[]): THREE.Intersection | null => {
      for (const hit of rc.intersectObjects(objects, true)) {
        let o: THREE.Object3D | null = hit.object;
        let visible = true;
        while (o) {
          if (!o.visible) {
            visible = false;
            break;
          }
          o = o.parent;
        }
        if (visible) return hit;
      }
      return null;
    };

    /** 设施状态化标签：根据场景实时状态返回互动提示 */
    const facilityStatusLabel = (key: string): string | null => {
      const base = FACILITIES.find((f) => f.key === key)?.label ?? null;
      if (!base) return null;
      switch (key) {
        case "cat": {
          if (!engine.cat.active) return null;
          const catName = storeRef.current.sceneProgress?.cat?.name;
          const name = typeof catName === "string" && catName ? catName : "流浪猫";
          if (engine.cat.state === "eat") return `${name} · 正在吃饭`;
          if (engine.cat.state === "lie") return `${name} · 在休息`;
          return `${name} · 点击喂食`;
        }
        case "plant":
        case "plant2": {
          const idx = key === "plant" ? 0 : 1;
          const plant = engine.plants[idx];
          if (!plant) return base;
          return plant.wilted ? "绿植缺水 · 点击浇水" : "绿植状态良好";
        }
        case "table":
          return engine.diningTrash.visible ? "餐桌待清理 · 点击擦拭" : "餐桌很干净";
        case "stool": {
          const occupied = engine.riders.some((r) => r.stool >= 0 && r.phase === "waiting");
          return occupied ? "凳子（骑手在座）" : "凳子空闲 · 点击坐下";
        }
        case "lamp":
        case "lamp2": {
          const hour = new Date().getHours() + new Date().getMinutes() / 60;
          const glow = daylight(hour).glow;
          const on = engine.lightsOverride ?? glow > 0.45;
          return on ? "吊灯已开 · 点击关闭" : "吊灯已关 · 点击打开";
        }
        default:
          return base;
      }
    };

    const hoverThrottle = (e: PointerEvent) => {
      const now = performance.now();
      if (now - hoverAt < 70) return;
      hoverAt = now;
      setPointer(e);
      const rc = new THREE.Raycaster();
      rc.setFromCamera(pointer, camera);
      const hit = firstVisibleHit(rc, [engine.clickables, engine.walkersGroup, engine.neighborhood].flat());
      let label: string | null = null;
      if (hit) {
        let o: THREE.Object3D | null = hit.object;
        let facilityKey: string | undefined;
        let npcRole: string | undefined;
        let shop: NeighborhoodShop | undefined;
        while (o) {
          if (o.userData?.facilityKey && !facilityKey) facilityKey = o.userData.facilityKey as string;
          if (o.userData?.npcRole && !npcRole) npcRole = o.userData.npcRole as string;
          if (o.userData?.neighborhoodShop && !shop) shop = o.userData.neighborhoodShop as NeighborhoodShop;
          o = o.parent;
        }
        if (facilityKey) {
          label = facilityStatusLabel(facilityKey);
        } else if (npcRole) {
          label = npcRole;
        } else if (shop) {
          const shortCat = String(shop.category || "").split(";").filter(Boolean).pop() || "餐饮";
          label = `${shop.name}（${shortCat}）· 约 ${shop.distanceM} 米`;
        }
      }
      renderer.domElement.style.cursor = label ? "pointer" : "default";
      if (label !== hoverLabel) {
        hoverLabel = label;
        onHoverRef.current?.(label);
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      const c = controllerRef.current;
      c.downX = e.clientX;
      c.downY = e.clientY;
      c.dragging = false;
      c.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (c.pointers.size === 2) {
        const [p1, p2] = [...c.pointers.values()];
        c.pinchDist = Math.hypot(p1.x - p2.x, p1.y - p2.y);
      }
      try {
        renderer.domElement.setPointerCapture(e.pointerId);
      } catch {
        /* 忽略 */
      }
    };

    const applyOrbitDrag = (dx: number, dy: number) => {
      if (engine.viewMode === "exterior") {
        const o = engine.extOrbit;
        o.theta = Math.min(0.7, Math.max(-0.7, o.theta - dx * 0.004));
        o.phi = Math.min(0.85, Math.max(0.25, o.phi + dy * 0.003));
      } else {
        const o = engine.orbit;
        o.theta -= dx * 0.006;
        o.phi = Math.min(1.31, Math.max(0.35, o.phi + dy * 0.004));
      }
    };

    const applyZoom = (factor: number) => {
      if (engine.viewMode === "exterior") {
        const o = engine.extOrbit;
        // 上限 58：外观模式可拉远看完整压缩街区（环带半径 ≤48）
        o.radius = Math.min(58, Math.max(10, o.radius * factor));
      } else {
        const o = engine.orbit;
        o.radius = Math.min(24, Math.max(7, o.radius * factor));
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      const c = controllerRef.current;
      if (c.pointers.has(e.pointerId)) {
        c.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }
      if (c.pointers.size === 2) {
        const [p1, p2] = [...c.pointers.values()];
        const d = Math.hypot(p1.x - p2.x, p1.y - p2.y);
        if (c.pinchDist > 0 && d > 0) {
          applyZoom(c.pinchDist / d);
        }
        c.pinchDist = d;
        return;
      }
      if (c.pointers.size === 1 && c.downX >= 0) {
        const total = Math.hypot(e.clientX - c.downX, e.clientY - c.downY);
        if (c.dragging || total > 8) {
          if (!c.dragging) {
            c.dragging = true;
            lastMoveX = e.clientX;
            lastMoveY = e.clientY;
          }
          const dx = e.clientX - lastMoveX;
          const dy = e.clientY - lastMoveY;
          applyOrbitDrag(dx, dy);
          lastMoveX = e.clientX;
          lastMoveY = e.clientY;
          return;
        }
      }
      hoverThrottle(e);
    };

    const onPointerUp = (e: PointerEvent) => {
      const c = controllerRef.current;
      c.pointers.delete(e.pointerId);
      if (c.pointers.size < 2) c.pinchDist = 0;
      try {
        renderer.domElement.releasePointerCapture(e.pointerId);
      } catch {
        /* 忽略 */
      }
      const wasDrag = c.dragging;
      c.dragging = false;
      if (wasDrag) return;
      if (!interactiveRef.current) return;
      if (engine.viewMode === "exterior") return; // 外观模式不响应走路点击
      if (Math.hypot(e.clientX - c.downX, e.clientY - c.downY) > 8) return;
      markInteract();
      setPointer(e);
      const rc = new THREE.Raycaster();
      rc.setFromCamera(pointer, camera);
      // 设施 / 路人 / 街区店铺 / 地面 / 遮挡物一起取最近可见命中（跳过隐藏屋顶等）
      const all = [engine.clickables, engine.walkersGroup, engine.neighborhood, engine.floorMeshes, engine.blockers].flat();
      const hit = firstVisibleHit(rc, all);
      if (!hit) return;
      let o: THREE.Object3D | null = hit.object;
      let facilityKey: string | undefined;
      let streetNpcId: string | undefined;
      let isShop = false;
      let isOccluder = false;
      let isFloor = false;
      while (o) {
        if (o.userData?.facilityKey) facilityKey = o.userData.facilityKey as string;
        if (o.userData?.streetNpcId) streetNpcId = o.userData.streetNpcId as string;
        if (o.userData?.neighborhoodShop) isShop = true;
        if (o.userData?.occluder) isOccluder = true;
        if (engine.floorMeshes.includes(o as THREE.Mesh)) isFloor = true;
        o = o.parent;
      }
      if (isOccluder && !facilityKey && !isFloor && !streetNpcId && !isShop) return; // 被墙/屋顶挡住
      if (facilityKey) {
        if (facilityKey === "cat" && !engine.cat.active) {
          // 猫不在场，落空
        } else if (facilityKey === "stool") {
          const free = [0, 1, 2].find(
            (i) => !engine.riders.some((r) => r.stool === i),
          );
          walkTo({ x: 1.9, z: 6.4 }, "sit", free ?? 1);
          return;
        } else if (facilityKey === "plant2") {
          walkTo(FACILITIES.find((f) => f.key === "plant2")!.anchor, "water2");
          return;
        } else {
          const fac = FACILITIES.find((f) => f.key === facilityKey);
          if (fac) {
            walkTo(fac.anchor, fac.action ?? fac.key);
            return;
          }
        }
      }
      if (streetNpcId) {
        // 点击路人：锁定其位置并走近，到达后打开聊天；不可达则直接打开
        const w = engine.walkers.find((x) => x.npc.id === streetNpcId);
        if (w) {
          engine.pendingNpcId = w.npc.id;
          if (!walkTo(w.pos, `npc:${w.npc.id}`)) onOpenNpcRef.current?.(w.npc);
        }
        return;
      }
      if (isFloor || isShop) {
        walkTo({ x: hit.point.x, z: hit.point.z }, null);
      }
    };

    const onPointerCancel = (e: PointerEvent) => {
      const c = controllerRef.current;
      c.pointers.delete(e.pointerId);
      if (c.pointers.size < 2) c.pinchDist = 0;
      c.dragging = false;
    };

    const onWheel = (e: WheelEvent) => {
      if (!interactiveRef.current) return;
      e.preventDefault();
      applyZoom(1 + e.deltaY * 0.0012);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if (!["w", "a", "s", "d", "arrowup", "arrowdown", "arrowleft", "arrowright"].includes(k)) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      if (!interactiveRef.current || engine.viewMode === "exterior") return;
      controllerRef.current.keys.add(k);
      markInteract();
    };
    const onKeyUp = (e: KeyboardEvent) => controllerRef.current.keys.delete(e.key.toLowerCase());
    const onBlur = () => {
      controllerRef.current.keys.clear();
      controllerRef.current.pointers.clear();
      controllerRef.current.dragging = false;
    };
    const onResetCamera = () => {
      engine.orbit = { ...DEFAULT_ORBIT };
      engine.extOrbit = { ...DEFAULT_EXT_ORBIT };
    };
    const onToggleView = () => {
      if (engine.viewMode === "exterior") {
        engine.viewMode = "interior";
        engine.orbit = { ...DEFAULT_ORBIT };
      } else {
        engine.viewMode = "exterior";
        engine.extOrbit = { ...DEFAULT_EXT_ORBIT };
      }
    };
    const onSimulateOrder = () => {
      if (engine.staffs.length === 0) return;
      spawnOrder(engine, true);
    };

    /* ── 音效：原生 WebAudio，默认静音（每次会话手动开启，不持久化） ── */
    type AudioPool = {
      ctx: AudioContext | null;
      enabled: boolean;
      lastPlay: Record<string, number>;
    };
    const audio: AudioPool = { ctx: null, enabled: false, lastPlay: {} };
    (engine as unknown as { audio: AudioPool }).audio = audio;

    const initAudio = () => {
      if (audio.ctx) return;
      try {
        audio.ctx = new AudioContext();
      } catch {
        /* 无音频环境 */
      }
    };
    const playSfx = (name: string, freq: number, dur: number, type: OscillatorType = "sine") => {
      if (!audio.enabled || !audio.ctx) return;
      const now = audio.ctx.currentTime;
      if (audio.lastPlay[name] && now - audio.lastPlay[name] < 0.3) return; // 防重复
      audio.lastPlay[name] = now;
      const osc = audio.ctx.createOscillator();
      const gain = audio.ctx.createGain();
      osc.type = type;
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.15, now);
      gain.gain.exponentialRampToValueAtTime(0.01, now + dur);
      osc.connect(gain);
      gain.connect(audio.ctx.destination);
      osc.start(now);
      osc.stop(now + dur);
    };
    const sfx = {
      order: () => playSfx("order", 880, 0.15, "triangle"),   // 接单：高音短促
      fridge: () => playSfx("fridge", 220, 0.1, "square"),     // 冰柜：低频
      fry: () => playSfx("fry", 440, 0.4, "sawtooth"),          // 炸制：中频持续
      bell: () => playSfx("bell", 1200, 0.3, "sine"),           // 门铃：高频
      pack: () => playSfx("pack", 660, 0.12, "triangle"),       // 打包
      pickup: () => playSfx("pickup", 990, 0.2, "sine"),        // 取餐
    };
    (engine as unknown as { sfx: typeof sfx }).sfx = sfx;

    const onToggleAudio = () => {
      audio.enabled = !audio.enabled;
      if (audio.enabled) initAudio();
    };
    window.addEventListener("mt-toggle-audio", onToggleAudio);

    renderer.domElement.addEventListener("pointerdown", onPointerDown);
    renderer.domElement.addEventListener("pointermove", onPointerMove);
    renderer.domElement.addEventListener("pointerup", onPointerUp);
    renderer.domElement.addEventListener("pointercancel", onPointerCancel);
    renderer.domElement.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    window.addEventListener("mt-reset-camera", onResetCamera);
    window.addEventListener("mt-toggle-view", onToggleView);
    window.addEventListener("mt-simulate-order", onSimulateOrder);

    /* ════════ 订单与 NPC ════════ */
    /** 开局冷却：不立即刷单 */
    let initialCooldown = 8000 + Math.random() * 7000;
    /** 连续完成单数（达到 2 后强制空档） */
    let consecutiveDone = 0;
    /** 强制空档截止时刻（0=无空档） */
    let gapUntil = 0;

    function orderIntervalMs(): number {
      const s = storeRef.current;
      const hour = new Date().getHours() + new Date().getMinutes() / 60;
      // 高峰系数：营业时段中点附近更忙
      const peak = hour >= 11 && hour < 14 ? 1.8 : hour >= 17 && hour < 21 ? 2.0 : hour >= 21 ? 1.5 : 1.0;
      const base = 25000 + Math.random() * 20000; // 25-45s
      return base / peak;
    }

    function spawnOrder(eng: Engine, force = false) {
      const s = storeRef.current;
      const info = deriveStoreScene(s);
      if (eng.staffs.length === 0) return;
      const hour = new Date().getHours() + new Date().getMinutes() / 60;
      const open = isBusinessHour(s.profile.businessHours, hour);
      if (!force && (!open || info.caps.riders < 1)) return;
      // 并发上限：1-2 人 1 单，3+ 人 2 单
      const maxOrders = info.caps.staff >= 3 ? 2 : 1;
      if (!force && eng.orders.length >= maxOrders) return;
      eng.orders.push({ id: eng.nextOrderId++, phase: "received", rider: null });
    }

    function spawnRider(eng: Engine, order: GameOrder) {
      const root = new THREE.Group();
      const scooter = P.buildScooter();
      const riderParts = P.buildCharacter({ shirt: P.PALETTE.blue, helmet: P.PALETTE.blue, reflective: true });
      riderParts.group.userData.npcRole = "骑手";
      riderParts.group.position.set(0, 0.3, 0.02);
      riderParts.arms[0].rotation.x = -0.9;
      riderParts.arms[1].rotation.x = -0.9;
      root.add(scooter.group);
      root.add(riderParts.group);
      const bag = new THREE.Mesh(
        new THREE.BoxGeometry(0.3, 0.36, 0.22),
        new THREE.MeshLambertMaterial({ color: P.PALETTE.brand }),
      );
      bag.position.set(0, 0.68, -0.14);
      bag.visible = false;
      bag.castShadow = true;
      root.add(bag);
      const spawnX = Math.random() > 0.5 ? 6 : -6;
      const used = new Set(eng.riders.map((r) => r.spotIdx));
      let spotIdx = 0;
      for (let i = 0; i < PARK_SPOTS.length; i++) {
        if (!used.has(i)) {
          spotIdx = i;
          break;
        }
      }
      const npc: RiderNpc = {
        root,
        scooter: scooter.group,
        wheels: scooter.wheels,
        parts: riderParts,
        pos: { x: spawnX, z: 13 },
        path: [],
        pathIdx: 0,
        bag,
        phase: "ridingIn",
        streetWps: [PARK_SPOTS[spotIdx]],
        workUntil: 0,
        wheelRot: 0,
        stool: -1,
        spotIdx,
        order,
        parkedScooter: null,
      };
      order.rider = npc;
      root.position.set(spawnX, 0, 13);
      eng.scene.add(root);
      eng.riders.push(npc);
    }

    /** 一次性气泡（角色头顶文字） */
    function r_pos_of(eng: Engine, orderId: number): Vec2 {
      const r = eng.riders.find((x) => x.order && x.order.id === orderId);
      return r ? r.pos : { x: 0, z: 8 };
    }

    function spawnBubble(eng: Engine, pos: Vec2, text: string) {
      if (eng.reduced) return;
      const { group, mat } = P.buildSpeechBubble(text);
      group.position.set(pos.x, 2.1, pos.z);
      eng.scene.add(group);
      eng.bubbles.push({ group, mat, until: eng.simNow + 3500 });
    }

    function updateBubbles(eng: Engine) {
      for (let i = eng.bubbles.length - 1; i >= 0; i--) {
        const b = eng.bubbles[i];
        if (eng.simNow >= b.until) {
          eng.scene.remove(b.group);
          P.disposeTree(b.group);
          eng.bubbles.splice(i, 1);
        } else {
          // 淡出
          b.mat.opacity = Math.max(0, 0.95 * (1 - (eng.simNow - b.until + 3500) / 3500));
        }
      }
    }

    function removeRider(eng: Engine, r: RiderNpc) {
      eng.scene.remove(r.root);
      if (r.parkedScooter) eng.scene.remove(r.parkedScooter);
      P.disposeTree(r.root);
      if (r.parkedScooter) P.disposeTree(r.parkedScooter);
    }

    /* 路由构建（每单随机时长） */
    function cookRoute(solo: boolean): RouteStep[] {
      const steps: RouteStep[] = COOK_STATIONS.map((target, i) => ({
        target,
        workMs: randMs(COOK_WORK_RANGE[i]),
        map: "kitchen" as NpcMap,
        onWorkDone:
          i === COOK_STATIONS.length - 1
            ? (o) => (o.phase = "atWindow")
            : undefined,
      }));
      if (solo) {
        // 单人兼任：穿门洞到前厅完成出餐打包
        steps.push(
          { target: HALL_PASS, workMs: randMs(EXP_WORK_RANGE[0]), map: "full", onWorkDone: (o) => (o.phase = "packing") },
          { target: PACKING, workMs: randMs(EXP_WORK_RANGE[1]), map: "full", onWorkDone: (o) => (o.phase = "ready") },
        );
      }
      return steps;
    }

    function expediteRoute(): RouteStep[] {
      return [
        { target: HALL_PASS, workMs: randMs(EXP_WORK_RANGE[0]), map: "hall", onWorkDone: (o) => (o.phase = "packing") },
        { target: PACKING, workMs: randMs(EXP_WORK_RANGE[1]), map: "hall", onWorkDone: (o) => (o.phase = "ready") },
      ];
    }

    function updateOrders(eng: Engine) {
      const s = storeRef.current;
      // 开局冷却
      if (initialCooldown > 0) {
        initialCooldown -= 16; // 近似帧步进
        if (initialCooldown > 0) return;
      }
      // 强制空档
      if (gapUntil > 0 && eng.simNow < gapUntil) return;
      gapUntil = 0;
      // 下一单计时
      if (eng.simNow > eng.orderSpawnAt) {
        spawnOrder(eng);
        eng.orderSpawnAt = eng.simNow + orderIntervalMs();
      }
      eng.foodBox.visible = eng.orders.some((o) => o.phase === "atWindow" || o.phase === "packing");
      for (const o of eng.orders) {
        if (o.phase === "received") {
          // 只派给厨师/单人（封门图从后厨可达）
          const cook = eng.staffs.find((n) => !n.expeditor && n.phase === "idle" && n.order === null);
          if (cook) {
            cook.order = o;
            cook.route = cookRoute(cook.solo);
            cook.routeIdx = 0;
            cook.phase = "walk";
            cook.path = null;
            o.phase = "cooking";
            sfx.order();
            // 骑手延迟生成：炸制后段（预计快出餐）才派单，由 riderSpawnAt 控制
            o.riderSpawnAt = eng.simNow + randMs([9000, 14000]);
            // 接单终端打印小票
            if (eng.receipt) {
              eng.scene.remove(eng.receipt);
              P.disposeTree(eng.receipt);
            }
            eng.receipt = P.buildReceipt(o.id);
            eng.receipt.position.set(-0.4, 1.2, 4.5);
            eng.scene.add(eng.receipt);
          }
        } else if (o.phase === "atWindow") {
          // 只派给出餐员（前厅封门图可达），忙碌时订单排队等待
          const exp = eng.staffs.find((n) => n.expeditor && n.phase === "idle" && n.order === null);
          if (exp) {
            exp.order = o;
            exp.route = expediteRoute();
            exp.routeIdx = 0;
            exp.phase = "walk";
            exp.path = null;
          }
        } else if (o.phase === "cooking" && o.rider === null && o.riderSpawnAt && eng.simNow >= o.riderSpawnAt) {
          // 炸制后段：生成骑手
          spawnRider(eng, o);
          // 骑手进门时打招呼（P5：一次性气泡）
          spawnBubble(eng, r_pos_of(eng, o.id), "你好，来取餐");
        }
      }
      // 完结订单移除 + 连续计数触发空档
      const doneNow = eng.orders.filter((o) => o.phase === "completed").length;
      if (doneNow > 0) {
        consecutiveDone += doneNow;
        if (consecutiveDone >= 2) {
          consecutiveDone = 0;
          gapUntil = eng.simNow + 15000 + Math.random() * 15000; // 15-30s 空档
        }
      }
      eng.orders = eng.orders.filter((o) => o.phase !== "completed");
    }

    function staffMoveAlong(eng: Engine, n: StaffNpc, dt: number): boolean {
      // 返回是否到达当前路径终点
      const path = n.path ?? [];
      if (n.pathIdx >= path.length) return true;
      const wp = path[n.pathIdx];
      const res = walkStep(n.pos, wp, n.speed, dt);
      n.pos = res.pos;
      if (res.arrived) {
        n.pathIdx++;
        return n.pathIdx >= path.length;
      }
      const dx = wp.x - n.pos.x;
      const dz = wp.z - n.pos.z;
      if (Math.hypot(dx, dz) > 0.1) {
        n.parts.group.rotation.y = lerpAngle(n.parts.group.rotation.y, Math.atan2(dx, -dz), Math.min(1, dt * 10));
      }
      animateWalk(n.parts, eng.simNow);
      return false;
    }

    function startPath(eng: Engine, n: StaffNpc, target: Vec2, map: NpcMap) {
      void eng;
      const blocked = mapFor(map);
      n.path = findPath(n.pos, target, blocked);
      n.pathIdx = 0;
    }

    function updateStaffs(eng: Engine, dt: number) {
      for (const n of eng.staffs) {
        if (n.phase === "walk") {
          const step = n.route[n.routeIdx];
          if (!step) {
            n.phase = "idle";
            n.order = null;
            n.route = [];
            continue;
          }
          if (n.path === null) {
            startPath(eng, n, step.target, step.map);
          }
          const path = n.path ?? [];
          const done = path.length === 0 ? true : staffMoveAlong(eng, n, dt);
          if (done) {
            n.path = null;
            n.phase = "work";
            n.workUntil = eng.simNow + step.workMs;
            // 工位特效
            const t = step.target;
            if (Math.abs(t.x - COOK_STATIONS[0].x) < 0.2 && Math.abs(t.z - COOK_STATIONS[0].z) < 0.2) {
              eng.fridgeDoor.rotation.y = -1.1; // 开冰柜
              sfx.fridge();
            }
            if (Math.abs(t.x - COOK_STATIONS[2].x) < 0.2 && Math.abs(t.z - COOK_STATIONS[2].z) < 0.2) {
              eng.fryBasket.position.y = 1.3; // 炸篮下放
              sfx.fry();
            }
          }
          n.parts.group.position.set(n.pos.x, 0, n.pos.z);
        } else if (n.phase === "work") {
          const step = n.route[n.routeIdx];
          if (step && eng.simNow >= n.workUntil) {
            if (step.onWorkDone && n.order) step.onWorkDone(n.order);
            // 工位复位
            eng.fridgeDoor.rotation.y = 0;
            eng.fryBasket.position.y = 1.55;
            n.routeIdx++;
            if (n.routeIdx >= n.route.length) {
              n.phase = "idle";
              n.order = null;
              n.route = [];
            } else {
              n.phase = "walk";
              n.path = null;
            }
          }
          if (!eng.reduced) animateArms(n.parts, eng.simNow);
        } else {
          // idle：在本区踱步
          const wps = n.solo ? KITCHEN_WPS : n.expeditor ? EXPEDITOR_WPS : KITCHEN_WPS;
          const map: NpcMap = n.solo ? "kitchen" : n.expeditor ? "hall" : "kitchen";
          const idlePath = n.path ?? [];
          const arrived = n.idleTarget === null || idlePath.length === 0 || staffMoveAlong(eng, n, dt);
          if (arrived) {
            n.idleTarget = wps[Math.floor(Math.random() * wps.length)];
            startPath(eng, n, n.idleTarget, map);
            const np = n.path ?? [];
            n.idleTarget = np.length > 0 ? np[np.length - 1] : null;
          }
          n.parts.group.position.set(n.pos.x, 0, n.pos.z);
        }
      }
    }

    function updateRiders(eng: Engine, dt: number) {
      for (let i = eng.riders.length - 1; i >= 0; i--) {
        const r = eng.riders[i];
        if (r.phase === "waiting") {
          if (r.order && r.order.phase === "ready") {
            // 起身去收银台取餐
            r.stool = -1;
            r.parts.legs[0].rotation.x = 0;
            r.parts.legs[1].rotation.x = 0;
            r.parts.group.position.y = 0.3;
            r.phase = "pickup";
            const path = findPath(r.pos, RIDER_PICKUP, eng.hallBlocked);
            r.path = path.length > 0 ? path : [RIDER_PICKUP];
            r.pathIdx = 0;
          }
          continue;
        }
        if (r.phase === "ridingIn" || r.phase === "ridingOut") {
          const target = r.streetWps[Math.min(r.pathIdx, r.streetWps.length - 1)];
          const res = walkStep(r.pos, target, r.phase === "ridingIn" ? 6 : 6.5, dt);
          r.pos = res.pos;
          r.wheelRot += Math.min(dt, 0.05) * 14;
          for (const w of r.wheels) w.rotation.x = r.wheelRot;
          if (res.arrived) {
            r.pathIdx++;
            if (r.pathIdx >= r.streetWps.length) {
              if (r.phase === "ridingIn") {
                // 停车下车，步行进店（A* 经入户门）
                r.scooter.removeFromParent();
                r.scooter.position.set(r.pos.x, 0, r.pos.z);
                r.scooter.rotation.y = Math.PI / 2;
                eng.scene.add(r.scooter);
                r.parkedScooter = r.scooter;
                r.phase = "walkIn";
                const used = new Set(eng.riders.filter((x) => x !== r).map((x) => x.stool));
                let stool = -1;
                for (let si = 0; si < RIDER_STOOLS.length; si++) {
                  if (!used.has(si)) {
                    stool = si;
                    break;
                  }
                }
                r.stool = stool;
                const dest = stool >= 0 ? RIDER_STOOLS[stool] : RIDER_STAND;
                const path = findPath(r.pos, dest, eng.hallBlocked);
                r.path = path.length > 0 ? path : [dest];
                r.pathIdx = 0;
              } else {
                // 骑离场：订单完结 + 销毁
                if (r.order) r.order.phase = "completed";
                removeRider(eng, r);
                eng.riders.splice(i, 1);
                continue;
              }
            }
          } else {
            const dx = target.x - r.pos.x;
            const dz = target.z - r.pos.z;
            r.root.rotation.y = lerpAngle(r.root.rotation.y, Math.atan2(dx, -dz), Math.min(1, dt * 8));
          }
          r.root.position.set(r.pos.x, 0, r.pos.z);
          continue;
        }
        // walkIn / pickup / walkOut：A* 步行
        if (r.pathIdx >= r.path.length) {
          if (r.phase === "walkIn") {
            r.phase = "waiting";
            if (r.stool >= 0) {
              r.parts.legs[0].rotation.x = -1.4;
              r.parts.legs[1].rotation.x = -1.4;
              r.parts.group.position.y = 0.35;
            }
          } else if (r.phase === "pickup") {
            if (eng.simNow >= r.workUntil) {
              r.bag.visible = true;
              if (r.order) r.order.phase = "pickedUp";
              r.phase = "walkOut";
              const dest = r.parkedScooter
                ? { x: r.parkedScooter.position.x, z: r.parkedScooter.position.z }
                : { x: 0, z: 10.8 };
              const path = findPath(r.pos, dest, eng.hallBlocked);
              r.path = path.length > 0 ? path : [dest];
              r.pathIdx = 0;
            }
          } else if (r.phase === "walkOut") {
            // 上车骑离
            if (r.parkedScooter) {
              r.parkedScooter.removeFromParent();
              r.root.add(r.parkedScooter);
              r.parkedScooter.position.set(0, 0, 0);
              r.parkedScooter.rotation.set(0, 0, 0);
              r.scooter = r.parkedScooter;
              r.parkedScooter = null;
            }
            r.parts.arms[0].rotation.x = -0.9;
            r.parts.arms[1].rotation.x = -0.9;
            r.phase = "ridingOut";
            r.pathIdx = 0;
            r.streetWps = [{ x: 0, z: 10.8 }, { x: Math.random() > 0.5 ? 6 : -6, z: 13.5 }];
          }
          r.root.position.set(r.pos.x, 0, r.pos.z);
          continue;
        }
        if (r.phase === "pickup" && r.workUntil === 0) {
          // 刚到取餐位：先做取袋动作
          r.workUntil = eng.simNow + PICKUP_WORK_MS;
          r.root.position.set(r.pos.x, 0, r.pos.z);
          continue;
        }
        const wp = r.path[r.pathIdx];
        const res = walkStep(r.pos, wp, 3.8, dt);
        r.pos = res.pos;
        if (res.arrived) {
          r.pathIdx++;
          r.workUntil = 0;
        } else {
          const dx = wp.x - r.pos.x;
          const dz = wp.z - r.pos.z;
          r.root.rotation.y = lerpAngle(r.root.rotation.y, Math.atan2(dx, -dz), Math.min(1, dt * 8));
          animateWalk(r.parts, eng.simNow);
        }
        r.root.position.set(r.pos.x, 0, r.pos.z);
      }
    }

    function animateWalk(parts: P.CharacterParts, now: number) {
      const sw = Math.sin(now / 110) * 0.5;
      parts.legs[0].rotation.x = sw;
      parts.legs[1].rotation.x = -sw;
      parts.arms[0].rotation.x = -sw * 0.7;
      parts.arms[1].rotation.x = sw * 0.7;
    }

    /* ════════ 街区路人 ════════ */
    function updateWalkers(eng: Engine, dt: number) {
      for (const w of eng.walkers) {
        const paused = activeNpcIdRef.current === w.npc.id || eng.pendingNpcId === w.npc.id;
        if (paused) {
          animateArms(w.parts, eng.simNow);
          continue;
        }
        if (w.phase === "gone") {
          if (eng.simNow >= w.nextSpawnAt) {
            // 重生：直接出现（随机路线 + 50% 反向，从另一侧来）
            const idx = Math.floor(Math.random() * SIDEWALK_ROUTES.length);
            w.route = Math.random() > 0.5 ? [...SIDEWALK_ROUTES[idx]].reverse() : SIDEWALK_ROUTES[idx];
            w.pos = { ...w.route[0] };
            w.wpIdx = w.route.length > 1 ? 1 : 0;
            w.parts.group.position.set(w.pos.x, 0, w.pos.z);
            w.parts.group.visible = true;
            w.phase = "walking";
          }
          continue;
        }
        // walking：走向下一路点，走完整条直接消失
        const target = w.route[Math.min(w.wpIdx, w.route.length - 1)];
        const res = walkStep(w.pos, target, w.speed, dt);
        w.pos = res.pos;
        if (res.arrived) {
          w.wpIdx++;
          if (w.wpIdx >= w.route.length) {
            w.parts.group.visible = false;
            w.phase = "gone";
            w.nextSpawnAt = eng.simNow + 2500 + Math.random() * 4500;
          }
        } else {
          const dx = target.x - w.pos.x;
          const dz = target.z - w.pos.z;
          if (Math.hypot(dx, dz) > 0.1) {
            w.parts.group.rotation.y = lerpAngle(w.parts.group.rotation.y, Math.atan2(dx, -dz), Math.min(1, dt * 10));
          }
          if (!eng.reduced) animateWalk(w.parts, eng.simNow);
        }
        w.parts.group.position.set(w.pos.x, 0, w.pos.z);
      }
    }

    function animateArms(parts: P.CharacterParts, now: number) {
      const sw = Math.sin(now / 180) * 0.35;
      parts.arms[0].rotation.x = sw;
      parts.arms[1].rotation.x = sw;
      parts.legs[0].rotation.x = 0;
      parts.legs[1].rotation.x = 0;
    }

    /* ════════ 玩家 ════════ */
    function updatePlayer(eng: Engine, dt: number) {
      const c = controllerRef.current;
      const k = c.keys;
      const o = eng.orbit;
      const raw = {
        x: (k.has("d") || k.has("arrowright") ? 1 : 0) - (k.has("a") || k.has("arrowleft") ? 1 : 0),
        z: (k.has("s") || k.has("arrowdown") ? 1 : 0) - (k.has("w") || k.has("arrowup") ? 1 : 0),
      };
      let moving = false;
      const inputAllowed = interactiveRef.current && eng.viewMode === "interior";
      if (inputAllowed && (raw.x !== 0 || raw.z !== 0)) {
        c.path = [];
        c.pending = null;
        targetRing.visible = false;
        standUp(eng);
        const world = {
          x: raw.z * Math.sin(o.theta) + raw.x * Math.cos(o.theta),
          z: raw.z * Math.cos(o.theta) - raw.x * Math.sin(o.theta),
        };
        c.pos = nextPosition(c.pos, world, PLAYER_SPEED, dt, ALL_OBSTACLES);
        c.facing = lerpAngle(c.facing, Math.atan2(world.x, -world.z), Math.min(1, dt * 14));
        moving = true;
      } else if (eng.playerAction) {
        if (eng.simNow >= eng.playerActionUntil) {
          finishAction(eng);
        } else {
          animateArms(eng.player, eng.simNow);
        }
      } else if (c.path.length > 0) {
        standUp(eng);
        const wp = c.path[0];
        const dx = wp.x - c.pos.x;
        const dz = wp.z - c.pos.z;
        const d = Math.hypot(dx, dz);
        if (d < 0.2) {
          c.path.shift();
          if (c.path.length === 0) {
            targetRing.visible = false;
            const pending = c.pending;
            c.pending = null;
            if (pending) onArrive(eng, pending, c.pendingStool);
          }
        } else {
          const step = Math.min(dt, 0.05) * PLAYER_SPEED;
          c.pos = { x: c.pos.x + (dx / d) * step, z: c.pos.z + (dz / d) * step };
          c.facing = lerpAngle(c.facing, Math.atan2(dx, -dz), Math.min(1, dt * 12));
          moving = true;
        }
      } else if (!eng.playerSitting && !eng.reduced) {
        eng.player.group.position.y = Math.abs(Math.sin(eng.simNow / 900)) * 0.02;
      }
      const { group, legs, arms } = eng.player;
      group.position.set(c.pos.x, eng.playerSitting ? 0.35 : 0, c.pos.z);
      group.rotation.y = c.facing;
      if (moving && !eng.playerSitting && !eng.reduced) {
        c.walkT += dt * 9;
        const s = Math.sin(c.walkT) * 0.6;
        legs[0].rotation.x = s;
        legs[1].rotation.x = -s;
        arms[0].rotation.x = -s * 0.7;
        arms[1].rotation.x = s * 0.7;
      } else if (!eng.playerAction && !eng.playerSitting) {
        legs[0].rotation.x *= 0.8;
        legs[1].rotation.x *= 0.8;
        arms[0].rotation.x *= 0.8;
        arms[1].rotation.x *= 0.8;
      }
    }

    function standUp(eng: Engine) {
      if (eng.playerSitting) {
        eng.playerSitting = false;
        eng.player.legs[0].rotation.x = 0;
        eng.player.legs[1].rotation.x = 0;
        controllerRef.current.pos = { x: 1.9, z: 6.4 };
      }
    }

    function onArrive(eng: Engine, pending: string, stoolIdx: number) {
      if (pending.startsWith("npc:")) {
        // 走到路人身边 → 打开聊天（walker 可能已重建，找不到则忽略）
        const w = eng.walkers.find((x) => x.npc.id === pending.slice(4));
        if (w) onOpenNpcRef.current?.(w.npc);
        return;
      }
      if (pending === "sit") {
        eng.playerSitting = true;
        eng.player.legs[0].rotation.x = -1.4;
        eng.player.legs[1].rotation.x = -1.4;
        if (stoolIdx >= 0) {
          controllerRef.current.pos = { ...RIDER_STOOLS[stoolIdx] };
        }
        return;
      }
      if (pending === "toggle-light") {
        eng.lightsOverride = !eng.lightsOverride;
        return;
      }
      if (pending === "toggle-door") {
        const setDoorFn = (eng as unknown as { setDoor?: (door: DoorState, open: boolean) => boolean }).setDoor;
        if (!setDoorFn) return;
        // 点击意图：pinned 相反状态（点关门=固定关；点开门=固定开）
        for (const d of eng.doors) {
          const want = d.pinned === null ? !d.open : !d.pinned;
          if (setDoorFn(d, want)) {
            d.pinned = want;
          }
        }
        return;
      }
      if (pending === "water" || pending === "water2") {
        const idx = pending === "water2" ? 1 : 0;
        const plant = eng.plants[idx];
        if (plant && plant.wilted) {
          eng.playerAction = "water";
          eng.playerActionUntil = eng.simNow + 1600;
          for (const d of eng.waterDrops) {
            d.visible = !eng.reduced;
            d.position.set(plant.pos.x + (Math.random() - 0.5) * 0.3, 1.1, plant.pos.z + (Math.random() - 0.5) * 0.3);
          }
        } else {
          onHoverRef.current?.("绿植状态良好，不需要浇水");
        }
        return;
      }
      if (pending === "feed") {
        if (eng.cat.active && eng.cat.state === "sit") {
          eng.playerAction = "feed";
          eng.playerActionUntil = eng.simNow + 2500;
          eng.bowl.visible = true;
          eng.cat.state = "eat";
          eng.cat.stateUntil = eng.simNow + 4000;
          // 亲近度+10（服务端持久化，含 1 小时冷却）
          const sp = storeRef.current.sceneProgress;
          if (!sp || !sp.cat.lastFedAt || eng.simNow + performance.now() - sp.cat.lastFedAt > 3600000) {
            onSceneProgressRef.current?.((prev) => ({
              ...prev,
              cat: {
                ...prev.cat,
                affinity: Math.min(100, prev.cat.affinity + 10),
                lastFedAt: Date.now(),
              },
            }));
          }
        } else if (eng.cat.active) {
          const cname = typeof storeRef.current.sceneProgress?.cat?.name === "string" ? storeRef.current.sceneProgress.cat.name : "";
          onHoverRef.current?.(eng.cat.state === "eat" ? `${cname || "猫"}正在吃饭…` : `${cname || "猫"}在休息，稍后再喂`);
        } else {
          onHoverRef.current?.("猫不在附近");
        }
        return;
      }
      if (pending === "wipe") {
        if (eng.diningTrash.visible) {
          eng.playerAction = "wipe";
          eng.playerActionUntil = eng.simNow + 1600;
        } else {
          onHoverRef.current?.("餐桌已经很干净");
        }
        return;
      }
      onOpenFacilityRef.current(pending);
    }

    function finishAction(eng: Engine) {
      const act = eng.playerAction;
      eng.playerAction = null;
      if (act === "water") {
        const plant = eng.plants.find((p) => p.wilted);
        if (plant) {
          plant.wilted = false;
          plant.foliage.rotation.z = 0;
          (plant.foliage.material as THREE.MeshLambertMaterial).color.setHex(0x4e9e5a);
          // 计数+升级（level 0→1→2→3；3 级后不再升）
          const isHall = plant.pos.x > 0;
          onSceneProgressRef.current?.((prev) => {
            const key = isHall ? "hall" : "kitchen";
            const p = prev.plants[key];
            const count = p.waterCount + 1;
            const level = Math.min(3, Math.floor(count / 3));
            return { ...prev, plants: { ...prev.plants, [key]: { level, waterCount: count, lastWateredAt: Date.now() } } };
          });
        }
        for (const d of eng.waterDrops) d.visible = false;
      }
      if (act === "feed") {
        eng.cat.state = "lie";
        eng.cat.stateUntil = eng.simNow + 12000;
        eng.cat.group.rotation.z = 0;
        eng.cat.group.position.y = 0.08;
      }
      if (act === "wipe") {
        eng.diningTrash.visible = false;
      }
    }

    /* ════════ 趣味事件 ════════ */
    function updateAmbient(eng: Engine) {
      if (eng.simNow < eng.ambientNextAt) return;
      eng.ambientNextAt = eng.simNow + 120000 + Math.random() * 180000;
      const r = Math.random();
      if (r < 0.34) {
        const plant = eng.plants[Math.floor(Math.random() * eng.plants.length)];
        plant.wilted = true;
        plant.foliage.rotation.z = 0.45;
        (plant.foliage.material as THREE.MeshLambertMaterial).color.setHex(0x7a9368);
      } else if (r < 0.67) {
        if (!eng.cat.active) {
          eng.cat.active = true;
          eng.cat.state = "sit";
          eng.cat.stateUntil = eng.simNow + 180000;
          eng.cat.group.visible = true;
        }
      } else {
        eng.diningTrash.visible = true;
      }
    }

    function updateCat(eng: Engine) {
      const cat = eng.cat;
      if (!cat.active) return;
      if (eng.simNow >= cat.stateUntil) {
        if (cat.state === "eat") {
          cat.state = "lie";
          cat.stateUntil = eng.simNow + 12000;
          cat.group.rotation.z = 0;
          cat.group.position.y = 0.08;
        } else {
          cat.active = false;
          cat.group.visible = false;
          eng.bowl.visible = false;
        }
        return;
      }
      if (eng.reduced) return;
      if (cat.state === "sit") {
        cat.tail.rotation.z = 0.5 + Math.sin(eng.simNow / 500) * 0.3;
      } else if (cat.state === "eat") {
        cat.head.rotation.x = 0.5 + Math.sin(eng.simNow / 250) * 0.15;
      }
    }

    /* ════════ 视觉反馈 ════════ */
    function updateBags(eng: Engine) {
      const bagCount = eng.orders.filter((o) => o.phase === "ready").length;
      const wanted = Math.min(bagCount, 3);
      const current = eng.windowBags.children.filter((ch) => ch.userData.bag).length;
      if (current === wanted) return;
      for (const ch of eng.windowBags.children.filter((ch) => ch.userData.bag)) {
        eng.windowBags.remove(ch);
        P.disposeTree(ch);
      }
      const bags = P.buildWindowBags(wanted);
      for (const ch of [...bags.children]) {
        ch.userData.bag = true;
        ch.position.y = 1.15;
        eng.windowBags.add(ch);
      }
    }

    function updateFridgeLight(eng: Engine) {
      // 冰柜门开（rotation.y != 0）时内部灯亮
      const doorOpen = Math.abs(eng.fridgeDoor.rotation.y) > 0.3;
      // 冰柜灯条材质在 props 里未导出为可变；用 emissive 联动最简单：重建时才生效
      // 简化方案：门开时餐盒台面高亮提示（已有 foodBox 位置）
      void doorOpen;
    }

    function updateSteam(eng: Engine) {
      const cooking = eng.staffs.some(
        (n) => n.phase === "work" && n.routeIdx === 2 && n.order !== null,
      );
      const active = cooking && !eng.reduced;
      for (let i = 0; i < eng.steam.length; i++) {
        const m = eng.steam[i];
        m.visible = active;
        if (!active) continue;
        const t = ((eng.simNow / 1600 + i * 0.38) % 1.2) / 1.2;
        // 油泡模式：前两个是油面气泡（小而快），最后一个是蒸汽（大而慢）
        if (i < 2) {
          const bt = (eng.simNow / 300 + i * 0.5) % 1;
          m.position.set(
            eng.steamAnchor.x + Math.sin(i * 2.4) * 0.3,
            eng.steamAnchor.y - 0.5 + bt * 0.15,
            eng.steamAnchor.z + Math.cos(i * 1.8) * 0.25,
          );
          (m.material as THREE.MeshBasicMaterial).opacity = 0.7 * (1 - bt);
          const sc = 0.5 + bt * 0.3;
          m.scale.set(sc, sc, sc);
        } else {
          m.position.set(
            eng.steamAnchor.x + Math.sin(eng.simNow / 700 + i) * 0.1,
            eng.steamAnchor.y + t * 0.7,
            eng.steamAnchor.z,
          );
          (m.material as THREE.MeshBasicMaterial).opacity = 0.45 * (1 - t);
          const sc = 1 + t * 1.3;
          m.scale.set(sc, sc, sc);
        }
      }
    }

    function updateWaterDrops(eng: Engine) {
      if (eng.reduced) return;
      for (const d of eng.waterDrops) {
        if (!d.visible) continue;
        const t = (eng.simNow / 500) % 1;
        d.position.y = 1.2 - t * 0.9;
        (d.material as THREE.MeshBasicMaterial).opacity = 0.8 * (1 - t);
      }
    }

    function applyDaylight(eng: Engine) {
      const hour = new Date().getHours() + new Date().getMinutes() / 60;
      const d = daylight(hour);
      // 打烊检测：非营业时段 → 关闭主灯，保留门头弱光和街灯
      const s = storeRef.current;
      const isOpen = isBusinessHour(s.profile.businessHours, hour);
      (eng.scene.background as THREE.Color).copy(d.sky);
      eng.hemi.intensity = d.hemi;
      eng.sun.intensity = d.sun;
      eng.sun.color.copy(d.sunColor);
      eng.sun.position.copy(d.sunPos);
      const lampOn = eng.lightsOverride ?? (isOpen && d.glow > 0.45);
      const nightLampOn = d.glow > 0.45;
      for (const l of eng.interiorLights) l.intensity = lampOn ? 14 : 0;
      for (const m of eng.lampMats) m.emissiveIntensity = lampOn ? 1.1 : 0;
      // 打烊时门头保留弱光（非全灭）
      if (eng.signMat) eng.signMat.emissiveIntensity = isOpen ? 0.55 + d.glow * 1.35 : 0.25 + d.glow * 0.5;
      for (const m of eng.streetLampMats) m.emissiveIntensity = d.glow > 0.4 ? 1.2 : 0;
      for (const m of eng.shopWindowMats) m.emissiveIntensity = d.glow > 0.5 ? 1.4 : 0.25;
      for (const m of eng.neighborhoodGlowMats) m.emissiveIntensity = d.glow > 0.5 ? 1.1 : 0.25;
      for (const m of eng.windowMats) m.emissiveIntensity = 0.15 + d.glow * 0.25;
      for (const m of eng.glowMats) m.emissiveIntensity = 0.18 + d.glow * 1.0;
      // 屋顶：外观模式必显；店内模式玩家走到店外也显示
      const c = controllerRef.current;
      eng.roof.visible = eng.viewMode === "exterior" || c.pos.z > 9.3;
    }

    function updateCamera(eng: Engine) {
      if (eng.viewMode === "exterior") {
        const o = eng.extOrbit;
        const cy = Math.sin(o.phi) * o.radius;
        const ch = Math.cos(o.phi) * o.radius;
        camera.position.set(
          EXT_TARGET.x + Math.sin(o.theta) * ch,
          EXT_TARGET.y + cy,
          EXT_TARGET.z + Math.cos(o.theta) * ch,
        );
        camera.lookAt(EXT_TARGET);
        return;
      }
      const c = controllerRef.current;
      const o = eng.orbit;
      const cy = Math.sin(o.phi) * o.radius;
      const ch = Math.cos(o.phi) * o.radius;
      camera.position.set(c.pos.x + Math.sin(o.theta) * ch, cy, c.pos.z + Math.cos(o.theta) * ch);
      camera.lookAt(c.pos.x, 1, c.pos.z);
    }

    function updateStats(eng: Engine) {
      const stats: OrderStats = {
        making: eng.orders.filter((o) => o.phase === "received" || o.phase === "cooking").length,
        packing: eng.orders.filter((o) => o.phase === "atWindow" || o.phase === "packing").length,
        waitingPickup: eng.orders.filter((o) => o.phase === "ready").length,
        riders: eng.riders.length,
      };
      if (
        stats.making !== eng.stats.making ||
        stats.packing !== eng.stats.packing ||
        stats.waitingPickup !== eng.stats.waitingPickup ||
        stats.riders !== eng.stats.riders
      ) {
        eng.stats = stats;
        onOrderStatsRef.current?.(stats);
      }
    }

    let raf = 0;
    const loop = () => {
      if (engine.disposed) return;
      raf = requestAnimationFrame(loop);
      if (document.hidden) {
        engine.clock.last = performance.now();
        return;
      }
      const now = performance.now();
      const dt = Math.min(0.06, (now - engine.clock.last) / 1000);
      engine.clock.last = now;
      engine.simNow += dt * 1000; // 模拟时钟只在可见帧推进

      updatePlayer(engine, dt);
      updateDoors(dt);
      updateOrders(engine);
      updateStaffs(engine, dt);
      updateRiders(engine, dt);
      updateWalkers(engine, dt);
      updateAmbient(engine);
      updateCat(engine);
      updateBags(engine);
      updateBubbles(engine);
      updateFridgeLight(engine);
      updateSteam(engine);
      updateWaterDrops(engine);
      applyDaylight(engine);
      updateCamera(engine);
      updateStats(engine);
      renderer.render(scene, camera);
    };
    raf = requestAnimationFrame(loop);

    return () => {
      engine.disposed = true;
      cancelAnimationFrame(raf);
      ro.disconnect();
      renderer.domElement.removeEventListener("pointerdown", onPointerDown);
      renderer.domElement.removeEventListener("pointermove", onPointerMove);
      renderer.domElement.removeEventListener("pointerup", onPointerUp);
      renderer.domElement.removeEventListener("pointercancel", onPointerCancel);
      renderer.domElement.removeEventListener("wheel", onWheel);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("mt-reset-camera", onResetCamera);
      window.removeEventListener("mt-toggle-view", onToggleView);
      window.removeEventListener("mt-simulate-order", onSimulateOrder);
      window.removeEventListener("mt-toggle-audio", onToggleAudio);
      engineRef.current = null;
      P.disposeTree(scene);
      renderer.dispose();
      if (renderer.domElement.parentElement === container) {
        container.removeChild(renderer.domElement);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ════════ 店铺数据变化 → 按需重建（NPC 数量独立，防订单卡死） ════════ */
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;

    const info = deriveStoreScene(store);
    const loc = store.locations.find((l) => l.selected);
    const sig = JSON.stringify([
      store.profile.name,
      store.profile.category,
      info.growthStage,
      info.levels.map((l) => l.completedTasks),
      store.products.map((p) => [p.name, p.price]),
      store.staffing.base.map((m) => [m.role, m.count]),
      loc?.deliveryRadius ?? 0,
      loc?.costs.annualRent ?? 0,
    ]);

    if (sig !== engine.dynSig) {
      engine.dynSig = sig;
      P.disposeTree(engine.dynamics);
      engine.dynamics.clear();
      engine.glowMats = [];
      engine.signMat = null;
      engine.clickables = [...engine.staticClickables];

      const addFacility = (key: string, group: THREE.Object3D, glowMat?: THREE.MeshLambertMaterial) => {
        group.traverse((o) => {
          o.userData.facilityKey = key;
        });
        engine.dynamics.add(group);
        engine.clickables.push(group);
        if (glowMat) engine.glowMats.push(glowMat);
      };

      const sign = P.buildSign(store.profile.name || "我的外卖店");
      addFacility("sign", sign.group);
      engine.signMat = sign.faceMat;

      addFacility(
        "taskboard",
        P.buildTaskBoard(
          info.growthStage,
          6,
          info.levels.map((l) => l.name),
          info.levels.map((l) => l.completed),
        ),
      );

      addFacility("map", P.buildMapStand(loc?.deliveryRadius ?? 0, loc?.costs.annualRent ?? 0));

      const wallScreen = P.buildWallScreen([
        `任务 ${info.growthStage}/6`,
        `商品 ${store.products.length}`,
        `人员 ${store.staffing.base.reduce((s, m) => s + (m.count || 0), 0)}`,
      ]);
      addFacility("screen", wallScreen.group, wallScreen.screenMat);

      addFacility("cashier", P.buildCashierCounter());

      const lightbox = P.buildMenuLightbox(store.products.map((p) => ({ name: p.name, price: p.price })));
      addFacility("menu", lightbox.group, lightbox.lightboxMat);

      const terminal = P.buildTerminal(0);
      terminal.group.position.y = 1.05;
      addFacility("terminal", terminal.group, terminal.screenMat);

      addFacility("schedule", P.buildScheduleBoard(store.staffing.base.map((m) => `${m.role} ×${m.count}`)));
      // 门口立牌为纯装饰，不注册点击
      const afs = P.buildAFrameSign(store.profile.name || "外卖");
      engine.dynamics.add(afs);

      // 节日装饰（按日期自动派生，不持久化）
      const festival = P.currentFestival(new Date());
      const decor = P.buildFestivalDecor(festival);
      if (decor) engine.dynamics.add(decor);

      // 猫亲近度 -> 位置和猫名显示
      const sp = store.sceneProgress;
      if (sp) {
        const aff = sp.cat.affinity;
        if (aff >= 60) {
          engine.cat.group.position.set(1.5, 0, 9.8);
        } else if (aff >= 30) {
          engine.cat.group.position.set(2.0, 0, 10.6);
        }
        // 植物等级 -> 视觉变化
        for (const plant of engine.plants) {
          const level = sp.plants[plant.key] ? sp.plants[plant.key].level : 0;
          if (level > 0 && !plant.wilted) {
            const scale = 1 + level * 0.15;
            plant.foliage.scale.set(scale, scale, scale);
            const mat = plant.foliage.material as THREE.MeshLambertMaterial;
            if (mat) {
              mat.color.setHex(level >= 3 ? 0x3d8b4f : level >= 2 ? 0x45a055 : 0x4e9e5a);
            }
          }
        }
      }
    }

    // NPC 数量独立管理：数量不变时保留（含进行中的订单）
    const staffCount = info.caps.staff;
    if (staffCount === engine.staffCount) return;
    engine.staffCount = staffCount;

    // 移除旧 NPC 前先安全回退订单
    for (const n of engine.staffs) {
      if (n.order) {
        if (n.order.phase === "cooking") n.order.phase = "received";
        else if (n.order.phase === "packing") n.order.phase = "atWindow";
        n.order = null;
      }
      engine.scene.remove(n.parts.group);
      P.disposeTree(n.parts.group);
    }
    engine.staffs = [];

    if (staffCount >= 1) {
      const solo = staffCount === 1;
      const spawn = (opts: { solo: boolean; expeditor: boolean; home: Vec2; role: string }) => {
        const parts = opts.expeditor
          ? P.buildCharacter({ shirt: 0xf5f5f4, apron: P.PALETTE.orange, badge: P.PALETTE.brand })
          : P.buildCharacter({ shirt: 0xf5f5f4, apron: P.PALETTE.green, chefHat: true });
        parts.group.position.set(opts.home.x, 0, opts.home.z);
        engine.scene.add(parts.group);
        parts.group.userData.npcRole = opts.solo ? "店长（兼任）" : opts.role;
        engine.clickables.push(parts.group);
        engine.staffs.push({
          parts,
          pos: { ...opts.home },
          path: null,
          pathIdx: 0,
          speed: 3.4,
          phase: "idle",
          route: [],
          routeIdx: 0,
          workUntil: 0,
          order: null,
          idleTarget: null,
          solo: opts.solo,
          expeditor: opts.expeditor,
        });
      };
      if (solo) {
        // 单人兼任：后厨制作 + 穿门洞出餐打包
        spawn({ solo: true, expeditor: false, home: { x: 0, z: -0.5 }, role: "店长" });
      } else {
        spawn({ solo: false, expeditor: true, home: EXPEDITOR_WPS[0], role: "出餐员" });
        for (let i = 0; i < staffCount - 1; i++) {
          const wp = KITCHEN_WPS[i % KITCHEN_WPS.length];
          spawn({ solo: false, expeditor: false, home: { x: wp.x, z: wp.z + 0.4 }, role: "后厨" });
        }
      }
    }
  }, [store]);

  /* ════════ 附近真实街区 → 按需重建（签名驱动；不持久化） ════════ */
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    const sig = JSON.stringify(neighborhood.map((s) => [s.id, s.name, s.sceneX, s.sceneZ]));
    if (sig === engine.neighborhoodSig) return;
    engine.neighborhoodSig = sig;
    P.disposeTree(engine.neighborhood);
    engine.neighborhood.clear();
    engine.neighborhoodGlowMats = [];
    const has = neighborhood.length > 0;
    // 真实街区就绪：铺开大地面、隐藏默认远景小店、显示远景行道树；降级/清空时复原
    engine.neighborhoodGround.visible = has;
    for (const s of engine.defaultFarShops) s.visible = !has;
    for (const s of engine.neighborhoodOnlyScenery) s.visible = has;
    for (const shop of neighborhood) {
      const { group, windowMat } = P.buildNeighborhoodShop(shop);
      group.traverse((o) => {
        o.userData.neighborhoodShop = shop;
      });
      engine.neighborhood.add(group);
      engine.neighborhoodGlowMats.push(windowMat);
    }
  }, [neighborhood]);

  /* ════════ 街区路人 → 按需重建（数量/身份/相位变化才重建） ════════ */
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    const sig = JSON.stringify(streetNpcs.map((n) => [n.id, n.audience, n.routeIndex, n.phase]));
    if (sig === engine.streetNpcSig) return;
    engine.streetNpcSig = sig;
    engine.pendingNpcId = null;
    P.disposeTree(engine.walkersGroup);
    engine.walkersGroup.clear();
    engine.walkers = [];
    for (const npc of streetNpcs) {
      const parts = P.buildStreetNpc(npc.audience);
      const route = SIDEWALK_ROUTES[npc.routeIndex % SIDEWALK_ROUTES.length];
      const { pos, wpIdx } = poseOnRoute(route, npc.phase);
      parts.group.position.set(pos.x, 0, pos.z);
      parts.group.userData.streetNpcId = npc.id;
      parts.group.userData.npcRole = `${npc.label} · 点击聊聊`;
      engine.walkersGroup.add(parts.group);
      const seq = Number(npc.id.split("-")[1]) || 0;
      engine.walkers.push({ npc, parts, pos, wpIdx, route, speed: 1.0 + (seq % 5) * 0.12, phase: "walking", nextSpawnAt: 0 });
    }
  }, [streetNpcs]);

  return <div ref={containerRef} className="absolute inset-0" />;
}
