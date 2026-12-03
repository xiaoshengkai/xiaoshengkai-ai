"use client";

import { useEffect, useRef } from "react";
import * as THREE from "three";
import type { MerchantStore } from "../../lib/types";
import {
  ALL_OBSTACLES,
  FACILITIES,
  SPAWN,
  buildBlockedCells,
  deriveStoreScene,
  findPath,
  isBusinessHour,
  nextPosition,
  type Vec2,
} from "../../lib/store-scene";
import * as P from "./scene-props";

export interface StoreScene3DProps {
  store: MerchantStore;
  /** 表单抽屉打开时禁用场景输入 */
  interactive: boolean;
  /** 走到设施后的回调（taskboard/screen/设备面板） */
  onOpenFacility: (key: string) => void;
  onHover?: (label: string | null) => void;
  onWebglError?: () => void;
}

interface StaffNpc {
  parts: P.CharacterParts;
  pos: Vec2;
  target: Vec2;
  pauseUntil: number;
  speed: number;
}

interface RiderNpc {
  root: THREE.Group;
  parts: P.CharacterParts;
  wheels: THREE.Mesh[];
  bag: THREE.Mesh;
  pos: Vec2;
  wps: Vec2[];
  wi: number;
  phase: "in" | "wait" | "out";
  waitUntil: number;
  speed: number;
  wheelRot: number;
}

interface Engine {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  raycaster: THREE.Raycaster;
  floorMesh: THREE.Mesh;
  facilityGroups: THREE.Group[];
  dynamics: THREE.Group;
  player: P.CharacterParts;
  targetRing: THREE.Mesh;
  steam: THREE.Mesh[];
  steamAnchor: THREE.Vector3;
  staffs: StaffNpc[];
  riders: RiderNpc[];
  hemi: THREE.HemisphereLight;
  sun: THREE.DirectionalLight;
  interior: THREE.PointLight;
  lampMats: THREE.MeshLambertMaterial[];
  streetLampMats: THREE.MeshLambertMaterial[];
  windowMats: THREE.MeshLambertMaterial[];
  glowMats: THREE.MeshLambertMaterial[];
  clock: { last: number; walkT: number; animT: number };
  riderSpawnAt: number;
  lightsOverride: boolean | null;
  reduced: boolean;
  disposed: boolean;
}

interface Controller {
  pos: Vec2;
  facing: number;
  path: Vec2[];
  pending: string | null;
  keys: Set<string>;
  downX: number;
  downY: number;
  walkT: number;
}

const CAM_OFFSET = new THREE.Vector3(0, 13.5, 9.5);
const PLAYER_SPEED = 5.2;

const KITCHEN_WPS: Vec2[] = [
  { x: -10, z: -5.6 },
  { x: -7.5, z: -5.6 },
  { x: -5, z: -5.6 },
  { x: -2.8, z: -5.6 },
];
const SHELF_WP: Vec2 = { x: 4.2, z: 3.4 };
const RIDER_WAIT_SPOTS: Vec2[] = [
  { x: 4.4, z: 3.4 },
  { x: 7.6, z: 3.2 },
  { x: 6, z: 2.4 },
];

/** 昼夜关键帧：[小时, 天空色, 半球光, 主光, 主光色, 主光位, 夜光因子] */
const DAY_STOPS: Array<[number, number, number, number, number, THREE.Vector3, number]> = [
  [0, 0x0e1a30, 0.28, 0.06, 0x7aa2ff, new THREE.Vector3(0, 20, -10), 1],
  [5, 0x0e1a30, 0.28, 0.06, 0x7aa2ff, new THREE.Vector3(0, 20, -10), 1],
  [7, 0xf5c99a, 0.5, 0.65, 0xffd9a0, new THREE.Vector3(14, 10, 8), 0.35],
  [9, 0xbcd7ee, 0.85, 1.2, 0xfff4e0, new THREE.Vector3(10, 20, 8), 0.05],
  [16, 0xbcd7ee, 0.85, 1.2, 0xfff4e0, new THREE.Vector3(10, 20, 8), 0.05],
  [18, 0xe8a06a, 0.55, 0.8, 0xff9a4d, new THREE.Vector3(-14, 7, 5), 0.45],
  [19.5, 0x26304d, 0.34, 0.18, 0x8fa8d8, new THREE.Vector3(-8, 16, -8), 0.9],
  [21, 0x0e1a30, 0.28, 0.06, 0x7aa2ff, new THREE.Vector3(0, 20, -10), 1],
  [24, 0x0e1a30, 0.28, 0.06, 0x7aa2ff, new THREE.Vector3(0, 20, -10), 1],
];

function lerpAngle(a: number, b: number, t: number): number {
  let d = ((b - a) % (Math.PI * 2) + Math.PI * 3) % (Math.PI * 2) - Math.PI;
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

export default function StoreScene3D({ store, interactive, onOpenFacility, onHover, onWebglError }: StoreScene3DProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<Engine | null>(null);
  const controllerRef = useRef<Controller>({
    pos: { ...SPAWN },
    facing: Math.PI,
    path: [],
    pending: null,
    keys: new Set(),
    downX: -1,
    downY: -1,
    walkT: 0,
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

  const blockedRef = useRef<Set<string>>(new Set());

  // ── 初始化（一次）：渲染器 / 灯光 / 静态场景 / 玩家 / 循环 ──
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
    const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 150);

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
    sun.shadow.camera.left = -22;
    sun.shadow.camera.right = 22;
    sun.shadow.camera.top = 22;
    sun.shadow.camera.bottom = -22;
    sun.shadow.camera.near = 1;
    sun.shadow.camera.far = 70;
    sun.shadow.bias = -0.0004;
    sun.position.set(10, 20, 8);
    scene.add(sun);
    const interior = new THREE.PointLight(0xffd9a0, 0, 20, 1.8);
    interior.position.set(0, 3, 2);
    scene.add(interior);

    // 静态：地板/街道/墙/绿植（厨房设备与吊灯随店铺重建，便于注册点击）
    const { floor, outside, lampHeadMats: streetLampMats } = P.buildFloorAndStreet();
    scene.add(floor, outside);
    const { group: walls, windowMats } = P.buildWalls();
    scene.add(walls);
    const lampMats: THREE.MeshLambertMaterial[] = [];
    for (const pp of [
      { x: -11.3, z: 7.3 },
      { x: 11.3, z: -7.3 },
    ]) {
      const plant = P.buildPlant();
      plant.position.set(pp.x, 0, pp.z);
      scene.add(plant);
    }

    // 玩家（店长）
    const player = P.buildCharacter({ shirt: P.PALETTE.brand, cap: P.PALETTE.orange, apron: 0xf08c3a });
    player.group.position.set(SPAWN.x, 0, SPAWN.z);
    scene.add(player.group);

    const targetRing = P.buildTargetRing();
    scene.add(targetRing);

    const steam = P.buildSteamPuffs();
    for (const s of steam) {
      s.position.set(-7.5, 1.6, -7);
      scene.add(s);
    }

    const dynamics = new THREE.Group();
    scene.add(dynamics);

    blockedRef.current = buildBlockedCells();

    const engine: Engine = {
      renderer,
      scene,
      camera,
      raycaster: new THREE.Raycaster(),
      floorMesh: floor,
      facilityGroups: [],
      dynamics,
      player,
      targetRing,
      steam,
      steamAnchor: new THREE.Vector3(-7.5, 1.6, -7),
      staffs: [],
      riders: [],
      hemi,
      sun,
      interior,
      lampMats,
      streetLampMats,
      windowMats,
      glowMats: [],
      clock: { last: performance.now(), walkT: 0, animT: 0 },
      riderSpawnAt: performance.now() + 4000,
      lightsOverride: null,
      reduced,
      disposed: false,
    };
    engineRef.current = engine;

    // 相机初始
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

    // ── 输入 ──
    const pointer = new THREE.Vector2();
    const setPointer = (e: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    };
    const walkTo = (target: Vec2, pending: string | null) => {
      const c = controllerRef.current;
      const path = findPath(c.pos, target, blockedRef.current);
      if (path.length === 0) return;
      c.path = path;
      c.pending = pending;
      targetRing.visible = true;
      targetRing.position.set(target.x, 0.06, target.z);
    };
    const onPointerDown = (e: PointerEvent) => {
      controllerRef.current.downX = e.clientX;
      controllerRef.current.downY = e.clientY;
    };
    const onPointerUp = (e: PointerEvent) => {
      if (!interactiveRef.current) return;
      const c = controllerRef.current;
      if (Math.hypot(e.clientX - c.downX, e.clientY - c.downY) > 8) return; // 拖动不算点击
      setPointer(e);
      const raycaster = new THREE.Raycaster();
      raycaster.setFromCamera(pointer, camera);
      // 优先设施
      const facHit = raycaster.intersectObjects(engine.facilityGroups, true)[0];
      if (facHit) {
        let o: THREE.Object3D | null = facHit.object;
        while (o && !o.userData?.facilityKey) o = o.parent;
        const key = o?.userData?.facilityKey as string | undefined;
        if (key) {
          const fac = FACILITIES.find((f) => f.key === key);
          if (fac) {
            walkTo(fac.anchor, fac.key);
            return;
          }
        }
      }
      const floorHit = raycaster.intersectObject(floor)[0];
      if (floorHit) {
        const p = floorHit.point;
        walkTo({ x: p.x, z: p.z }, null);
      }
    };
    let hoverThrottle = 0;
    let hoverLabel: string | null = null;
    const onPointerMove = (e: PointerEvent) => {
      const now = performance.now();
      if (now - hoverThrottle < 60) return;
      hoverThrottle = now;
      setPointer(e);
      const raycaster = new THREE.Raycaster();
      raycaster.setFromCamera(pointer, camera);
      const hit = raycaster.intersectObjects(engine.facilityGroups, true)[0];
      let label: string | null = null;
      if (hit) {
        let o: THREE.Object3D | null = hit.object;
        while (o && !o.userData?.facilityKey) o = o.parent;
        const key = o?.userData?.facilityKey as string | undefined;
        if (key) label = FACILITIES.find((f) => f.key === key)?.label ?? null;
      }
      renderer.domElement.style.cursor = label ? "pointer" : "default";
      if (label !== hoverLabel) {
        hoverLabel = label;
        onHoverRef.current?.(label);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if (["w", "a", "s", "d", "arrowup", "arrowdown", "arrowleft", "arrowright"].includes(k)) {
        controllerRef.current.keys.add(k);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => controllerRef.current.keys.delete(e.key.toLowerCase());
    const onVisibility = () => {
      engine.clock.last = performance.now();
    };

    renderer.domElement.addEventListener("pointerdown", onPointerDown);
    renderer.domElement.addEventListener("pointerup", onPointerUp);
    renderer.domElement.addEventListener("pointermove", onPointerMove);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    document.addEventListener("visibilitychange", onVisibility);

    // ── 帧循环 ──
    const tmpVec = new THREE.Vector3();
    const skyColor = new THREE.Color();

    const updatePlayer = (dt: number, now: number) => {
      const c = controllerRef.current;
      const k = c.keys;
      const input = {
        x: (k.has("d") || k.has("arrowright") ? 1 : 0) - (k.has("a") || k.has("arrowleft") ? 1 : 0),
        z: (k.has("s") || k.has("arrowdown") ? 1 : 0) - (k.has("w") || k.has("arrowup") ? 1 : 0),
      };
      let moving = false;
      if (interactiveRef.current && (input.x !== 0 || input.z !== 0)) {
        c.path = [];
        c.pending = null;
        targetRing.visible = false;
        c.pos = nextPosition(c.pos, input, PLAYER_SPEED, dt, ALL_OBSTACLES);
        c.facing = lerpAngle(c.facing, Math.atan2(input.x, -input.z), Math.min(1, dt * 14));
        moving = true;
      } else if (c.path.length > 0) {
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
            if (pending === "lamp") {
              engine.lightsOverride = !engine.lightsOverride;
            } else if (pending) {
              onOpenFacilityRef.current(pending);
            }
          }
        } else {
          const step = Math.min(dt, 0.05) * PLAYER_SPEED;
          c.pos = { x: c.pos.x + (dx / d) * step, z: c.pos.z + (dz / d) * step };
          c.facing = lerpAngle(c.facing, Math.atan2(dx, -dz), Math.min(1, dt * 12));
          moving = true;
        }
      }
      // 动画
      const { group, legs, arms } = engine.player;
      group.position.set(c.pos.x, 0, c.pos.z);
      group.rotation.y = c.facing;
      if (moving) {
        c.walkT += dt * 9;
        const s = Math.sin(c.walkT) * 0.62;
        legs[0].rotation.x = s;
        legs[1].rotation.x = -s;
        arms[0].rotation.x = -s * 0.7;
        arms[1].rotation.x = s * 0.7;
      } else {
        legs[0].rotation.x *= 0.8;
        legs[1].rotation.x *= 0.8;
        arms[0].rotation.x *= 0.8;
        arms[1].rotation.x *= 0.8;
        if (!engine.reduced) {
          group.position.y = Math.abs(Math.sin(now / 900)) * 0.025;
        }
      }
    };

    const walkNpc = (pos: Vec2, target: Vec2, speed: number, dt: number): { pos: Vec2; arrived: boolean } => {
      const dx = target.x - pos.x;
      const dz = target.z - pos.z;
      const d = Math.hypot(dx, dz);
      if (d < 0.15) return { pos: { ...target }, arrived: true };
      const step = Math.min(dt, 0.05) * speed;
      return {
        pos: { x: pos.x + (dx / d) * step, z: pos.z + (dz / d) * step },
        arrived: false,
      };
    };

    const updateStaffs = (dt: number, now: number) => {
      for (const s of engine.staffs) {
        if (now < s.pauseUntil) {
          s.parts.legs[0].rotation.x *= 0.8;
          s.parts.legs[1].rotation.x *= 0.8;
          continue;
        }
        const r = walkNpc(s.pos, s.target, s.speed, dt);
        s.pos = r.pos;
        if (r.arrived) {
          const toShelf = Math.random() < 0.28;
          s.target = toShelf ? SHELF_WP : KITCHEN_WPS[Math.floor(Math.random() * KITCHEN_WPS.length)];
          if (!toShelf && Math.random() < 0.5) {
            s.target = KITCHEN_WPS[Math.floor(Math.random() * KITCHEN_WPS.length)];
          }
          s.pauseUntil = now + 1200 + Math.random() * 1800;
          s.parts.legs[0].rotation.x = 0;
          s.parts.legs[1].rotation.x = 0;
        } else {
          const t = now / 1000;
          const sw = Math.sin(t * 8 + s.speed) * 0.5;
          s.parts.legs[0].rotation.x = sw;
          s.parts.legs[1].rotation.x = -sw;
          const dx = s.target.x - s.pos.x;
          const dz = s.target.z - s.pos.z;
          if (Math.hypot(dx, dz) > 0.2) {
            s.parts.group.rotation.y = lerpAngle(s.parts.group.rotation.y, Math.atan2(dx, -dz), Math.min(1, dt * 10));
          }
        }
        s.parts.group.position.set(s.pos.x, 0, s.pos.z);
      }
    };

    const spawnRider = (now: number) => {
      const root = new THREE.Group();
      const scooter = P.buildScooter();
      const rider = P.buildCharacter({ shirt: P.PALETTE.blue, helmet: P.PALETTE.blue });
      rider.group.position.set(0, 0.34, 0.02);
      rider.arms[0].rotation.x = -1.0;
      rider.arms[1].rotation.x = -1.0;
      root.add(scooter.group);
      root.add(rider.group);
      const bagMesh = new THREE.Mesh(
        new THREE.BoxGeometry(0.36, 0.42, 0.26),
        new THREE.MeshLambertMaterial({ color: P.PALETTE.brand }),
      );
      bagMesh.position.set(0, 0.75, -0.15);
      bagMesh.visible = false;
      bagMesh.castShadow = true;
      root.add(bagMesh);
      const spot = RIDER_WAIT_SPOTS[Math.floor(Math.random() * RIDER_WAIT_SPOTS.length)];
      const spawnX = (Math.random() * 16 - 8) | 0;
      const riderNpc: RiderNpc = {
        root,
        parts: rider,
        wheels: scooter.wheels,
        bag: bagMesh,
        pos: { x: spawnX, z: 13.5 },
        wps: [
          { x: 0, z: 10.6 },
          { x: 0, z: 7.2 },
          { ...spot },
        ],
        wi: 0,
        phase: "in",
        waitUntil: 0,
        speed: 5.5,
        wheelRot: 0,
      };
      root.position.set(spawnX, 0, 13.5);
      scene.add(root);
      engine.riders.push(riderNpc);
      // 骑手密度派生刷新间隔
      const density = 0.6 + deriveStoreScene(storeRef.current).caps.riders / 6;
      engine.riderSpawnAt = now + (9000 + Math.random() * 7000) / density;
    };

    const removeRider = (r: RiderNpc) => {
      scene.remove(r.root);
      P.disposeTree(r.root);
    };

    const updateRiders = (dt: number, now: number) => {
      const s = storeRef.current;
      const open = isBusinessHour(s.profile.businessHours, new Date().getHours() + new Date().getMinutes() / 60);
      const maxRiders = Math.min(3, deriveStoreScene(s).caps.riders);
      if (open && engine.riders.length < maxRiders && now > engine.riderSpawnAt) {
        spawnRider(now);
      }
      for (let i = engine.riders.length - 1; i >= 0; i--) {
        const r = engine.riders[i];
        if (r.phase === "wait") {
          if (now >= r.waitUntil) {
            r.phase = "out";
            r.bag.visible = true;
            r.wps = [
              { x: 0, z: 7.2 },
              { x: 0, z: 10.6 },
              { x: (Math.random() * 16 - 8) | 0, z: 14.5 },
            ];
            r.wi = 0;
          }
          continue;
        }
        const target = r.wps[r.wi];
        const res = walkNpc(r.pos, target, r.phase === "in" ? r.speed : 6.5, dt);
        r.pos = res.pos;
        if (res.arrived) {
          r.wi++;
          if (r.wi >= r.wps.length) {
            if (r.phase === "in") {
              r.phase = "wait";
              r.waitUntil = now + 3000 + Math.random() * 3500;
            } else {
              removeRider(r);
              engine.riders.splice(i, 1);
              continue;
            }
          }
        } else {
          const dx = target.x - r.pos.x;
          const dz = target.z - r.pos.z;
          r.root.rotation.y = lerpAngle(r.root.rotation.y, Math.atan2(dx, -dz), Math.min(1, dt * 8));
          r.wheelRot += Math.min(dt, 0.05) * 12;
          for (const w of r.wheels) w.rotation.x = r.wheelRot;
        }
        r.root.position.set(r.pos.x, 0, r.pos.z);
      }
    };

    const updateSteam = (now: number) => {
      const s = storeRef.current;
      const open = isBusinessHour(s.profile.businessHours, new Date().getHours() + new Date().getMinutes() / 60);
      const active = open && engine.staffs.length > 0 && !engine.reduced;
      for (let i = 0; i < engine.steam.length; i++) {
        const m = engine.steam[i];
        m.visible = active;
        if (!active) continue;
        const t = ((now / 1600 + i * 0.38) % 1.2) / 1.2;
        m.position.set(
          engine.steamAnchor.x + Math.sin(now / 700 + i) * 0.12,
          engine.steamAnchor.y + t * 0.85,
          engine.steamAnchor.z,
        );
        const mat = m.material as THREE.MeshBasicMaterial;
        mat.opacity = 0.45 * (1 - t);
        const sc = 1 + t * 1.4;
        m.scale.set(sc, sc, sc);
      }
    };

    const applyDaylight = () => {
      const hour = new Date().getHours() + new Date().getMinutes() / 60;
      const d = daylight(hour);
      skyColor.copy(d.sky);
      scene.background = skyColor;
      if (scene.fog) {
        (scene.fog as THREE.Fog).color.copy(d.sky);
      }
      engine.hemi.intensity = d.hemi;
      engine.sun.intensity = d.sun;
      engine.sun.color.copy(d.sunColor);
      engine.sun.position.copy(d.sunPos);
      engine.sun.position.addScalar(0);
      const lampOn = engine.lightsOverride ?? d.glow > 0.45;
      engine.interior.intensity = lampOn ? 26 : 0;
      for (const m of engine.lampMats) m.emissiveIntensity = lampOn ? 1.1 : 0;
      for (const m of engine.streetLampMats) m.emissiveIntensity = d.glow > 0.4 ? 1.2 : 0;
      for (const m of engine.windowMats) m.emissiveIntensity = 0.15 + d.glow * 0.25;
      for (const m of engine.glowMats) m.emissiveIntensity = 0.18 + d.glow * 1.1;
    };

    const updateCamera = (dt: number) => {
      const c = controllerRef.current;
      tmpVec.set(c.pos.x + CAM_OFFSET.x, CAM_OFFSET.y, c.pos.z + CAM_OFFSET.z);
      const t = engine.reduced ? 1 : Math.min(1, dt * 4.5);
      camera.position.lerp(tmpVec, t);
      camera.lookAt(c.pos.x, 1, c.pos.z);
    };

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
      engine.clock.animT += dt;

      updatePlayer(dt, now);
      if (!engine.reduced) {
        updateStaffs(dt, now);
        updateRiders(dt, now);
      }
      updateSteam(now);
      applyDaylight();
      updateCamera(dt);
      renderer.render(scene, camera);
    };
    raf = requestAnimationFrame(loop);

    return () => {
      engine.disposed = true;
      cancelAnimationFrame(raf);
      ro.disconnect();
      renderer.domElement.removeEventListener("pointerdown", onPointerDown);
      renderer.domElement.removeEventListener("pointerup", onPointerUp);
      renderer.domElement.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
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

  // ── 店铺数据变化 → 重建动态设施（招牌/任务板/菜单/终端/货架/看板/排班/店员） ──
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;

    P.disposeTree(engine.dynamics);
    engine.dynamics.clear();
    engine.glowMats = [];
    engine.facilityGroups = [];

    const addFacility = (key: string, group: THREE.Group, glowMat?: THREE.MeshLambertMaterial) => {
      group.traverse((o) => {
        o.userData.facilityKey = key;
      });
      engine.dynamics.add(group);
      engine.facilityGroups.push(group);
      if (glowMat) engine.glowMats.push(glowMat);
    };

    const scene = deriveStoreScene(store);
    const loc = store.locations.find((l) => l.selected);
    const hour = new Date().getHours() + new Date().getMinutes() / 60;
    const open = isBusinessHour(store.profile.businessHours, hour);

    const sign = P.buildSign(store.profile.name || "我的外卖店", store.profile.category);
    addFacility("sign", sign.group, sign.faceMat);

    addFacility(
      "taskboard",
      P.buildTaskBoard(
        scene.growthStage,
        6,
        scene.levels.map((l) => l.name),
        scene.levels.map((l) => l.completed),
      ),
    );

    addFacility("map", P.buildMapStand(loc?.deliveryRadius ?? 0, loc?.costs.annualRent ?? 0));

    const counter = P.buildCounter(store.products.map((p) => ({ name: p.name, price: p.price })));
    addFacility("menu", counter.group, counter.lightboxMat);

    const terminal = P.buildTerminal(open ? Math.min(3, scene.caps.riders + 1) : 0);
    addFacility("terminal", terminal.group, terminal.screenMat);

    addFacility("shelf", P.buildShelf(open ? 2 : 0));

    const wallScreen = P.buildWallScreen([
      `任务进度 ${scene.growthStage}/6`,
      `商品 ${store.products.length} 个`,
      `基础人员 ${store.staffing.base.reduce((s, m) => s + (m.count || 0), 0)} 人`,
    ]);
    addFacility("screen", wallScreen.group, wallScreen.screenMat);

    addFacility("schedule", P.buildScheduleBoard(store.staffing.base.map((m) => `${m.role} ×${m.count}`)));

    // 厨房设施 + 吊灯（随店铺重建，注册点击）
    addFacility("fridge", P.buildFridge());
    addFacility("fryer", P.buildFryer().group);
    addFacility("stove", P.buildStove());
    addFacility("sink", P.buildSink());
    engine.lampMats = [];
    for (const lx of [-4, 4]) {
      const { group: lg, bulbMat } = P.buildPendantLamp();
      lg.position.set(lx, 0, -2);
      addFacility("lamp", lg);
      engine.lampMats.push(bulbMat);
    }

    // 店员数量随 staffing 派生
    for (const s of engine.staffs) {
      engine.scene.remove(s.parts.group);
      P.disposeTree(s.parts.group);
    }
    engine.staffs = [];
    const staffCount = scene.caps.staff;
    for (let i = 0; i < staffCount; i++) {
      const parts = P.buildCharacter({ shirt: 0xf5f5f4, apron: P.PALETTE.green });
      const wp = KITCHEN_WPS[i % KITCHEN_WPS.length];
      parts.group.position.set(wp.x, 0, wp.z + 0.3);
      engine.scene.add(parts.group);
      engine.staffs.push({
        parts,
        pos: { x: wp.x, z: wp.z + 0.3 },
        target: KITCHEN_WPS[(i + 1) % KITCHEN_WPS.length],
        pauseUntil: performance.now() + 1000 + i * 700,
        speed: 3.6 + (i % 3) * 0.3,
      });
    }
    // 骑手上限变化时裁剪
    const maxRiders = Math.min(3, scene.caps.riders);
    while (engine.riders.length > Math.max(maxRiders, 0) + 1) {
      const r = engine.riders.pop();
      if (r) {
        engine.scene.remove(r.root);
        P.disposeTree(r.root);
      }
    }
  }, [store]);

  return <div ref={containerRef} className="absolute inset-0" />;
}
