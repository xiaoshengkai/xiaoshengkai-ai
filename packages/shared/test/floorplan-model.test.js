import { test } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  createEmptyFloorModel, readFloorModel, writeFloorModel,
  fromPixelStructure, calibrateFloorModel, validateFloorModel, MODEL_FILE,
} from "../../workflows/templates/floorplan-remodel/lib/floor-model.js";

test("writeFloorModel 原子写 + revision 递增", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fp-model-"));
  const m = createEmptyFloorModel();
  const w1 = writeFloorModel(dir, m);
  assert.strictEqual(w1.revision, 1);
  const r1 = readFloorModel(dir);
  assert.strictEqual(r1.revision, 1);
  const w2 = writeFloorModel(dir, r1);
  assert.strictEqual(w2.revision, 2);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("fromPixelStructure: 像素坐标换算为毫米，unknown 默认墙类型", () => {
  const structure = {
    imgW: 1000, imgH: 700, mmPerPx: 10,
    walls: [
      { id: "w1", x1: 100, y1: 0, x2: 100, y2: 500, bearing: true, thickness: 8 },
      { id: "w2", x1: 0, y1: 0, x2: 500, y2: 0, bearing: false },
    ],
    rooms: [{ id: "r1", label: "客厅", usage: "客厅", bbox: [0, 0, 500, 500] }],
    openings: [{ id: "d1", type: "door", wallId: "w2", pos: 0.5, len: 90 }],
  };
  const model = fromPixelStructure(structure, { imageFile: "floorplan.jpg", areaM2: 89 });
  assert.strictEqual(model.source.mmPerPx, 10);
  assert.strictEqual(model.source.imageWidth, 1000);
  assert.strictEqual(model.structure.walls.length, 2);
  const bearing = model.structure.walls.find(w => w.id === "w1");
  const unknown = model.structure.walls.find(w => w.id === "w2");
  assert.strictEqual(bearing.structuralType, "bearing");
  assert.strictEqual(unknown.structuralType, "unknown");
  assert.strictEqual(bearing.start.x, 1000); // 100px * 10mm/px
  assert.strictEqual(bearing.end.y, 5000);
  assert.strictEqual(bearing.thicknessMm, 80);
  assert.strictEqual(model.structure.rooms[0].polygon.length, 4);
  assert.strictEqual(model.structure.rooms[0].polygon[2].x, 5000);
  assert.strictEqual(model.structure.openings[0].widthMm, 900); // 90px * 10
});

test("fromPixelStructure: 无比例尺抛错", () => {
  assert.throws(() => fromPixelStructure({ imgW: 1000, walls: [] }, {}), /比例尺/);
});

test("calibrateFloorModel: 标定后全局坐标等比缩放", () => {
  const structure = {
    imgW: 1000, mmPerPx: 10,
    walls: [
      { id: "w1", x1: 0, y1: 0, x2: 400, y2: 0, bearing: false, thickness: 8 },
      { id: "w2", x1: 0, y1: 0, x2: 0, y2: 300, bearing: false },
    ],
    rooms: [{ id: "r1", label: "客厅", bbox: [0, 0, 400, 300] }],
    openings: [],
  };
  const model = fromPixelStructure(structure, {});
  // w1 当前 4000mm，标定为 3600mm → factor 0.9
  calibrateFloorModel(model, "w1", 3600);
  const w1 = model.structure.walls.find(w => w.id === "w1");
  assert.strictEqual(w1.end.x, 3600);
  assert.strictEqual(model.source.mmPerPx, 9);
  assert.strictEqual(model.source.scaleSource, "userCalibration");
  assert.deepEqual(model.source.calibration, { wallId: "w1", lengthMm: 3600 });
  const r1 = model.structure.rooms[0];
  assert.strictEqual(r1.polygon[2].x, 3600);
  assert.strictEqual(r1.polygon[2].y, 2700);
});

test("calibrateFloorModel: 非法墙 / 非法长度拒绝", () => {
  const model = createEmptyFloorModel();
  model.structure.walls = [{ id: "w1", start: { x: 0, y: 0 }, end: { x: 100, y: 0 }, thicknessMm: 100, structuralType: "unknown" }];
  assert.throws(() => calibrateFloorModel(model, "nope", 1000), /不存在/);
  assert.throws(() => calibrateFloorModel(model, "w1", 0), /正数/);
});

test("validateFloorModel: 缺墙/缺比例尺/孤儿门窗", () => {
  const empty = createEmptyFloorModel();
  const issues = validateFloorModel(empty);
  assert.ok(issues.some(i => i.code === "no_walls"));
  assert.ok(issues.some(i => i.code === "no_rooms"));
  assert.ok(issues.some(i => i.code === "no_scale"));

  const m = createEmptyFloorModel();
  m.source.mmPerPx = 10;
  m.structure.walls = [{ id: "w1", start: { x: 0, y: 0 }, end: { x: 1000, y: 0 }, thicknessMm: 100, structuralType: "unknown" }];
  m.structure.openings = [{ id: "d1", wallId: "w9", type: "door", offsetMm: 10, widthMm: 900 }];
  m.structure.rooms = [{ id: "r1", name: "客厅", polygon: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }] }];
  const issues2 = validateFloorModel(m);
  assert.ok(issues2.some(i => i.code === "opening_orphan"));
  assert.strictEqual(issues2.some(i => i.code === "no_scale"), false);
});

test("validateFloorModel: 非法结构类型", () => {
  const m = createEmptyFloorModel();
  m.source.mmPerPx = 10;
  m.structure.walls = [{ id: "w1", start: { x: 0, y: 0 }, end: { x: 1000, y: 0 }, thicknessMm: 100, structuralType: "bogus" }];
  m.structure.rooms = [{ id: "r1", name: "客厅", polygon: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }] }];
  assert.ok(validateFloorModel(m).some(i => i.code === "wall_type"));
});
