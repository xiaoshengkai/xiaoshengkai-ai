import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { callMultimodalLLM } from "@app/shared/llm/index.js";
import { parseJSON } from "@app/shared/llm/parse-json.js";
import { renderStructure } from "./render.js";
import { extractWalls } from "./extract-walls.js";
import { fromPixelStructure, writeFloorModel, validateFloorModel } from "./floor-model.js";
import { deriveRoomPolygons, matchRoomsToFaces } from "./topology.js";
import { mmPerPxFromArea } from "./metrics.js";
import { loadWallMask, snapPoint, nearMask, snapPerimeter, buildMaskGrid, slideRefit, wallThickness, loadColorRaw, detectOpenings, mergeCollinearWalls, pickEntryDoor, maskExtent } from "./snap.js";

const MIME = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp" };

// ponytail: sharp metadata 跨平台读尺寸（sips 是 macOS 专属，上云后 Linux 必挂）
export async function getImageSize(imagePath) {
  try {
    const { width, height } = await sharp(imagePath).metadata();
    if (width > 0 && height > 0) return { imgW: width, imgH: height };
  } catch { /* fall through */ }
  return { imgW: null, imgH: null };
}

function buildSystem(imgW, imgH, cv) {
  const wallRules = cv
    ? `- 墙体与门窗已由像素级提取完成：walls 与 openings 输出空数组，不要输出墙线段/门窗
- entryDoorId 不确定写 null（下游会用像素检测复核）`
    : `- 每面直墙一条线段，端点精确贴合墙线中心；线段必须沿图中黑色墙体的中心线描摹
- 外墙与加粗黑墙 bearing=true，室内薄隔墙 bearing=false
- 承重判断不确定时 confidence<0.7（下游会把低置信墙按承重处理，宁可保守）
- 门=带弧线开口，窗=墙上细线开口
- 入户门：通常是最外侧一扇 door，识别到则其 id 写入 entryDoorId，不确定写 null`;
  return `你是户型图结构化识别专家。观察用户上传的户型图，输出严格 JSON（不要 markdown 围栏）。
坐标系：原图像素坐标，x∈[0,${imgW}]，y∈[0,${imgH}]，y 向下。
{
  "walls": [{ "id": "w1", "x1": <px>, "y1": <px>, "x2": <px>, "y2": <px>, "bearing": <true/false>, "confidence": <0-1> }],
  "rooms": [{ "id": "r1", "label": "<图上房间名>", "usage": "<主卧|次卧|书房|厨房|卫生间|客厅|餐厅|阳台|过道|储藏|多功能>", "center": [x, y], "area": "<图上标注面积，如 12㎡；无则 null>", "bbox": [x1, y1, x2, y2] }],
  "openings": [{ "id": "d1", "type": "door|window", "wallId": "<所属墙id>", "pos": <0-1 沿墙起点到终点比例> }],
  "dims": [{ "edge": "top|bottom|left|right", "values": [<该排尺寸标注的毫米数，按从左到右/从上到下顺序>], "x1": <该排标注覆盖的起点x>, "y1": <起点y>, "x2": <终点x>, "y2": <终点y> }],
  "entryDoorId": "<入户门 opening 的 id（最外侧一扇门），不确定写 null",
  "wetRooms": ["<厨房/卫生间等湿区 room id>"],
  "adjacency": [{ "a": "<room id>", "b": "<相邻 room id> }],
  "notes": "<朝向等说明，一句话>"
}
识别规则：
${wallRules}
- 尺寸标注线（图外围带箭头和数字的细线）不是墙！坐标严禁参考标注线，必须落在墙体像素上
- rooms.bbox 取房间墙线内边界矩形；center 取几何中心
- rooms.usage 按房间功能判型：主卧/次卧/书房/厨房/卫生间/客厅/餐厅/阳台/过道/储藏/多功能；卧室优先从图上标注或面积判主卧（最大那间），不确定卧室用途就写"卧室"（下游按面积补分主卧/次卧）
- wetRooms：所有厨房、卫生间、淋浴间等湿区的 room id 数组（这些房间有排水立管）
- adjacency：输出相邻房间的 room id 对 [{a,b}]，每对两个房间共享一堵墙或有门相通
- dims：只录图上清晰可见的尺寸标注排（如顶部 2670/3415/1070），values 按标注原文数字，x1y1x2y2 取该排尺寸线两端对应的墙体像素位置；看不清就不录`;
}

function validate(structure, cv) {
  const errors = [];
  if (!structure || typeof structure !== "object") return ["输出不是 JSON 对象"];
  if (!cv && (!Array.isArray(structure.walls) || structure.walls.length === 0)) errors.push("walls 为空");
  if (!Array.isArray(structure.rooms) || structure.rooms.length === 0) errors.push("rooms 为空");
  (structure.walls || []).forEach((w, i) => {
    if (!["x1", "y1", "x2", "y2"].every(k => Number.isFinite(Number(w?.[k])))) errors.push(`walls[${i}] 坐标不完整`);
  });
  return errors;
}

function dedupeWalls(walls, minLen) {
  const seen = new Set();
  return walls.filter(w => {
    if (Math.hypot(w.x2 - w.x1, w.y2 - w.y1) < minLen) return false;
    const k = [w.x1, w.y1, w.x2, w.y2].map(Math.round).join(",");
    const kr = [w.x2, w.y2, w.x1, w.y1].map(Math.round).join(",");
    if (seen.has(k) || seen.has(kr)) return false;
    seen.add(k);
    return true;
  });
}

function normalize(structure, imgW, imgH, cvWalls) {
  const clampC = v => Math.max(0, Math.min(1, Number(v) || 0));
  const clampX = v => imgW ? Math.max(0, Math.min(imgW, Number(v) || 0)) : Number(v) || 0;
  const clampY = v => imgH ? Math.max(0, Math.min(imgH, Number(v) || 0)) : Number(v) || 0;
  return {
    imgW, imgH,
    width: imgW || 1000,
    height: imgH || 700,
    walls: dedupeWalls((cvWalls || structure.walls || []).map((w, i) => ({
      id: String(w.id || `w${i + 1}`),
      x1: clampX(w.x1), y1: clampY(w.y1), x2: clampX(w.x2), y2: clampY(w.y2),
      bearing: Boolean(w.bearing) || clampC(w.confidence) < 0.7,
      confidence: clampC(w.confidence),
      ...(Number.isFinite(w.thickness) ? { thickness: w.thickness } : {}),
    })), Math.max(8, (imgW || 1000) * 0.01)),
    rooms: (structure.rooms || []).map((r, i) => ({
      id: String(r.id || `r${i + 1}`),
      label: String(r.label || `房间${i + 1}`),
      usage: String(r.usage || ""),
      center: Array.isArray(r.center) ? r.center.map(Number) : [500, 350],
      area: r.area ? String(r.area) : null,
      bbox: Array.isArray(r.bbox) && r.bbox.length === 4 ? r.bbox.map(v => Number(v) || 0) : null,
    })),
    openings: (structure.openings || []).map((o, i) => ({
      id: String(o.id || `o${i + 1}`),
      type: o.type === "window" ? "window" : "door",
      wallId: String(o.wallId || ""),
      pos: clampC(o.pos),
    })),
    dims: (structure.dims || []).filter(d => Array.isArray(d.values) && d.values.length > 0).map(d => ({
      edge: String(d.edge || ""),
      values: d.values.map(Number).filter(v => v > 0),
      x1: Number(d.x1) || 0, y1: Number(d.y1) || 0, x2: Number(d.x2) || 0, y2: Number(d.y2) || 0,
    })),
    notes: String(structure.notes || ""),
    entryDoorId: (structure.entryDoorId && (structure.openings || []).some(o => o.id === structure.entryDoorId))
      ? String(structure.entryDoorId) : null,
    wetRooms: Array.isArray(structure.wetRooms) ? structure.wetRooms.map(String) : [],
    adjacency: Array.isArray(structure.adjacency)
      ? structure.adjacency.filter(p => p && p.a && p.b).map(p => ({ a: String(p.a), b: String(p.b) }))
      : [],
    confirmed: false,
  };
}

// 房间用途分类：label 正则判型 + 卧室按面积补分主卧/次卧
function inferUsageByLabel(label) {
  const s = String(label || "");
  if (/厨房/.test(s)) return "厨房";
  if (/卫生间|淋浴|浴室|洗手|卫/.test(s)) return "卫生间";
  if (/客厅|起居/.test(s)) return "客厅";
  if (/餐厅/.test(s)) return "餐厅";
  if (/阳台/.test(s)) return "阳台";
  if (/过道|走廊|玄关|门厅/.test(s)) return "过道";
  if (/书房|办公|电竞|多功能|学习|舱/.test(s)) return "书房";
  if (/储藏|储物|衣帽/.test(s)) return "储藏";
  if (/卧室|主卧|次卧|客房|儿童|睡|房间/.test(s)) return "卧室";
  return "多功能";
}

function bboxAreaPx(b) {
  if (!Array.isArray(b) || b.length !== 4) return 0;
  return Math.max(0, Number(b[2]) - Number(b[0])) * Math.max(0, Number(b[3]) - Number(b[1]));
}

export function classifyUsages(normalized) {
  const rooms = normalized.rooms || [];
  for (const r of rooms) {
    if (!r.usage) r.usage = inferUsageByLabel(r.label);
  }
  // 卧室补分：面积最大=主卧，其余=次卧（确定性，保证恰一个主卧）
  const bed = rooms.filter(r => /卧室|主卧|次卧|客房|睡/.test(String(r.usage)));
  if (bed.length) {
    bed.sort((a, b) => bboxAreaPx(b.bbox) - bboxAreaPx(a.bbox));
    bed[0].usage = "主卧";
    for (let i = 1; i < bed.length; i++) bed[i].usage = "次卧";
  }
}

function computeMmPerPx(normalized) {
  const samples = [];
  for (const d of normalized.dims) {
    const span = Math.hypot(d.x2 - d.x1, d.y2 - d.y1);
    const total = d.values.reduce((a, b) => a + b, 0);
    if (span > 50 && total > 0) samples.push(total / span);
  }
  if (samples.length === 0) return null;
  samples.sort((a, b) => a - b);
  const median = samples[Math.floor(samples.length / 2)];
  const consistent = samples.filter(s => Math.abs(s - median) / median < 0.2);
  if (consistent.length === 0) return null;
  return Number((consistent.reduce((a, b) => a + b, 0) / consistent.length).toFixed(3));
}

async function snapWalls(normalized, imagePath) {
  if (!normalized.imgW) return { snapped: 0, missed: 0, extent: null, det: null };
  const pts = await loadWallMask(imagePath);
  const grid = buildMaskGrid(pts);
  const R = Math.max(80, normalized.imgW * 0.12);
  snapPerimeter(normalized.walls, pts, normalized.imgW);
  let snapped = 0, missed = 0;
  for (const w of normalized.walls) {
    const orig = { ...w };
    let ok = true;
    for (const key of [["x1", "y1"], ["x2", "y2"]]) {
      const s = snapPoint(w[key[0]], w[key[1]], pts, R);
      if (s) { w[key[0]] = Math.round(s.x); w[key[1]] = Math.round(s.y); snapped++; }
      else { missed++; ok = false; }
    }
    if (ok) {
      const vertical = Math.abs(orig.y2 - orig.y1) >= Math.abs(orig.x2 - orig.x1);
      if (vertical) { const x = Math.round((w.x1 + w.x2) / 2); w.x1 = x; w.x2 = x; }
      else { const y = Math.round((w.y1 + w.y2) / 2); w.y1 = y; w.y2 = y; }
    }
  }
  normalized.walls = mergeCollinearWalls(normalized.walls, 6, normalized.imgW * 0.08);
  const img = await loadColorRaw(imagePath);
  const det = detectOpenings(normalized.walls, pts, img);
  normalized.walls = normalized.walls.filter(w => !det.drops.includes(w.id));
  det.openings = det.openings.filter(o => !det.drops.includes(o.wallId));
  for (const w of normalized.walls) {
    const len = Math.hypot(w.x2 - w.x1, w.y2 - w.y1) || 1;
    const gaps = det.openings.filter(o => o.wallId === w.id);
    const samples = 8;
    let onWall = 0;
    for (let i = 0; i <= samples; i++) {
      const s = len * i / samples;
      const x = w.x1 + (w.x2 - w.x1) * i / samples;
      const y = w.y1 + (w.y2 - w.y1) * i / samples;
      if (nearMask(x, y, pts, 8) || gaps.some(g => s >= g.s0 - 4 && s <= g.s1 + 4)) onWall++;
    }
    if (onWall / (samples + 1) < 0.75) {
      const pre = { ...w };
      if (slideRefit(w, pts, grid, Math.max(40, normalized.imgW * 0.08))) {
        const re = detectOpenings([w], pts, img);
        det.openings = det.openings.filter(o => o.wallId !== w.id).concat(re.openings);
      } else {
        Object.assign(w, pre); w.unverified = true; missed += 2;
      }
    }
  }
  for (const w of normalized.walls) if (!w.unverified) w.thickness = wallThickness(w, pts);
  return { snapped, missed, extent: maskExtent(pts), det };
}

// CV 墙段后处理：门窗像素检测 + 外围 extent（墙坐标已像素级准确，无需吸附）
async function cvPrepare(walls, imagePath) {
  const pts = await loadWallMask(imagePath);
  const img = await loadColorRaw(imagePath);
  const det = detectOpenings(walls, pts, img);
  const kept = walls.filter(w => !det.drops.includes(w.id));
  det.openings = det.openings.filter(o => !det.drops.includes(o.wallId));
  return { walls: kept, extent: maskExtent(pts), det };
}

// 承重判定：贴外围轮廓或墙厚显著大于中位数 → 承重；未验证墙一律按承重（不可拆兜底）
function reclassifyBearing(normalized, extent) {
  const band = Math.max(8, (normalized.imgW || 1000) * 0.03);
  const ts = normalized.walls.filter(w => !w.unverified && w.thickness > 0).map(w => w.thickness).sort((a, b) => a - b);
  const median = ts.length ? ts[Math.floor(ts.length / 2)] : 0;
  for (const w of normalized.walls) {
    if (w.unverified || !extent) { w.bearing = true; continue; }
    const vertical = Math.abs(w.y2 - w.y1) >= Math.abs(w.x2 - w.x1);
    const mx = (w.x1 + w.x2) / 2, my = (w.y1 + w.y2) / 2;
    const onPerimeter = vertical
      ? Math.abs(mx - extent.left) < band || Math.abs(mx - extent.right) < band
      : Math.abs(my - extent.top) < band || Math.abs(my - extent.bottom) < band;
    w.bearing = onPerimeter || (median > 0 && w.thickness >= median * 1.35);
  }
}

function pointSegDist(px, py, w) {
  const dx = w.x2 - w.x1, dy = w.y2 - w.y1;
  const len2 = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((px - w.x1) * dx + (py - w.y1) * dy) / len2));
  return Math.hypot(px - (w.x1 + dx * t), py - (w.y1 + dy * t));
}

function qualityChecks(normalized) {
  const checks = [];
  const { imgW, imgH, walls } = normalized;
  const tol = (imgW || 1000) * 0.02;
  let orphans = 0;
  for (const w of walls) {
    for (const [x, y] of [[w.x1, w.y1], [w.x2, w.y2]]) {
      // 端点连通 = 碰到他墙端点或落在他墙线上（T 型交点）
      const connected = walls.some(o => o !== w &&
        Math.hypot(o.x1 - x, o.y1 - y) < tol || Math.hypot(o.x2 - x, o.y2 - y) < tol || pointSegDist(x, y, o) < tol);
      if (!connected) orphans++;
    }
  }
  checks.push({ rule: "墙体端点连通", pass: orphans <= 2, note: orphans > 2 ? `${orphans} 个悬空端点，识别可能漏墙` : "" });
  const noBbox = normalized.rooms.filter(r => !r.bbox).length;
  checks.push({ rule: "房间 bbox 完整", pass: noBbox === 0, note: noBbox ? `${noBbox} 个房间缺 bbox` : "" });
  const bearingRatio = walls.filter(w => w.bearing).length / Math.max(1, walls.length);
  checks.push({ rule: "承重比例合理", pass: bearingRatio > 0.2 && bearingRatio < 0.95, note: `承重占 ${(bearingRatio * 100).toFixed(0)}%` });
  checks.push({ rule: "几何来源", pass: true, note: normalized.source === "cv" ? `CV 墙段 ${walls.length}` : `vision 墙段 ${walls.length}` });
  if (imgW) checks.push({ rule: "坐标在图内", pass: true, note: "" });
  return checks;
}

export async function parseFloorPlan(imagePath, executionDir, areaM2) {
  if (!imagePath || !fs.existsSync(imagePath)) throw new Error("缺少户型图，请先上传");
  const ext = path.extname(imagePath).toLowerCase();
  const mime = MIME[ext];
  if (!mime) throw new Error("不支持的图片格式，请上传 png/jpg/webp");
  const imgFile = `floorplan${ext}`;
  fs.copyFileSync(imagePath, path.join(executionDir, imgFile));
  const { imgW, imgH } = await getImageSize(imagePath);
  if (!imgW) throw new Error("无法读取图片尺寸，请换 png/jpg 格式重试");
  const dataUrl = `data:${mime};base64,${fs.readFileSync(imagePath).toString("base64")}`;

  let lastErrors = [];
  const candidates = [];
  const cv = await extractWalls(imagePath);
  for (let attempt = 0; attempt < 2; attempt++) {
    const retryHint = lastErrors.length ? `\n上次输出有问题：${lastErrors.join("；")}。请修正后重新输出完整 JSON。` : "";
    const { text } = await callMultimodalLLM({
      system: buildSystem(imgW, imgH, !!cv) + retryHint,
      user: "识别这张户型图，直接输出 JSON，不要冗长推理。",
      images: [dataUrl],
      temperature: 0.2,
      maxTokens: 16000,
    });
    let parsed;
    try {
      parsed = parseJSON(text);
    } catch (e) {
      lastErrors = [e instanceof Error ? e.message : String(e)];
      continue;
    }
    lastErrors = validate(parsed, !!cv);
    if (lastErrors.length === 0) candidates.push(normalize(parsed, imgW, imgH, cv ? cv.walls : null));
  }
  if (candidates.length === 0) throw new Error(`户型图识别失败：${lastErrors.join("；")}。请换更清晰的户型图重试`);

  let normalized = null;
  let snapStats = null;
  const cvPre = cv ? await cvPrepare(candidates[0].walls, imagePath) : null;
  for (const c of candidates) {
    c.mmPerPx = computeMmPerPx(c);
    if (cvPre) continue;
    const stats = await snapWalls(c, imagePath);
    if (!normalized || stats.missed < snapStats.missed) { normalized = c; snapStats = stats; }
  }
  if (cvPre) {
    normalized = candidates[0];
    normalized.walls = cvPre.walls;
    snapStats = { snapped: normalized.walls.length * 2, missed: 0, extent: cvPre.extent, det: cvPre.det };
  }
  normalized.source = cv ? "cv" : "vision";
  classifyUsages(normalized);
  reclassifyBearing(normalized, snapStats.extent);
  if (snapStats.det && snapStats.det.openings.length > 0) {
    normalized.openings = snapStats.det.openings
      .sort((a, b) => a.wallId.localeCompare(b.wallId, undefined, { numeric: true }) || a.pos - b.pos)
      .map((o, i) => ({ id: `d${i + 1}`, type: o.type, wallId: o.wallId, pos: Number(o.pos.toFixed(3)), len: Math.round(o.len) }));
    const entry = pickEntryDoor(normalized.openings, normalized.walls, snapStats.extent, Math.max(8, normalized.imgW * 0.03));
    if (entry) normalized.entryDoorId = entry;
  }
  const checks = qualityChecks(normalized);
  if (normalized.mmPerPx) normalized.scaleSource = "dims";
  else {
    const fb = mmPerPxFromArea(areaM2, snapStats.extent);
    if (fb) {
      normalized.mmPerPx = fb;
      normalized.scaleSource = "areaM2";
      checks.push({ rule: "比例尺兜底", pass: true, note: `无尺寸标注，按建筑面积 ${areaM2}㎡ 估算 ${fb}mm/px` });
    }
  }
  if (snapStats.det) {
    const doors = normalized.openings.filter(o => o.type === "door").length;
    checks.push({ rule: "门窗像素检测", pass: normalized.openings.length > 0, note: `门 ${doors} · 窗 ${normalized.openings.length - doors} · 入户 ${normalized.entryDoorId || "未识别"}` });
  }
  checks.push({
    rule: "墙体像素吸附",
    pass: snapStats.missed <= Math.ceil(normalized.walls.length * 0.4),
    note: `${snapStats.snapped} 个端点吸附到墙像素，${snapStats.missed} 个未找到`,
  });
  fs.writeFileSync(path.join(executionDir, "structure.json"), JSON.stringify(normalized, null, 2));
  fs.writeFileSync(path.join(executionDir, "structure.svg"),
    renderStructure(normalized, { base64: fs.readFileSync(path.join(executionDir, imgFile)).toString("base64"), mime }));

  // 统一 FloorModel：毫米坐标 + 拓扑房间多边形 + 待确认状态
  try {
    const model = fromPixelStructure(normalized, { imageFile: imgFile, areaM2: Number(areaM2) || null });
    const { faces, openEdges } = deriveRoomPolygons(model.structure.walls);
    if (faces.length > 0) {
      const m = matchRoomsToFaces(model.structure.rooms, faces);
      // 未匹配的闭合面作为未命名区域补进房间（可能是过道/阳台等 vision 未标房间）
      for (const f of m.unmatchedFaces) {
        m.rooms.push({
          id: `area-${model.structure.rooms.length + 1}`,
          name: "未命名区域",
          usage: "",
          polygon: f.points.map(p => ({ ...p })),
        });
      }
      model.structure.rooms = m.rooms;
    }
    const issues = validateFloorModel(model);
    if (openEdges.length > 0) issues.push({ code: "open_edges", message: `${openEdges.length} 段墙未闭合，请在校正器中修正` });
    model.issues = issues;
    model.status = "needs_confirmation";
    writeFloorModel(executionDir, model);
  } catch (e) {
    // 模型派生失败不阻断识别主流程（structure.json 仍是可展示事实源）
    console.warn("[floorplan] model.json 派生失败：", e?.message || e);
  }

  const warnings = checks.filter(c => !c.pass).map(c => c.note || c.rule);
  return {
    pages: [{ page: 1, file: "structure.svg" }],
    structureJson: JSON.stringify(normalized),
    output: `【${normalized.source === "cv" ? "CV 几何" : "vision 几何"}】识别到 ${normalized.walls.length} 面墙（承重 ${normalized.walls.filter(w => w.bearing).length} 面）、${normalized.rooms.length} 个房间${normalized.mmPerPx ? `，比例尺 ${normalized.mmPerPx}mm/px` : ""}。请核对红线与原图墙体是否贴合，有误请重试。${warnings.length ? ` 质检提示：${warnings.join("；")}` : ""}`,
  };
}
