import { test } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { validatePlanWithRules, generatePlans } from "../../workflows/templates/floorplan-remodel/lib/generate.js";
import { getImageSize, classifyUsages } from "../../workflows/templates/floorplan-remodel/lib/parse.js";
import { extractWalls } from "../../workflows/templates/floorplan-remodel/lib/extract-walls.js";
import { resolveAnchor, resolvePlanSpecs, resolveFurniture } from "../../workflows/templates/floorplan-remodel/lib/anchors.js";
import { renderStructure } from "../../workflows/templates/floorplan-remodel/lib/render.js";
import { renderArchitectural, renderLayout } from "../../workflows/templates/floorplan-remodel/lib/render-arch.js";
import { roomTypeByLabel } from "../../workflows/templates/floorplan-remodel/lib/metrics.js";
import { buildMaskGrid, slideRefit, wallThickness, detectOpenings, mergeCollinearWalls, pickEntryDoor } from "../../workflows/templates/floorplan-remodel/lib/snap.js";
import { buildFloorplanScene } from "../../workflows/templates/floorplan-remodel/lib/scene-3d.js";

const rules = { minAreaM2: { bedroom: 9, study: 5, toilet: 2 }, hardMinAreaM2: { toilet: 1.5 } };
const structure = {
  imgW: 1000, mmPerPx: 10,
  walls: [
    { id: "w1", x1: 0, y1: 0, x2: 0, y2: 500, bearing: true },
    { id: "w2", x1: 0, y1: 0, x2: 500, y2: 0, bearing: false },
  ],
  rooms: [{ id: "r1", label: "卫生间", bbox: [0, 0, 100, 100] }],
  wetRooms: ["r1"],
};

test("零长度新墙被拦截", () => {
  const r = validatePlanWithRules({ title: "t", demolish: [], build: [{ x1: 100, y1: 100, x2: 100, y2: 100 }], newRooms: [] }, structure, rules);
  assert.ok(r.errors.some(e => e.includes("过短")), JSON.stringify(r));
});

test("拆承重墙被拦截", () => {
  const r = validatePlanWithRules({ title: "t", demolish: ["w1"], build: [], newRooms: [] }, structure, rules);
  assert.ok(r.errors.some(e => e.includes("承重")), JSON.stringify(r));
});

test("马桶间面积不足被拦截", () => {
  const r = validatePlanWithRules({ title: "t", demolish: [], build: [], newRooms: [{ label: "独立马桶间", bbox: [0, 0, 10, 10] }] }, structure, rules);
  assert.ok(r.errors.some(e => e.includes("面积")), JSON.stringify(r));
});

test("马桶间不邻湿区告警", () => {
  const r = validatePlanWithRules({ title: "t", demolish: [], build: [], newRooms: [{ label: "独立马桶间", bbox: [400, 400, 500, 500] }] }, structure, rules);
  assert.ok(r.warnings.some(w => w.includes("湿区")), JSON.stringify(r));
});

test("null 条目不抛异常并返回 errors/warnings 数组", () => {
  const r = validatePlanWithRules({ title: "t", demolish: [], build: [null], newRooms: [null] }, structure, rules);
  assert.ok(Array.isArray(r.errors), JSON.stringify(r));
  assert.ok(Array.isArray(r.warnings), JSON.stringify(r));
});

test("无比例尺时面积下限降级为告警", () => {
  const s = { ...structure, mmPerPx: undefined };
  const r = validatePlanWithRules({ title: "t", demolish: [], build: [], newRooms: [{ label: "独立马桶间", bbox: [0, 0, 10, 10] }] }, s, rules);
  assert.ok(r.warnings.some(w => w.includes("无比例尺")), JSON.stringify(r));
});

test("结构未确认时硬失败（retryable=false）", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "floorplan-gate-"));
  fs.writeFileSync(path.join(dir, "structure.json"), JSON.stringify({ confirmed: false }));
  await assert.rejects(
    () => generatePlans("", "", 1, dir),
    (e) => {
      assert.strictEqual(e.retryable, false, `retryable 应为 false，实际 ${JSON.stringify(e)}`);
      return true;
    },
  );
});

test("新房间 bbox 中心在户型外告警", () => {
  const r = validatePlanWithRules({ title: "t", demolish: [], build: [], newRooms: [{ label: "书房", bbox: [400, 400, 500, 500] }] }, structure, rules);
  assert.ok(r.warnings.some(w => w.includes("户型外")), JSON.stringify(r));
});

test("滑搜救回平行错位的墙", () => {
  const pts = [];
  for (let x = 100; x <= 400; x += 2) for (let y = 296; y <= 304; y += 2) pts.push([x, y]);
  const w = { x1: 100, y1: 360, x2: 400, y2: 360 };
  assert.ok(slideRefit(w, pts, buildMaskGrid(pts), 80), "应救回");
  assert.ok(Math.abs(w.y1 - 300) <= 6 && Math.abs(w.y2 - 300) <= 6, JSON.stringify(w));
});

test("滑搜对无墙区域返回 false", () => {
  const w = { x1: 100, y1: 360, x2: 400, y2: 360 };
  assert.strictEqual(slideRefit(w, [], buildMaskGrid([]), 80), false);
});

test("墙厚区分厚外墙与薄内墙", () => {
  const thick = [], thin = [];
  for (let y = 100; y <= 300; y += 2) {
    for (let x = 44; x <= 56; x += 2) thick.push([x, y]);
    for (let x = 48; x <= 52; x += 2) thin.push([x, y]);
  }
  const wall = { x1: 50, y1: 100, x2: 50, y2: 300 };
  const tThick = wallThickness(wall, thick);
  const tThin = wallThickness(wall, thin);
  assert.ok(tThick >= 10 && tThin <= 6 && tThick > tThin, `thick=${tThick} thin=${tThin}`);
});

test("确认预览叠原图且带 w/d/r ID 芯片", () => {
  const s = {
    imgW: 1000, imgH: 700,
    walls: [{ id: "w1", x1: 0, y1: 0, x2: 500, y2: 0, bearing: true }],
    rooms: [{ id: "r1", label: "客厅", center: [250, 350], bbox: [0, 0, 500, 700] }],
    openings: [{ id: "d1", type: "door", wallId: "w1", pos: 0.5 }],
  };
  const plain = renderStructure(s);
  assert.ok(!plain.includes("<image href="), "无 img 时纯矢量");
  const overlaid = renderStructure(s, { base64: "iVBORw0KGgo=", mime: "image/png" });
  assert.ok(overlaid.includes("<image href=") && overlaid.includes('opacity="0.35"'), "叠半透明原图");
  assert.ok(!overlaid.includes(">客厅</text>"), "叠图时不重描房间名（原图自带）");
  assert.ok(overlaid.includes(">w1<") && overlaid.includes(">d1<") && overlaid.includes(">r1<"), "ID 芯片");
});

test("CV 门窗检测：蓝断口=窗、白断口=门、整墙窗断口删除", () => {
  const W = 240, H = 120, ch = 3;
  const data = Buffer.alloc(W * H * ch, 250);
  const px = (x, y, r, g, b) => { const k = (y * W + x) * ch; data[k] = r; data[k + 1] = g; data[k + 2] = b; };
  const pts = [];
  for (let x = 20; x <= 220; x += 2) {
    const inWin = x >= 80 && x <= 120;
    const inDoor = x >= 156 && x <= 192;
    if (inWin) { for (let y = 44; y <= 56; y++) for (let xx = x; xx < x + 2 && xx <= 120; xx++) px(xx, y, 120, 190, 220); continue; }
    if (inDoor) continue;
    for (let y = 46; y <= 54; y += 2) { px(x, y, 30, 30, 30); pts.push([x, y]); }
  }
  for (let t = 0; t <= 24; t += 2) px(160 + t, 62 + Math.round(Math.sqrt(Math.max(0, 900 - t * t)) / 3), 60, 60, 60);
  const img = { data, W, H, ch };
  const wall = { id: "w1", x1: 20, y1: 50, x2: 220, y2: 50 };
  const det = detectOpenings([wall], pts, img);
  const win = det.openings.find(o => o.type === "window");
  const door = det.openings.find(o => o.type === "door");
  assert.ok(win && win.pos > 0.25 && win.pos < 0.55, JSON.stringify(det.openings));
  assert.ok(door && door.pos > 0.65, JSON.stringify(det.openings));
  assert.strictEqual(det.drops.length, 0);
  const stub = { id: "w9", x1: 80, y1: 50, x2: 120, y2: 50 };
  assert.ok(detectOpenings([stub], pts, img).drops.includes("w9"), "整墙即窗断口应删除");
});

test("共线墙合并：跨门洞合一、远离不并", () => {
  const ws = [
    { id: "w1", x1: 50, y1: 20, x2: 50, y2: 200, bearing: true },
    { id: "w2", x1: 52, y1: 260, x2: 52, y2: 400, bearing: false },
    { id: "w3", x1: 50, y1: 600, x2: 50, y2: 700, bearing: false },
  ];
  const m = mergeCollinearWalls(ws, 6, 80);
  assert.strictEqual(m.length, 2, JSON.stringify(m));
  assert.strictEqual(m[0].y1, 20);
  assert.strictEqual(m[0].y2, 400);
  assert.strictEqual(m[0].bearing, true);
});

test("入户门=外围墙上的门，无外围门返回 null", () => {
  const walls = [{ id: "w1", x1: 50, y1: 0, x2: 50, y2: 500 }, { id: "w2", x1: 200, y1: 250, x2: 300, y2: 250 }];
  const ops = [{ id: "d1", type: "door", wallId: "w2", len: 40 }, { id: "d2", type: "door", wallId: "w1", len: 50 }];
  const extent = { left: 50, right: 450, top: 0, bottom: 500 };
  assert.strictEqual(pickEntryDoor(ops, walls, extent, 20), "d2");
  assert.strictEqual(pickEntryDoor([ops[0]], walls, extent, 20), null);
});

test("判型列连续度：门弧只在一端=门，通长中灰线=窗", () => {
  const W = 240, H = 120, ch = 3;
  const data = Buffer.alloc(W * H * ch, 250);
  const px = (x, y, g) => { const k = (y * W + x) * ch; data[k] = g; data[k + 1] = g; data[k + 2] = g; };
  const pts = [];
  for (let x = 20; x <= 220; x += 2) {
    const inDoor = x >= 80 && x <= 116;
    const inWin = x >= 156 && x <= 192;
    if (inDoor || inWin) {
      if (inWin) for (let y = 44; y <= 56; y++) px(x, y, 170);
      if (inDoor && x <= 92) for (let y = 44; y <= 56; y++) px(x, y, 150);
      continue;
    }
    for (let y = 46; y <= 54; y += 2) { px(x, y, 30); pts.push([x, y]); }
  }
  const det = detectOpenings([{ id: "w1", x1: 20, y1: 50, x2: 220, y2: 50 }], pts, { data, W, H, ch });
  const door = det.openings.find(o => o.pos < 0.5);
  const win = det.openings.find(o => o.pos > 0.5);
  assert.strictEqual(door?.type, "door", JSON.stringify(det.openings));
  assert.strictEqual(win?.type, "window", JSON.stringify(det.openings));
});

test("衣帽间/阳台不吃 bedroom 面积下限，电竞舱归 study", () => {
  assert.strictEqual(roomTypeByLabel("主卧衣帽间"), null);
  assert.strictEqual(roomTypeByLabel("主卧休闲阳台区"), null);
  assert.strictEqual(roomTypeByLabel("电竞舱（半卧半办公）"), "study");
  assert.strictEqual(roomTypeByLabel("儿童房（紧凑）"), "bedroom");
});

test("build 端点贴原图墙像素（mask）不算悬空", () => {
  const s = { imgW: 1000, rooms: [] };
  const plan = { title: "t", summary: "s", demolish: [], build: [{ x1: 100, y1: 100, x2: 300, y2: 100 }], newRooms: [] };
  const bare = validatePlanWithRules(plan, s, {});
  assert.ok(bare.errors.some(e => e.includes("悬空")), JSON.stringify(bare));
  const mask = [[100, 100], [200, 100], [300, 100]];
  const withMask = validatePlanWithRules(plan, s, {}, mask);
  assert.strictEqual(withMask.errors.length, 0, JSON.stringify(withMask));
});

test("面积近miss（≥60% 下限）降级告警不丢方案，远低于仍硬错误", () => {
  const near = validatePlanWithRules({ title: "t", summary: "s", demolish: [], build: [{ x1: 0, y1: 212, x2: 212, y2: 212 }, { x1: 212, y1: 0, x2: 212, y2: 212 }], newRooms: [{ label: "书房", bbox: [0, 0, 212, 212] }] }, structure, rules);
  assert.strictEqual(near.errors.length, 0, JSON.stringify(near));
  assert.ok(near.warnings.some(w => w.includes("仅示意")), JSON.stringify(near));
  const far = validatePlanWithRules({ title: "t", summary: "s", demolish: [], build: [], newRooms: [{ label: "书房", bbox: [0, 0, 100, 100] }] }, structure, rules);
  assert.ok(far.errors.some(e => e.includes("远低于")), JSON.stringify(far));
});

test("getImageSize 跨平台读尺寸（sharp，非 sips）", async () => {
  const file = path.join(os.tmpdir(), `fp-size-${process.pid}.png`);
  await sharp({ create: { width: 123, height: 45, channels: 3, background: { r: 255, g: 255, b: 255 } } }).png().toFile(file);
  try {
    assert.deepEqual(await getImageSize(file), { imgW: 123, imgH: 45 });
    assert.deepEqual(await getImageSize(path.join(os.tmpdir(), "fp-size-nope.png")), { imgW: null, imgH: null });
  } finally {
    fs.rmSync(file, { force: true });
  }
});

// 合成黑墙图：外环 4 墙 + 带门洞内墙 1（断口合并）+ 薄线假墙剔除
async function syntheticPlan(file) {
  const W = 600, H = 400;
  const buf = Buffer.alloc(W * H, 250);
  const px = (x, y) => { if (x >= 0 && y >= 0 && x < W && y < H) buf[y * W + x] = 10; };
  const rect = (x1, y1, x2, y2) => { for (let y = y1; y <= y2; y++) for (let x = x1; x <= x2; x++) px(x, y); };
  rect(50, 50, 550, 55); rect(50, 345, 550, 350); rect(50, 50, 55, 350); rect(545, 50, 550, 350);
  rect(300, 55, 305, 180); rect(300, 230, 305, 345);   // 内墙，门洞 y181-229
  rect(55, 250, 300, 255);                               // 横向隔墙（凑真实户型墙数下限）
  rect(100, 150, 500, 151);                              // 薄线假墙（th2）
  await sharp(buf, { raw: { width: W, height: H, channels: 1 } }).png().toFile(file);
}

test("extractWalls: 外环+门洞内墙合并，薄线剔除", async () => {
  const file = path.join(os.tmpdir(), `fp-extract-${process.pid}.png`);
  await syntheticPlan(file);
  try {
    const r = await extractWalls(file);
    assert.ok(r, "应提取到墙");
    assert.strictEqual(r.walls.length, 6, JSON.stringify(r.walls));
    const inner = r.walls.find(w => Math.abs(w.x1 - w.x2) < 5 && w.x1 > 200 && w.x1 < 400);
    assert.ok(inner, "门洞内墙应合并为一段");
    assert.ok(inner.y1 <= 60 && inner.y2 >= 340, JSON.stringify(inner));
  } finally {
    fs.rmSync(file, { force: true });
  }
});

test("extractWalls: 非黑墙图返回 null 触发 vision 兜底", async () => {
  const file = path.join(os.tmpdir(), `fp-extract-blank-${process.pid}.png`);
  await sharp({ create: { width: 300, height: 200, channels: 3, background: { r: 240, g: 240, b: 240 } } }).png().toFile(file);
  try {
    assert.strictEqual(await extractWalls(file), null);
  } finally {
    fs.rmSync(file, { force: true });
  }
});

test("resolveAnchor: 墙比例/房间边/像素直传/缺引用", () => {
  assert.deepEqual(resolveAnchor({ wall: "w2", t: 0.5 }, structure), { x: 250, y: 0 });
  assert.deepEqual(resolveAnchor({ room: "r1", edge: "E", t: 0.5 }, structure), { x: 100, y: 50 });
  assert.deepEqual(resolveAnchor({ x: 7, y: 8 }, structure), { x: 7, y: 8 });
  assert.strictEqual(resolveAnchor({ wall: "nope", t: 0 }, structure), null);
  assert.strictEqual(resolveAnchor({ room: "r1", edge: "X", t: 0 }, structure), null);
});

test("resolvePlanSpecs: 符号规格解析为像素，坏引用记 errors", () => {
  const ok = resolvePlanSpecs({
    build: [{ from: { wall: "w2", t: 0 }, to: { wall: "w1", t: 0.4 } }],
    newRooms: [{ label: "马桶间", room: "r1", rel: [0.5, 0.5, 1, 1] }],
  }, structure);
  assert.deepEqual(ok.errors, []);
  assert.deepEqual(ok.build[0], { x1: 0, y1: 0, x2: 0, y2: 200 });
  assert.deepEqual(ok.newRooms[0].bbox, [50, 50, 100, 100]);

  const bad = resolvePlanSpecs({ build: [{ from: { wall: "zz", t: 0 }, to: { wall: "w1", t: 0 } }], newRooms: [] }, structure);
  assert.strictEqual(bad.build.length, 0);
  assert.strictEqual(bad.errors.length, 1);
});

test("generatePlans: force 重试 bypass plans.json 缓存，普通补跑复用", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fp-gen-"));
  const s = {
    confirmed: true, imgW: 1000, mmPerPx: 10,
    walls: [
      { id: "w1", x1: 0, y1: 0, x2: 0, y2: 500, bearing: true },
      { id: "w2", x1: 0, y1: 0, x2: 500, y2: 0, bearing: false },
    ],
    rooms: [{ id: "r1", label: "卫生间", bbox: [0, 0, 100, 100] }],
    wetRooms: ["r1"], openings: [],
  };
  fs.writeFileSync(path.join(dir, "structure.json"), JSON.stringify(s));
  fs.writeFileSync(path.join(dir, "plans.json"), JSON.stringify([{ id: "p1", tier: "conservative", title: "old", summary: "old", demolish: [], build: [], newRooms: [] }]));
  let planCalls = 0;
  globalThis.fetch = async (url, init) => {
    let body = {};
    try { body = JSON.parse((init && init.body) || "{}"); } catch { /* ignore */ }
    const text = JSON.stringify(body);
    // 方案 LLM：按 system prompt 标记区分，与渲染 provider 无关（本地/服务器 media provider 不同也能确定性断言）
    if (text.includes("住宅改造设计师")) {
      planCalls++;
      return Response.json({ choices: [{ message: { content: JSON.stringify({ plans: [{ title: "new", summary: "s", demolish: [], build: [{ from: { wall: "w2", t: 0.2 }, to: { wall: "w1", t: 0.2 } }], newRooms: [], checks: [] }] }) } }] });
    }
    if (text.includes("家居布置师")) {
      return Response.json({ choices: [{ message: { content: JSON.stringify({ furniture: [{ roomId: "r1", items: [{ type: "toilet", rel: [0.1, 0.1, 0.9, 0.9] }] }] }) } }] });
    }
    // 图片生成/下载：返回空结果 → 各 provider 抛错，generateRenderings 降级（不废方案）
    return Response.json({ base_resp: { status_code: 0 }, data: { image_urls: [] } });
  };
  try {
    const out = await generatePlans("", "", 1, dir, "yes");
    assert.ok(planCalls >= 1, "force 应调方案 LLM");
    const plans = JSON.parse(fs.readFileSync(path.join(dir, "plans.json"), "utf-8"));
    assert.strictEqual(plans[0].title, "new");
    assert.ok(fs.existsSync(path.join(dir, "scene-original.json")), "原户型场景 JSON");
    assert.ok(fs.existsSync(path.join(dir, "scene-p1.json")), "方案场景 JSON");
    assert.strictEqual(out.sceneOriginal, "scene-original.json");
    assert.strictEqual(out.renderings[0].scene, "scene-p1.json");
    const before = planCalls;
    await generatePlans("", "", 1, dir);
    assert.strictEqual(planCalls, before, "无 force 应复用方案缓存不调方案 LLM");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("围合校验：悬空新房间报错，L 型新墙围合通过", () => {
  const open = validatePlanWithRules({ title: "t", summary: "s", demolish: [], build: [], newRooms: [{ label: "书房", room: "r1", bbox: [300, 300, 400, 400] }] }, structure, rules);
  assert.ok(open.errors.some(e => e.includes("未围合")), JSON.stringify(open.errors));
  const closed = validatePlanWithRules({
    title: "t", summary: "s", demolish: [],
    build: [{ x1: 0, y1: 200, x2: 200, y2: 200 }, { x1: 200, y1: 0, x2: 200, y2: 200 }],
    newRooms: [{ label: "书房", room: "r1", bbox: [0, 0, 200, 200] }],
  }, structure, rules);
  assert.ok(!closed.errors.some(e => e.includes("未围合")), JSON.stringify(closed.errors));
  assert.ok(!closed.errors.some(e => e.includes("悬空")), JSON.stringify(closed.errors));
});

test("拆墙孤儿化：缺口报错，roomChanges 声明合并后豁免", () => {
  const orphan = validatePlanWithRules({ title: "t", summary: "s", demolish: ["w2"], build: [], newRooms: [] }, structure, rules);
  assert.ok(orphan.errors.some(e => e.includes("围合缺口")), JSON.stringify(orphan.errors));
  const merged = validatePlanWithRules({ title: "t", summary: "s", demolish: ["w2"], build: [], newRooms: [], roomChanges: [{ roomId: "r1", newLabel: "开放卫浴" }] }, structure, rules);
  assert.ok(!merged.errors.some(e => e.includes("围合缺口")), JSON.stringify(merged.errors));
});

test("拆墙+重建：新墙覆盖被拆边≥80% 不算孤儿化", () => {
  const rebuilt = validatePlanWithRules({ title: "t", summary: "s", demolish: ["w2"], build: [{ x1: 0, y1: 0, x2: 100, y2: 0 }], newRooms: [], roomChanges: [] }, structure, rules);
  assert.ok(!rebuilt.errors.some(e => e.includes("围合缺口")), JSON.stringify(rebuilt.errors));
});

test("马桶间硬下限 1.5㎡ 报错", () => {
  const r = validatePlanWithRules({ title: "t", summary: "s", demolish: [], build: [], newRooms: [{ label: "独立马桶间", bbox: [0, 0, 140, 100] }] }, structure, rules);
  assert.ok(r.errors.some(e => e.includes("硬下限")), JSON.stringify(r.errors));
});

test("resolveFurniture: roomId 与 nr 引用解析为空间内像素矩形", () => {
  const s = { rooms: [{ id: "r1", bbox: [0, 0, 100, 200] }] };
  const p = {
    newRooms: [{ label: "书房", bbox: [100, 100, 300, 300] }],
    furniture: [
      { roomId: "r1", items: [{ type: "bed", rel: [0.1, 0.1, 0.9, 0.9] }] },
      { nr: 0, items: [{ type: "desk", rel: [0, 0, 1, 1] }] },
    ],
  };
  const { furniture, errors } = resolveFurniture(p, s);
  assert.strictEqual(errors.length, 0, JSON.stringify(errors));
  assert.deepEqual(furniture[0].bbox, [10, 20, 90, 180]);
  assert.deepEqual(furniture[1].bbox, [100, 100, 300, 300]);
  const bad = resolveFurniture({ furniture: [{ roomId: "zz", items: [{ type: "bed", rel: [0, 0, 1, 1] }] }] }, s);
  assert.strictEqual(bad.errors.length, 1);
});

test("renderArchitectural 含尺寸标注且无编号徽章、不叠原图", () => {
  const s = {
    imgW: 1000, imgH: 700, mmPerPx: 7,
    walls: [{ id: "w1", x1: 50, y1: 50, x2: 950, y2: 50, bearing: true }],
    rooms: [{ id: "r1", label: "客厅", center: [500, 350], bbox: [50, 50, 950, 650] }],
    openings: [{ id: "d1", type: "door", wallId: "w1", pos: 0.5 }],
    dims: [{ edge: "top", values: [3600, 2700], x1: 50, y1: 50, x2: 950, y2: 50 }],
  };
  const svg = renderArchitectural(s);
  assert.ok(svg.includes("原始建筑图"), "标题");
  assert.ok(svg.includes("3600") && svg.includes("2700"), "尺寸标注值");
  assert.ok(!svg.includes("data-id"), "无编号徽章");
  assert.ok(!svg.includes("<image href="), "不叠原图");
});

test("renderLayout 家具俯视图元 + 砸墙/新墙标记", () => {
  const s = {
    imgW: 1000, imgH: 700,
    walls: [{ id: "w1", x1: 0, y1: 0, x2: 500, y2: 0, bearing: false }],
    rooms: [{ id: "r1", label: "客厅", center: [250, 350], bbox: [0, 0, 500, 700] }],
    openings: [],
  };
  const plan = { title: "方案A", demolish: ["w1"], build: [{ x1: 0, y1: 350, x2: 500, y2: 350 }] };
  const furniture = [{ type: "sofa", bbox: [50, 50, 200, 200] }];
  const svg = renderLayout(s, plan, furniture);
  assert.ok(svg.includes("平面布置图"), "标题");
  assert.ok(svg.includes("沙发"), "家具标签");
  assert.ok(svg.includes("dasharray"), "砸墙/新房间虚线标记");
});

test("判型：细门扇线跨门洞=door，宽玻璃跨门洞=window（≥3 命中阈值）", () => {
  const W = 360, H = 120, ch = 3;
  const data = Buffer.alloc(W * H * ch, 250);
  const px = (x, y, g) => { const k = (y * W + x) * ch; data[k] = g; data[k + 1] = g; data[k + 2] = g; };
  const pts = [];
  for (let x = 0; x < W; x += 2) {
    const inDoor = x >= 60 && x <= 90;
    const inWin = x >= 230 && x <= 270;
    if (inDoor) { for (let y = 49; y <= 51; y++) px(x, y, 150); continue; }   // 门扇细线（3px 跨断口）
    if (inWin) { for (let y = 44; y <= 56; y++) px(x, y, 170); continue; }    // 窗玻璃宽带（13px 跨断口）
    for (let y = 46; y <= 54; y += 2) { px(x, y, 30); pts.push([x, y]); }
  }
  const det = detectOpenings([{ id: "w1", x1: 0, y1: 50, x2: W, y2: 50 }], pts, { data, W, H, ch });
  const door = det.openings.find(o => o.pos < 0.5);
  const win = det.openings.find(o => o.pos > 0.5);
  assert.strictEqual(door?.type, "door", JSON.stringify(det.openings));
  assert.strictEqual(win?.type, "window", JSON.stringify(det.openings));
});

test("classifyUsages: 空用途按 label 判型，卧室最大=主卧其余=次卧", () => {
  const s = { rooms: [
    { id: "r1", label: "卧室A", usage: "", bbox: [0, 0, 300, 400] },
    { id: "r2", label: "卧室B", usage: "", bbox: [0, 0, 200, 200] },
    { id: "r3", label: "厨房", usage: "", bbox: [0, 0, 100, 100] },
    { id: "r4", label: "多功能室", usage: "", bbox: [0, 0, 80, 80] },
  ]};
  classifyUsages(s);
  assert.strictEqual(s.rooms.find(r => r.id === "r1").usage, "主卧");
  assert.strictEqual(s.rooms.find(r => r.id === "r2").usage, "次卧");
  assert.strictEqual(s.rooms.find(r => r.id === "r3").usage, "厨房");
  assert.strictEqual(s.rooms.find(r => r.id === "r4").usage, "书房");
});

test("resolveFurniture: 家具尺寸按类型/用途归一化", () => {
  const s = { mmPerPx: 10, rooms: [
    { id: "r1", label: "主卧", usage: "主卧", bbox: [0, 0, 300, 400] },
    { id: "r2", label: "次卧", usage: "次卧", bbox: [0, 0, 400, 300] },
    { id: "r3", label: "客厅", usage: "客厅", bbox: [0, 0, 500, 500] },
  ]};
  const p = { furniture: [
    { roomId: "r1", items: [{ type: "bed", rel: [0, 0, 1, 1] }] },
    { roomId: "r2", items: [{ type: "bed", rel: [0, 0, 1, 1] }] },
    { roomId: "r3", items: [{ type: "sofa", rel: [0.1, 0.1, 0.9, 0.5] }] },
  ]};
  const { furniture } = resolveFurniture(p, s);
  const dims = b => {
    const w = (b[2] - b[0]) * 10, h = (b[3] - b[1]) * 10;
    return [Math.max(w, h), Math.min(w, h)];
  };
  assert.deepEqual(dims(furniture[0].bbox), [2000, 1800], "主卧床 2.0x1.8m");
  assert.deepEqual(dims(furniture[1].bbox), [2000, 1500], "次卧床 2.0x1.5m");
  assert.deepEqual(dims(furniture[2].bbox), [2800, 900], "沙发 2.8x0.9m");
});

test("resolveFurniture: 无比例尺不钳尺寸", () => {
  const s = { mmPerPx: null, rooms: [{ id: "r1", label: "客厅", usage: "客厅", bbox: [0, 0, 500, 500] }] };
  const p = { furniture: [{ roomId: "r1", items: [{ type: "sofa", rel: [0.1, 0.1, 0.9, 0.5] }] }] };
  const { furniture } = resolveFurniture(p, s);
  assert.deepEqual(furniture[0].bbox, [50, 50, 450, 250], JSON.stringify(furniture[0].bbox));
});

test("buildFloorplanScene: 拆墙剔除、新墙入列、门窗保关联", () => {
  const structure = {
    imgW: 1000, imgH: 700, mmPerPx: 10,
    walls: [
      { id: "w1", x1: 50, y1: 50, x2: 950, y2: 50, bearing: true, thickness: 12 },
      { id: "w2", x1: 50, y1: 50, x2: 50, y2: 650, bearing: false },
    ],
    rooms: [{ id: "r1", label: "客厅", usage: "客厅", bbox: [50, 50, 950, 650] }],
    openings: [
      { id: "d1", type: "door", wallId: "w1", pos: 0.5, len: 40 },
      { id: "d2", type: "window", wallId: "w2", pos: 0.3 },
    ],
  };
  const plan = {
    title: "方案A", tier: "balanced", summary: "s",
    demolish: ["w2"], build: [{ x1: 300, y1: 50, x2: 300, y2: 650 }],
    newRooms: [], roomChanges: [], safetyNotes: ["注意"], checks: [{ rule: "r", pass: true }],
  };
  const furniture = [{ type: "sofa", bbox: [100, 100, 400, 260] }];
  const scene = buildFloorplanScene(structure, plan, furniture, "北欧");
  assert.strictEqual(scene.walls.filter(w => w.id === "w2").length, 0, "拆墙剔除");
  assert.strictEqual(scene.walls.filter(w => w.kind === "built").length, 1, "新墙入列");
  assert.ok(scene.walls.find(w => w.id === "w1")?.thickness === 12, "原墙厚度保留");
  assert.strictEqual(scene.openings.length, 1, "被拆墙上的窗剔除");
  assert.strictEqual(scene.openings[0].id, "d1", "保关联的保留");
  assert.deepEqual(scene.furniture[0].bbox, [100, 100, 400, 260], "家具原样");
  assert.strictEqual(scene.canvas.width, 1000);
  assert.strictEqual(scene.details.demolishedWallIds.length, 1);
  assert.ok(scene.warnings.some(w => w.includes("d2")), "悬空门窗告警");
});

test("buildFloorplanScene: 无比例尺仍产出像素比例场景", () => {
  const structure = {
    imgW: 1000, imgH: 700,
    walls: [{ id: "w1", x1: 0, y1: 0, x2: 500, y2: 0, bearing: true }],
    rooms: [], openings: [],
  };
  const scene = buildFloorplanScene(structure, null, [], "现代简约");
  assert.strictEqual(scene.canvas.mmPerPx, null);
  assert.strictEqual(scene.walls.length, 1);
  assert.ok(scene.walls[0].thickness > 0, "无厚度墙给默认厚");
});

test("buildFloorplanScene: 不修改输入结构", () => {
  const structure = {
    imgW: 1000, imgH: 700,
    walls: [{ id: "w1", x1: 0, y1: 0, x2: 500, y2: 0, bearing: true }],
    rooms: [], openings: [],
  };
  const snapshot = JSON.stringify(structure);
  buildFloorplanScene(structure, { demolish: ["w1"], build: [], newRooms: [] }, [], "");
  assert.strictEqual(JSON.stringify(structure), snapshot);
});
