/**
 * 场景 DTO 派生器 — 前端 Three.js 查看器的唯一数据来源。
 * 从 structure.json / plans.json 派生浏览器友好的紧凑场景（墙/门窗/房间/家具/比例尺）。
 * 真源仍是 structure.json + plans.json，本模块只做确定性归一化，不写回业务数据。
 */

const WALL_DEFAULT_THICKNESS = 6;
const BUILD_WALL_THICKNESS = 10;
const OPENING_DEFAULT_DOOR_LEN = 36;
const OPENING_DEFAULT_WINDOW_LEN = 48;

function wallThicknessOf(w, canvasWidth) {
  if (Number.isFinite(Number(w.thickness)) && Number(w.thickness) > 0) return Number(w.thickness);
  return Math.max(WALL_DEFAULT_THICKNESS, canvasWidth * 0.006);
}

/**
 * @param {object} structure structure.json
 * @param {object|null} plan plans.json 中的单套方案；null 表示原户型现状
 * @param {Array} furniture resolveFurniture 的扁平结果 [{type,bbox}]
 * @param {string} style 装修风格
 * @returns {object} FloorplanScene
 */
export function buildFloorplanScene(structure, plan, furniture, style = "") {
  const warnings = [];
  const W = structure.imgW || structure.width || 1000;
  const H = structure.imgH || structure.height || 700;

  const demolish = new Set(plan?.demolish || []);
  const keptIds = new Set();

  const walls = (structure.walls || []).filter(w => !demolish.has(w.id)).map(w => {
    keptIds.add(w.id);
    return {
      id: w.id,
      kind: "existing",
      bearing: !!w.bearing,
      x1: Number(w.x1), y1: Number(w.y1), x2: Number(w.x2), y2: Number(w.y2),
      thickness: wallThicknessOf(w, W),
    };
  });

  for (const b of plan?.build || []) {
    if (!b || !["x1", "y1", "x2", "y2"].every(k => Number.isFinite(Number(b[k])))) {
      warnings.push(`build 墙坐标非法已跳过`);
      continue;
    }
    walls.push({
      id: `build-${walls.length}`,
      kind: "built",
      bearing: false,
      x1: Number(b.x1), y1: Number(b.y1), x2: Number(b.x2), y2: Number(b.y2),
      thickness: BUILD_WALL_THICKNESS,
    });
  }

  const openings = [];
  for (const o of structure.openings || []) {
    if (!keptIds.has(o.wallId)) {
      warnings.push(`门窗 ${o.id} 关联的墙 ${o.wallId} 已被拆除，跳过`);
      continue;
    }
    const type = o.type === "window" ? "window" : "door";
    openings.push({
      id: o.id,
      type,
      wallId: o.wallId,
      pos: Math.max(0, Math.min(1, Number(o.pos) || 0.5)),
      length: Number.isFinite(Number(o.len)) && Number(o.len) > 0
        ? Number(o.len)
        : (type === "door" ? OPENING_DEFAULT_DOOR_LEN : OPENING_DEFAULT_WINDOW_LEN),
    });
  }

  const rooms = (structure.rooms || [])
    .filter(r => Array.isArray(r.bbox) && r.bbox.length === 4 && r.bbox.every(v => Number.isFinite(Number(v))))
    .map(r => ({
      id: r.id,
      label: r.label || "",
      usage: r.usage || "",
      bbox: r.bbox.map(Number),
    }));

  const furnitureOut = (furniture || [])
    .filter(f => f && Array.isArray(f.bbox) && f.bbox.length === 4 && f.bbox.every(v => Number.isFinite(Number(v))))
    .map(f => ({ type: String(f.type || "storage"), bbox: f.bbox.map(Number) }));

  const details = {
    summary: plan?.summary || "",
    tier: plan?.tier || "",
    demolishedWallIds: [...demolish],
    safetyNotes: plan?.safetyNotes || [],
    checks: plan?.checks || [],
    roomChanges: plan?.roomChanges || [],
  };

  return {
    version: 1,
    id: plan ? plan.id : "original",
    title: plan ? plan.title || plan.id : "原户型",
    style,
    canvas: { width: W, height: H, mmPerPx: Number.isFinite(Number(structure.mmPerPx)) ? Number(structure.mmPerPx) : null },
    walls,
    openings,
    rooms,
    furniture: furnitureOut,
    details,
    warnings,
  };
}
