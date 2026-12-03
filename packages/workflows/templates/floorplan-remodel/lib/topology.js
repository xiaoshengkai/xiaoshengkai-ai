/**
 * 墙体拓扑引擎 —— 从墙段推导闭合房间多边形。
 *
 * 算法（半平面图 face 提取）：
 *   1. 近邻端点吸附
 *   2. 墙段交叉点切分
 *   3. 构建 half-edge 图，每个顶点按角度（CCW）排序出边
 *   4. 沿「前一条边」遍历 face（CCW = 内部面，CW = 外围面）
 *   5. 面积最大（绝对值）的面 = 外围，其余 = 房间
 */

export const TOLERANCE = 50; // mm，端点吸附阈值

function dist(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function cross(a, b, c) {
  return (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
}

function angleOf(dx, dy) {
  return Math.atan2(dy, dx);
}

export function snapEndpoints(walls, tolerance = TOLERANCE) {
  const pts = [];
  for (const w of walls) {
    pts.push({ x: w.start.x, y: w.start.y });
    pts.push({ x: w.end.x, y: w.end.y });
  }
  const canonical = [];
  for (const p of pts) {
    let found = false;
    for (const c of canonical) if (dist(p, c) <= tolerance) { found = true; break; }
    if (!found) canonical.push(p);
  }
  const snap = pt => {
    for (const c of canonical) if (dist(pt, c) <= tolerance) return { x: c.x, y: c.y };
    return { x: pt.x, y: pt.y };
  };
  return walls.map(w => ({ ...w, start: snap(w.start), end: snap(w.end) }));
}

function properIntersect(a1, b1, a2, b2) {
  const d1 = cross(a2, b2, a1);
  const d2 = cross(a2, b2, b1);
  const d3 = cross(a1, b1, a2);
  const d4 = cross(a1, b1, b2);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) &&
         ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

function intersectionPoint(a1, b1, a2, b2) {
  const dx1 = b1.x - a1.x, dy1 = b1.y - a1.y;
  const dx2 = b2.x - a2.x, dy2 = b2.y - a2.y;
  const denom = dx1 * dy2 - dy1 * dx2;
  if (Math.abs(denom) < 1e-9) return null;
  const t = ((a2.x - a1.x) * dy2 - (a2.y - a1.y) * dx2) / denom;
  if (t < 1e-6 || t > 1 - 1e-6) return null;
  return { x: a1.x + t * dx1, y: a1.y + t * dy1 };
}

// 点是否落在墙段上（含容差，排除端点自身）
function pointOnSegment(p, a, b, tol = 1) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 < 1e-9) return false;
  const t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2;
  if (t < 1e-6 || t > 1 - 1e-6) return false; // 不在端点
  const px = a.x + t * dx, py = a.y + t * dy;
  return Math.hypot(px - p.x, py - p.y) <= tol;
}

export function splitAtIntersections(walls) {
  const segments = walls.map(w => ({
    id: w.id, structuralType: w.structuralType, thicknessMm: w.thicknessMm,
    start: { ...w.start }, end: { ...w.end },
  }));
  const out = [];
  for (const s of segments) {
    const cuts = [];
    // proper intersections
    for (const o of segments) {
      if (s.id === o.id) continue;
      if (properIntersect(s.start, s.end, o.start, o.end)) {
        const pt = intersectionPoint(s.start, s.end, o.start, o.end);
        if (pt) cuts.push(pt);
      }
    }
    // T-junctions：其它墙的端点落在这段墙上
    for (const o of segments) {
      if (s.id === o.id) continue;
      if (pointOnSegment(o.start, s.start, s.end)) cuts.push({ ...o.start });
      if (pointOnSegment(o.end, s.start, s.end)) cuts.push({ ...o.end });
    }
    if (cuts.length === 0) { out.push(s); continue; }
    cuts.sort((a, b) => dist(s.start, a) - dist(s.start, b));
    // dedupe near-identical cuts
    const dedup = [];
    for (const c of cuts) if (!dedup.some(d => dist(d, c) <= 1)) dedup.push(c);
    let prev = s.start;
    for (const c of dedup) {
      if (dist(prev, c) > 1) out.push({ ...s, start: prev, end: c });
      prev = c;
    }
    if (dist(prev, s.end) > 1) out.push({ ...s, start: prev, end: s.end });
  }
  return out;
}

function signedArea(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const j = (i + 1) % pts.length;
    a += pts[i].x * pts[j].y - pts[j].x * pts[i].y;
  }
  return a / 2;
}

function pkey(p) { return `${p.x.toFixed(1)},${p.y.toFixed(1)}`; }

export function deriveRoomPolygons(walls) {
  if (!walls || walls.length === 0) return { faces: [], exterior: null, openEdges: [] };

  const snapped = snapEndpoints(walls);
  const segments = splitAtIntersections(snapped);

  // build half-edges
  const halfEdges = []; // {fromKey,toKey,from,to,angle,wallId,structuralType}
  for (const s of segments) {
    if (pkey(s.start) === pkey(s.end)) continue;
    const f = pkey(s.start), t = pkey(s.end);
    const dx = s.end.x - s.start.x, dy = s.end.y - s.start.y;
    halfEdges.push({ f, t, from: s.start, to: s.end, angle: angleOf(dx, dy), wallId: s.id, structuralType: s.structuralType });
    halfEdges.push({ f: t, t: f, from: s.end, to: s.start, angle: angleOf(-dx, -dy), wallId: s.id, structuralType: s.structuralType });
  }

  // group outgoing by from, sorted by angle (CCW)
  const byFrom = new Map();
  for (let i = 0; i < halfEdges.length; i++) {
    const e = halfEdges[i];
    if (!byFrom.has(e.f)) byFrom.set(e.f, []);
    byFrom.get(e.f).push(i);
  }
  for (const [, idxs] of byFrom) idxs.sort((a, b) => halfEdges[a].angle - halfEdges[b].angle);

  // For each half-edge e=(u→v), the "next" half-edge in CCW face traversal is:
  // at vertex v, the outgoing edge that immediately precedes the twin (v→u) in CCW order.
  // Find twin index = the half-edge at v whose target is u.
  const nextOf = new Array(halfEdges.length).fill(-1);
  for (let i = 0; i < halfEdges.length; i++) {
    const e = halfEdges[i];
    const out = byFrom.get(e.t) || [];
    // find twin (e.t → e.f)
    let twinPos = -1;
    for (let k = 0; k < out.length; k++) {
      if (halfEdges[out[k]].t === e.f) { twinPos = k; break; }
    }
    if (twinPos < 0) { nextOf[i] = -1; continue; }
    // the predecessor of twin in CCW order (wrapping) = most clockwise turn = interior on left
    const prevPos = (twinPos - 1 + out.length) % out.length;
    nextOf[i] = out[prevPos];
  }

  // traverse faces
  const visited = new Array(halfEdges.length).fill(false);
  const allFaces = [];
  for (let i = 0; i < halfEdges.length; i++) {
    if (visited[i]) continue;
    const start = i;
    const pts = [];
    let cur = i;
    let guard = 0;
    let ok = true;
    while (guard++ < halfEdges.length + 1) {
      visited[cur] = true;
      pts.push({ x: halfEdges[cur].from.x, y: halfEdges[cur].from.y });
      const nx = nextOf[cur];
      if (nx < 0) { ok = false; break; }
      cur = nx;
      if (cur === start) break;
    }
    if (ok && pts.length >= 3) {
      const area = signedArea(pts);
      allFaces.push({ points: pts, area });
    }
  }

  allFaces.sort((a, b) => Math.abs(b.area) - Math.abs(a.area));
  const exterior = allFaces.length > 0 ? allFaces[0] : null;
  const faces = allFaces.slice(1);

  // open edges = segments with an endpoint of degree 1
  const degree = new Map();
  for (const s of segments) {
    const ak = pkey(s.start), bk = pkey(s.end);
    degree.set(ak, (degree.get(ak) || 0) + 1);
    degree.set(bk, (degree.get(bk) || 0) + 1);
  }
  const openEdges = segments.filter(s => (degree.get(pkey(s.start)) || 0) === 1 || (degree.get(pkey(s.end)) || 0) === 1);

  return { faces, exterior, openEdges };
}

export function pointInPolygon(p, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x, yi = poly[i].y, xj = poly[j].x, yj = poly[j].y;
    const intersect = ((yi > p.y) !== (yj > p.y)) &&
      (p.x < ((xj - xi) * (p.y - yi)) / (yj - yi) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * 将 vision 识别的房间语义映射到拓扑推导的闭合面。
 * 匹配规则：房间中心点落在哪个 face 内，就绑定哪个 face 的多边形。
 * 返回 { rooms, unmatchedFaces, unmatchedRooms }。
 */
export function matchRoomsToFaces(rooms, faces) {
  const used = faces.map(() => false);
  const matched = [];
  const unmatchedRooms = [];

  for (const r of rooms) {
    let cx, cy;
    if (Array.isArray(r.polygon) && r.polygon.length > 0) {
      cx = r.polygon.reduce((s, p) => s + p.x, 0) / r.polygon.length;
      cy = r.polygon.reduce((s, p) => s + p.y, 0) / r.polygon.length;
    } else {
      cx = 0; cy = 0;
    }
    let faceIdx = -1;
    for (let i = 0; i < faces.length; i++) {
      if (used[i]) continue;
      if (pointInPolygon({ x: cx, y: cy }, faces[i].points)) { faceIdx = i; break; }
    }
    if (faceIdx >= 0) {
      used[faceIdx] = true;
      matched.push({ ...r, polygon: faces[faceIdx].points.map(p => ({ ...p })) });
    } else {
      unmatchedRooms.push(r);
    }
  }
  const unmatchedFaces = faces.filter((_, i) => !used[i]);
  return { rooms: matched, unmatchedFaces, unmatchedRooms };
}

export function validateTopology(model) {
  const { faces, exterior, openEdges } = deriveRoomPolygons(model.structure.walls);
  const issues = [];
  if (!exterior) issues.push({ code: "no_exterior", message: "无完整外围" });
  if (openEdges.length > 0) issues.push({ code: "open_edges", message: `${openEdges.length} 段墙未闭合`, wallIds: openEdges.map(s => s.id) });
  if (faces.length === 0) issues.push({ code: "no_interior", message: "无内部闭合房间" });
  return { faces, exterior, openEdges, issues };
}