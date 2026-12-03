"use client";

import { useEffect, useRef } from "react";
import * as THREE from "three";
import type { MerchantStore } from "../../lib/types";
import {
  ALL_OBSTACLES,
  EXPEDITOR_WPS,
  FACILITIES,
  KITCHEN_WPS,
  PARK_SPOTS,
  RIDER_ROUTE,
  RIDER_STAND,
  RIDER_STOOLS,
  SPAWN,
  WALLS,
  WINDOW_PASS,
  buildBlockedCells,
  deriveStoreScene,
  findPath,
  isBusinessHour,
  nextPosition,
  type Vec2,
} from "../../lib/store-scene";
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
}

/* ── NPC 状态 ── */
type OrderPhase = "received" | "cooking" | "atWindow" | "ready" | "pickedUp";

interface GameOrder {
  id: number;
  phase: OrderPhase;
  rider: RiderNpc | null;
  bornAt: number;
}

interface CookNpc {
  parts: P.CharacterParts;
  pos: Vec2;
  target: Vec2;
  speed: number;
  phase: "idle" | "goto" | "work";
  workUntil: number;
  workStep: number;
  wi: number;
  order: GameOrder | null;
  waypoints: Vec2[];
}

interface ExpeditorNpc {
  parts: P.CharacterParts;
  pos: Vec2;
  target: Vec2;
  speed: number;
  phase: "idle" | "goto" | "work";
  workUntil: number;
  workStep: number;
  wi: number;
  order: GameOrder | null;
  waypoints: Vec2[];
}

interface RiderNpc {
  root: THREE.Group;
  scooter: THREE.Group;
  wheels: THREE.Mesh[];
  parts: P.CharacterParts;
  pos: Vec2;
  bag: THREE.Mesh;
  phase: "ridingIn" | "walkIn" | "waiting" | "pickup" | "walkOut" | "ridingOut";
  wps: Vec2[];
  wi: number;
  waitUntil: number;
  speed: number;
  wheelRot: number;
  stool: number;
  order: GameOrder;
  parkedScooter: THREE.Group | null;
}

interface PlantState {
  group: THREE.Group;
  foliage: THREE.Mesh;
  pos: Vec2;
  wilted: boolean;
}

interface CatState {
  group: THREE.Group;
  head: THREE.Group;
  tail: THREE.Mesh;
  active: boolean;
  state: "sit" | "eat" | "lie";
  stateUntil: number;
}

interface Engine {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  raycaster: THREE.Raycaster;
  clickables: THREE.Object3D[]; // 设施命中组（静态 + 动态）
  staticClickables: THREE.Object3D[];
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
  sinkWater: THREE.Mesh;
  windowBags: THREE.Group;
  diningTrash: THREE.Group;
  cat: CatState;
  bowl: THREE.Group;
  plants: PlantState[];
  cooks: CookNpc[];
  expeditor: ExpeditorNpc | null;
  riders: RiderNpc[];
  orders: GameOrder[];
  nextOrderId: number;
  hemi: THREE.HemisphereLight;
  sun: THREE.DirectionalLight;
  interior: THREE.PointLight;
  lampMats: THREE.MeshLambertMaterial[];
  streetLampMats: THREE.MeshLambertMaterial[];
  windowMats: THREE.MeshLambertMaterial[];
  glowMats: THREE.MeshLambertMaterial[];
  orbit: { theta: number; phi: number; radius: number };
  clock: { last: number; walkT: number };
  orderSpawnAt: number;
  ambientNextAt: number;
  lightsOverride: boolean | null;
  playerSitting: boolean;
  playerActionUntil: number;
  playerAction: string | null;
  reduced: boolean;
  disposed: boolean;
  stats: OrderStats;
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

function daylight(hour: number) {
  const h = ((hour % 24) + 24) % 24;
  let i = 0;
  while (i < DAY_STOPS.length - 1 && DAY_STOPS[i + 1][0] < h) i++;
  const a = DAY_STOPS[i];
  const b = DAY_STOPS[i + 1] ?? DAY_STOPS[i];
  const span = Math.max(0.001, b[0] - a[0]);
  const t = Math.min(1, Math.max(0, (h - a[0]) / span));
  return {
    sky: new THREE.Color(a[1]).lerp(new THREE.Color(b[1]), t),
    hemi: a[2] + (b[2] - a[2]) * t,
    sun: a[3] + (b[3] - a[3]) * t,
    sunColor: new THREE.Color(a[4]).lerp(new THREE.Color(b[4]), t),
    sunPos: new THREE.Vector3().lerpVectors(a[5], b[5], t),
    glow: a[6] + (b[6] - a[6]) * t,
  };
}

function walkStep(pos: Vec2, target: Vec2, speed: number, dt: number): { pos: Vec2; arrived: boolean } {
  const dx = target.x - pos.x;
  const dz = target.z - pos.z;
  const d = Math.hypot(dx, dz);
  if (d < 0.12) return { pos: { ...target }, arrived: true };
  const step = Math.min(dt, 0.05) * speed;
  return { pos: { x: pos.x + (dx / d) * step, z: pos.z + (dz / d) * step }, arrived: false };
}

export default function StoreScene3D({
  store,
  interactive,
  onOpenFacility,
  onHover,
  onWebglError,
  onOrderStats,
  onFirstInteract,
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
  const blockedRef = useRef<Set<string>>(new Set());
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

  /* ── 初始化（一次） ── */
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
    sun.shadow.camera.left = -16;
    sun.shadow.camera.right = 16;
    sun.shadow.camera.top = 20;
    sun.shadow.camera.bottom = -20;
    sun.shadow.camera.near = 1;
    sun.shadow.camera.far = 80;
    sun.shadow.bias = -0.0004;
    sun.position.set(8, 20, 8);
    scene.add(sun);
    const interior = new THREE.PointLight(0xffd9a0, 0, 16, 1.8);
    interior.position.set(0, 3, 2.5);
    scene.add(interior);

    // 地面 / 墙体 / 屋顶
    const { floorHall, floorKitchen, street, outside } = P.buildFloors();
    scene.add(floorHall, floorKitchen, street, outside);
    const streetLampMats = (outside as unknown as { lampHeadMats: THREE.MeshLambertMaterial[] }).lampHeadMats;
    const { group: wallGroup, windowMats } = P.buildWalls(WALLS);
    scene.add(wallGroup);
    const roof = P.buildRoof();
    roof.visible = false;
    scene.add(roof);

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

    // 房间
    const toiletGroup = P.buildToiletRoom();
    const warehouseGroup = P.buildWarehouse();
    scene.add(toiletGroup, warehouseGroup);

    // 前厅：餐桌 + 骑手凳
    const dining = P.buildDiningTable();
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

    // 绿植 ×2
    const plants: PlantState[] = [];
    for (const pp of [
      { x: 3.1, z: 8.4 },
      { x: -3.1, z: -5.8 },
    ]) {
      const { group, foliage } = P.buildPlant();
      group.position.set(pp.x, 0, pp.z);
      scene.add(group);
      plants.push({ group, foliage, pos: { x: pp.x, z: pp.z }, wilted: false });
    }

    // 猫（隐藏待触发）
    const cat = P.buildCat();
    cat.group.position.set(2.4, 0, 11.4);
    cat.group.rotation.y = Math.PI / 2;
    cat.group.visible = false;
    scene.add(cat.group);
    const catState: CatState = { ...cat, active: false, state: "sit", stateUntil: 0 };
    const bowl = P.buildFoodBowl();
    bowl.position.set(2.0, 0, 11.4);
    bowl.visible = false;
    scene.add(bowl);

    // 店外：立牌 + 展示停车
    scene.add(P.buildAFrameSign(storeRef.current.profile.name || "外卖"));
    const parkingScooter = P.buildScooter();
    parkingScooter.group.position.set(4.2, 0, 10.6);
    parkingScooter.group.rotation.y = Math.PI / 2;
    scene.add(parkingScooter.group);

    // 静态设施注册为可点击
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
    plants.forEach((pl) => registerStatic(pl.pos.x > 0 ? "plant" : "plant2", pl.group));
    registerStatic("cat", cat.group);
    registerStatic("parking", parkingScooter.group);
    for (const lg of lampGroups) {
      registerStatic(lg.userData.__lampKey as string, lg);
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

    const dynamics = new THREE.Group();
    scene.add(dynamics);

    blockedRef.current = buildBlockedCells();

    const engine: Engine = {
      renderer,
      scene,
      camera,
      raycaster: new THREE.Raycaster(),
      clickables: [],
      staticClickables: [],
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
      sinkWater: sink.water,
      windowBags: new THREE.Group(),
      diningTrash: dining.trash,
      cat: catState,
      bowl,
      plants,
      cooks: [],
      expeditor: null,
      riders: [],
      orders: [],
      nextOrderId: 1,
      hemi,
      sun,
      interior,
      lampMats,
      streetLampMats,
      windowMats,
      glowMats: [],
      orbit: { ...DEFAULT_ORBIT },
      clock: { last: performance.now(), walkT: 0 },
      orderSpawnAt: performance.now() + 6000,
      ambientNextAt: performance.now() + 60000,
      lightsOverride: null,
      playerSitting: false,
      playerActionUntil: 0,
      playerAction: null,
      reduced,
      disposed: false,
      stats: { making: 0, packing: 0, waitingPickup: 0, riders: 0 },
    };
    engine.staticClickables.push(
      fridge.group, stove.group, sink.group, prep, toolsTable,
      toiletGroup, warehouseGroup, dining.group, ...stools,
      ...plants.map((pl) => pl.group), cat.group, parkingScooter.group,
      ...lampGroups,
    );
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

    /* ── 输入：点击 / 拖拽环绕 / 滚轮缩放 / 捏合 ── */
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
    const walkTo = (target: Vec2, pending: string | null, stoolIdx = -1) => {
      const c = controllerRef.current;
      const path = findPath(c.pos, target, blockedRef.current);
      if (path.length === 0) return;
      c.path = path;
      c.pending = pending;
      c.pendingStool = stoolIdx;
      targetRing.visible = true;
      targetRing.position.set(target.x, 0.06, target.z);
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
    };
    let lastMoveX = 0;
    let lastMoveY = 0;
    const onPointerMove = (e: PointerEvent) => {
      const c = controllerRef.current;
      if (c.pointers.has(e.pointerId)) {
        c.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }
      // 双指捏合缩放
      if (c.pointers.size === 2) {
        const [p1, p2] = [...c.pointers.values()];
        const d = Math.hypot(p1.x - p2.x, p1.y - p2.y);
        if (c.pinchDist > 0) {
          const o = engine.orbit;
          o.radius = Math.min(24, Math.max(7, o.radius * (c.pinchDist / d)));
        }
        c.pinchDist = d;
        return;
      }
      // 单指/左键拖拽 = 环绕旋转
      if (c.pointers.size === 1 && c.downX >= 0) {
        const total = Math.hypot(e.clientX - c.downX, e.clientY - c.downY);
        if (c.dragging || total > 8) {
          if (!c.dragging) {
            c.dragging = true;
            lastMoveX = e.clientX;
            lastMoveY = e.clientY;
          }
          if (interactiveRef.current) {
            const dx = e.clientX - lastMoveX;
            const dy = e.clientY - lastMoveY;
            const o = engine.orbit;
            o.theta -= dx * 0.006;
            o.phi = Math.min(1.31, Math.max(0.35, o.phi + dy * 0.004));
          }
          lastMoveX = e.clientX;
          lastMoveY = e.clientY;
          return;
        }
      }
      // 悬停提示（节流）
      hoverThrottle(e);
    };
    let hoverThrottleAt = 0;
    let hoverLabel: string | null = null;
    const hoverThrottle = (e: PointerEvent) => {
      const now = performance.now();
      if (now - hoverThrottleAt < 70) return;
      hoverThrottleAt = now;
      setPointer(e);
      const rc = new THREE.Raycaster();
      rc.setFromCamera(pointer, camera);
      const hit = rc.intersectObjects(engine.clickables, true)[0];
      let label: string | null = null;
      if (hit) {
        let o: THREE.Object3D | null = hit.object;
        while (o && !o.userData?.facilityKey) o = o.parent;
        const key = o?.userData?.facilityKey as string | undefined;
        if (key) {
          const fac = FACILITIES.find((f) => f.key === key);
          if (key === "cat" && !engine.cat.active) label = null;
          else label = fac?.label ?? null;
        }
      }
      renderer.domElement.style.cursor = label ? "pointer" : "default";
      if (label !== hoverLabel) {
        hoverLabel = label;
        onHoverRef.current?.(label);
      }
    };
    const onPointerUp = (e: PointerEvent) => {
      const c = controllerRef.current;
      c.pointers.delete(e.pointerId);
      if (c.pointers.size < 2) c.pinchDist = 0;
      if (!interactiveRef.current || c.dragging) {
        c.dragging = false;
        return;
      }
      if (Math.hypot(e.clientX - c.downX, e.clientY - c.downY) > 8) return;
      markInteract();
      setPointer(e);
      const rc = new THREE.Raycaster();
      rc.setFromCamera(pointer, camera);
      // 优先设施
      const facHit = rc.intersectObjects(engine.clickables, true)[0];
      if (facHit) {
        let o: THREE.Object3D | null = facHit.object;
        while (o && !o.userData?.facilityKey) o = o.parent;
        const key = o?.userData?.facilityKey as string | undefined;
        if (key) {
          if (key === "cat" && !engine.cat.active) {
            // 猫不在场：点击落空走地面
          } else if (key === "stool") {
            // 找最近空凳
            walkTo({ x: 1.9, z: 6.4 }, "sit", 1);
            return;
          } else {
            const fac = FACILITIES.find((f) => f.key === key);
            if (fac) {
              walkTo(fac.anchor, fac.action ?? fac.key);
              return;
            }
          }
        }
      }
      const floorHit = rc.intersectObjects(engine.floorMeshes)[0];
      if (floorHit) {
        walkTo({ x: floorHit.point.x, z: floorHit.point.z }, null);
      }
    };
    const onWheel = (e: WheelEvent) => {
      if (!interactiveRef.current) return;
      e.preventDefault();
      const o = engine.orbit;
      o.radius = Math.min(24, Math.max(7, o.radius * (1 + e.deltaY * 0.0012)));
    };
    const onKeyDown = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if (["w", "a", "s", "d", "arrowup", "arrowdown", "arrowleft", "arrowright"].includes(k)) {
        controllerRef.current.keys.add(k);
        markInteract();
      }
    };
    const onKeyUp = (e: KeyboardEvent) => controllerRef.current.keys.delete(e.key.toLowerCase());
    const onResetCamera = () => {
      engine.orbit = { ...DEFAULT_ORBIT };
    };
    const onTeleport = () => {
      const c = controllerRef.current;
      c.path = [];
      c.pending = null;
      targetRing.visible = false;
      standUp(engine);
      if (c.pos.z > 9.3) {
        c.pos = { x: 0, z: 8.2 };
        c.facing = Math.PI;
        engine.orbit = { ...DEFAULT_ORBIT };
      } else {
        c.pos = { x: 0, z: 11.2 };
        c.facing = 0;
        // 出门看外观：平视 + 稍远，完整看到门头与屋顶
        engine.orbit = { theta: 0, phi: 0.5, radius: 13 };
      }
    };
    const onSimulateOrder = () => {
      if (engine.cooks.length === 0 && !engine.expeditor) return;
      spawnOrder(engine, performance.now(), true);
    };
    const onVisibility = () => {
      engine.clock.last = performance.now();
    };

    renderer.domElement.addEventListener("pointerdown", onPointerDown);
    renderer.domElement.addEventListener("pointermove", onPointerMove);
    renderer.domElement.addEventListener("pointerup", onPointerUp);
    renderer.domElement.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("mt-reset-camera", onResetCamera);
    window.addEventListener("mt-teleport", onTeleport);
    window.addEventListener("mt-simulate-order", onSimulateOrder);
    document.addEventListener("visibilitychange", onVisibility);

    /* ── 订单与 NPC ── */
    function spawnOrder(eng: Engine, now: number, force = false) {
      const s = storeRef.current;
      const scene = deriveStoreScene(s);
      const hour = new Date().getHours() + new Date().getMinutes() / 60;
      const open = isBusinessHour(s.profile.businessHours, hour);
      if (!force && (!open || scene.caps.staff < 1 || scene.caps.riders < 1)) return;
      const maxOrders = 2 + (scene.caps.staff > 2 ? 1 : 0);
      if (eng.orders.length >= maxOrders) return;
      const order: GameOrder = { id: eng.nextOrderId++, phase: "received", rider: null, bornAt: now };
      eng.orders.push(order);
    }

    function spawnRider(eng: Engine, order: GameOrder) {
      const root = new THREE.Group();
      const scooter = P.buildScooter();
      const riderParts = P.buildCharacter({ shirt: P.PALETTE.blue, helmet: P.PALETTE.blue });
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
      // 找空闲停车位
      const usedSpots = new Set(eng.riders.map((r) => PARK_SPOTS.findIndex((p) => Math.abs(p.x - (r.parkedScooter?.position.x ?? -99)) < 0.1)));
      let spotIdx = 0;
      for (let i = 0; i < PARK_SPOTS.length; i++) {
        if (!usedSpots.has(i)) {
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
        bag,
        phase: "ridingIn",
        wps: [
          { x: PARK_SPOTS[spotIdx].x * 0.4, z: 11.6 },
          PARK_SPOTS[spotIdx],
        ],
        wi: 0,
        waitUntil: 0,
        speed: 6,
        wheelRot: 0,
        stool: -1,
        order,
        parkedScooter: null,
      };
      order.rider = npc;
      root.position.set(spawnX, 0, 13);
      eng.scene.add(root);
      eng.riders.push(npc);
    }

    function removeRider(eng: Engine, r: RiderNpc) {
      eng.scene.remove(r.root);
      if (r.parkedScooter) eng.scene.remove(r.parkedScooter);
      P.disposeTree(r.root);
      if (r.parkedScooter) P.disposeTree(r.parkedScooter);
    }

    function updateOrders(eng: Engine, now: number) {
      const s = storeRef.current;
      const scene = deriveStoreScene(s);
      const hour = new Date().getHours() + new Date().getMinutes() / 60;
      const open = isBusinessHour(s.profile.businessHours, hour);
      if (now > eng.orderSpawnAt) {
        spawnOrder(eng, now);
        const density = 0.5 + scene.caps.riders / 6;
        eng.orderSpawnAt = now + (14000 + Math.random() * 8000) / density;
      }
      // 订单阶段推进由 cooks/expeditor 完成；这里只清理 pickedUp
      for (let i = eng.orders.length - 1; i >= 0; i--) {
        const o = eng.orders[i];
        if (o.phase === "received") {
          // 厨师接单
          const cook = eng.cooks.find((c) => c.phase === "idle");
          if (cook) {
            cook.order = o;
            cook.phase = "goto";
            cook.waypoints = [
              { x: -1.4, z: -2.2 },
              { x: -1.3, z: 0.35 },
              { x: 1.2, z: -4.2 },
            ];
            cook.wi = 0;
            cook.workStep = 0;
            o.phase = "cooking";
            spawnRider(eng, o);
          }
        }
        if (o.phase === "atWindow") {
          const exp = eng.expeditor;
          if (exp && exp.phase === "idle") {
            exp.order = o;
            exp.phase = "goto";
            exp.waypoints = [
              { x: -0.6, z: 5.5 },
              { x: WINDOW_PASS.x, z: 2.4 },
            ];
            exp.wi = 0;
            exp.workStep = 0;
          }
        }
        if (o.phase === "pickedUp" && (!o.rider || o.rider.phase === "ridingOut")) {
          eng.orders.splice(i, 1);
        }
      }
      // 骑手上限裁剪（数据变化）
      const maxRiders = Math.min(3, scene.caps.riders);
      if (eng.riders.length > Math.max(maxRiders, 1) + 2) {
        const r = eng.riders.find((x) => x.phase === "waiting");
        if (r) {
          removeRider(eng, r);
          eng.riders = eng.riders.filter((x) => x !== r);
        }
      }
    }

    function updateCooks(eng: Engine, dt: number, now: number) {
      for (const c of eng.cooks) {
        if (c.phase === "work") {
          if (now >= c.workUntil) {
            c.workStep++;
            if (c.workStep === 1) {
              // 取完料 → 腌制台
              c.phase = "goto";
              c.wi = 1;
              eng.fridgeDoor.rotation.y = 0;
            } else if (c.workStep === 2) {
              c.phase = "goto";
              c.wi = 2;
            } else if (c.workStep === 3) {
              // 烹饪完成 → 订单到出餐口
              if (c.order) c.order.phase = "atWindow";
              c.order = null;
              c.phase = "idle";
              eng.fryBasket.position.y = 1.55;
            }
          }
          // 工作摆动
          animateArms(c.parts, now, true);
          continue;
        }
        if (c.phase === "goto") {
          const target = c.waypoints[Math.min(c.wi, c.waypoints.length - 1)];
          const res = walkStep(c.pos, target, c.speed, dt);
          c.pos = res.pos;
          if (res.arrived) {
            if (c.wi >= c.waypoints.length - 1) {
              c.phase = "work";
              c.workUntil = now + (c.workStep === 0 ? 1300 : c.workStep === 1 ? 1300 : 3200);
              if (c.workStep === 0) eng.fridgeDoor.rotation.y = -1.1; // 开冰柜门
              if (c.workStep === 2) eng.fryBasket.position.y = 1.3; // 炸篮下放
            } else {
              c.wi++;
            }
          } else {
            const dx = target.x - c.pos.x;
            const dz = target.z - c.pos.z;
            if (Math.hypot(dx, dz) > 0.1) {
              c.parts.group.rotation.y = lerpAngle(c.parts.group.rotation.y, Math.atan2(dx, -dz), Math.min(1, dt * 10));
            }
            animateWalk(c.parts, now);
          }
        }
        if (c.phase === "idle") {
          // 空闲在厨房踱步
          if (!c.target || Math.hypot(c.target.x - c.pos.x, c.target.z - c.pos.z) < 0.12) {
            c.target = KITCHEN_WPS[Math.floor(Math.random() * KITCHEN_WPS.length)];
          }
          const res = walkStep(c.pos, c.target, 2.6, dt);
          c.pos = res.pos;
          animateWalk(c.parts, now);
        }
        c.parts.group.position.set(c.pos.x, 0, c.pos.z);
      }
    }

    function updateExpeditor(eng: Engine, dt: number, now: number) {
      const e = eng.expeditor;
      if (!e) return;
      if (e.phase === "work") {
        if (now >= e.workUntil) {
          e.workStep++;
          if (e.workStep === 1) {
            e.phase = "goto";
            e.wi = 1;
          } else {
            // 放袋完成 → 待取
            if (e.order) e.order.phase = "ready";
            e.order = null;
            e.phase = "idle";
          }
        }
        animateArms(e.parts, now, true);
        return;
      }
      if (e.phase === "goto") {
        const target = e.waypoints[Math.min(e.wi, e.waypoints.length - 1)];
        const res = walkStep(e.pos, target, e.speed, dt);
        e.pos = res.pos;
        if (res.arrived) {
          if (e.wi >= e.waypoints.length - 1) {
            e.phase = "work";
            e.workUntil = now + (e.workStep === 0 ? 1200 : 800);
          } else {
            e.wi++;
          }
        } else {
          const dx = target.x - e.pos.x;
          const dz = target.z - e.pos.z;
          if (Math.hypot(dx, dz) > 0.1) {
            e.parts.group.rotation.y = lerpAngle(e.parts.group.rotation.y, Math.atan2(dx, -dz), Math.min(1, dt * 10));
          }
          animateWalk(e.parts, now);
        }
        e.parts.group.position.set(e.pos.x, 0, e.pos.z);
        return;
      }
      // idle：前厅踱步
      if (!e.target || Math.hypot(e.target.x - e.pos.x, e.target.z - e.pos.z) < 0.12) {
        e.target = EXPEDITOR_WPS[Math.floor(Math.random() * EXPEDITOR_WPS.length)];
      }
      const res = walkStep(e.pos, e.target, 2.4, dt);
      e.pos = res.pos;
      animateWalk(e.parts, now);
      e.parts.group.position.set(e.pos.x, 0, e.pos.z);
    }

    function updateRiders(eng: Engine, dt: number, now: number) {
      for (let i = eng.riders.length - 1; i >= 0; i--) {
        const r = eng.riders[i];
        if (r.phase === "waiting") {
          if (r.order && r.order.phase === "ready") {
            r.phase = "pickup";
            r.wps = [{ x: WINDOW_PASS.x, z: 2.4 }];
            r.wi = 0;
            if (r.stool >= 0) {
              r.parts.legs[0].rotation.x = 0;
              r.parts.legs[1].rotation.x = 0;
              r.parts.group.position.y = 0;
            }
          }
          continue;
        }
        if (r.phase === "ridingOut" || r.phase === "ridingIn") {
          const target = r.wps[Math.min(r.wi, r.wps.length - 1)];
          const res = walkStep(r.pos, target, r.phase === "ridingIn" ? 6 : 6.5, dt);
          r.pos = res.pos;
          r.wheelRot += Math.min(dt, 0.05) * 14;
          for (const w of r.wheels) w.rotation.x = r.wheelRot;
          if (res.arrived) {
            r.wi++;
            if (r.wi >= r.wps.length) {
              if (r.phase === "ridingIn") {
                // 到停车位 → 下车步行进店（车停原地）
                r.scooter.removeFromParent();
                r.scooter.position.set(r.pos.x, 0, r.pos.z);
                r.scooter.rotation.y = Math.PI / 2;
                eng.scene.add(r.scooter);
                r.parkedScooter = r.scooter;
                r.phase = "walkIn";
                // 找空凳或站立
                const used = new Set(eng.riders.filter((x) => x !== r).map((x) => x.stool));
                let stool = -1;
                for (let si = 0; si < RIDER_STOOLS.length; si++) {
                  if (!used.has(si)) {
                    stool = si;
                    break;
                  }
                }
                r.stool = stool;
                r.wps = [
                  { x: 0, z: 10.2 },
                  { x: 0, z: 8.2 },
                  stool >= 0 ? RIDER_STOOLS[stool] : RIDER_STAND,
                ];
                r.wi = 0;
              } else {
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
        // walkIn / pickup / walkOut：步行
        const target = r.wps[Math.min(r.wi, r.wps.length - 1)];
        const res = walkStep(r.pos, target, 3.8, dt);
        r.pos = res.pos;
        if (res.arrived) {
          r.wi++;
          if (r.wi >= r.wps.length) {
            if (r.phase === "walkIn") {
              r.phase = "waiting";
              if (r.stool >= 0) {
                // 坐下
                r.parts.legs[0].rotation.x = -1.4;
                r.parts.legs[1].rotation.x = -1.4;
                r.parts.group.position.y = 0.35;
              }
            } else if (r.phase === "pickup") {
              // 取袋
              r.bag.visible = true;
              if (r.order) r.order.phase = "pickedUp";
              r.phase = "walkOut";
              if (r.stool >= 0) {
                r.parts.legs[0].rotation.x = 0;
                r.parts.legs[1].rotation.x = 0;
                r.parts.group.position.y = 0.3;
              }
              r.wps = [
                { x: 0, z: 8.2 },
                { x: 0, z: 10.2 },
                r.parkedScooter ? { x: r.parkedScooter.position.x, z: r.parkedScooter.position.z } : { x: 0, z: 10.8 },
              ];
              r.wi = 0;
            } else if (r.phase === "walkOut") {
              // 上车骑走
              if (r.parkedScooter) {
                r.parkedScooter.removeFromParent();
                r.root.add(r.parkedScooter);
                r.scooter = r.parkedScooter;
                r.parkedScooter = null;
              }
              r.parts.arms[0].rotation.x = -0.9;
              r.parts.arms[1].rotation.x = -0.9;
              r.phase = "ridingOut";
              r.wps = [{ x: 0, z: 10.8 }, { x: Math.random() > 0.5 ? 6 : -6, z: 13.5 }];
              r.wi = 0;
            }
          }
        } else {
          const dx = target.x - r.pos.x;
          const dz = target.z - r.pos.z;
          r.root.rotation.y = lerpAngle(r.root.rotation.y, Math.atan2(dx, -dz), Math.min(1, dt * 8));
          animateWalk(r.parts, now);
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

    function animateArms(parts: P.CharacterParts, now: number, working: boolean) {
      if (working) {
        const sw = Math.sin(now / 180) * 0.35;
        parts.arms[0].rotation.x = sw;
        parts.arms[1].rotation.x = sw;
        parts.legs[0].rotation.x = 0;
        parts.legs[1].rotation.x = 0;
      }
    }

    /* ── 玩家 ── */
    function updatePlayer(eng: Engine, dt: number, now: number) {
      const c = controllerRef.current;
      const k = c.keys;
      // 相机相对输入
      const o = eng.orbit;
      const raw = {
        x: (k.has("d") || k.has("arrowright") ? 1 : 0) - (k.has("a") || k.has("arrowleft") ? 1 : 0),
        z: (k.has("s") || k.has("arrowdown") ? 1 : 0) - (k.has("w") || k.has("arrowup") ? 1 : 0),
      };
      let moving = false;
      if (interactiveRef.current && (raw.x !== 0 || raw.z !== 0)) {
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
        // 互动动作中（浇水/擦桌/喂猫）
        if (now >= eng.playerActionUntil) {
          finishAction(eng);
        }
        animateArms(eng.player, now, true);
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
      } else if (eng.playerSitting) {
        // 坐着不动
      } else {
        if (!eng.reduced) {
          eng.player.group.position.y = Math.abs(Math.sin(now / 900)) * 0.02;
        }
      }
      const { group, legs, arms } = eng.player;
      if (eng.playerSitting) {
        group.position.set(c.pos.x, 0.35, c.pos.z);
      } else {
        group.position.set(c.pos.x, 0, c.pos.z);
      }
      group.rotation.y = c.facing;
      if (moving) {
        c.walkT += dt * 9;
        const s = Math.sin(c.walkT) * 0.6;
        if (!eng.playerSitting) {
          legs[0].rotation.x = s;
          legs[1].rotation.x = -s;
          arms[0].rotation.x = -s * 0.7;
          arms[1].rotation.x = s * 0.7;
        }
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
        // 从凳子上下来，回到凳旁可行走位
        controllerRef.current.pos = { x: 1.9, z: 6.4 };
      }
    }

    function onArrive(eng: Engine, pending: string, stoolIdx: number) {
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
      if (pending === "water") {
        const plant = eng.plants.find((p) => p.wilted);
        if (plant) {
          eng.playerAction = "water";
          eng.playerActionUntil = performance.now() + 1600;
          for (const d of eng.waterDrops) {
            d.visible = true;
            d.position.set(plant.pos.x + (Math.random() - 0.5) * 0.3, 1.1, plant.pos.z + (Math.random() - 0.5) * 0.3);
          }
          controllerRef.current.facing = Math.atan2(plant.pos.x - controllerRef.current.pos.x, -(plant.pos.z - controllerRef.current.pos.z));
        }
        return;
      }
      if (pending === "feed") {
        if (eng.cat.active && eng.cat.state === "sit") {
          eng.playerAction = "feed";
          eng.playerActionUntil = performance.now() + 2500;
          eng.bowl.visible = true;
          eng.cat.state = "eat";
          eng.cat.stateUntil = performance.now() + 4000;
        }
        return;
      }
      if (pending === "wipe") {
        if (eng.diningTrash.visible) {
          eng.playerAction = "wipe";
          eng.playerActionUntil = performance.now() + 1600;
        }
        return;
      }
      // 其余 → 面板/表单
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
        }
        for (const d of eng.waterDrops) d.visible = false;
      }
      if (act === "feed") {
        eng.cat.state = "lie";
        eng.cat.stateUntil = performance.now() + 12000;
        eng.cat.group.rotation.z = 0;
        eng.cat.group.position.y = 0.08;
      }
      if (act === "wipe") {
        eng.diningTrash.visible = false;
      }
    }

    /* ── 趣味事件调度 ── */
    function updateAmbient(eng: Engine, now: number) {
      if (now < eng.ambientNextAt) return;
      eng.ambientNextAt = now + 120000 + Math.random() * 180000;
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
          eng.cat.stateUntil = now + 180000;
          eng.cat.group.visible = true;
        }
      } else {
        eng.diningTrash.visible = true;
      }
    }

    function updateCat(eng: Engine, now: number) {
      const cat = eng.cat;
      if (!cat.active) return;
      if (now >= cat.stateUntil) {
        if (cat.state === "eat") {
          cat.state = "lie";
          cat.stateUntil = now + 12000;
          cat.group.rotation.z = 0;
          cat.group.position.y = 0.08;
        } else {
          cat.active = false;
          cat.group.visible = false;
          eng.bowl.visible = false;
        }
        return;
      }
      if (cat.state === "sit") {
        cat.tail.rotation.z = 0.5 + Math.sin(now / 500) * 0.3;
      } else if (cat.state === "eat") {
        cat.head.rotation.x = 0.5 + Math.sin(now / 250) * 0.15;
      }
    }

    /* ── 视觉反馈 ── */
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
        eng.windowBags.add(ch);
      }
    }

    function updateSteam(eng: Engine, now: number) {
      const cooking = eng.cooks.some((c) => c.phase === "work" && c.workStep === 2);
      const active = cooking && !eng.reduced;
      for (let i = 0; i < eng.steam.length; i++) {
        const m = eng.steam[i];
        m.visible = active;
        if (!active) continue;
        const t = ((now / 1600 + i * 0.38) % 1.2) / 1.2;
        m.position.set(
          eng.steamAnchor.x + Math.sin(now / 700 + i) * 0.1,
          eng.steamAnchor.y + t * 0.7,
          eng.steamAnchor.z,
        );
        (m.material as THREE.MeshBasicMaterial).opacity = 0.45 * (1 - t);
        const sc = 1 + t * 1.3;
        m.scale.set(sc, sc, sc);
      }
    }

    function updateWaterDrops(eng: Engine, now: number) {
      for (const d of eng.waterDrops) {
        if (!d.visible) continue;
        const t = ((now / 500) % 1);
        d.position.y = 1.2 - t * 0.9;
        (d.material as THREE.MeshBasicMaterial).opacity = 0.8 * (1 - t);
      }
    }

    function applyDaylight(eng: Engine) {
      const hour = new Date().getHours() + new Date().getMinutes() / 60;
      const d = daylight(hour);
      (eng.scene.background as THREE.Color).copy(d.sky);
      eng.hemi.intensity = d.hemi;
      eng.sun.intensity = d.sun;
      eng.sun.color.copy(d.sunColor);
      eng.sun.position.copy(d.sunPos);
      const lampOn = eng.lightsOverride ?? d.glow > 0.45;
      eng.interior.intensity = lampOn ? 20 : 0;
      for (const m of eng.lampMats) m.emissiveIntensity = lampOn ? 1.1 : 0;
      for (const m of eng.streetLampMats) m.emissiveIntensity = d.glow > 0.4 ? 1.2 : 0;
      for (const m of eng.windowMats) m.emissiveIntensity = 0.15 + d.glow * 0.25;
      for (const m of eng.glowMats) m.emissiveIntensity = 0.18 + d.glow * 1.1;
      // 屋顶剖切：玩家在店外才显示屋顶
      const c = controllerRef.current;
      eng.roof.visible = c.pos.z > 9.3;
    }

    function updateCamera(eng: Engine) {
      const c = controllerRef.current;
      const o = eng.orbit;
      const px = c.pos.x;
      const pz = c.pos.z;
      const cy = Math.sin(o.phi) * o.radius;
      const ch = Math.cos(o.phi) * o.radius;
      camera.position.set(px + Math.sin(o.theta) * ch, cy, pz + Math.cos(o.theta) * ch);
      camera.lookAt(px, 1, pz);
    }

    function updateStats(eng: Engine) {
      const stats: OrderStats = {
        making: eng.orders.filter((o) => o.phase === "received" || o.phase === "cooking").length,
        packing: eng.orders.filter((o) => o.phase === "atWindow").length,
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

      updatePlayer(engine, dt, now);
      updateBags(engine);
      if (!engine.reduced) {
        updateOrders(engine, now);
        updateCooks(engine, dt, now);
        updateExpeditor(engine, dt, now);
        updateRiders(engine, dt, now);
        updateAmbient(engine, now);
        updateCat(engine, now);
        updateSteam(engine, now);
        updateWaterDrops(engine, now);
      }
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
      renderer.domElement.removeEventListener("wheel", onWheel);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("mt-reset-camera", onResetCamera);
      window.removeEventListener("mt-teleport", onTeleport);
      window.removeEventListener("mt-simulate-order", onSimulateOrder);
      document.removeEventListener("visibilitychange", onVisibility);
      engineRef.current = null;
      P.disposeTree(scene);
      renderer.dispose();
      if (renderer.domElement.parentElement === container) {
        container.removeChild(renderer.domElement);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ── 店铺数据变化 → 重建动态设施 + NPC 数量 ── */
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;

    P.disposeTree(engine.dynamics);
    engine.dynamics.clear();
    engine.glowMats = [];
    engine.clickables = [...engine.staticClickables];

    const addFacility = (key: string, group: THREE.Object3D, glowMat?: THREE.MeshLambertMaterial) => {
      group.traverse((o) => {
        o.userData.facilityKey = key;
      });
      engine.dynamics.add(group);
      engine.clickables.push(group);
      if (glowMat) engine.glowMats.push(glowMat);
    };

    const sceneInfo = deriveStoreScene(store);
    const loc = store.locations.find((l) => l.selected);

    const sign = P.buildSign(store.profile.name || "我的外卖店", store.profile.category);
    addFacility("sign", sign.group, sign.faceMat);

    addFacility(
      "taskboard",
      P.buildTaskBoard(
        sceneInfo.growthStage,
        6,
        sceneInfo.levels.map((l) => l.name),
        sceneInfo.levels.map((l) => l.completed),
      ),
    );

    addFacility("map", P.buildMapStand(loc?.deliveryRadius ?? 0, loc?.costs.annualRent ?? 0));

    const wallScreen = P.buildWallScreen([
      `任务 ${sceneInfo.growthStage}/6`,
      `商品 ${store.products.length}`,
      `人员 ${store.staffing.base.reduce((s, m) => s + (m.count || 0), 0)}`,
    ]);
    addFacility("screen", wallScreen.group, wallScreen.screenMat);

    const cashier = P.buildCashier(store.products.map((p) => ({ name: p.name, price: p.price })));
    addFacility("cashier", cashier.group, cashier.lightboxMat);

    const activeOrders = engine.orders.filter((o) => o.phase === "cooking" || o.phase === "atWindow").length;
    const terminal = P.buildTerminal(activeOrders);
    terminal.group.position.y = 1.05;
    addFacility("terminal", terminal.group, terminal.screenMat);

    // 出餐口：窗台上袋子组即可点击命中区（袋子为空时放隐形命中盒）
    const bagsGroup = new THREE.Group();
    const hitbox = new THREE.Mesh(
      new THREE.BoxGeometry(1.8, 1.2, 0.6),
      new THREE.MeshBasicMaterial({ visible: false }),
    );
    hitbox.position.set(0, 1.3, 0);
    bagsGroup.add(hitbox);
    engine.windowBags = bagsGroup;
    addFacility("window", bagsGroup);

    addFacility("schedule", P.buildScheduleBoard(store.staffing.base.map((m) => `${m.role} ×${m.count}`)));

    // 店员数量派生：1 名出餐员 + N 名后厨
    for (const c of engine.cooks) {
      engine.scene.remove(c.parts.group);
      P.disposeTree(c.parts.group);
    }
    engine.cooks = [];
    if (engine.expeditor) {
      engine.scene.remove(engine.expeditor.parts.group);
      P.disposeTree(engine.expeditor.parts.group);
      engine.expeditor = null;
    }
    const staffCount = sceneInfo.caps.staff;
    if (staffCount >= 1) {
      const exp = P.buildCharacter({ shirt: 0xf5f5f4, apron: P.PALETTE.green });
      exp.group.position.set(-0.6, 0, 5.5);
      engine.scene.add(exp.group);
      engine.expeditor = {
        parts: exp,
        pos: { x: -0.6, z: 5.5 },
        target: EXPEDITOR_WPS[0],
        speed: 3.2,
        phase: "idle",
        workUntil: 0,
        workStep: 0,
        wi: 0,
        order: null,
        waypoints: [],
      };
    }
    const cookCount = Math.max(0, staffCount - 1);
    for (let i = 0; i < cookCount; i++) {
      const parts = P.buildCharacter({ shirt: 0xf5f5f4, apron: P.PALETTE.green });
      const wp = KITCHEN_WPS[i % KITCHEN_WPS.length];
      parts.group.position.set(wp.x, 0, wp.z + 0.4);
      engine.scene.add(parts.group);
      engine.cooks.push({
        parts,
        pos: { x: wp.x, z: wp.z + 0.4 },
        target: KITCHEN_WPS[(i + 1) % KITCHEN_WPS.length],
        speed: 3.4 + (i % 3) * 0.2,
        phase: "idle",
        workUntil: 0,
        workStep: 0,
        wi: 0,
        order: null,
        waypoints: [],
      });
    }
  }, [store]);

  return <div ref={containerRef} className="absolute inset-0" />;
}
