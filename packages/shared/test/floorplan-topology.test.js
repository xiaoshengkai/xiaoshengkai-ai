import { test } from "node:test";
import assert from "node:assert";
import { deriveRoomPolygons, validateTopology, snapEndpoints, splitAtIntersections } from "../../workflows/templates/floorplan-remodel/lib/topology.js";

function wall(id, x1, y1, x2, y2, structuralType = "nonBearing", thicknessMm = 100) {
  return { id, start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, structuralType, thicknessMm };
}

test("单矩形：1 个内部面 + 1 个外围面", () => {
  const walls = [
    wall("w1", 0, 0, 4000, 0),
    wall("w2", 4000, 0, 4000, 3000),
    wall("w3", 4000, 3000, 0, 3000),
    wall("w4", 0, 3000, 0, 0),
  ];
  const { faces, exterior, openEdges } = deriveRoomPolygons(walls);
  assert.ok(exterior, "应有外围");
  assert.strictEqual(faces.length, 1, `内部面应为 1，实际 ${faces.length}`);
  assert.strictEqual(openEdges.length, 0);
  assert.ok(Math.abs(faces[0].area) > 1e6, "内部面面积 ≈ 12㎡");
});

test("两房共享隔墙：2 个内部面", () => {
  const walls = [
    wall("w1", 0, 0, 6000, 0),
    wall("w2", 6000, 0, 6000, 3000),
    wall("w3", 6000, 3000, 0, 3000),
    wall("w4", 0, 3000, 0, 0),
    wall("w5", 3000, 0, 3000, 3000), // 共享隔墙
  ];
  const { faces } = deriveRoomPolygons(walls);
  assert.strictEqual(faces.length, 2, `两房应有 2 个内部面，实际 ${faces.length}`);
});

test("门洞不破坏房间闭合", () => {
  // 内墙分成上下两段，中间是门洞（1000mm 缺口），但外墙闭合
  const walls = [
    wall("w1", 0, 0, 6000, 0),
    wall("w2", 6000, 0, 6000, 3000),
    wall("w3", 6000, 3000, 0, 3000),
    wall("w4", 0, 3000, 0, 0),
    wall("w5a", 3000, 0, 3000, 1000), // 门洞上段
    wall("w5b", 3000, 2000, 3000, 3000), // 门洞下段
  ];
  const { faces, openEdges } = deriveRoomPolygons(walls);
  // 门洞导致内墙有端点度=1 → openEdges 会有 2 段
  assert.strictEqual(faces.length, 1, "门洞内墙不算隔断，仍是一个连通大房");
  assert.strictEqual(openEdges.length, 2, "两段内墙各自有一端未闭合");
});

test("悬空墙产生 openEdges", () => {
  const walls = [
    wall("w1", 0, 0, 4000, 0),
    wall("w2", 4000, 0, 4000, 3000),
    wall("w3", 4000, 3000, 0, 3000),
    wall("w4", 0, 3000, 0, 0),
    wall("w5", 2000, 0, 2000, 1500), // 悬空：一端未接墙
  ];
  const { openEdges } = deriveRoomPolygons(walls);
  assert.strictEqual(openEdges.length, 1, "悬空墙应记为 open edge");
  assert.ok(openEdges.some(e => e.id === "w5"));
});

test("端点差几毫米可吸附", () => {
  const walls = [
    wall("w1", 0, 0, 4000, 0),
    wall("w2", 4000, 20, 4000, 3000), // 端点 y 差 20mm
    wall("w3", 4000, 3000, 0, 3000),
    wall("w4", 0, 3000, 0, 0),
  ];
  const snapped = snapEndpoints(walls);
  const w2 = snapped.find(w => w.id === "w2");
  assert.strictEqual(w2.start.y, 0, "w2 起点应吸附到 y=0");
  const { faces } = deriveRoomPolygons(walls);
  assert.strictEqual(faces.length, 1);
});

test("交叉墙切分", () => {
  const walls = [
    wall("w1", 0, 1500, 4000, 1500),
    wall("w2", 2000, 0, 2000, 3000),
  ];
  const segs = splitAtIntersections(walls);
  assert.strictEqual(segs.length, 4, "两条交叉墙应切成 4 段");
});

test("validateTopology：悬空墙报 open_edges", () => {
  const model = {
    structure: {
      walls: [
        wall("w1", 0, 0, 4000, 0),
        wall("w2", 4000, 0, 4000, 3000),
        wall("w3", 4000, 3000, 0, 3000),
        wall("w4", 0, 3000, 0, 0),
        wall("w5", 2000, 0, 2000, 1500),
      ],
    },
  };
  const r = validateTopology(model);
  assert.ok(r.issues.some(i => i.code === "open_edges"));
  assert.strictEqual(r.faces.length, 1);
});
