"use client";

/**
 * 外卖开店模拟器 — 程序化 3D 店铺资产 v2（按真实平面图）
 * 前厅/后厨以隔墙分隔（出餐口传菜窗 + 门洞），含厕所间、仓库间、
 * 堂食区、骑手等候凳；店外含人行道、屋顶（剖切用）、立牌、停车。
 * 全部 Three 基础几何，文字用 CanvasTexture；仅供客户端 effect 内调用。
 */
import * as THREE from "three";
import type { RectObstacle } from "../../lib/store-scene";
import type { AudienceBucket } from "../../lib/types";
import type { NeighborhoodKind, NeighborhoodShop } from "../../lib/neighborhood";
import { NEIGHBORHOOD_KIND_LABELS } from "../../lib/neighborhood";

export const WALL_H = 3.4;

export const PALETTE = {
  wall: 0xf3ead8,
  wallTrim: 0x1c1917,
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
  tile: 0xdfe8e4,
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

function cyl(r: number, h: number, mat: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 12), mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

/** 通用文字贴图 */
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

/* ── 地面与街道 ── */

function makeCheckerTexture(): THREE.CanvasTexture {
  const cell = 16;
  const cv = document.createElement("canvas");
  cv.width = 16 * cell;
  cv.height = 36 * cell;
  const ctx = cv.getContext("2d")!;
  for (let c = 0; c < 16; c++) {
    for (let r = 0; r < 36; r++) {
      ctx.fillStyle = (c + r) % 2 === 0 ? "#f2ead8" : "#e6d9bf";
      ctx.fillRect(c * cell, r * cell, cell, cell);
    }
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeKitchenTileTexture(): THREE.CanvasTexture {
  const cv = document.createElement("canvas");
  cv.width = 256;
  cv.height = 512;
  const ctx = cv.getContext("2d")!;
  ctx.fillStyle = "#dfe8e4";
  ctx.fillRect(0, 0, 256, 512);
  ctx.strokeStyle = "#c2cfc9";
  ctx.lineWidth = 4;
  for (let i = 0; i <= 256; i += 64) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, 512);
    ctx.stroke();
  }
  for (let j = 0; j <= 512; j += 64) {
    ctx.beginPath();
    ctx.moveTo(0, j);
    ctx.lineTo(256, j);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** 店外地平面（铺在场景上，y 略高于下方地面） */
function flatGround(w: number, d: number, color: number, x: number, y: number, z: number): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), lam(color));
  m.rotation.x = -Math.PI / 2;
  m.position.set(x, y, z);
  m.receiveShadow = true;
  return m;
}

/** 行道树（圆柱树干 + 双球树冠；纯装饰不进寻路） */
function buildTree(): THREE.Group {
  const g = new THREE.Group();
  g.add(cyl(0.12, 1.3, lam(0x6b4f35), 0, 0.65, 0));
  const f1 = new THREE.Mesh(new THREE.SphereGeometry(0.85, 10, 8), lam(0x4e9e5a));
  f1.position.set(0, 1.8, 0);
  f1.castShadow = true;
  g.add(f1);
  const f2 = new THREE.Mesh(new THREE.SphereGeometry(0.55, 10, 8), lam(0x5aad66));
  f2.position.set(0.35, 2.2, 0.15);
  f2.castShadow = true;
  g.add(f2);
  return g;
}

/** 灌木（双小球；纯装饰） */
function buildBush(): THREE.Group {
  const g = new THREE.Group();
  const b1 = new THREE.Mesh(new THREE.SphereGeometry(0.32, 8, 6), lam(0x5aad66));
  b1.position.set(0, 0.28, 0);
  b1.castShadow = true;
  g.add(b1);
  const b2 = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 6), lam(0x6bbd75));
  b2.position.set(0.26, 0.4, 0.1);
  g.add(b2);
  return g;
}

/** 门口花箱（木箱 + 三色花球） */
function buildPlanter(): THREE.Group {
  const g = new THREE.Group();
  g.add(box(1.1, 0.38, 0.5, lam(PALETTE.wood), 0, 0.19, 0));
  for (const [fx, color] of [[-0.3, 0xe05a5a], [0, 0xf0c04a], [0.3, 0xe07ab0]] as Array<[number, number]>) {
    const f = new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 6), lam(color));
    f.position.set(fx, 0.48, 0);
    g.add(f);
  }
  return g;
}

/** 店内地板（前厅棋盘格 + 后厨防滑砖）+ 店外街道（加长加宽马路 + 北面河流走廊 + 绿化） */
export function buildFloors(): { floorHall: THREE.Mesh; floorKitchen: THREE.Mesh; street: THREE.Mesh; outside: THREE.Group } {
  const floorHall = new THREE.Mesh(
    new THREE.PlaneGeometry(7.4, 7.6),
    new THREE.MeshLambertMaterial({ map: makeCheckerTexture() }),
  );
  floorHall.rotation.x = -Math.PI / 2;
  floorHall.position.set(0, 0, 5.2);
  floorHall.receiveShadow = true;

  const floorKitchen = new THREE.Mesh(
    new THREE.PlaneGeometry(7.4, 10.4),
    new THREE.MeshLambertMaterial({ map: makeKitchenTileTexture() }),
  );
  floorKitchen.rotation.x = -Math.PI / 2;
  floorKitchen.position.set(0, 0.005, -4.2);
  floorKitchen.receiveShadow = true;

  const outside = new THREE.Group();
  // 马路：更长更宽（44×10），双黄中线
  const street = flatGround(44, 10, 0x8e959e, 0, -0.05, 14.3);
  outside.add(street);
  for (const dz of [-0.28, 0.28]) {
    const line = box(44, 0.012, 0.14, lam(0xd9b23a), 0, -0.03, 14.3 + dz);
    line.castShadow = false;
    line.receiveShadow = false;
    outside.add(line);
  }

  // 人行道（可走带 z 9.1..12.3 不变，仅视觉加长）
  outside.add(flatGround(44, 3.2, 0xb9beca, 0, -0.02, 10.7));
  outside.add(box(1.6, 0.05, 0.8, lam(PALETTE.brand), 0, 0.02, 8.6)); // 门口地垫

  // 北面河流走廊：常驻地条（降级模式也不悬空）→ 草坡 → 河水 → 对岸草坡
  outside.add(flatGround(130, 15, 0xb0b6bd, 0, -0.058, -16.8)); // 店后地条 z -9.3..-24.3
  outside.add(flatGround(120, 2.6, 0x8fbf6f, 0, -0.04, -10.6)); // 店后草坡 z -9.3..-11.9
  outside.add(flatGround(120, 7, 0x5b9bd5, 0, -0.045, -15.5)); // 河水 z -12..-19
  outside.add(flatGround(120, 1.4, 0x7db8e8, 0, -0.043, -15.5)); // 水面浅色高光
  outside.add(flatGround(120, 2.6, 0x86b56a, 0, -0.04, -20.2)); // 对岸草坡 z -18.9..-21.5

  // 绿化：人行道行道树（避开骑手停车/进出动线 x ±5）
  for (const sx of [-15, -11, -7, 7, 11, 15]) {
    const tree = buildTree();
    tree.position.set(sx, 0, 12.0);
    outside.add(tree);
  }
  // 店后草坡 + 对岸树
  for (const [tx, tz] of [[-10, -11], [-5, -11], [0, -11.2], [5, -11], [10, -11], [-12, -20.4], [12, -20.4]] as Array<[number, number]>) {
    const tree = buildTree();
    tree.position.set(tx, 0, tz);
    outside.add(tree);
  }
  // 远处行道树：挂在街区大地面上，仅真实街区加载时显示（降级时无地面会悬空）
  const farTrees = new THREE.Group();
  farTrees.userData.neighborhoodOnly = true;
  for (const [tx, tz] of [[-58, 18], [58, 18], [-58, -2], [58, -2], [-25, 60], [25, 60], [-25, -58], [25, -58]] as Array<[number, number]>) {
    const tree = buildTree();
    tree.position.set(tx, 0, tz);
    farTrees.add(tree);
  }
  outside.add(farTrees);
  // 店面灌木 + 花箱
  for (const bx of [-3.9, 3.9]) {
    const bush = buildBush();
    bush.position.set(bx, 0, 9.55);
    outside.add(bush);
  }
  for (const px of [-2.6, 2.6]) {
    const planter = buildPlanter();
    planter.position.set(px, 0, 9.75);
    outside.add(planter);
  }

  // 远景：街对面两间低矮暖色小店（不做高体块，不抢主店铺视觉）
  const shopWindowMats: THREE.MeshLambertMaterial[] = [];
  const shopA = new THREE.Group();
  const aBody = box(6, 3.2, 3, lam(0xd9c3a5), 0, 1.6, 0);
  shopA.add(aBody);
  shopA.add(box(6.4, 0.35, 3.4, lam(0xa34a2a), 0, 3.35, 0)); // 屋檐
  for (let i = 0; i < 3; i++) {
    const wm = lam(0xffd9a0, { emissive: 0xffc870, emissiveIntensity: 0.25 });
    const win = box(1.1, 1.2, 0.1, wm, -1.8 + i * 1.8, 1.4, 1.55);
    win.castShadow = false;
    shopA.add(win);
    shopWindowMats.push(wm);
  }
  shopA.add(box(4.5, 0.7, 0.15, lam(0xe07a4a), 0, 2.6, 1.6)); // 遮阳棚
  shopA.position.set(-7, 0, 27);
  shopA.userData.defaultFarShop = true; // 真实街区加载后隐藏，避免与真实 POI 混淆
  outside.add(shopA);

  const shopB = new THREE.Group();
  const bBody = box(5.5, 2.6, 3, lam(0xc98d6b), 0, 1.3, 0);
  shopB.add(bBody);
  shopB.add(box(5.9, 0.32, 3.4, lam(0x8a5a20), 0, 2.7, 0));
  for (let i = 0; i < 2; i++) {
    const wm2 = lam(0xffd9a0, { emissive: 0xffc870, emissiveIntensity: 0.25 });
    const win = box(1.4, 1.0, 0.1, wm2, -1.2 + i * 2.4, 1.2, 1.55);
    win.castShadow = false;
    shopB.add(win);
    shopWindowMats.push(wm2);
  }
  shopB.add(box(3.8, 0.6, 0.14, lam(0x2f5d46), 0, 2.15, 1.6));
  shopB.position.set(5, 0, 28);
  shopB.userData.defaultFarShop = true;
  outside.add(shopB);

  // 路灯（夜间点亮；沿加长马路排布）
  const lampHeadMats: THREE.MeshLambertMaterial[] = [];
  for (const sx of [-17.5, -11.5, -5.5, 5.5, 11.5, 17.5]) {
    const pole = cyl(0.08, 3.8, lam(PALETTE.metalDark), sx, 1.7, 12.5);
    pole.castShadow = false;
    outside.add(pole);
    const headMat = lam(0xfff3c0, { emissive: 0xffe9a0, emissiveIntensity: 0 });
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.2, 10, 8), headMat);
    head.position.set(sx, 3.7, 12.5);
    outside.add(head);
    lampHeadMats.push(headMat);
  }
  (outside as unknown as { lampHeadMats: THREE.MeshLambertMaterial[]; shopWindowMats: THREE.MeshLambertMaterial[] }).lampHeadMats = lampHeadMats;
  (outside as unknown as { shopWindowMats: THREE.MeshLambertMaterial[] }).shopWindowMats = shopWindowMats;

  return { floorHall, floorKitchen, street, outside };
}

/* ── 墙体 ── */

interface WallSpec extends RectObstacle {
  kind?: "plain" | "window-pass" | "front-window";
}

/** 从墙数据渲染墙体（出餐口与前墙特殊处理：开洞/橱窗） */
export function buildWalls(walls: RectObstacle[]): { group: THREE.Group; windowMats: THREE.MeshLambertMaterial[] } {
  const group = new THREE.Group();
  const wallMat = lam(PALETTE.wall);
  const trimMat = lam(PALETTE.black);
  const windowMats: THREE.MeshLambertMaterial[] = [];

  for (const w of walls) {
    const isPass = Math.abs(w.z - 1.4) < 0.05 && Math.abs(w.x + 1.8) < 0.1; // 出餐口窗台
    const isFront = Math.abs(w.z - 9.12) < 0.05; // 前墙段（含橱窗）
    const isSideWindow =
      Math.abs(w.x - 3.62) < 0.05 || Math.abs(w.x + 3.62) < 0.05;

    if (isPass) {
      // 出餐口：台面 + 上方开口 + 顶墙
      group.add(box(w.w, 0.95, w.d, lam(PALETTE.woodDark), w.x, 0.475, w.z)); // 台面下
      group.add(box(w.w + 0.5, 0.1, w.d + 0.5, lam(PALETTE.wood), w.x, 0.95, w.z)); // 台面板
      group.add(box(w.w, 1.0, w.d, wallMat, w.x, 2.7, w.z)); // 开口上方墙
      group.add(box(w.w, 0.16, w.d + 0.1, trimMat, w.x, 2.2, w.z)); // 窗沿
    } else if (isFront) {
      // 前墙：下墙裙 + 橱窗玻璃 + 上墙
      group.add(box(w.w, 0.7, w.d, wallMat, w.x, 0.35, w.z));
      const wm = lam(PALETTE.glass, { emissive: 0xcfe8ff, emissiveIntensity: 0.2, transparent: true, opacity: 0.55 });
      const glass = box(w.w - 0.3, 1.6, 0.06, wm, w.x, 1.5, w.z);
      glass.castShadow = false;
      group.add(glass);
      windowMats.push(wm);
      group.add(box(w.w, 1.1, w.d, wallMat, w.x, 2.85, w.z));
      group.add(box(w.w + 0.2, 0.14, w.d + 0.1, trimMat, w.x, 0.72, w.z));
    } else if (isSideWindow && Math.abs(w.z) < 9.1 && Math.abs(w.z) > 1.5 && w.z < 0) {
      // 后厨右墙窗（z -1.4..0.4 区域段）
      group.add(box(w.w, WALL_H, w.d, wallMat, w.x, WALL_H / 2, w.z));
    } else {
      group.add(box(w.w, WALL_H, w.d, wallMat, w.x, WALL_H / 2, w.z));
      if (Math.abs(w.z + 9.12) < 0.05 || Math.abs(w.x) > 3) {
        group.add(box(w.w + 0.1, 0.16, w.d + 0.1, trimMat, w.x, WALL_H - 0.08, w.z)); // 墙顶压边
      }
    }
  }

  // 入户门：门楣 + 门框
  group.add(box(2.2, 1.1, 0.3, lam(PALETTE.wall), 0, 2.85, 9.12));
  group.add(box(2.1, 0.18, 0.36, trimMat, 0, 2.34, 9.12));
  for (const dx of [-0.95, 0.95]) {
    group.add(box(0.2, 2.3, 0.34, trimMat, dx, 1.15, 9.12));
  }
  // 后厨门洞门楣
  group.add(box(1.4, 1.0, 0.28, lam(PALETTE.wall), 0.9, 2.9, 1.4));
  group.add(box(1.3, 0.16, 0.34, trimMat, 0.9, 2.42, 1.4));
  // 厕所/仓库门楣
  group.add(box(1.4, 0.9, 0.26, lam(PALETTE.wall), -1.0, 2.95, -6.4));
  group.add(box(1.4, 1.0, 0.26, lam(PALETTE.wall), 1.9, 2.9, 3.6));
  // 后厨右墙窗
  const wm2 = lam(PALETTE.glass, { emissive: 0xcfe8ff, emissiveIntensity: 0.2, transparent: true, opacity: 0.55 });
  const kwin = box(0.06, 1.3, 1.8, wm2, 3.48, 1.9, -0.4);
  kwin.castShadow = false;
  group.add(kwin);
  windowMats.push(wm2);

  return { group, windowMats };
}

/** 屋顶（店外时显示，店内剖切隐藏） */
export function buildRoof(): THREE.Group {
  const g = new THREE.Group();
  g.add(box(8.2, 0.22, 19.2, lam(0xd9704a), 0, WALL_H + 0.11, 0));
  g.add(box(8.5, 0.3, 0.4, lam(0xa34a2a), 0, WALL_H + 0.25, 9.5)); // 前檐
  g.add(box(8.5, 0.3, 0.4, lam(0xa34a2a), 0, WALL_H + 0.25, -9.5)); // 后檐
  return g;
}

/* ── 后厨设施 ── */

/** 冰柜（门可开动画） */
export function buildFridge(): { group: THREE.Group; door: THREE.Group } {
  const g = new THREE.Group();
  g.add(box(1.4, 2.4, 2.4, lam(PALETTE.white), 0, 1.2, 0));
  const door = new THREE.Group();
  door.position.set(0, 1.2, -1.2);
  door.add(box(1.1, 2.1, 0.1, lam(0xeef2f5), 0.1, 0, -0.05));
  door.add(box(0.08, 0.6, 0.08, lam(PALETTE.black), 0.5, 0, -0.14));
  g.add(door);
  const strip = box(1.0, 0.1, 0.06, lam(0xd9f2ff, { emissive: 0xbfe9ff, emissiveIntensity: 0.4 }), 0, 2.2, -1.22);
  strip.castShadow = false;
  g.add(strip);
  g.position.set(-2.8, 0, -2.2);
  return { group: g, door };
}

/** 灶台（含炸篮，可下放动画；返回蒸汽锚点） */
export function buildStove(): { group: THREE.Group; basket: THREE.Group; steamPos: THREE.Vector3 } {
  const g = new THREE.Group();
  g.add(box(1.6, 1.0, 3.6, lam(0x3a3f46), 0, 0.5, 0));
  g.add(box(1.6, 0.1, 3.6, lam(PALETTE.black), 0, 1.02, 0));
  // 双灶眼
  for (const pz of [-1.1, -0.3]) {
    g.add(cyl(0.3, 0.28, lam(PALETTE.metal), -0.35, 1.2, pz));
  }
  // 炸炉区（前段）
  g.add(box(1.4, 0.5, 1.6, lam(PALETTE.metalDark), 0.2, 1.25, 1.05));
  const basket = new THREE.Group();
  basket.position.set(0.2, 1.55, 1.05);
  const bk = cyl(0.26, 0.3, lam(PALETTE.black), 0, 0, 0);
  basket.add(bk);
  basket.add(cyl(0.04, 0.3, lam(PALETTE.metal), 0.2, 0.16, 0));
  g.add(basket);
  // 旋钮
  for (const kz of [-1.5, -0.8, 0.2]) {
    g.add(cyl(0.07, 0.07, lam(PALETTE.orange), -0.78, 0.85, kz));
  }
  g.position.set(2.7, 0, -4.2);
  return { group: g, basket, steamPos: new THREE.Vector3(2.9, 1.9, -3.15) };
}

/** 水槽 */
export function buildSink(): { group: THREE.Group; water: THREE.Mesh } {
  const g = new THREE.Group();
  g.add(box(1.6, 0.9, 1.0, lam(0xdfe8e4), 0, 0.45, 0));
  g.add(box(1.2, 0.14, 0.7, lam(PALETTE.metal), 0, 0.92, 0));
  g.add(cyl(0.05, 0.45, lam(PALETTE.metal), 0, 1.15, -0.4));
  g.add(box(0.07, 0.07, 0.42, lam(PALETTE.metal), 0, 1.36, -0.22));
  const water = box(1.0, 0.03, 0.55, lam(0x9fd8f2, { transparent: true, opacity: 0.7 }), 0, 0.95, 0.05);
  water.visible = false;
  water.castShadow = false;
  g.add(water);
  g.position.set(2.7, 0, -1.9);
  return { group: g, water };
}

/** 工作台（腌制台 / 工具台通用，带台面物件） */
export function buildWorktable(tools: boolean): THREE.Group {
  const g = new THREE.Group();
  const w = tools ? 1.6 : 1.6;
  const d = tools ? 1.6 : 1.9;
  g.add(box(w, 0.9, d, lam(PALETTE.woodDark), 0, 0.45, 0));
  g.add(box(w + 0.1, 0.1, d + 0.1, lam(PALETTE.metal), 0, 0.95, 0));
  if (tools) {
    g.add(cyl(0.14, 0.3, lam(PALETTE.orange), -0.3, 1.16, 0.2));
    g.add(box(0.4, 0.3, 0.25, lam(PALETTE.metal), 0.35, 1.16, -0.3));
  } else {
    // 腌制盆
    g.add(box(0.8, 0.22, 1.2, lam(PALETTE.metal), 0, 1.1, 0));
    g.add(box(0.5, 0.06, 0.8, lam(0xf5e9c8), 0, 1.22, 0));
  }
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
  g.add(box(1.5, 1.0, 0.08, lam(PALETTE.woodDark), 0, 0, 0));
  const face = new THREE.Mesh(new THREE.PlaneGeometry(1.36, 0.86), lam(0xffffff, { map: tex }));
  face.position.set(0, 0, 0.05);
  face.rotation.y = -Math.PI / 2;
  g.add(face);
  g.position.set(3.35, 1.9, -5.2);
  g.rotation.y = -Math.PI / 2;
  return g;
}

/* ── 前厅设施 ── */

/** 收银打包台（柜台 + 待取外卖袋） */
export function buildCashierCounter(): THREE.Group {
  const g = new THREE.Group();
  g.add(box(3.6, 1.0, 1.2, lam(PALETTE.wood), 0, 0.5, 0));
  g.add(box(3.7, 0.1, 1.3, lam(PALETTE.woodDark), 0, 1.05, 0));
  // 打包袋堆（右端备品）
  for (let i = 0; i < 2; i++) {
    g.add(box(0.3, 0.35, 0.25, lam(PALETTE.brand), 1.35, 1.27, 0.25 * i - 0.12));
  }
  g.position.set(-1.7, 0, 4.4);
  return g;
}

/** 菜单灯箱（独立可点击，展示今日菜单） */
export function buildMenuLightbox(products: Array<{ name: string; price: number }>): { group: THREE.Group; lightboxMat: THREE.MeshLambertMaterial } {
  const g = new THREE.Group();
  // 立柱
  for (const px of [-1.05, 1.05]) {
    g.add(box(0.08, 1.5, 0.08, lam(PALETTE.metalDark), px, 1.8, 0));
  }
  g.add(box(2.5, 1.25, 0.25, lam(PALETTE.black), 0, 2.65, 0));
  const tex = makeTextTexture({
    bg: "#fff8e1",
    color: "#1c1917",
    title: "今日菜单",
    lines: products.length
      ? products.slice(0, 3).map((p) => `${p.name} ¥${p.price}`)
      : ["待上架商品"],
    border: "#1c1917",
    width: 384,
    height: 192,
  });
  const lightboxMat = lam(0xffffff, { map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.25 });
  const face = new THREE.Mesh(new THREE.PlaneGeometry(2.3, 1.05), lightboxMat);
  face.position.set(0, 2.65, 0.14);
  g.add(face);
  g.position.set(-1.7, 0, 4.9);
  return { group: g, lightboxMat };
}

/** 接单终端（立式） */
export function buildTerminal(activeOrders: number): { group: THREE.Group; screenMat: THREE.MeshLambertMaterial } {
  const g = new THREE.Group();
  g.add(box(0.5, 0.22, 0.4, lam(PALETTE.metalDark), 0, 0.11, 0));
  g.add(box(0.14, 1.1, 0.12, lam(PALETTE.metal), 0, 0.7, 0));
  g.add(box(0.9, 0.7, 0.1, lam(PALETTE.black), 0, 1.5, 0));
  void activeOrders; // 贴图不展示实时数量（避免过期），数量由点击面板显示
  const tex = makeTextTexture({
    bg: "#1c1917",
    color: "#ffe135",
    title: "接单中",
    lines: ["外卖平台 · 在线"],
    width: 256,
    height: 192,
  });
  const screenMat = lam(0xffffff, { map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.6 });
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.78, 0.58), screenMat);
  screen.position.set(0, 1.5, 0.06);
  screen.rotation.x = -0.1;
  g.add(screen);
  g.position.set(-0.4, 0, 4.35);
  return { group: g, screenMat };
}

/** 出餐口外卖袋（待取数量） */
export function buildWindowBags(count: number): THREE.Group {
  const g = new THREE.Group();
  for (let i = 0; i < Math.min(count, 3); i++) {
    g.add(box(0.4, 0.45, 0.3, lam(PALETTE.brand), -0.5 + i * 0.5, 1.25, 0));
    g.add(box(0.42, 0.09, 0.32, lam(PALETTE.black), -0.5 + i * 0.5, 1.28, 0));
  }
  g.position.set(-1.8, 0, 1.4);
  return g;
}

/** 堂食餐桌 + 凳×4（可擦拭：垃圾可见切换） */
export function buildDiningTable(): { group: THREE.Group; trash: THREE.Group } {
  const g = new THREE.Group();
  g.add(box(2.2, 0.1, 1.8, lam(PALETTE.wood), 0, 0.75, 0));
  for (const lx of [-0.95, 0.95]) {
    g.add(box(0.12, 0.75, 0.12, lam(PALETTE.woodDark), lx, 0.37, 0));
  }
  for (const sz of [-0.7, 0.7]) {
    g.add(cyl(0.2, 0.08, lam(PALETTE.white), -0.4, 0.82, sz * 0.5));
  }
  // 四把堂食凳
  for (const [dx, dz] of [[-1.6, 0], [1.6, 0], [0, -1.3], [0, 1.3]] as Array<[number, number]>) {
    g.add(cyl(0.26, 0.55, lam(PALETTE.woodDark), dx, 0.27, dz));
  }
  // 待清理垃圾
  const trash = new THREE.Group();
  trash.add(box(0.25, 0.2, 0.2, lam(0xd9d4c8), 0.5, 0.9, 0.2));
  trash.add(cyl(0.08, 0.14, lam(PALETTE.white), -0.3, 0.87, -0.1));
  trash.visible = false;
  g.add(trash);
  g.position.set(-1.6, 0, 7.1);
  return { group: g, trash };
}

/** 骑手等候凳（×3 位置由场景摆放） */
export function buildWaitStool(): THREE.Group {
  const g = new THREE.Group();
  g.add(box(0.55, 0.08, 0.55, lam(PALETTE.orange), 0, 0.52, 0));
  for (const [dx, dz] of [[-0.22, -0.22], [0.22, -0.22], [-0.22, 0.22], [0.22, 0.22]] as Array<[number, number]>) {
    g.add(box(0.07, 0.5, 0.07, lam(PALETTE.metalDark), dx, 0.25, dz));
  }
  return g;
}

/** 任务板（贴左墙软木板，无立柱） */
export function buildTaskBoard(done: number, total: number, levelNames: string[], completedFlags: boolean[]): THREE.Group {
  const g = new THREE.Group();
  const tex = makeTextTexture({
    bg: "#c8a06a",
    color: "#1c1917",
    title: `开店任务 ${done}/${total}`,
    lines: levelNames.map((n, i) => `${completedFlags[i] ? "✓" : "·"} ${n}`),
    border: "#5b3a1a",
    width: 288,
    height: 200,
  });
  // 板体：X 向薄（贴墙）、Y/Z 展开
  g.add(box(0.1, 1.5, 2.2, lam(0x9a6b3f), 0, 1.85, 0));
  // 文字面朝店内（+x）
  const face = new THREE.Mesh(new THREE.PlaneGeometry(2.0, 1.34), lam(0xffffff, { map: tex }));
  face.position.set(0.07, 1.85, 0);
  face.rotation.y = Math.PI / 2;
  g.add(face);
  // 角钉
  for (const dz of [-0.95, 0.95]) {
    g.add(box(0.06, 0.06, 0.06, lam(PALETTE.brand), 0.08, 2.5, dz));
  }
  g.position.set(-3.44, 0, 2.9);
  return g;
}

/** 选址地图（挂前墙） */
export function buildMapStand(radius: number, rent: number): THREE.Group {
  const g = new THREE.Group();
  const tex = makeTextTexture({
    bg: "#cfe6f7",
    color: "#1c1917",
    title: "配送范围",
    lines: [`半径 ${radius} km`, rent > 0 ? `年租 ¥${(rent / 10000).toFixed(1)} 万` : "选址待定"],
    border: "#1c1917",
    width: 256,
    height: 224,
  });
  g.add(box(1.1, 0.9, 0.08, lam(PALETTE.white), 0, 0, 0));
  const face = new THREE.Mesh(new THREE.PlaneGeometry(1.0, 0.78), lam(0xffffff, { map: tex }));
  face.position.set(0, 0, 0.05);
  g.add(face);
  const pin = new THREE.Mesh(new THREE.SphereGeometry(0.07, 10, 8), lam(0xe11d48));
  pin.position.set(0.25, 0.42, 0.1);
  g.add(pin);
  g.position.set(2.0, 1.9, 8.85);
  return g;
}

/** 经营看板（挂门内上方） */
export function buildWallScreen(lines: string[]): { group: THREE.Group; screenMat: THREE.MeshLambertMaterial } {
  const g = new THREE.Group();
  g.add(box(1.8, 1.0, 0.12, lam(PALETTE.black), 0, 0, 0));
  const tex = makeTextTexture({
    bg: "#12351f",
    color: "#d9f2df",
    title: "经营看板",
    lines: lines.length ? lines : ["数据待完善"],
    width: 256,
    height: 160,
  });
  const screenMat = lam(0xffffff, { map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.5 });
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(1.65, 0.88), screenMat);
  screen.position.set(0, 0, -0.07);
  screen.rotation.y = Math.PI;
  g.add(screen);
  g.position.set(0, 2.6, 8.8);
  return { group: g, screenMat };
}

/** 门头招牌：只显示店名的发光字（深暖底板，非发光；文字用 emissiveMap 发光） */
export function buildSign(name: string, imageUrl?: string): { group: THREE.Group; faceMat: THREE.MeshLambertMaterial } {
  const group = new THREE.Group();
  // 深暖色非发光底板
  group.add(box(4.4, 1.3, 0.3, lam(0x2a2018), 0, 0, 0));
  group.add(box(4.6, 0.14, 0.36, lam(0x1c1917), 0, 0.68, 0));
  group.add(box(4.6, 0.14, 0.36, lam(0x1c1917), 0, -0.68, 0));
  // 发光文字贴图：黑底 + 金色大字（emissiveMap 只让文字发光）
  const w = 512;
  const h = 192;
  const cv = document.createElement("canvas");
  cv.width = w;
  cv.height = h;
  const ctx = cv.getContext("2d")!;
  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, w, h);
  const storeName = (name || "我的外卖店").trim() || "我的外卖店";
  ctx.fillStyle = "#ffd34d";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  // 自适应字号：单行放不下则两行
  let fontPx = Math.round(h * 0.5);
  ctx.font = `900 ${fontPx}px "Plus Jakarta Sans", "PingFang SC", sans-serif`;
  if (ctx.measureText(storeName).width > w * 0.86) {
    // 两行：店名 4 字以上从中间断开，否则缩字号
    if (storeName.length > 5) {
      const mid = Math.ceil(storeName.length / 2);
      const l1 = storeName.slice(0, mid);
      const l2 = storeName.slice(mid);
      fontPx = Math.round(h * 0.3);
      ctx.font = `900 ${fontPx}px "Plus Jakarta Sans", "PingFang SC", sans-serif`;
      ctx.fillText(l1, w / 2, h * 0.3);
      ctx.fillText(l2, w / 2, h * 0.7);
    } else {
      while (fontPx > 20 && ctx.measureText(storeName).width > w * 0.86) {
        fontPx -= 4;
        ctx.font = `900 ${fontPx}px "Plus Jakarta Sans", "PingFang SC", sans-serif`;
      }
      ctx.fillText(storeName, w / 2, h / 2);
    }
  } else {
    ctx.fillText(storeName, w / 2, h / 2);
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  const faceMat = lam(0x1a1408, { emissive: 0xffd34d, emissiveMap: tex, emissiveIntensity: 0.9 });
  const face = new THREE.Mesh(new THREE.PlaneGeometry(4.0, 1.05), faceMat);
  face.position.set(0, 0, 0.17);
  group.add(face);
  group.position.set(0, WALL_H + 0.7, 9.6);
  if (imageUrl) {
    // ponytail: 已发布原图缩放进固定底板，保留比例，绝不拉伸或裁切店名。
    let disposed = false;
    group.addEventListener('removed', () => { disposed = true; });
    new THREE.TextureLoader().load(imageUrl, image => {
      if (disposed) { image.dispose(); return; }
      image.colorSpace = THREE.SRGBColorSpace;
      const ratio = image.image.width / image.image.height;
      const width = Math.min(4.0, 1.05 * ratio), height = width / ratio;
      const material = lam(0xffffff, { map: image, emissive: 0xffffff, emissiveMap: image, emissiveIntensity: 0.2 });
      face.visible = false;
      const art = new THREE.Mesh(new THREE.PlaneGeometry(width, height), material);
      art.position.set(0, 0, 0.18);
      art.userData.facilityKey = 'sign';
      group.add(art);
    });
  }
  return { group, faceMat };
}

/* ── 房间 ── */

/**
 * 铰链门：门板沿本地 +X 展开（铰链在原点），厚度沿 z。
 * group.rotation.y = baseYaw 对准闭合方向；pivot.rotation.y = swing 控制开合。
 * 门把手放在铰链远端。
 */
export function buildHingedDoor(width: number, baseYaw: number): { group: THREE.Group; pivot: THREE.Group } {
  const g = new THREE.Group();
  const pivot = new THREE.Group();
  const panel = box(width, 2.15, 0.09, lam(PALETTE.woodDark), width / 2, 1.08, 0);
  pivot.add(panel);
  // 把手：铰链远端、正面（z+ 侧）
  pivot.add(box(0.05, 0.28, 0.05, lam(PALETTE.brand), width - 0.15, 1.05, 0.09));
  g.add(pivot);
  g.rotation.y = baseYaw;
  return { group: g, pivot };
}

/** 厕所间（内部洁具；门为独立铰链件由引擎挂载） */
export function buildToiletRoom(): THREE.Group {
  const g = new THREE.Group();
  // 马桶
  g.add(cyl(0.25, 0.4, lam(PALETTE.white), -2.6, 0.2, -8.4));
  g.add(box(0.4, 0.5, 0.15, lam(PALETTE.white), -2.6, 0.55, -8.72));
  // 洗手盆
  g.add(box(0.5, 0.12, 0.4, lam(PALETTE.white), -0.9, 0.8, -8.7));
  g.add(cyl(0.05, 0.3, lam(PALETTE.metal), -0.9, 0.95, -8.8));
  return g;
}

/** 仓库间（货架 + 纸箱；门为独立铰链件由引擎挂载） */
export function buildWarehouse(): THREE.Group {
  const g = new THREE.Group();
  g.add(box(0.9, 2.0, 1.4, lam(PALETTE.woodDark), 3.0, 1.0, 4.4));
  g.add(box(0.95, 0.08, 1.45, lam(PALETTE.wood), 3.0, 1.5, 4.4));
  for (let i = 0; i < 3; i++) {
    g.add(box(0.5, 0.5, 0.5, lam(0xc9a06a), 2.4, 1.85, 4.1 + i * 0.15));
    g.add(box(0.52, 0.08, 0.52, lam(PALETTE.black), 2.4, 1.85, 4.1 + i * 0.15));
  }
  return g;
}

/* ── 趣味互动物件 ── */

/** 绿植（可浇水：缺水时叶片下垂） */
export function buildPlant(): { group: THREE.Group; foliage: THREE.Mesh } {
  const g = new THREE.Group();
  g.add(cyl(0.28, 0.35, lam(PALETTE.terra), 0, 0.18, 0));
  const foliage = new THREE.Mesh(new THREE.SphereGeometry(0.4, 10, 8), lam(0x4e9e5a));
  foliage.position.set(0, 0.72, 0);
  foliage.castShadow = true;
  g.add(foliage);
  const f2 = new THREE.Mesh(new THREE.SphereGeometry(0.26, 10, 8), lam(0x5aad66));
  f2.position.set(0.16, 1.0, 0.1);
  f2.castShadow = true;
  g.add(f2);
  return { group: g, foliage };
}

/** 流浪猫（头/尾可动画） */
export function buildCat(): { group: THREE.Group; head: THREE.Group; tail: THREE.Mesh } {
  const g = new THREE.Group();
  const bodyMat = lam(0xd9873f);
  g.add(box(0.42, 0.24, 0.24, bodyMat, 0, 0.16, 0));
  const head = new THREE.Group();
  head.position.set(0.26, 0.2, 0);
  head.add(box(0.2, 0.18, 0.2, bodyMat, 0, 0, 0));
  head.add(box(0.06, 0.08, 0.04, bodyMat, -0.05, 0.12, -0.08));
  head.add(box(0.06, 0.08, 0.04, bodyMat, -0.05, 0.12, 0.08));
  head.add(box(0.03, 0.03, 0.02, lam(PALETTE.black), 0.1, 0.02, -0.05));
  head.add(box(0.03, 0.03, 0.02, lam(PALETTE.black), 0.1, 0.02, 0.05));
  g.add(head);
  const tail = box(0.05, 0.05, 0.3, bodyMat, -0.22, 0.22, 0);
  tail.rotation.y = 0.5;
  g.add(tail);
  for (const [dx, dz] of [[0.12, -0.08], [0.12, 0.08], [-0.12, -0.08], [-0.12, 0.08]] as Array<[number, number]>) {
    g.add(box(0.06, 0.14, 0.06, bodyMat, dx, 0.07, dz));
  }
  return { group: g, head, tail };
}

/** 猫粮碗 */
export function buildFoodBowl(): THREE.Group {
  const g = new THREE.Group();
  g.add(cyl(0.14, 0.07, lam(PALETTE.brand), 0, 0.04, 0));
  g.add(cyl(0.1, 0.05, lam(0x8a5a20), 0, 0.08, 0));
  return g;
}

/** 门口立牌：双面暖色 A 字板（正反都有内容） */
export function buildAFrameSign(storeName: string): THREE.Group {
  const g = new THREE.Group();
  const front = makeTextTexture({
    bg: "#ffe9b0",
    color: "#1c1917",
    lines: [storeName || "外卖", "扫码点单"],
    border: "#1c1917",
    width: 192,
    height: 256,
  });
  const back = makeTextTexture({
    bg: "#ffe9b0",
    color: "#1c1917",
    lines: ["今日营业", "外卖取餐请进"],
    border: "#1c1917",
    width: 192,
    height: 256,
  });
  const board = box(0.72, 1.02, 0.06, lam(0xf5e9c8), 0, 0.85, 0);
  g.add(board);
  g.add(box(0.76, 0.08, 0.1, lam(PALETTE.woodDark), 0, 1.38, 0));
  g.add(box(0.76, 0.08, 0.1, lam(PALETTE.woodDark), 0, 0.34, 0));
  const faceF = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.9), lam(0xffffff, { map: front }));
  faceF.position.set(0, 0.85, 0.045);
  g.add(faceF);
  const faceB = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.9), lam(0xffffff, { map: back }));
  faceB.position.set(0, 0.85, -0.045);
  faceB.rotation.y = Math.PI;
  g.add(faceB);
  // A 字斜腿
  const legL = box(0.06, 0.42, 0.06, lam(PALETTE.woodDark), -0.22, 0.2, 0.1);
  legL.rotation.z = 0.12;
  g.add(legL);
  const legR = box(0.06, 0.42, 0.06, lam(PALETTE.woodDark), 0.22, 0.2, 0.1);
  legR.rotation.z = -0.12;
  g.add(legR);
  g.position.set(-2.8, 0, 10.6);
  return g;
}

/** 停放的骑手车（示意，无骑手） */
export function buildParkedScooter(): { group: THREE.Group; wheels: THREE.Mesh[] } {
  return buildScooter();
}

/** 吊灯（灯泡夜间发光；场景摆位 (x, WALL_H, z)） */
export function buildPendantLamp(): { group: THREE.Group; bulbMat: THREE.MeshLambertMaterial } {
  const g = new THREE.Group();
  g.add(cyl(0.02, 0.8, lam(PALETTE.black), 0, -0.4, 0));
  const shade = new THREE.Mesh(new THREE.ConeGeometry(0.42, 0.36, 12), lam(0x2f5d46));
  shade.position.set(0, -0.9, 0);
  shade.castShadow = true;
  g.add(shade);
  const bulbMat = lam(0xfff3c0, { emissive: 0xffe9a0, emissiveIntensity: 0 });
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.14, 10, 8), bulbMat);
  bulb.position.set(0, -1.1, 0);
  g.add(bulb);
  return { group: g, bulbMat };
}

/* ── 通用 ── */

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
  /** 厨师帽（后厨） */
  chefHat?: boolean;
  /** 胸牌（出餐员/店长） */
  badge?: number;
  /** 反光条（骑手手臂） */
  reflective?: boolean;
}): CharacterParts {
  const g = new THREE.Group();
  const legL = new THREE.Group();
  legL.position.set(-0.12, 0.5, 0);
  legL.add(box(0.2, 0.48, 0.22, lam(PALETTE.metalDark), 0, -0.24, 0));
  const legR = new THREE.Group();
  legR.position.set(0.12, 0.5, 0);
  legR.add(box(0.2, 0.48, 0.22, lam(PALETTE.metalDark), 0, -0.24, 0));
  g.add(legL, legR);

  g.add(box(0.54, 0.58, 0.36, lam(opts.shirt), 0, 0.82, 0));
  if (opts.apron !== undefined) {
    g.add(box(0.44, 0.46, 0.04, lam(opts.apron), 0, 0.72, -0.21));
  }

  const armL = new THREE.Group();
  armL.position.set(-0.35, 1.04, 0);
  armL.add(box(0.15, 0.44, 0.19, lam(opts.shirt), 0, -0.2, 0));
  const armR = new THREE.Group();
  armR.position.set(0.35, 1.04, 0);
  armR.add(box(0.15, 0.44, 0.19, lam(opts.shirt), 0, -0.2, 0));
  g.add(armL, armR);

  g.add(box(0.5, 0.5, 0.5, lam(PALETTE.skin), 0, 1.42, 0));

  if (opts.helmet !== undefined) {
    const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.31, 12, 10), lam(opts.helmet));
    helmet.position.set(0, 1.66, 0.02);
    helmet.castShadow = true;
    g.add(helmet);
    if (opts.reflective) {
      // 骑手手臂反光条
      armL.add(box(0.17, 0.08, 0.21, lam(0xf5f5f4), 0, -0.35, 0));
      armR.add(box(0.17, 0.08, 0.21, lam(0xf5f5f4), 0, -0.35, 0));
    }
  } else if (opts.chefHat) {
    // 厨师帽：圆柱帽体 + 顶部蓬起
    const hatBody = cyl(0.22, 0.18, lam(PALETTE.white), 0, 1.72, 0);
    g.add(hatBody);
    const puff = new THREE.Mesh(new THREE.SphereGeometry(0.24, 10, 8), lam(PALETTE.white));
    puff.position.set(0, 1.84, 0);
    puff.castShadow = true;
    g.add(puff);
  } else if (opts.cap !== undefined) {
    g.add(box(0.54, 0.18, 0.54, lam(opts.cap), 0, 1.7, 0));
    g.add(box(0.54, 0.06, 0.24, lam(opts.cap), 0, 1.66, -0.36));
  }
  if (opts.badge !== undefined) {
    // 胸牌（胸前小方块）
    g.add(box(0.12, 0.12, 0.04, lam(opts.badge), 0.14, 1.0, -0.21));
  }

  for (const ex of [-0.11, 0.11]) {
    g.add(box(0.06, 0.09, 0.03, lam(PALETTE.black), ex, 1.46, -0.26));
  }
  return { group: g, legs: [legL, legR], arms: [armL, armR] };
}

/** 电动车（骑手坐骑，轮子可转） */
export function buildScooter(): { group: THREE.Group; wheels: THREE.Mesh[] } {
  const g = new THREE.Group();
  g.add(box(0.48, 0.1, 1.0, lam(0x3a3f46), 0, 0.3, 0));
  const column = cyl(0.04, 0.6, lam(PALETTE.metal));
  column.position.set(0, 0.55, -0.44);
  column.rotation.x = 0.25;
  g.add(column);
  g.add(box(0.54, 0.05, 0.05, lam(PALETTE.black), 0, 0.84, -0.5));
  const headMat = lam(0xfff3c0, { emissive: 0xffe9a0, emissiveIntensity: 0.6 });
  const headlight = box(0.12, 0.09, 0.07, headMat, 0, 0.64, -0.6);
  headlight.castShadow = false;
  g.add(headlight);
  // 外卖箱
  g.add(box(0.46, 0.44, 0.44, lam(PALETTE.brand), 0, 0.65, 0.38));
  g.add(box(0.48, 0.09, 0.46, lam(PALETTE.black), 0, 0.65, 0.38));

  const wheels: THREE.Mesh[] = [];
  for (const wz of [0.4, -0.4]) {
    const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.12, 12), lam(PALETTE.black));
    wheel.rotation.z = Math.PI / 2;
    wheel.position.set(0, 0.17, wz);
    wheel.castShadow = true;
    g.add(wheel);
    wheels.push(wheel);
  }
  return { group: g, wheels };
}

/** 小票（接单终端出票条） */
export function buildReceipt(orderId: number): THREE.Group {
  const g = new THREE.Group();
  const paper = box(0.16, 0.35, 0.02, lam(PALETTE.white), 0, 0, 0);
  paper.castShadow = false;
  g.add(paper);
  // 撕纸边缘
  for (let i = 0; i < 3; i++) {
    g.add(box(0.04, 0.03, 0.02, lam(0xe8e4dc), -0.05 + i * 0.05, -0.18, 0));
  }
  return g;
}

/** 餐盒（后厨完成 → 出餐口交接的容器） */
export function buildFoodBox(): THREE.Group {
  const g = new THREE.Group();
  g.add(box(0.3, 0.14, 0.22, lam(0xf5e9c8), 0, 0.07, 0));
  g.add(box(0.32, 0.03, 0.24, lam(PALETTE.orange), 0, 0.15, 0));
  return g;
}

/** 手机（骑手等待时查看订单） */
export function buildPhone(): THREE.Group {
  const g = new THREE.Group();
  g.add(box(0.1, 0.18, 0.02, lam(0x1c1917), 0, 0, 0));
  const screen = box(0.08, 0.14, 0.01, lam(0x4a9eff, { emissive: 0x2d6fd4, emissiveIntensity: 0.5 }), 0, 0, 0.012);
  screen.castShadow = false;
  g.add(screen);
  return g;
}

/** 气泡文字（骑手问候/猫状态） */
export function buildSpeechBubble(text: string): { group: THREE.Group; mat: THREE.MeshLambertMaterial } {
  const g = new THREE.Group();
  const cv = document.createElement("canvas");
  cv.width = 256;
  cv.height = 64;
  const ctx = cv.getContext("2d")!;
  ctx.fillStyle = "rgba(255,255,255,0.92)";
  ctx.strokeStyle = "#1c1917";
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.roundRect(4, 8, 248, 48, 8);
  ctx.fill();
  ctx.stroke();
  // 小尾巴
  ctx.beginPath();
  ctx.moveTo(110, 56);
  ctx.lineTo(120, 64);
  ctx.lineTo(130, 56);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = "#1c1917";
  ctx.font = '700 24px "PingFang SC", sans-serif';
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text.slice(0, 12), 128, 32);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = lam(0xffffff, { map: tex, transparent: true, opacity: 0.95 });
  const face = new THREE.Mesh(new THREE.PlaneGeometry(0.8, 0.2), mat);
  g.add(face);
  return { group: g, mat };
}

/** 节日装饰：按日期派生（春节灯笼/中秋月饼/国庆小旗/元宵灯牌） */
export type FestivalTheme = "none" | "spring" | "lantern" | "moon" | "national";

export function currentFestival(date: Date): FestivalTheme {
  const m = date.getMonth() + 1;
  const d = date.getDate();
  if (m === 1 && d >= 20) return "spring"; // 春节（腊月底~正月）
  if (m === 2 && d <= 15) return "lantern"; // 元宵
  if (m === 10 && (d >= 1 && d <= 7)) return "national"; // 国庆
  if (m === 9 && d >= 15) return "moon"; // 中秋
  return "none";
}

export function buildFestivalDecor(theme: FestivalTheme): THREE.Group | null {
  if (theme === "none") return null;
  const g = new THREE.Group();
  switch (theme) {
    case "spring": {
      // 红灯笼 ×2 挂门两侧
      for (const dx of [-1.2, 1.2]) {
        const lantern = new THREE.Mesh(new THREE.SphereGeometry(0.28, 10, 8), lam(0xe03131));
        lantern.position.set(dx, 2.8, 9.3);
        lantern.castShadow = true;
        g.add(lantern);
        g.add(box(0.04, 0.3, 0.04, lam(0xd9a441), dx, 3.0, 9.3));
        g.add(box(0.04, 0.12, 0.04, lam(0xd9a441), dx, 2.45, 9.3));
      }
      break;
    }
    case "lantern": {
      // 元宵彩灯串（门头横挂）
      for (let i = 0; i < 5; i++) {
        const light = new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 6), lam(0xffd34d, { emissive: 0xffc870, emissiveIntensity: 0.6 }));
        light.position.set(-1.5 + i * 0.75, 2.5, 9.4);
        light.castShadow = false;
        g.add(light);
      }
      break;
    }
    case "moon": {
      // 中秋月饼盒放收银台
      g.add(box(0.3, 0.15, 0.22, lam(0xc98d3b), 1.2, 1.13, 4.6));
      g.add(box(0.32, 0.03, 0.24, lam(0xa34a2a), 1.2, 1.22, 4.6));
      break;
    }
    case "national": {
      // 国庆小旗 ×2 插门口
      for (const dx of [-1.5, 1.5]) {
        g.add(box(0.03, 0.8, 0.03, lam(0x9aa8b8), dx, 1.5, 9.0));
        g.add(box(0.25, 0.15, 0.02, lam(0xe03131), dx + 0.13, 1.8, 9.0));
      }
      break;
    }
  }
  return g;
}

/** 蒸汽粒子（炸炉上方，循环上浮） */
export function buildSteamPuffs(pos: THREE.Vector3): THREE.Mesh[] {
  const puffs: THREE.Mesh[] = [];
  for (let i = 0; i < 3; i++) {
    const m = new THREE.Mesh(
      new THREE.SphereGeometry(0.1 + i * 0.04, 8, 6),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.45 }),
    );
    m.visible = false;
    m.position.copy(pos);
    puffs.push(m);
  }
  return puffs;
}

/** 浇水水滴（浇水互动反馈） */
export function buildWaterDrops(pos: THREE.Vector3): THREE.Mesh[] {
  const drops: THREE.Mesh[] = [];
  for (let i = 0; i < 4; i++) {
    const m = new THREE.Mesh(
      new THREE.SphereGeometry(0.05, 8, 6),
      new THREE.MeshBasicMaterial({ color: 0x9fd8f2, transparent: true, opacity: 0.8 }),
    );
    m.visible = false;
    m.position.set(pos.x + (i - 1.5) * 0.1, pos.y + 0.3, pos.z);
    drops.push(m);
  }
  return drops;
}

/** 点击目标光圈（地面标记） */
export function buildTargetRing(): THREE.Mesh {
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.26, 0.4, 20),
    new THREE.MeshBasicMaterial({ color: PALETTE.brand, transparent: true, opacity: 0.85, side: THREE.DoubleSide }),
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.06;
  ring.visible = false;
  return ring;
}

/* ── 附近真实街区（高德 POI 派生；只展示名称/分类/距离，不虚构经营数据） ── */

/** 街区大地面：真实街区加载后铺开，让压缩环带上的店铺不悬空 */
export function buildNeighborhoodGround(): THREE.Mesh {
  const g = new THREE.Mesh(
    new THREE.PlaneGeometry(140, 140),
    lam(0xb0b6bd),
  );
  g.rotation.x = -Math.PI / 2;
  g.position.y = -0.06;
  g.receiveShadow = true;
  return g;
}

const NEIGHBORHOOD_BODY_COLORS = [0xd9c3a5, 0xc98d6b, 0xa8b5c2, 0xb5c9a8, 0xd4b483, 0xcab8d0];

/** 商铺类型视觉：雨棚色 + 门头文字色 */
const KIND_ACCENT: Record<NeighborhoodKind, { awning: number; signColor: string }> = {
  food: { awning: 0xe07a4a, signColor: "#ffd34d" },
  retail: { awning: 0x2f6fd4, signColor: "#ffe27a" },
  beauty: { awning: 0xc96a68, signColor: "#ff9db0" },
  health: { awning: 0x2f8b5a, signColor: "#9de8bd" },
  service: { awning: 0x2f8b9e, signColor: "#a3e6f0" },
  "pet-flower-stationery": { awning: 0x5aa85a, signColor: "#c8f0b0" },
  finance: { awning: 0x1c2f5a, signColor: "#a3c0f0" },
};

/** 自适应门头贴图：真实店名单行优先 → 两行 → 缩字号 → 极端长名截断；第二行小字显示类型 */
function makeStorefrontSignTex(shop: NeighborhoodShop): THREE.CanvasTexture {
  const w = 512;
  const h = 256;
  const cv = document.createElement("canvas");
  cv.width = w;
  cv.height = h;
  const ctx = cv.getContext("2d")!;
  ctx.fillStyle = "#241c12";
  ctx.fillRect(0, 0, w, h);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const name = (shop.name || "商铺").trim() || "商铺";
  const font = (px: number) => `900 ${px}px "Plus Jakarta Sans", "PingFang SC", sans-serif`;

  // 单行优先
  let lines: string[] = [name];
  let fontPx = 84;
  ctx.font = font(fontPx);
  if (ctx.measureText(name).width > w * 0.86 && name.length > 1) {
    // 两行：从中间断开
    const mid = Math.ceil(name.length / 2);
    lines = [name.slice(0, mid), name.slice(mid)];
    fontPx = 56;
    ctx.font = font(fontPx);
    let guard = 0;
    while (guard++ < 24 && lines.some((l) => ctx.measureText(l).width > w * 0.86) && fontPx > 24) {
      fontPx -= 4;
      ctx.font = font(fontPx);
    }
    // 两行仍放不下：极端长名单行截断
    if (lines.some((l) => ctx.measureText(l).width > w * 0.86)) {
      lines = [name.length > 20 ? `${name.slice(0, 20)}…` : name];
      fontPx = 44;
      ctx.font = font(fontPx);
    }
  }

  ctx.fillStyle = KIND_ACCENT[shop.kind]?.signColor ?? "#ffd34d";
  const areaTop = 14;
  const areaH = lines.length === 1 ? 128 : 168;
  lines.forEach((l, i) => ctx.fillText(l, w / 2, areaTop + (areaH / (lines.length + 1)) * (i + 1)));

  // 第二行小字：类型 · 细分类
  const shortCat = String(shop.category || "").split(";").filter(Boolean).pop() || "";
  const typeLine = `${NEIGHBORHOOD_KIND_LABELS[shop.kind] ?? "商铺"}${shortCat ? ` · ${shortCat}` : ""}`.slice(0, 24);
  ctx.fillStyle = "#c9b98a";
  ctx.font = '700 30px "JetBrains Mono", "PingFang SC", monospace';
  ctx.fillText(typeLine, w / 2, h - 32);

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** 附近真实临街商铺：低多边形小店 + 真实店名自适应门头 + 类型视觉标识；前脸朝向店铺中心 */
export function buildNeighborhoodShop(shop: NeighborhoodShop): { group: THREE.Group; windowMat: THREE.MeshLambertMaterial } {
  const group = new THREE.Group();
  const hash = [...shop.name].reduce((s, c) => (s * 31 + c.charCodeAt(0)) & 0xffff, 7);
  const bodyColor = NEIGHBORHOOD_BODY_COLORS[hash % NEIGHBORHOOD_BODY_COLORS.length];
  group.add(box(5, 3.0, 4, lam(bodyColor), 0, 1.5, 0));
  group.add(box(5.4, 0.28, 4.4, lam(0x6b4f35), 0, 3.1, 0)); // 屋檐
  const windowMat = lam(0xffd9a0, { emissive: 0xffc870, emissiveIntensity: 0.3 });
  for (const wx of [-1.6, 0.0]) {
    const win = box(1.2, 1.0, 0.08, windowMat, wx, 1.5, -2.03);
    win.castShadow = false;
    group.add(win);
  }
  group.add(box(1.0, 1.8, 0.08, lam(0x5b4a33), 1.6, 0.9, -2.03)); // 门
  // 类型雨棚（前脸）
  const accent = KIND_ACCENT[shop.kind] ?? KIND_ACCENT.food;
  group.add(box(4.6, 0.18, 0.9, lam(accent.awning), 0, 2.5, -2.5));

  // 类型专属标识（纯视觉，不虚构经营数据）
  if (shop.kind === "beauty") {
    // 理发转灯：白柱 + 红蓝条纹
    const pole = cyl(0.14, 1.0, lam(PALETTE.white), 2.5, 2.2, -2.3);
    pole.castShadow = false;
    group.add(pole);
    group.add(box(0.3, 0.14, 0.3, lam(0xd94a4a), 2.5, 2.4, -2.3));
    group.add(box(0.3, 0.14, 0.3, lam(0x2f6fd4), 2.5, 2.1, -2.3));
  } else if (shop.kind === "health") {
    // 绿色十字
    group.add(box(0.72, 0.2, 0.06, lam(0x2f8b5a), -0.7, 2.5, -2.92));
    group.add(box(0.2, 0.72, 0.06, lam(0x2f8b5a), -0.7, 2.5, -2.92));
  } else if (shop.kind === "finance") {
    // ATM 小牌（青色发光窗）
    const atmMat = lam(0x9fd8f2, { emissive: 0x5ab8e8, emissiveIntensity: 0.8 });
    const atm = box(0.5, 0.4, 0.06, atmMat, 2.5, 1.6, -2.92);
    atm.castShadow = false;
    group.add(atm);
  } else if (shop.kind === "pet-flower-stationery") {
    // 门口小花（红/黄小球 + 茎）
    for (const [fx, color] of [[-0.5, 0xe05a5a], [0.1, 0xf0c04a], [0.7, 0xe07ab0]] as Array<[number, number]>) {
      const stem = cyl(0.03, 0.5, lam(0x4e9e5a), fx + 0.9, 0.25, -2.4);
      stem.castShadow = false;
      group.add(stem);
      const flower = new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 6), lam(color));
      flower.position.set(fx + 0.9, 0.55, -2.4);
      group.add(flower);
    }
  }

  // 立柱招牌：自适应真实店名 + 类型小字（距离/地址在悬停里）
  // 面片绕 Y 旋转 π：法线（本地 +z）翻转到 -z 朝向中心观察者（正面可见），
  // 且从观察者视角文字左右方向同时翻正（原先背面视角是镜像的）——不需要 UV 翻转
  const tex = makeStorefrontSignTex(shop);
  const faceMat = lam(0xf0e6d0, {
    map: tex,
    emissive: 0xffc870,
    emissiveMap: tex,
    emissiveIntensity: 0.3,
    side: THREE.FrontSide,
  });
  const face = new THREE.Mesh(new THREE.PlaneGeometry(4.2, 1.6), faceMat);
  face.position.set(0, 3.85, -2.33);
  face.rotation.y = Math.PI;
  face.castShadow = false;
  group.add(box(4.5, 1.85, 0.12, lam(0x241c12), 0, 3.85, -2.25)); // 招牌底板（前表面 -2.31，面片再外移 0.02 防共面深度冲突）
  group.add(face);
  group.add(box(0.12, 1.0, 0.12, lam(0x1c1917), -1.8, 3.35, -2.25));
  group.add(box(0.12, 1.0, 0.12, lam(0x1c1917), 1.8, 3.35, -2.25));
  group.position.set(shop.sceneX, 0, shop.sceneZ);
  group.rotation.y = Math.atan2(shop.sceneX, shop.sceneZ);
  return { group, windowMat };
}

/** 街区路人配色（按客群身份；npcRole 由引擎标注） */
const NPC_STYLES: Record<AudienceBucket, { shirt: number; cap?: number; badge?: number }> = {
  students: { shirt: 0x6b8fd8, cap: 0x3d5aa0 },
  workers: { shirt: 0xf5f5f4, badge: 0x2563eb },
  residents: { shirt: 0xd9a06a, cap: 0x8a5a20 },
  shoppers: { shirt: 0xe8918f, cap: 0xc96a68 },
  other: { shirt: 0x9aa0a6 },
};

/** 街区路人（客群身份配色，复用 Q 版角色） */
export function buildStreetNpc(audience: AudienceBucket): CharacterParts {
  return buildCharacter(NPC_STYLES[audience] ?? NPC_STYLES.other);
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
