"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { BASE } from "@/lib/utils/utils";
import type { FloorplanScene } from "./types";

// 模型结构（mm 坐标）
interface ModelWall {
  id: string;
  start: { x: number; y: number };
  end: { x: number; y: number };
  thicknessMm: number;
  structuralType: "unknown" | "bearing" | "nonBearing";
}
interface ModelOpening {
  id: string;
  wallId: string;
  type: "door" | "window";
  offsetMm: number;
  widthMm: number;
  swing: string;
}
interface ModelRoom {
  id: string;
  name: string;
  usage: string;
  polygon: { x: number; y: number }[];
}
interface FloorModel {
  schemaVersion: number;
  revision: number;
  status: string;
  source: { imageFile: string; imageWidth: number; imageHeight: number; areaM2: number | null; mmPerPx: number | null; scaleSource: string | null; calibration: { wallId: string; lengthMm: number } | null };
  structure: { walls: ModelWall[]; openings: ModelOpening[]; rooms: ModelRoom[]; confirmedAt: string | null };
  existing: { furniture: unknown[] };
  proposals: unknown[];
  issues: { code: string; message: string }[];
}

const WALL_COLOR = {
  unknown: "#888888",
  bearing: "#e0483e",
  nonBearing: "#1677ff",
};

export default function StructureEditor({ executionId, onConfirmed }: { executionId: string; onConfirmed: () => void }) {
  const [model, setModel] = useState<FloorModel | null>(null);
  const [selectedWallId, setSelectedWallId] = useState<string | null>(null);
  const [calibLength, setCalibLength] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch(`${BASE}/api/workflows/execution/${executionId}/floorplan-model`);
    const data = await res.json();
    if (data.ok) setModel(data.model);
    else setError(data.error || "模型加载失败");
  }, [executionId]);

  useEffect(() => { load(); }, [load]);

  const save = useCallback(async (patch: Record<string, unknown>) => {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`${BASE}/api/workflows/execution/${executionId}/floorplan-model`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ revision: model?.revision, ...patch }),
      });
      const data = await res.json();
      if (data.ok) { setModel(data.model); setNotice(data.model.structure.confirmedAt ? "已确认" : null); return true; }
      setError(data.error || "保存失败");
      return false;
    } catch {
      setError("保存请求失败");
      return false;
    } finally {
      setSaving(false);
    }
  }, [executionId, model]);

  const dims = useMemo(() => {
    if (!model) return { w: 1000, h: 700 };
    const mm = model.source.mmPerPx || 1;
    return { w: model.source.imageWidth * mm, h: model.source.imageHeight * mm };
  }, [model]);

  const imageUrl = model?.source.imageFile
    ? `${BASE}/api/workflows/execution/${executionId}/file/${model.source.imageFile}?preview=1`
    : null;

  const selectWall = (id: string) => {
    setSelectedWallId(id);
    setCalibLength("");
  };

  const cycleType = async (id: string) => {
    if (!model) return;
    const w = model.structure.walls.find(x => x.id === id);
    if (!w) return;
    const order: ("unknown" | "bearing" | "nonBearing")[] = ["unknown", "nonBearing", "bearing"];
    const next = order[(order.indexOf(w.structuralType) + 1) % order.length];
    const walls = model.structure.walls.map(x => x.id === id ? { ...x, structuralType: next } : x);
    await save({ structure: { ...model.structure, walls } });
  };

  const doCalibrate = async () => {
    if (!model || !selectedWallId) return;
    const len = Number(calibLength);
    if (!len || len <= 0) { setError("请输入正数毫米长度"); return; }
    await save({ calibration: { wallId: selectedWallId, lengthMm: len } });
  };

  const doConfirm = async () => {
    const ok = await save({ confirm: true });
    if (ok) onConfirmed();
  };

  if (error && !model) return <div className="p-4 text-xs text-muted-foreground">{error}</div>;
  if (!model) return <div className="p-4 text-xs text-muted-foreground">加载结构模型…</div>;

  const scaleSource = model.source.scaleSource;
  const calibrationDone = model.source.mmPerPx && scaleSource === "userCalibration";
  const openEdges = model.issues.filter(i => i.code === "open_edges");
  const canConfirm = calibrationDone && openEdges.length === 0 && model.issues.filter(i => i.code !== "open_edges").length === 0;

  return (
    <div className="h-full flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="text-xs text-muted-foreground">
          {calibrationDone
            ? <span className="font-bold text-green-600">已标定比例尺（{model.source.mmPerPx?.toFixed(2)}mm/px）</span>
            : <span className="font-bold text-amber-600">未标定比例尺</span>}
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={doConfirm}
            disabled={!canConfirm || saving}
            className="px-3 py-1.5 text-xs font-bold text-white border-2 border-border cursor-pointer disabled:opacity-40"
            style={{ background: canConfirm ? "var(--purple)" : "var(--muted-foreground)", boxShadow: "2px 2px 0 var(--border)" }}
          >
            确认结构
          </button>
        </div>
      </div>

      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_300px] gap-3">
        {/* 画布：原图底图 + 墙/门窗/房间叠加 */}
        <div className="relative overflow-hidden border-2 border-border bg-muted/20">
          <svg viewBox={`0 0 ${dims.w} ${dims.h}`} className="w-full h-full" preserveAspectRatio="xMidYMid meet">
            {imageUrl && <image href={imageUrl} x={0} y={0} width={dims.w} height={dims.h} opacity={0.28} />}
            {model.structure.rooms.map(r => (
              <polygon key={r.id} points={r.polygon.map(p => `${p.x},${p.y}`).join(" ")} fill="#52c41a22" stroke="#52c41a" strokeWidth={Math.max(2, dims.w * 0.0015)} />
            ))}
            {model.structure.walls.map(w => {
              const sel = w.id === selectedWallId;
              return (
                <line
                  key={w.id}
                  x1={w.start.x} y1={w.start.y} x2={w.end.x} y2={w.end.y}
                  stroke={sel ? "#f5a623" : WALL_COLOR[w.structuralType]}
                  strokeWidth={sel ? Math.max(4, dims.w * 0.003) : Math.max(3, w.thicknessMm * 0.6)}
                  strokeLinecap="square"
                  className="cursor-pointer"
                  onClick={() => selectWall(w.id)}
                />
              );
            })}
            {model.structure.openings.map(o => {
              const w = model.structure.walls.find(x => x.id === o.wallId);
              if (!w) return null;
              const dx = w.end.x - w.start.x, dy = w.end.y - w.start.y;
              const len = Math.hypot(dx, dy) || 1;
              const ux = dx / len, uy = dy / len;
              const cx = w.start.x + ux * o.offsetMm + ux * o.widthMm / 2;
              const cy = w.start.y + uy * o.offsetMm + uy * o.widthMm / 2;
              return (
                <g key={o.id}>
                  <line x1={cx - ux * o.widthMm / 2} y1={cy - uy * o.widthMm / 2} x2={cx + ux * o.widthMm / 2} y2={cy + uy * o.widthMm / 2}
                    stroke="#ffffff" strokeWidth={Math.max(4, dims.w * 0.004)} strokeLinecap="round" />
                  <line x1={cx - ux * o.widthMm / 2} y1={cy - uy * o.widthMm / 2} x2={cx + ux * o.widthMm / 2} y2={cy + uy * o.widthMm / 2}
                    stroke={o.type === "door" ? "#1677ff" : "#13c2c2"} strokeWidth={Math.max(2, dims.w * 0.002)} strokeLinecap="round" />
                </g>
              );
            })}
          </svg>
        </div>

        {/* 右侧：选中墙属性 + 问题 */}
        <div className="space-y-3 overflow-auto">
          <div className="border-2 border-border bg-card p-3 text-xs">
            <h3 className="font-bold text-foreground mb-1">选中墙</h3>
            {selectedWallId ? (
              (() => {
                const w = model.structure.walls.find(x => x.id === selectedWallId);
                if (!w) return <p className="text-muted-foreground">未选中</p>;
                const len = Math.hypot(w.end.x - w.start.x, w.end.y - w.start.y);
                return (
                  <div className="space-y-2">
                    <p className="font-bold">{w.id}</p>
                    <p>长度 ≈ {Math.round(len)}mm</p>
                    <div className="flex gap-1.5">
                      {(["unknown", "nonBearing", "bearing"] as const).map(t => (
                        <button key={t} onClick={() => cycleType(w.id)}
                          className={`px-2 py-1 border-2 border-border font-bold cursor-pointer ${w.structuralType === t ? "bg-blue text-white" : "bg-muted"}`}>
                          {t === "unknown" ? "未知" : t === "nonBearing" ? "非承重" : "承重"}
                        </button>
                      ))}
                    </div>
                    <p className="text-muted-foreground/70">未知/承重墙不可拆除，仅人工确认的非承重墙可拆。</p>
                    <div className="flex gap-2 items-end">
                      <input
                        value={calibLength}
                        onChange={e => setCalibLength(e.target.value)}
                        placeholder={`实际长度 mm`}
                        className="flex-1 px-2 py-1 border-2 border-border bg-card"
                        inputMode="numeric"
                      />
                      <button onClick={doCalibrate} disabled={saving || !calibLength}
                        className="px-2 py-1 border-2 border-border font-bold bg-yellow-soft cursor-pointer disabled:opacity-40">
                        标定
                      </button>
                    </div>
                  </div>
                );
              })()
            ) : <p className="text-muted-foreground">点击图中任意墙进行选择</p>}
          </div>

          {model.issues.length > 0 && (
            <div className="border-2 border-border bg-red-soft p-3 text-xs">
              <h3 className="font-bold mb-1">待修正（{model.issues.length}）</h3>
              <ul className="space-y-1">
                {model.issues.map((i, k) => <li key={k} className="text-foreground">• {i.message}</li>)}
              </ul>
            </div>
          )}

          {!calibrationDone && (
            <div className="border-2 border-border bg-yellow-soft p-3 text-xs text-foreground">
              点击一面墙，输入其实际长度（毫米）完成比例尺标定。标定后面积、家具与最小房间校验才启用。
            </div>
          )}
        </div>
      </div>
    </div>
  );
}