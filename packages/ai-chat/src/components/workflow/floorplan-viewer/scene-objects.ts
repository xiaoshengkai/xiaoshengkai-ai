import * as THREE from "three";
import type { FloorplanScene, FloorplanWall, FloorplanOpening } from "./types";

export type Quality = "desktop" | "mobile";

export const WALL_HEIGHT = 2.8;
export const SILL_HEIGHT = 0.9;

export interface SceneTransform {
  s: number;
  width: number;
  height: number;
  toWorld: (px: number, py: number) => [number, number];
}

export function computeTransform(scene: FloorplanScene): SceneTransform {
  const W = scene.canvas.width || 1000;
  const H = scene.canvas.height || 700;
  const s = scene.canvas.mmPerPx ? scene.canvas.mmPerPx / 1000 : 12 / Math.max(W, H);
  const toWorld = (px: number, py: number): [number, number] => [(px - W / 2) * s, (py - H / 2) * s];
  return { s, width: W, height: H, toWorld };
}

interface Palette {
  floor: number;
  floorDark: number;
  wall: number;
  bearing: number;
  build: number;
  wood: number;
  fabric: number;
  metal: number;
  tile: number;
}

const STYLE_PALETTES: Record<string, Partial<Palette>> = {
  "现代简约": { floor: 0xe8e2d4, fabric: 0x8d9bb0 },
  "奶油风": { floor: 0xf2e5d2, wood: 0xcfa97a },
  "原木日式": { floor: 0xe3d0b0, wood: 0xc09a68, fabric: 0xb7a58a },
  "北欧": { floor: 0xe7dfcf, fabric: 0xa9b8c9 },
  "中古风": { floor: 0xd9c3a0, wood: 0x8a5a2b },
  "侘寂风": { floor: 0xddd2c2, fabric: 0xa79b8a },
  "新中式": { floor: 0xdfcfa8, wood: 0x7a4a24 },
  "轻奢风": { floor: 0xe6ddd0, metal: 0xc9a96a },
  "法式复古": { floor: 0xeedfc8, fabric: 0xb98a76 },
  "工业风": { floor: 0xcfcac2, wall: 0x8a8580, metal: 0x5c5c5c },
  "极简黑白灰": { floor: 0xdedede, wall: 0x9a9a9a, fabric: 0x6f6f6f },
};

const DEFAULT_PALETTE: Palette = {
  floor: 0xe8e2d4,
  floorDark: 0xd4ccba,
  wall: 0x9a9188,
  bearing: 0x6a6259,
  build: 0x4f7fb0,
  wood: 0xc9a06a,
  fabric: 0x8fa3bd,
  metal: 0xb8bec6,
  tile: 0xe9edf1,
};

function paletteOf(style: string): Palette {
  const p = { ...DEFAULT_PALETTE, ...(STYLE_PALETTES[style] || {}) };
  p.floorDark = p.floorDark || new THREE.Color(p.floor).multiplyScalar(0.9).getHex();
  return p;
}

const FURN_HEIGHT: Record<string, number> = {
  bed: 0.5, sofa: 0.75, dining: 0.75, toilet: 0.45, sink: 0.85,
  shower: 0.9, bathtub: 0.6, kitchen: 0.85, desk: 0.75, wardrobe: 2.0,
  tv: 1.2, fridge: 1.8, washer: 0.85, table: 0.75, stool: 0.45, storage: 2.0,
};

const TILE_LABEL = /厨房|卫生间|卫|淋浴|洗手|浴室|阳台/;

function mat(color: number, rough = 0.85, metal = 0): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal });
}

function box(
  w: number, h: number, d: number,
  material: THREE.Material,
  x = 0, y = 0, z = 0,
): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

function isTileRoom(label: string): boolean {
  return TILE_LABEL.test(label || "");
}

function buildFloor(root: THREE.Group, scene: FloorplanScene, t: SceneTransform, pal: Palette) {
  const W = t.width * t.s;
  const H = t.height * t.s;
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(W, H),
    mat(pal.floor, 0.9, 0),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = 0.001;
  floor.receiveShadow = true;
  root.add(floor);

  for (const r of scene.rooms) {
    if (!isTileRoom(r.label)) continue;
    const [x1, y1, x2, y2] = r.bbox;
    const [wx1, wz1] = t.toWorld(x1, y1);
    const [wx2, wz2] = t.toWorld(x2, y2);
    const w = Math.abs(wx2 - wx1), d = Math.abs(wz2 - wz1);
    const tile = new THREE.Mesh(new THREE.PlaneGeometry(w, d), mat(pal.tile, 0.6, 0));
    tile.rotation.x = -Math.PI / 2;
    tile.position.set((wx1 + wx2) / 2, 0.002, (wz1 + wz2) / 2);
    tile.receiveShadow = true;
    root.add(tile);
  }
}

function wallSpan(
  wall: FloorplanWall, openings: FloorplanOpening[],
  t: SceneTransform, pal: Palette, root: THREE.Group,
) {
  const [ax, az] = t.toWorld(wall.x1, wall.y1);
  const [bx, bz] = t.toWorld(wall.x2, wall.y2);
  const dx = bx - ax, dz = bz - az;
  const len = Math.hypot(dx, dz) || 1;
  const ux = dx / len, uz = dz / len;
  const angle = Math.atan2(dz, dx);
  const thickness = wall.thickness * t.s;
  const color = wall.kind === "built" ? pal.build : wall.bearing ? pal.bearing : pal.wall;
  const material = mat(color, 0.9, 0);

  const onWall = (openings || []).filter(o => o.wallId === wall.id)
    .map(o => {
      const center = Math.max(0, Math.min(1, o.pos)) * len;
      const half = o.length * t.s / 2;
      return { type: o.type, start: center - half, end: center + half };
    })
    .sort((a, b) => a.start - b.start);

  const spans: [number, number][] = [];
  let cursor = 0;
  for (const o of onWall) {
    if (o.start > cursor) spans.push([cursor, o.start]);
    cursor = Math.max(cursor, o.end);
  }
  if (cursor < len) spans.push([cursor, len]);

  const addSpan = (s0: number, s1: number, height: number, y0: number) => {
    const mid = (s0 + s1) / 2;
    const spanLen = Math.max(0.001, s1 - s0);
    const m = box(spanLen, height, thickness, material);
    m.position.set(ax + ux * mid, y0 + height / 2, az + uz * mid);
    m.rotation.y = -angle;
    root.add(m);
  };

  for (const [s0, s1] of spans) addSpan(s0, s1, WALL_HEIGHT, 0);

  // 窗：窗台下墙 + 玻璃薄片
  for (const o of onWall) {
    if (o.type !== "window") continue;
    const mid = (o.start + o.end) / 2;
    const spanLen = Math.max(0.001, o.end - o.start);
    const sill = box(spanLen, SILL_HEIGHT, thickness, material);
    sill.position.set(ax + ux * mid, SILL_HEIGHT / 2, az + uz * mid);
    sill.rotation.y = -angle;
    root.add(sill);
    const glass = new THREE.Mesh(
      new THREE.BoxGeometry(spanLen, WALL_HEIGHT - SILL_HEIGHT, thickness * 0.3),
      mat(0x9fc4d6, 0.15, 0.1),
    );
    glass.position.set(ax + ux * mid, SILL_HEIGHT + (WALL_HEIGHT - SILL_HEIGHT) / 2, az + uz * mid);
    glass.rotation.y = -angle;
    root.add(glass);
  }
}

function buildWalls(root: THREE.Group, scene: FloorplanScene, t: SceneTransform, pal: Palette) {
  for (const wall of scene.walls) wallSpan(wall, scene.openings, t, pal, root);
}

function furnGroup(
  type: string, bbox: [number, number, number, number],
  t: SceneTransform, pal: Palette, root: THREE.Group,
) {
  const [x1, y1, x2, y2] = bbox;
  const [wx1, wz1] = t.toWorld(x1, y1);
  const [wx2, wz2] = t.toWorld(x2, y2);
  const w = Math.max(0.01, Math.abs(wx2 - wx1));
  const d = Math.max(0.01, Math.abs(wz2 - wz1));
  const cx = (wx1 + wx2) / 2;
  const cz = (wz1 + wz2) / 2;
  const h = FURN_HEIGHT[type] || 0.75;

  const addBox = (bx: number, by: number, bz: number, bw: number, bh: number, bd: number, color: number, rough = 0.8) => {
    const m = box(bw, bh, bd, mat(color, rough, 0));
    m.position.set(cx + bx, by, cz + bz);
    root.add(m);
  };

  switch (type) {
    case "bed": {
      addBox(0, 0.12, 0, w, 0.24, d, pal.wood);               // 床架
      addBox(0, 0.32, 0, w * 0.98, 0.22, d * 0.98, pal.fabric); // 床垫
      addBox(-w * 0.3, 0.36, -d * 0.3, w * 0.34, 0.12, d * 0.34, 0xf4f4f0); // 枕头
      break;
    }
    case "sofa": {
      addBox(0, 0.18, 0, w, 0.36, d, pal.fabric); // 底座
      addBox(-w * 0.25, 0.42, 0, w * 0.5, 0.5, d, pal.fabric); // 靠背
      addBox(0, 0.5, d * 0.42, w, 0.22, d * 0.16, pal.fabric); // 扶手近侧
      break;
    }
    case "dining":
    case "table":
    case "desk": {
      addBox(0, 0.72, 0, w, 0.05, d, pal.wood); // 桌面
      const lw = Math.min(0.08, w * 0.1), ld = Math.min(0.08, d * 0.15);
      addBox(-w / 2 + lw / 2, 0.36, -d / 2 + ld / 2, lw, 0.72, ld, pal.wood);
      addBox(w / 2 - lw / 2, 0.36, d / 2 - ld / 2, lw, 0.72, ld, pal.wood);
      break;
    }
    case "toilet": {
      addBox(0, 0.2, 0, w, 0.4, d, 0xf6f6f6, 0.5); // 桶身
      addBox(0, 0.38, -d * 0.25, w * 0.7, 0.08, d * 0.5, 0xf6f6f6, 0.5); // 座圈
      addBox(0, 0.52, d * 0.3, w * 0.5, 0.3, d * 0.4, 0xf6f6f6, 0.5); // 水箱
      break;
    }
    case "sink":
    case "kitchen": {
      addBox(0, 0.42, 0, w, 0.84, d, pal.wood); // 台面
      addBox(0, 0.86, 0, w * 0.8, 0.04, d * 0.6, pal.metal, 0.3); // 台盆/灶
      break;
    }
    case "shower": {
      addBox(0, 0.45, 0, w, 0.9, d, 0xdcecf4, 0.3); // 玻璃房
      break;
    }
    case "bathtub": {
      addBox(0, 0.3, 0, w, 0.6, d, 0xf6f6f6, 0.4);
      break;
    }
    case "wardrobe":
    case "storage": {
      addBox(0, 1.0, 0, w, 2.0, d, pal.wood);
      break;
    }
    case "tv": {
      addBox(0, 0.6, 0, w * 0.9, 0.7, Math.min(d, 0.08), 0x22262a, 0.3); // 屏
      addBox(0, 0.6, d * 0.5, w * 0.6, 0.7, d * 0.2, pal.wood); // 电视柜
      break;
    }
    case "fridge": {
      addBox(0, 0.9, 0, w, 1.8, d, pal.metal, 0.4);
      break;
    }
    case "washer": {
      addBox(0, 0.42, 0, w, 0.85, d, 0xe6ebef, 0.4);
      break;
    }
    case "stool": {
      addBox(0, 0.22, 0, w, 0.08, d, pal.wood);
      addBox(0, 0.11, 0, w * 0.4, 0.44, d * 0.4, pal.metal, 0.4);
      break;
    }
    default: {
      addBox(0, h / 2, 0, w, h, d, 0xcdc1a9);
    }
  }
}

function buildFurniture(root: THREE.Group, scene: FloorplanScene, t: SceneTransform, pal: Palette) {
  for (const f of scene.furniture) furnGroup(f.type, f.bbox, t, pal, root);
}

export function buildSceneRoot(scene: FloorplanScene, quality: Quality): THREE.Group {
  const root = new THREE.Group();
  const t = computeTransform(scene);
  const pal = paletteOf(scene.style);
  buildFloor(root, scene, t, pal);
  buildWalls(root, scene, t, pal);
  buildFurniture(root, scene, t, pal);
  return root;
}

export function disposeObjectTree(root: THREE.Object3D): void {
  root.traverse(obj => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry) mesh.geometry.dispose();
    const m = mesh.material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(m)) m.forEach(x => disposeMaterial(x));
    else if (m) disposeMaterial(m);
  });
}

function disposeMaterial(m: THREE.Material): void {
  const anyM = m as THREE.MeshStandardMaterial;
  if (anyM.map) anyM.map.dispose();
  m.dispose();
}
