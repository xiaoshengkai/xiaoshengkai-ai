"use client";

/**
 * 外卖开店模拟器 — 程序化 3D 店铺资产（Q 版低多边形经营游戏风）
 * 全部用 Three 基础几何拼装，无 GLB/贴图文件；文字用 CanvasTexture。
 * 仅供客户端 effect 内调用（依赖 document）。
 */
import * as THREE from "three";

export const PALETTE = {
  wall: 0xf3ead8,
  wood: 0xb5762c,
  woodDark: 0x8a5a20,
  metal: 0xc8ccd4,
  metalDark: 0x5b6470,
  white: 0xfafafa,
  black: 0x1c1917,
  brand: 0xffe135,
  orange: 0xf97316,
  green: 0x34d399,
  skin: 0xffd9b3,
  blue: 0x2563eb,
  glass: 0xbfe3ff,
  terra: 0xa8603f,
};

const lam = (color: number, opts: THREE.MeshLambertMaterialParameters = {}) =>
  new THREE.MeshLambertMaterial({ color, ...opts });

function box(w: number, h: number, d: number, mat: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

function cyl(r: number, h: number, mat: THREE.Material, x = 0, y = 0, z = 0, rt = 0): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 12), mat);
  m.position.set(x, y, z);
  m.rotation.z = rt;
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

/** 通用文字贴图（招牌/灯箱/屏幕/任务板） */
export function makeTextTexture(opts: {
  bg: string;
  color: string;
  lines: string[];
  title?: string;
  titleColor?: string;
  border?: string;
  width?: number;
  height?: number;
}): THREE.CanvasTexture {
  const w = opts.width ?? 512;
  const h = opts.height ?? 256;
  const cv = document.createElement("canvas");
  cv.width = w;
  cv.height = h;
  const ctx = cv.getContext("2d")!;
  ctx.fillStyle = opts.bg;
  ctx.fillRect(0, 0, w, h);
  if (opts.border) {
    ctx.strokeStyle = opts.border;
    ctx.lineWidth = 14;
    ctx.strokeRect(7, 7, w - 14, h - 14);
  }
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  if (opts.title) {
    ctx.fillStyle = opts.titleColor ?? "#1c1917";
    ctx.font = `900 ${Math.round(h * 0.17)}px "Plus Jakarta Sans", "PingFang SC", sans-serif`;
    ctx.fillText(opts.title, w / 2, h * 0.19);
  }
  const areaTop = opts.title ? h * 0.33 : h * 0.14;
  const areaBottom = h * 0.9;
  const n = opts.lines.length;
  const lineH = n > 0 ? (areaBottom - areaTop) / n : 0;
  const fontPx = Math.max(12, Math.min(Math.round(h * 0.12), Math.round(lineH * 0.7)));
  ctx.fillStyle = opts.color;
  ctx.font = `700 ${fontPx}px "JetBrains Mono", "PingFang SC", monospace`;
  opts.lines.forEach((t, i) => ctx.fillText(t, w / 2, areaTop + lineH * (i + 0.5)));
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeCheckerTexture(): THREE.CanvasTexture {
  const cell = 32;
  const cols = 24;
  const rows = 16;
  const cv = document.createElement("canvas");
  cv.width = cols * cell;
  cv.height = rows * cell;
  const ctx = cv.getContext("2d")!;
  for (let c = 0; c < cols; c++) {
    for (let r = 0; r < rows; r++) {
      ctx.fillStyle = (c + r) % 2 === 0 ? "#f2ead8" : "#e6d9bf";
      ctx.fillRect(c * cell, r * cell, cell, cell);
    }
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** 店内地板 + 店外街道（静态） */
export function buildFloorAndStreet(): { floor: THREE.Mesh; outside: THREE.Group; lampHeadMats: THREE.MeshLambertMaterial[] } {
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(24, 16),
    new THREE.MeshLambertMaterial({ map: makeCheckerTexture() }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;

  const outside = new THREE.Group();
  const street = new THREE.Mesh(
    new THREE.PlaneGeometry(90, 60),
    new THREE.MeshLambertMaterial({ color: 0x8e959e }),
  );
  street.rotation.x = -Math.PI / 2;
  street.position.set(0, -0.22, 10);
  street.receiveShadow = true;
  outside.add(street);

  const sidewalk = new THREE.Mesh(
    new THREE.PlaneGeometry(28, 5),
    new THREE.MeshLambertMaterial({ color: 0xb9beca }),
  );
  sidewalk.rotation.x = -Math.PI / 2;
  sidewalk.position.set(0, -0.1, 10.5);
  sidewalk.receiveShadow = true;
  outside.add(sidewalk);

  outside.add(box(2.4, 0.06, 1.2, lam(PALETTE.brand), 0, 0.03, 7.8));

  // 远景建筑
  const buildingColors = [0x9aa8b8, 0xb8a898, 0x8f9aa8, 0xa8b0b8, 0xb09a90];
  for (let i = 0; i < 5; i++) {
    const h = 4 + (i % 3) * 2.5;
    const b = box(6, h, 4, lam(buildingColors[i]), -20 + i * 10, h / 2 - 0.22, 24 + (i % 2) * 4);
    b.castShadow = false;
    outside.add(b);
  }

  // 路灯（夜间点亮）
  const lampHeadMats: THREE.MeshLambertMaterial[] = [];
  for (const sx of [-9, 9]) {
    const pole = cyl(0.09, 3.6, lam(PALETTE.metalDark), sx, 1.6, 11);
    pole.castShadow = false;
    outside.add(pole);
    const headMat = lam(0xfff3c0, { emissive: 0xffe9a0, emissiveIntensity: 0 });
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.22, 10, 8), headMat);
    head.position.set(sx, 3.5, 11);
    outside.add(head);
    lampHeadMats.push(headMat);
  }

  // 行道树
  const tree = new THREE.Group();
  tree.add(cyl(0.18, 1.6, lam(0x6b4a2a), 12.5, 0.6, 11));
  const leaf = new THREE.Mesh(new THREE.SphereGeometry(1.1, 10, 8), lam(0x4e9e5a));
  leaf.position.set(12.5, 2.2, 11);
  leaf.castShadow = true;
  tree.add(leaf);
  outside.add(tree);

  return { floor, outside, lampHeadMats };
}

/** 三面墙（正面开放式门脸）+ 侧窗（夜光可调） */
export function buildWalls(): { group: THREE.Group; windowMats: THREE.MeshLambertMaterial[] } {
  const group = new THREE.Group();
  const wallMat = lam(PALETTE.wall);
  const trimMat = lam(PALETTE.black);

  const back = box(24.6, 2.6, 0.3, wallMat, 0, 1.3, -8.3);
  group.add(back);
  group.add(box(24.6, 0.18, 0.42, trimMat, 0, 2.62, -8.3));

  const windowMats: THREE.MeshLambertMaterial[] = [];
  for (const sx of [-12.3, 12.3]) {
    const side = box(0.3, 2.6, 16.6, wallMat, sx, 1.3, 0);
    group.add(side);
    group.add(box(0.42, 0.18, 16.6, trimMat, sx, 2.62, 0));
    for (const wz of [-3.5, 3.5]) {
      const wm = lam(PALETTE.glass, { emissive: 0xcfe8ff, emissiveIntensity: 0.2 });
      const win = box(0.12, 1.3, 4, wm, sx + (sx > 0 ? -0.16 : 0.16), 1.5, wz);
      win.castShadow = false;
      group.add(win);
      windowMats.push(wm);
    }
  }

  // 门柱（开放式门脸）
  for (const dx of [-1.6, 1.6]) {
    group.add(box(0.35, 2.9, 0.35, trimMat, dx, 1.45, 8.25));
  }
  return { group, windowMats };
}

/** 门头招牌（面材可夜间发光） */
export function buildSign(name: string, category: string): { group: THREE.Group; faceMat: THREE.MeshLambertMaterial } {
  const group = new THREE.Group();
  group.add(box(7, 1.4, 0.35, lam(PALETTE.black), 0, 0, 0));
  const tex = makeTextTexture({
    bg: "#ffe135",
    color: "#1c1917",
    title: name || "我的外卖店",
    lines: [category || "外卖专营"],
    border: "#1c1917",
    height: 224,
  });
  const faceMat = lam(0xffffff, { map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.15 });
  const face = new THREE.Mesh(new THREE.PlaneGeometry(6.7, 1.2), faceMat);
  face.position.set(0, 0, 0.19);
  group.add(face);
  group.position.set(0, 3.35, 8.55);
  return { group, faceMat };
}

/** 冰箱 */
export function buildFridge(): THREE.Group {
  const g = new THREE.Group();
  g.add(box(1.8, 2.6, 1.4, lam(PALETTE.white), 0, 1.3, 0));
  g.add(box(1.5, 0.06, 0.04, lam(PALETTE.black), 0, 1.15, -0.71));
  g.add(box(0.08, 0.7, 0.08, lam(PALETTE.black), 0.62, 1.9, -0.72));
  g.add(box(0.08, 0.5, 0.08, lam(PALETTE.black), 0.62, 0.6, -0.72));
  const strip = box(1.4, 0.12, 0.05, lam(0xd9f2ff, { emissive: 0xbfe9ff, emissiveIntensity: 0.5 }), 0, 2.35, -0.71);
  strip.castShadow = false;
  g.add(strip);
  g.position.set(-10, 0, -7);
  return g;
}

/** 炸炉（含蒸汽锚点） */
export function buildFryer(): { group: THREE.Group; steamPos: THREE.Vector3 } {
  const g = new THREE.Group();
  g.add(box(2.2, 1.1, 1.4, lam(PALETTE.metalDark), 0, 0.55, 0));
  g.add(box(2.2, 0.45, 0.06, lam(PALETTE.orange), 0, 0.32, -0.71));
  g.add(box(2.2, 0.1, 1.4, lam(PALETTE.metal), 0, 1.12, 0));
  for (const bx of [-0.55, 0.55]) {
    g.add(cyl(0.28, 0.28, lam(PALETTE.black), bx, 1.26, 0));
    g.add(cyl(0.05, 0.34, lam(PALETTE.metal), bx + 0.22, 1.42, 0));
  }
  const oil = box(1.9, 0.04, 1.0, lam(0xd9a441, { emissive: 0xb07820, emissiveIntensity: 0.35 }), 0, 1.17, 0);
  oil.castShadow = false;
  g.add(oil);
  g.position.set(-7.5, 0, -7);
  return { group: g, steamPos: new THREE.Vector3(-7.5, 1.6, -7) };
}

/** 灶台 */
export function buildStove(): THREE.Group {
  const g = new THREE.Group();
  g.add(box(2, 0.95, 1.4, lam(0x3a3f46), 0, 0.48, 0));
  g.add(box(2, 0.08, 1.4, lam(PALETTE.black), 0, 0.98, 0));
  for (const px of [-0.5, 0.5]) {
    g.add(cyl(0.32, 0.3, lam(PALETTE.metal), px, 1.14, 0));
    g.add(cyl(0.26, 0.06, lam(PALETTE.metalDark), px, 1.32, 0));
  }
  for (const kx of [-0.7, -0.35, 0.35, 0.7]) {
    g.add(cyl(0.07, 0.07, lam(PALETTE.orange), kx, 0.82, -0.72));
  }
  g.position.set(-5, 0, -7);
  return g;
}

/** 洗菜池 */
export function buildSink(): THREE.Group {
  const g = new THREE.Group();
  g.add(box(1.6, 0.9, 1.4, lam(PALETTE.white), 0, 0.45, 0));
  g.add(box(1.2, 0.14, 0.9, lam(PALETTE.metal), 0, 0.9, 0));
  g.add(cyl(0.05, 0.5, lam(PALETTE.metal), 0, 1.15, -0.5));
  const arm = box(0.08, 0.08, 0.5, lam(PALETTE.metal), 0, 1.38, -0.3);
  g.add(arm);
  g.position.set(-2.8, 0, -7);
  return g;
}

/** 菜单台：木质柜台 + 玻璃展柜 + 菜单灯箱 */
export function buildCounter(products: Array<{ name: string; price: number }>): { group: THREE.Group; lightboxMat: THREE.MeshLambertMaterial } {
  const g = new THREE.Group();
  g.add(box(8, 1.0, 1.0, lam(PALETTE.wood), 0, 0.5, 0));
  g.add(box(8, 0.1, 1.1, lam(PALETTE.woodDark), 0, 1.05, 0));

  const glassMat = lam(PALETTE.glass, { transparent: true, opacity: 0.35 });
  const glass = box(3.6, 0.8, 0.8, glassMat, -1.6, 1.5, 0);
  glass.castShadow = false;
  g.add(glass);
  const foods = [lam(0xd97757), lam(PALETTE.brand), lam(0x86efac)];
  for (let i = 0; i < 3; i++) {
    const f = new THREE.Mesh(new THREE.SphereGeometry(0.2, 10, 8), foods[i]);
    f.position.set(-2.4 + i * 0.8, 1.35, 0);
    f.castShadow = true;
    g.add(f);
  }

  for (const px of [-2.2, 2.2]) {
    g.add(box(0.08, 1.3, 0.08, lam(PALETTE.metalDark), px, 1.7, 0));
  }
  g.add(box(4.7, 1.3, 0.3, lam(PALETTE.black), 0, 2.5, 0));
  const tex = makeTextTexture({
    bg: "#fff8e1",
    color: "#1c1917",
    title: "今日菜单",
    lines: products.length
      ? products.slice(0, 3).map((p) => `${p.name}  ¥${p.price}`)
      : ["待上架商品"],
    border: "#1c1917",
    height: 224,
  });
  const lightboxMat = lam(0xffffff, { map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.25 });
  const face = new THREE.Mesh(new THREE.PlaneGeometry(4.4, 1.1), lightboxMat);
  face.position.set(0, 2.5, 0.16);
  g.add(face);

  g.position.set(-0.5, 0, 1);
  return { group: g, lightboxMat };
}

/** 接单终端 */
export function buildTerminal(activeOrders: number): { group: THREE.Group; screenMat: THREE.MeshLambertMaterial } {
  const g = new THREE.Group();
  g.add(box(0.9, 0.25, 0.9, lam(PALETTE.metalDark), 0, 0.13, 0));
  g.add(cyl(0.1, 1.2, lam(PALETTE.metal), 0, 0.85, 0));
  g.add(box(1.15, 0.85, 0.12, lam(PALETTE.black), 0, 1.7, 0));
  const tex = makeTextTexture({
    bg: "#1c1917",
    color: "#ffe135",
    title: "接单中",
    lines: [activeOrders > 0 ? `新订单 × ${activeOrders}` : "等待订单…"],
    height: 192,
  });
  const screenMat = lam(0xffffff, { map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.6 });
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(1.0, 0.72), screenMat);
  screen.position.set(0, 1.7, 0.07);
  screen.rotation.x = -0.12;
  g.add(screen);
  g.position.set(7.5, 0, 1.5);
  return { group: g, screenMat };
}

/** 取餐架（外卖袋数量随经营状态） */
export function buildShelf(bags: number): THREE.Group {
  const g = new THREE.Group();
  for (const px of [-1.45, 1.45]) {
    g.add(box(0.12, 1.9, 1.0, lam(PALETTE.woodDark), px, 0.95, 0));
  }
  for (const ty of [0.35, 1.0, 1.65]) {
    g.add(box(3, 0.09, 1.0, lam(PALETTE.wood), 0, ty, 0));
  }
  let placed = 0;
  outer: for (const ty of [1.65, 1.0, 0.35]) {
    for (const bx of [-0.9, 0, 0.9]) {
      if (placed >= bags) break outer;
      const bag = box(0.42, 0.5, 0.3, lam(PALETTE.brand), bx, ty + 0.3, 0);
      g.add(bag);
      g.add(box(0.44, 0.08, 0.32, lam(PALETTE.black), bx, ty + 0.34, 0));
      placed++;
    }
  }
  g.position.set(6, 0, 5);
  return g;
}

/** 经营看板（挂墙大屏） */
export function buildWallScreen(lines: string[]): { group: THREE.Group; screenMat: THREE.MeshLambertMaterial } {
  const g = new THREE.Group();
  g.add(box(3.4, 2.0, 0.15, lam(PALETTE.black), 0, 0, 0));
  const tex = makeTextTexture({
    bg: "#12351f",
    color: "#d9f2df",
    title: "经营看板",
    lines: lines.length ? lines : ["数据待完善"],
    height: 256,
  });
  const screenMat = lam(0xffffff, { map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.5 });
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(3.1, 1.75), screenMat);
  screen.position.set(0, 0, 0.09);
  g.add(screen);
  g.position.set(1, 1.95, -8.15);
  return { group: g, screenMat };
}

/** 任务板（立架软木板） */
export function buildTaskBoard(done: number, total: number, levelNames: string[], completedFlags: boolean[]): THREE.Group {
  const g = new THREE.Group();
  g.add(box(1.2, 0.1, 0.8, lam(PALETTE.woodDark), 0, 0.05, 0));
  g.add(box(0.16, 1.1, 0.16, lam(PALETTE.wood), 0, 0.6, 0));
  g.add(box(2.4, 1.5, 0.12, lam(0x9a6b3f), 0, 1.95, 0));
  const lines = levelNames.map((n, i) => `${completedFlags[i] ? "✓" : "·"} ${n}`);
  const tex = makeTextTexture({
    bg: "#c8a06a",
    color: "#1c1917",
    title: `开店任务 ${done}/${total}`,
    lines,
    border: "#5b3a1a",
    height: 256,
  });
  const face = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 1.35), lam(0xffffff, { map: tex }));
  face.position.set(0, 1.95, 0.07);
  g.add(face);
  for (const px of [-0.7, 0.7]) {
    g.add(box(0.24, 0.24, 0.04, lam(PALETTE.brand), px, 2.5, 0.08));
  }
  g.position.set(-9, 0, 7.5);
  return g;
}

/** 选址地图立牌 */
export function buildMapStand(radius: number, rent: number): THREE.Group {
  const g = new THREE.Group();
  g.add(box(1.0, 0.1, 0.7, lam(PALETTE.metalDark), 0, 0.05, 0));
  g.add(box(0.12, 1.0, 0.12, lam(PALETTE.metal), 0, 0.55, 0));
  const tex = makeTextTexture({
    bg: "#cfe6f7",
    color: "#1c1917",
    title: "配送范围",
    lines: [`半径 ${radius} km`, rent > 0 ? `年租 ¥${(rent / 10000).toFixed(1)} 万` : "选址待定"],
    border: "#1c1917",
    height: 224,
  });
  g.add(box(1.9, 1.35, 0.1, lam(PALETTE.white), 0, 1.75, 0));
  const face = new THREE.Mesh(new THREE.PlaneGeometry(1.75, 1.2), lam(0xffffff, { map: tex }));
  face.position.set(0, 1.75, 0.06);
  g.add(face);
  const pin = new THREE.Mesh(new THREE.SphereGeometry(0.12, 10, 8), lam(0xe11d48));
  pin.position.set(0.3, 2.5, 0.1);
  g.add(pin);
  g.position.set(9, 0, 7.3);
  return g;
}

/** 排班板（挂墙） */
export function buildScheduleBoard(roles: string[]): THREE.Group {
  const g = new THREE.Group();
  const tex = makeTextTexture({
    bg: "#f5f0e6",
    color: "#1c1917",
    title: "排班表",
    lines: roles.length ? roles.slice(0, 4) : ["人员待配置"],
    border: "#8a5a20",
    height: 192,
  });
  g.add(box(1.6, 1.05, 0.08, lam(PALETTE.woodDark), 0, 0, 0));
  const face = new THREE.Mesh(new THREE.PlaneGeometry(1.45, 0.9), lam(0xffffff, { map: tex }));
  face.position.set(0, 0, 0.05);
  g.add(face);
  g.position.set(-2.8, 2.3, -8.12);
  return g;
}

/** 吊灯（灯泡夜间发光） */
export function buildPendantLamp(): { group: THREE.Group; bulbMat: THREE.MeshLambertMaterial } {
  const g = new THREE.Group();
  g.add(cyl(0.03, 0.85, lam(PALETTE.black), 0, 2.95, 0));
  const shade = new THREE.Mesh(new THREE.ConeGeometry(0.5, 0.42, 12), lam(0x2f5d46));
  shade.position.set(0, 2.42, 0);
  shade.castShadow = true;
  g.add(shade);
  const bulbMat = lam(0xfff3c0, { emissive: 0xffe9a0, emissiveIntensity: 0 });
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.17, 10, 8), bulbMat);
  bulb.position.set(0, 2.2, 0);
  g.add(bulb);
  return { group: g, bulbMat };
}

/** 绿植 */
export function buildPlant(): THREE.Group {
  const g = new THREE.Group();
  g.add(cyl(0.32, 0.4, lam(PALETTE.terra), 0, 0.2, 0));
  const f1 = new THREE.Mesh(new THREE.SphereGeometry(0.42, 10, 8), lam(0x4e9e5a));
  f1.position.set(0, 0.75, 0);
  f1.castShadow = true;
  g.add(f1);
  const f2 = new THREE.Mesh(new THREE.SphereGeometry(0.3, 10, 8), lam(0x5aad66));
  f2.position.set(0.18, 1.05, 0.1);
  f2.castShadow = true;
  g.add(f2);
  return g;
}

export interface CharacterParts {
  group: THREE.Group;
  legs: [THREE.Group, THREE.Group];
  arms: [THREE.Group, THREE.Group];
}

/** Q 版角色：头大身小，朝 -z；legs/arms 为摆动枢轴 */
export function buildCharacter(opts: {
  shirt: number;
  cap?: number;
  apron?: number;
  helmet?: number;
}): CharacterParts {
  const g = new THREE.Group();
  const legL = new THREE.Group();
  legL.position.set(-0.14, 0.58, 0);
  legL.add(box(0.22, 0.55, 0.26, lam(PALETTE.metalDark), 0, -0.27, 0));
  const legR = new THREE.Group();
  legR.position.set(0.14, 0.58, 0);
  legR.add(box(0.22, 0.55, 0.26, lam(PALETTE.metalDark), 0, -0.27, 0));
  g.add(legL, legR);

  g.add(box(0.62, 0.68, 0.42, lam(opts.shirt), 0, 0.92, 0));
  if (opts.apron !== undefined) {
    g.add(box(0.5, 0.52, 0.04, lam(opts.apron), 0, 0.82, -0.24));
  }

  const armL = new THREE.Group();
  armL.position.set(-0.4, 1.18, 0);
  armL.add(box(0.17, 0.5, 0.22, lam(opts.shirt), 0, -0.22, 0));
  const armR = new THREE.Group();
  armR.position.set(0.4, 1.18, 0);
  armR.add(box(0.17, 0.5, 0.22, lam(opts.shirt), 0, -0.22, 0));
  g.add(armL, armR);

  g.add(box(0.56, 0.56, 0.56, lam(PALETTE.skin), 0, 1.58, 0));

  if (opts.helmet !== undefined) {
    const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.35, 12, 10), lam(opts.helmet));
    helmet.position.set(0, 1.82, 0.02);
    helmet.castShadow = true;
    g.add(helmet);
  } else if (opts.cap !== undefined) {
    g.add(box(0.6, 0.2, 0.6, lam(opts.cap), 0, 1.88, 0));
    g.add(box(0.6, 0.07, 0.28, lam(opts.cap), 0, 1.83, -0.4));
  }

  for (const ex of [-0.13, 0.13]) {
    g.add(box(0.07, 0.1, 0.03, lam(PALETTE.black), ex, 1.62, -0.29));
  }
  return { group: g, legs: [legL, legR], arms: [armL, armR] };
}

/** 电动车（骑手坐骑，轮子可转） */
export function buildScooter(): { group: THREE.Group; wheels: THREE.Mesh[] } {
  const g = new THREE.Group();
  g.add(box(0.55, 0.12, 1.15, lam(0x3a3f46), 0, 0.34, 0));
  const column = cyl(0.05, 0.7, lam(PALETTE.metal));
  column.position.set(0, 0.62, -0.5);
  column.rotation.x = 0.25;
  g.add(column);
  g.add(box(0.62, 0.06, 0.06, lam(PALETTE.black), 0, 0.95, -0.56));
  const headMat = lam(0xfff3c0, { emissive: 0xffe9a0, emissiveIntensity: 0.6 });
  const headlight = box(0.14, 0.1, 0.08, headMat, 0, 0.72, -0.68);
  headlight.castShadow = false;
  g.add(headlight);
  // 外卖箱
  g.add(box(0.52, 0.5, 0.5, lam(PALETTE.brand), 0, 0.72, 0.42));
  g.add(box(0.54, 0.1, 0.52, lam(PALETTE.black), 0, 0.72, 0.42));

  const wheels: THREE.Mesh[] = [];
  for (const wz of [0.46, -0.46]) {
    const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.14, 12), lam(PALETTE.black));
    wheel.rotation.z = Math.PI / 2;
    wheel.position.set(0, 0.2, wz);
    wheel.castShadow = true;
    g.add(wheel);
    wheels.push(wheel);
  }
  return { group: g, wheels };
}

/** 蒸汽粒子（炸炉上方，循环上浮） */
export function buildSteamPuffs(): THREE.Mesh[] {
  const puffs: THREE.Mesh[] = [];
  for (let i = 0; i < 3; i++) {
    const m = new THREE.Mesh(
      new THREE.SphereGeometry(0.13 + i * 0.05, 8, 6),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.45 }),
    );
    m.visible = false;
    puffs.push(m);
  }
  return puffs;
}

/** 点击目标光圈（地面标记） */
export function buildTargetRing(): THREE.Mesh {
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.32, 0.48, 20),
    new THREE.MeshBasicMaterial({ color: PALETTE.brand, transparent: true, opacity: 0.85, side: THREE.DoubleSide }),
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.06;
  ring.visible = false;
  return ring;
}

/** 递归释放几何/材质/贴图 */
export function disposeTree(root: THREE.Object3D): void {
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.geometry) m.geometry.dispose();
    const mat = m.material as THREE.Material | THREE.Material[] | undefined;
    if (!mat) return;
    const mats = Array.isArray(mat) ? mat : [mat];
    for (const x of mats) {
      const lm = x as THREE.MeshLambertMaterial;
      if (lm.map) lm.map.dispose();
      if (lm.emissiveMap) lm.emissiveMap.dispose();
      x.dispose();
    }
  });
}
