/**
 * 户型模型 HTTP handler — GET/PUT 模型 + 结构确认。
 * 注册在 floorplan-remodel/actions.json，被 workflows/http.js dispatch。
 */

import fs from "node:fs";
import path from "node:path";
import { readFloorModel, writeFloorModel, calibrateFloorModel, validateFloorModel } from "./floor-model.js";
import { deriveRoomPolygons, matchRoomsToFaces } from "./topology.js";
import { renderStructure, readImg } from "./render.js";

const PROJECT_ROOT = path.resolve(process.cwd(), "..", "..");

function executionDir(id) {
  const d = path.join(PROJECT_ROOT, "data", "workflows", "tasks", id);
  if (d.includes("..") || !/^[a-z0-9]+$/i.test(id)) throw new Error("非法执行 ID");
  return d;
}

export async function handleGetModel({ params }) {
  const dir = executionDir(params.id);
  const model = readFloorModel(dir);
  if (!model) return { ok: false, error: "模型不存在，请先执行识别步骤" };
  return { ok: true, model };
}

export async function handlePutModel({ params, request }) {
  const dir = executionDir(params.id);
  let existing = readFloorModel(dir);
  if (!existing) return { ok: false, error: "模型不存在" };

  const body = (await request.json().catch(() => ({}))) || {};

  // revision 乐观并发
  if (body.revision != null && Number(body.revision) !== existing.revision) {
    return { ok: false, error: "revision 冲突，请重新载入模型", revision: existing.revision };
  }

  // 结构更新：不信任浏览器发的完整 polygon，后台从墙重新推导
  const updated = { ...existing };

  // 用户标定比例尺
  if (body.calibration && body.calibration.wallId && body.calibration.lengthMm) {
    try {
      calibrateFloorModel(updated, body.calibration.wallId, body.calibration.lengthMm);
    } catch (e) {
      return { ok: false, error: e.message };
    }
  }

  // 墙面/门窗更新（待全屏编辑器接入后启用字段级更新）
  // 当前只支持标定；后续版本开放 full structure mutate

  // 确认底图
  if (body.confirm) {
    if (updated.structure.confirmedAt) return { ok: false, error: "结构已确认，请勿重复确认" };
    if (!updated.source.mmPerPx || updated.source.scaleSource !== "userCalibration") {
      return { ok: false, error: "请先标定实际尺寸（选择一面墙输入毫米长度），再确认结构" };
    }
    const { openEdges, faces } = deriveRoomPolygons(updated.structure.walls);
    if (openEdges.length > 0) {
      return { ok: false, error: `${openEdges.length} 段墙未闭合，请在校正器中修正后再确认` };
    }
    const issues = validateFloorModel(updated);
    if (issues.length > 0) {
      return { ok: false, error: `结构校验未通过：${issues[0].message}` };
    }
    updated.structure.confirmedAt = new Date().toISOString();

    // 重新推导房间多边形（基于最终墙体 + vision 语义绑定）
    if (faces.length > 0) {
      const m = matchRoomsToFaces(updated.structure.rooms, faces);
      for (const f of m.unmatchedFaces) {
        m.rooms.push({
          id: `area-${m.rooms.length + 1}`,
          name: "未命名区域",
          usage: "",
          polygon: f.points.map(p => ({ ...p })),
        });
      }
      updated.structure.rooms = m.rooms;
    }

    updated.status = "confirmed";

    // 清空旧方案缓存
    for (const f of fs.readdirSync(dir)) {
      if (/^(plans\.json|layout-.*\.svg|scene-.*\.json|render-.*\.png|birdview-.*\.(svg|png))$/.test(f)) {
        fs.rmSync(path.join(dir, f));
      }
    }

    // 回写确认后的 structure.json（与旧流程兼容）
    try {
      const sfile = path.join(dir, "structure.json");
      if (fs.existsSync(sfile)) {
        const s = JSON.parse(fs.readFileSync(sfile, "utf-8"));
        s.confirmed = true;
        fs.writeFileSync(sfile, JSON.stringify(s, null, 2));
        fs.writeFileSync(path.join(dir, "structure.svg"), renderStructure(s, readImg(dir, s)));
      }
    } catch { /* structure.json 同步失败不影响模型 */ }
  }

  // 写回
  const saved = writeFloorModel(dir, updated);
  return { ok: true, model: saved, revision: saved.revision };
}