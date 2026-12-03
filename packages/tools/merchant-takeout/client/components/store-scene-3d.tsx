"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import type { MerchantStore, MerchantLevelId } from "../../lib/types";
import {
  deriveStoreScene,
  nextPosition,
  nearestZone,
  type MoveInput,
  type SceneZone,
} from "../../lib/store-scene";

type ViewMode = "overview" | "walk";

interface StoreScene3DProps {
  store: MerchantStore;
  onOpenLevel: (level: MerchantLevelId) => void;
}

const COLOR = {
  completed: 0x16a34a,
  ready: 0xf97316,
  empty: 0xd6d3d1,
  hover: 0xfacc15,
  floor: 0xf5f5f4,
  wall: 0x1c1917,
  prop: 0xffe135,
};

interface ZoneHandle {
  level: MerchantLevelId;
  pad: THREE.Mesh;
  baseColor: number;
}

export default function StoreScene3D({ store, onOpenLevel }: StoreScene3DProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [webglError, setWebglError] = useState(false);
  const [viewMode, setViewMode] = useState<ViewMode>("overview");
  const [hover, setHover] = useState<{ label: string; status: string; tasks: string } | null>(null);
  const [nearLevel, setNearLevel] = useState<MerchantLevelId | null>(null);

  const engineRef = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    raycaster: THREE.Raycaster;
    zones: ZoneHandle[];
    character: THREE.Group;
  } | null>(null);
  const characterPosRef = useRef({ x: 0, z: 7 });
  const sceneZonesRef = useRef<SceneZone[]>([]);
  const keysRef = useRef<Set<string>>(new Set());
  const viewModeRef = useRef<ViewMode>("overview");
  viewModeRef.current = viewMode;
  const onOpenLevelRef = useRef(onOpenLevel);
  onOpenLevelRef.current = onOpenLevel;

  useEffect(() => {
    if (!containerRef.current) return;
    const container = containerRef.current;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      setWebglError(true);
      return;
    }

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 200);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    renderer.domElement.style.display = "block";
    renderer.domElement.style.cursor = "pointer";
    renderer.domElement.setAttribute("aria-label", "店铺三维导览");
    container.appendChild(renderer.domElement);

    scene.add(new THREE.AmbientLight(0xffffff, 0.9));
    const dir = new THREE.DirectionalLight(0xffffff, 1.4);
    dir.position.set(8, 18, 6);
    scene.add(dir);

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(26, 18),
      new THREE.MeshLambertMaterial({ color: COLOR.floor }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.15;
    scene.add(floor);

    const wallMat = new THREE.MeshLambertMaterial({ color: COLOR.wall });
    for (const [x, z, w, d] of [
      [-13, 0, 0.4, 18],
      [13, 0, 0.4, 18],
      [0, 9, 26, 0.4],
      [0, -9, 26, 0.4],
    ] as Array<[number, number, number, number]>) {
      const wall = new THREE.Mesh(new THREE.BoxGeometry(w, 1.2, d), wallMat);
      wall.position.set(x, 0.45, z);
      scene.add(wall);
    }

    // 店长角色（程序化低多边形，小盛开 IP）
    const character = buildCharacter();
    character.position.set(0, 0, 7);
    scene.add(character);

    const raycaster = new THREE.Raycaster();
    const zones: ZoneHandle[] = [];
    engineRef.current = { renderer, scene, camera, raycaster, zones, character };

    const fitOverview = () => {
      const w = container.clientWidth || 1;
      const h = container.clientHeight || 1;
      renderer.setSize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      const radius = Math.hypot(13, 9);
      camera.position.set(0, radius * 1.35, radius * 1.1);
      camera.lookAt(0, 0, 0);
    };
    fitOverview();
    window.addEventListener("resize", fitOverview);

    const pointer = new THREE.Vector2();
    const setPointer = (e: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    };
    const onPointerMove = (e: PointerEvent) => {
      if (viewModeRef.current !== "overview") return;
      setPointer(e);
      raycaster.setFromCamera(pointer, camera);
      const hit = raycaster.intersectObjects(zones.map((z) => z.pad), false)[0]?.object as THREE.Mesh | undefined;
      for (const z of zones) {
        (z.pad.material as THREE.MeshLambertMaterial).color.setHex(hit === z.pad ? COLOR.hover : z.baseColor);
      }
      renderer.render(scene, camera);
    };
    const onClick = () => {
      if (viewModeRef.current !== "overview") return;
      raycaster.setFromCamera(pointer, camera);
      const hit = raycaster.intersectObjects(zones.map((z) => z.pad), false)[0]?.object as THREE.Mesh | undefined;
      const zone = zones.find((z) => z.pad === hit);
      if (zone) onOpenLevelRef.current(zone.level);
    };
    renderer.domElement.addEventListener("pointermove", onPointerMove);
    renderer.domElement.addEventListener("click", onClick);

    // 键盘输入
    const onKeyDown = (e: KeyboardEvent) => keysRef.current.add(e.key.toLowerCase());
    const onKeyUp = (e: KeyboardEvent) => keysRef.current.delete(e.key.toLowerCase());
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);

    // 渲染循环：走动模式每帧更新；总览模式按需渲染
    let raf = 0;
    let last = performance.now();
    const loop = () => {
      raf = requestAnimationFrame(loop);
      if (viewModeRef.current !== "walk") return;
      const now = performance.now();
      const delta = (now - last) / 1000;
      last = now;

      const k = keysRef.current;
      const input: MoveInput = {
        x: (k.has("d") || k.has("arrowright") ? 1 : 0) - (k.has("a") || k.has("arrowleft") ? 1 : 0),
        z: (k.has("s") || k.has("arrowdown") ? 1 : 0) - (k.has("w") || k.has("arrowup") ? 1 : 0),
      };
      const pos = nextPosition(characterPosRef.current, input, 8, delta, 0.55);
      characterPosRef.current = pos;
      character.position.set(pos.x, 0, pos.z);

      // 朝向移动方向
      if (input.x !== 0 || input.z !== 0) {
        character.rotation.y = Math.atan2(input.x, -input.z);
      }

      // 相机跟随（固定角度的第三人称俯视）
      camera.position.set(pos.x, 12, pos.z + 9);
      camera.lookAt(pos.x, 0, pos.z);

      renderer.render(scene, camera);

      // 附近区域（变化时才更新 React 状态）
      const near = nearestZone(pos, sceneZonesRef.current, 2.5);
      setNearLevel((prev) => (prev === near ? prev : near));
    };
    raf = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", fitOverview);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      renderer.domElement.removeEventListener("pointermove", onPointerMove);
      renderer.domElement.removeEventListener("click", onClick);
      engineRef.current = null;
      scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
        if (m.material) {
          const mat = m.material as THREE.MeshLambertMaterial | THREE.MeshLambertMaterial[];
          if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
          else mat.dispose();
        }
      });
      renderer.dispose();
      if (renderer.domElement.parentElement === container) container.removeChild(renderer.domElement);
    };
  }, []);

  // 场景内容随店铺数据重建（成长状态、区域颜色、道具）
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;

    for (const z of engine.zones) {
      engine.scene.remove(z.pad);
      z.pad.geometry.dispose();
      (z.pad.material as THREE.MeshLambertMaterial).dispose();
    }
    engine.zones = [];

    const descriptor = deriveStoreScene(store);
    sceneZonesRef.current = descriptor.zones;
    for (const zone of descriptor.zones) {
      const baseColor = zone.completed ? COLOR.completed : zone.ready ? COLOR.ready : COLOR.empty;
      const pad = new THREE.Mesh(
        new THREE.BoxGeometry(zone.size.x, 0.35, zone.size.z),
        new THREE.MeshLambertMaterial({ color: baseColor }),
      );
      pad.position.set(zone.position.x, 0.02, zone.position.z);
      engine.scene.add(pad);
      engine.zones.push({ level: zone.level, pad, baseColor });

      if (zone.completed) {
        const prop = new THREE.Mesh(
          new THREE.BoxGeometry(1.2, 1.2, 0.4),
          new THREE.MeshLambertMaterial({ color: COLOR.prop }),
        );
        prop.position.set(zone.position.x, 0.9, zone.position.z);
        engine.scene.add(prop);
      }
    }

    if (viewModeRef.current === "overview") engine.renderer.render(engine.scene, engine.camera);
  }, [store]);

  // 切换视图时重置相机
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine || viewMode !== "overview") return;
    const container = containerRef.current;
    if (!container) return;
    const w = container.clientWidth || 1;
    const h = container.clientHeight || 1;
    engine.renderer.setSize(w, h);
    engine.camera.aspect = w / h;
    engine.camera.updateProjectionMatrix();
    const radius = Math.hypot(13, 9);
    engine.camera.position.set(0, radius * 1.35, radius * 1.1);
    engine.camera.lookAt(0, 0, 0);
    engine.renderer.render(engine.scene, engine.camera);
    setHover(null);
  }, [viewMode]);

  // 指针悬停 HUD 文本
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine || viewMode !== "overview") return;
    const descriptor = deriveStoreScene(store);
    const byLevel = new Map(descriptor.zones.map((z) => [z.level, z]));
    const onMove = () => {
      const hovered = engine.zones.find((z) => (z.pad.material as THREE.MeshLambertMaterial).color.getHex() === COLOR.hover);
      if (!hovered) {
        setHover(null);
        return;
      }
      const info = byLevel.get(hovered.level);
      if (!info) return;
      setHover({
        label: info.label,
        status: info.completed ? "已通关" : info.ready ? "资料就绪" : "待完成",
        tasks: `${info.completedTasks}/${info.totalTasks}`,
      });
    };
    engine.renderer.domElement.addEventListener("pointermove", onMove);
    return () => engine.renderer.domElement.removeEventListener("pointermove", onMove);
  }, [store, viewMode]);

  if (webglError) {
    return (
      <div className="brutal bg-card p-4 text-xs text-muted-foreground">
        当前环境不支持 3D 预览，请使用下方关卡卡片进入各关。
      </div>
    );
  }

  return (
    <div className="brutal bg-card p-3">
      <div className="relative h-56 md:h-72">
        <div ref={containerRef} className="absolute inset-0" />

        {viewMode === "overview" && hover && (
          <div className="absolute left-2 top-2 brutal-chip px-2 py-1 text-[11px] bg-background/90 pointer-events-none">
            <span className="font-bold">{hover.label}</span>
            <span className="mx-1 text-muted-foreground">·</span>
            <span>{hover.status}</span>
            <span className="ml-1 font-mono text-muted-foreground">{hover.tasks}</span>
            <span className="ml-1 text-muted-foreground">点击进入</span>
          </div>
        )}

        {viewMode === "walk" && nearLevel && (
          <button
            onClick={() => onOpenLevel(nearLevel)}
            className="absolute left-1/2 bottom-3 -translate-x-1/2 brutal-btn px-4 py-2 text-sm font-black bg-primary text-primary-foreground cursor-pointer"
          >
            进入第 {nearLevel} 关
          </button>
        )}

        {viewMode === "walk" && (
          <div className="absolute left-2 top-2 brutal-chip px-2 py-1 text-[11px] bg-background/90 pointer-events-none">
            WASD / 方向键移动 · 靠近区域进入关卡
          </div>
        )}
      </div>

      <div className="flex items-center gap-3 mt-2">
        <div className="flex items-center gap-3 text-[11px] text-muted-foreground">
          <span className="inline-flex items-center gap-1">
            <i className="w-2.5 h-2.5 inline-block" style={{ background: "#16a34a" }} /> 已通关
          </span>
          <span className="inline-flex items-center gap-1">
            <i className="w-2.5 h-2.5 inline-block" style={{ background: "#f97316" }} /> 资料就绪
          </span>
          <span className="inline-flex items-center gap-1">
            <i className="w-2.5 h-2.5 inline-block" style={{ background: "#d6d3d1" }} /> 待完成
          </span>
        </div>
        <div className="ml-auto flex items-center gap-1">
          <button
            onClick={() => setViewMode("overview")}
            className={`brutal-btn px-2 py-0.5 text-[11px] font-bold cursor-pointer ${viewMode === "overview" ? "bg-foreground text-background" : "bg-card"}`}
          >
            全景
          </button>
          <button
            onClick={() => setViewMode("walk")}
            className={`brutal-btn px-2 py-0.5 text-[11px] font-bold cursor-pointer ${viewMode === "walk" ? "bg-foreground text-background" : "bg-card"}`}
          >
            走动
          </button>
        </div>
      </div>
    </div>
  );
}

/** 程序化低多边形店长：橙色身体 + 店长帽 + 眼睛 */
function buildCharacter(): THREE.Group {
  const group = new THREE.Group();
  const bodyMat = new THREE.MeshLambertMaterial({ color: 0xffe135 });
  const darkMat = new THREE.MeshLambertMaterial({ color: 0x1c1917 });

  const body = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.7, 0.8), bodyMat);
  body.position.y = 0.85;
  group.add(body);

  const head = new THREE.Mesh(new THREE.BoxGeometry(1.0, 1.0, 1.0), bodyMat);
  head.position.y = 2.2;
  group.add(head);

  const capTop = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.5, 1.2), darkMat);
  capTop.position.y = 2.75;
  group.add(capTop);

  const brim = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.2, 0.6), darkMat);
  brim.position.set(0, 2.55, -0.5);
  group.add(brim);

  // 眼睛 + 鼻子（朝向 -z）
  for (const sx of [-0.22, 0.22]) {
    const eye = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.16, 0.05), darkMat);
    eye.position.set(sx, 2.25, -0.51);
    group.add(eye);
  }
  const nose = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 0.16), darkMat);
  nose.position.set(0, 2.05, -0.55);
  group.add(nose);

  return group;
}
