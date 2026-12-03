/**
 * 统一户型领域模型（floor-model）——识别 / 改造 / 2D / 3D 的唯一真源。
 *
 * 坐标约定：所有几何均为毫米世界坐标（mm），原点 = 原图左上角。
 * 图像像素只在 CV 识别阶段使用，识别完成后立即换算为 mm 写入 model.json。
 *
 * 写入原子性：先写临时文件再 rename；每次保存递增 revision 用于乐观并发控制。
 */

import fs from "node:fs";
import path from "node:path";

export const WALL_TYPES = ["unknown", "bearing", "nonBearing"];
export const MODEL_FILE = "model.json";

export function createEmptyFloorModel() {
  return {
    schemaVersion: 1,
    revision: 0,
    status: "inspecting",
    source: {
      imageFile: "",
      imageWidth: 0,
      imageHeight: 0,
      areaM2: null,
      mmPerPx: null,
      scaleSource: null,
      calibration: null,
    },
    structure: {
      walls: [],
      openings: [],
      rooms: [],
      confirmedAt: null,
    },
    existing: { furniture: [] },
    proposals: [],
    issues: [],
  };
}

export function readFloorModel(executionDir) {
  const file = path.join(executionDir, MODEL_FILE);
  if (!fs.existsSync(file)) return null;
  return JSON.parse(fs.readFileSync(file, "utf-8"));
}

export function writeFloorModel(executionDir, model) {
  const file = path.join(executionDir, MODEL_FILE);
  const tmp = `${file}.${process.pid}.tmp`;
  const next = { ...model, revision: (model.revision || 0) + 1 };
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2));
  fs.renameSync(tmp, file);
  return next;
}

/**
 * 从像素结构的识别结果构造毫米坐标模型。
 * @param {{imgW?:number,imgH?:number,width?:number,height?:number,mmPerPx:number,walls:Array,rooms:Array,openings:Array}} structure
 * @param {{imageFile:string,areaM2:number|null}} source
 */
export function fromPixelStructure(structure, source) {
  const mmPerPx = Number(structure.mmPerPx);
  if (!Number.isFinite(mmPerPx) || mmPerPx <= 0) {
    throw Object.assign(new Error("无法建立毫米坐标模型：缺少有效比例尺 mmPerPx"), { retryable: false });
  }
  const W = structure.imgW || structure.width || 1000;
  const H = structure.imgH || structure.height || 700;
  const mm = v => v * mmPerPx;

  const model = createEmptyFloorModel();
  model.source.imageFile = source?.imageFile || "";
  model.source.imageWidth = W;
  model.source.imageHeight = H;
  model.source.areaM2 = source?.areaM2 ?? null;
  model.source.mmPerPx = mmPerPx;
  model.source.scaleSource = structure.scaleSource === "areaM2" ? "areaEstimate" : "userCalibration";

  model.structure.walls = (structure.walls || []).map(w => ({
    id: w.id,
    start: { x: mm(w.x1), y: mm(w.y1) },
    end: { x: mm(w.x2), y: mm(w.y2) },
    thicknessMm: mm(Math.max(w.thickness || 0, W * 0.006)),
    structuralType: w.bearing ? "bearing" : "unknown",
  }));

  model.structure.openings = (structure.openings || []).map(o => ({
    id: o.id,
    wallId: o.wallId,
    type: o.type === "window" ? "window" : "door",
    offsetMm: mm((Math.max(0, Math.min(1, Number(o.pos) || 0.5))) * wallLengthPx(structure, o.wallId)),
    widthMm: mm(Number(o.len) || (o.type === "door" ? 900 : 1500)),
    swing: "none",
  }));

  model.structure.rooms = (structure.rooms || []).map(r => ({
    id: r.id,
    name: r.label || "",
    usage: r.usage || "",
    polygon: bboxToPolygonMm(r.bbox, mm),
  }));

  return model;
}

function wallLengthPx(structure, wallId) {
  const w = (structure.walls || []).find(x => x.id === wallId);
  if (!w) return 0;
  return Math.hypot(w.x2 - w.x1, w.y2 - w.y1);
}

function bboxToPolygonMm(bbox, mm) {
  if (!Array.isArray(bbox) || bbox.length !== 4) return [];
  const [x1, y1, x2, y2] = bbox.map(Number);
  return [
    { x: mm(x1), y: mm(y1) },
    { x: mm(x2), y: mm(y1) },
    { x: mm(x2), y: mm(y2) },
    { x: mm(x1), y: mm(y2) },
  ];
}

/**
 * 用户标定：指定一面墙的实际长度，重算全局比例尺并等比缩放所有毫米坐标。
 * @param {object} model 当前模型
 * @param {string} wallId 标定墙 id
 * @param {number} lengthMm 实际长度（毫米）
 */
export function calibrateFloorModel(model, wallId, lengthMm) {
  if (!Number.isFinite(Number(lengthMm)) || Number(lengthMm) <= 0) {
    throw new Error("标定长度必须为正数毫米");
  }
  const wall = (model.structure.walls || []).find(w => w.id === wallId);
  if (!wall) throw new Error(`标定墙 ${wallId} 不存在`);
  const current = Math.hypot(wall.end.x - wall.start.x, wall.end.y - wall.start.y);
  if (!Number.isFinite(current) || current <= 0) throw new Error("标定墙长度非法");

  const factor = Number(lengthMm) / current;
  const scale = v => v * factor;

  model.structure.walls = model.structure.walls.map(w => ({
    ...w,
    start: { x: scale(w.start.x), y: scale(w.start.y) },
    end: { x: scale(w.end.x), y: scale(w.end.y) },
    thicknessMm: scale(w.thicknessMm),
  }));
  model.structure.openings = model.structure.openings.map(o => ({
    ...o,
    offsetMm: scale(o.offsetMm),
    widthMm: scale(o.widthMm),
  }));
  model.structure.rooms = model.structure.rooms.map(r => ({
    ...r,
    polygon: r.polygon.map(p => ({ x: scale(p.x), y: scale(p.y) })),
  }));
  model.source.mmPerPx = (model.source.mmPerPx || 1) * factor;
  model.source.scaleSource = "userCalibration";
  model.source.calibration = { wallId, lengthMm: Number(lengthMm) };
  return model;
}

/**
 * 模型结构自检：返回 issues 数组，不抛异常。
 */
export function validateFloorModel(model) {
  const issues = [];
  if (!model || model.schemaVersion !== 1) { issues.push({ code: "schema", message: "模型 schema 非法" }); return issues; }
  const walls = model.structure?.walls || [];
  const rooms = model.structure?.rooms || [];
  const openings = model.structure?.openings || [];
  if (walls.length === 0) issues.push({ code: "no_walls", message: "无墙体" });
  for (const w of walls) {
    if (!WALL_TYPES.includes(w.structuralType)) issues.push({ code: "wall_type", message: `墙 ${w.id} 结构类型非法` });
    if (!Number.isFinite(w.thicknessMm) || w.thicknessMm <= 0) issues.push({ code: "wall_thickness", message: `墙 ${w.id} 厚度非法` });
  }
  const wallIds = new Set(walls.map(w => w.id));
  for (const o of openings) {
    if (!wallIds.has(o.wallId)) issues.push({ code: "opening_orphan", message: `门窗 ${o.id} 绑定墙 ${o.wallId} 不存在` });
  }
  if (rooms.length === 0) issues.push({ code: "no_rooms", message: "无房间" });
  if (!Number.isFinite(model.source?.mmPerPx) || model.source?.mmPerPx <= 0) issues.push({ code: "no_scale", message: "未标定比例尺" });
  return issues;
}
