"use client";

import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import dynamic from "next/dynamic";
import { RotateCcw, Pencil, Info, Boxes, Image as ImageIcon } from "lucide-react";
import { BASE } from "@/lib/utils/utils";
import { useImageViewer } from "@/components/ui/image-viewer";
import { Root, Popup, Header, Title, Close } from "@/components/ui/drawer";
import type { FloorplanGenerateOutput, FloorplanScene, FloorplanViewItem } from "./types";

const FloorplanScene3D = dynamic(() => import("./floorplan-scene-3d"), { ssr: false });

interface FloorplanViewerProps {
  output: FloorplanGenerateOutput;
  executionId: string;
  onTweak: (file: string) => void;
}

function buildItems(output: FloorplanGenerateOutput): FloorplanViewItem[] {
  const items: FloorplanViewItem[] = [{
    id: "original",
    title: "原户型",
    sceneFile: output.sceneOriginal || null,
    layoutFile: output.layoutOriginal || null,
    birdviewFile: null,
    effects: [],
    details: { summary: "", tier: "", demolishedWallIds: [], safetyNotes: [], checks: [], roomChanges: [] },
  }];
  for (const r of output.renderings || []) {
    const effects = r.effects || [];
    const withBirdview = r.birdview
      ? [{ file: r.birdview, label: "鸟瞰", error: r.birdviewError || undefined }, ...effects]
      : effects;
    items.push({
      id: r.planId,
      title: r.title || r.planId,
      sceneFile: r.scene || null,
      layoutFile: r.layout || null,
      birdviewFile: r.birdview || null,
      effects: withBirdview,
      details: { summary: "", tier: "", demolishedWallIds: [], safetyNotes: [], checks: [], roomChanges: [] },
    });
  }
  return items;
}

export default function FloorplanViewer({ output, executionId, onTweak }: FloorplanViewerProps) {
  const fileBase = `${BASE}/api/workflows/execution/${executionId}/file`;
  const { register, open } = useImageViewer();

  const items = useMemo(() => buildItems(output), [output]);
  const [activeId, setActiveId] = useState(items[0]?.id ?? "original");
  const [mode, setMode] = useState<"3d" | "2d">("3d");
  const [scenes, setScenes] = useState<Record<string, FloorplanScene>>({});
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [webglFailed, setWebglFailed] = useState(false);
  const [cameraRevision, setCameraRevision] = useState(0);
  const [infoOpen, setInfoOpen] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  const active = items.find(i => i.id === activeId) ?? items[0];
  const activeScene = scenes[activeId] ?? null;

  const loadScene = useCallback((item: FloorplanViewItem) => {
    if (!item.sceneFile || scenes[item.id]) return;
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setLoading(true);
    setLoadError(false);
    fetch(`${fileBase}/${item.sceneFile}`, { signal: ctrl.signal })
      .then(r => (r.ok ? r.json() : null))
      .then((s: FloorplanScene | null) => {
        if (ctrl.signal.aborted) return;
        if (s) {
          setScenes(prev => ({ ...prev, [item.id]: s }));
          setLoading(false);
        } else {
          setLoadError(true);
          setLoading(false);
        }
      })
      .catch(() => {
        if (ctrl.signal.aborted) return;
        setLoadError(true);
        setLoading(false);
      });
  }, [fileBase, scenes]);

  useEffect(() => {
    if (mode === "3d" && active) loadScene(active);
  }, [active, mode, loadScene]);

  const resetCamera = () => setCameraRevision(v => v + 1);

  const onWebglError = useCallback(() => {
    setWebglFailed(true);
    setMode("2d");
  }, []);

  const effectiveMode = webglFailed ? "2d" : mode;

  const show3d = effectiveMode === "3d" && active?.sceneFile && activeScene;

  const layoutSrc = active?.layoutFile ? `${fileBase}/${active.layoutFile}?preview=1` : null;

  const openImage = (src: string) => open(register(src));

  const detail = activeScene?.details ?? active.details;

  return (
    <div className="flex flex-col gap-3 h-full">
      {/* 顶部：方案切换 + 视图控件 */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="户型方案">
          {items.map(item => (
            <button
              key={item.id}
              role="tab"
              aria-selected={item.id === activeId}
              onClick={() => setActiveId(item.id)}
              className={`px-3 py-1.5 text-xs font-bold border-2 transition-colors cursor-pointer ${
                item.id === activeId
                  ? "bg-blue text-white border-blue"
                  : "bg-card text-foreground border-border hover:bg-muted"
              }`}
            >
              {item.title}
            </button>
          ))}
        </div>
        <div className="ml-auto flex items-center gap-1.5">
          <button
            onClick={() => { setMode("3d"); setWebglFailed(false); }}
            disabled={!active?.sceneFile}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-bold border-2 cursor-pointer disabled:opacity-40 ${
              effectiveMode === "3d" ? "bg-card text-foreground border-border" : "bg-muted text-muted-foreground border-border"
            }`}
            aria-pressed={effectiveMode === "3d"}
          >
            <Boxes className="w-3.5 h-3.5" /> 3D
          </button>
          <button
            onClick={() => setMode("2d")}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-bold border-2 cursor-pointer ${
              effectiveMode === "2d" ? "bg-card text-foreground border-border" : "bg-muted text-muted-foreground border-border"
            }`}
            aria-pressed={effectiveMode === "2d"}
          >
            <ImageIcon className="w-3.5 h-3.5" /> 2D
          </button>
          {show3d && (
            <button
              onClick={resetCamera}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-bold border-2 border-border bg-card text-foreground cursor-pointer hover:bg-muted"
              aria-label="重置视角"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            onClick={() => setInfoOpen(true)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-bold border-2 border-border bg-card text-foreground cursor-pointer hover:bg-muted lg:hidden"
            aria-label="方案详情"
          >
            <Info className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* 主区域：桌面横排，移动端单列 */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row gap-3">
        <div className="flex-1 min-h-[280px] lg:min-h-0 border-2 border-border bg-muted/20 relative overflow-hidden">
          {show3d ? (
            <FloorplanScene3D
              scene={activeScene!}
              cameraRevision={cameraRevision}
              onWebglError={onWebglError}
            />
          ) : effectiveMode === "3d" ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-xs text-muted-foreground">
              {loading ? (
                <span>加载 3D 场景…</span>
              ) : loadError || !active?.sceneFile ? (
                <span>3D 场景不可用，已切换 2D 视图</span>
              ) : null}
            </div>
          ) : null}

          {effectiveMode === "2d" && (
            <div className="absolute inset-0 flex items-center justify-center p-3">
              {layoutSrc ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={layoutSrc}
                  alt={active.title}
                  className="max-w-full max-h-full object-contain cursor-zoom-in bg-white"
                  onClick={() => openImage(layoutSrc)}
                />
              ) : (
                <span className="text-xs text-muted-foreground">暂无平面图</span>
              )}
            </div>
          )}
        </div>

        {/* 桌面右侧信息面板 */}
        <aside className="hidden lg:block w-72 shrink-0 space-y-3">
          <InfoPanel detail={detail} title={active.title} scene={activeScene} />
        </aside>
      </div>

      {/* 效果图缩略带（桌面 + 移动端） */}
      {active.effects.length > 0 && (
        <EffectStrip
          effects={active.effects}
          fileBase={fileBase}
          onOpen={openImage}
          onTweak={onTweak}
        />
      )}

      {/* 移动端详情抽屉 */}
      <Root open={infoOpen} onOpenChange={setInfoOpen} swipeDirection="up">
        <Popup className="left-0 right-0 bottom-0 max-h-[70vh] rounded-t-2xl w-full max-w-none p-0 data-[open]:slide-in-from-bottom data-[closed]:slide-out-to-bottom">
          <Header className="shrink-0">
            <Title>{active.title}</Title>
            <Close className="shrink-0" aria-label="关闭详情" />
          </Header>
          <div className="overflow-auto p-4">
            <InfoPanel detail={detail} title={active.title} scene={activeScene} />
            {active.effects.length > 0 && (
              <div className="mt-4">
                <EffectStrip
                  effects={active.effects}
                  fileBase={fileBase}
                  onOpen={openImage}
                  onTweak={onTweak}
                />
              </div>
            )}
          </div>
        </Popup>
      </Root>
    </div>
  );
}

function InfoPanel({ detail, title, scene }: { detail: FloorplanScene["details"]; title: string; scene: FloorplanScene | null }) {
  const builtCount = scene ? scene.walls.filter(w => w.kind === "built").length : 0;
  const demolished = detail.demolishedWallIds?.length ?? 0;

  return (
    <div className="space-y-3">
      <div className="border-2 border-border bg-card p-3">
        <h3 className="text-sm font-black text-foreground">{title}</h3>
        {detail.tier && (
          <span className="inline-block mt-1 px-1.5 py-0.5 text-[10px] font-bold text-white bg-purple">{detail.tier}</span>
        )}
        {detail.summary && <p className="text-xs text-muted-foreground mt-2 leading-snug">{detail.summary}</p>}
      </div>

      {scene && (
        <div className="border-2 border-border bg-card p-3">
          <h4 className="text-xs font-bold text-foreground mb-2">改造要点</h4>
          <div className="flex gap-3 text-xs">
            <span className="px-2 py-1 border-2 border-border bg-red-soft font-bold">拆除 {demolished}</span>
            <span className="px-2 py-1 border-2 border-border bg-blue-soft font-bold">新建 {builtCount}</span>
          </div>
          {detail.roomChanges?.length > 0 && (
            <ul className="mt-2 space-y-1 text-xs text-muted-foreground">
              {detail.roomChanges.map((rc, i) => (
                <li key={i}>{rc.roomId} → {rc.newLabel}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {detail.checks?.length > 0 && (
        <div className="border-2 border-border bg-card p-3">
          <h4 className="text-xs font-bold text-foreground mb-2">安全校验</h4>
          <ul className="space-y-1">
            {detail.checks.map((c, i) => (
              <li key={i} className="flex items-start gap-1.5 text-xs">
                <span className={c.pass ? "text-green-600 font-bold" : "text-red-600 font-bold"}>
                  {c.pass ? "✓" : "!"}
                </span>
                <span className="text-muted-foreground">{c.rule}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {detail.safetyNotes?.length > 0 && (
        <div className="border-2 border-border bg-yellow-soft p-3">
          <h4 className="text-xs font-bold text-foreground mb-1">注意事项</h4>
          <ul className="space-y-1">
            {detail.safetyNotes.map((n, i) => (
              <li key={i} className="text-xs text-foreground">{n}</li>
            ))}
          </ul>
        </div>
      )}

      {!scene && (
        <div className="border-2 border-border bg-card p-3">
          <p className="text-xs text-muted-foreground">现状户型（量房结构）</p>
        </div>
      )}
    </div>
  );
}

function EffectStrip({ effects, fileBase, onOpen, onTweak }: {
  effects: FloorplanViewItem["effects"];
  fileBase: string;
  onOpen: (src: string) => void;
  onTweak: (file: string) => void;
}) {
  return (
    <div className="border-2 border-border bg-card p-3">
      <h4 className="text-xs font-bold text-foreground mb-2">效果图</h4>
      <div className="flex gap-2 overflow-x-auto pb-1">
        {effects.map(e => {
          const src = e.error ? null : `${fileBase}/${e.file}?preview=1`;
          return (
            <div key={e.file} className="shrink-0 w-32">
              {src ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={src}
                  alt={e.label}
                  loading="lazy"
                  className="w-32 h-24 object-cover border-2 border-border bg-muted/20 cursor-zoom-in"
                  onClick={() => onOpen(src)}
                />
              ) : (
                <div className="w-32 h-24 border-2 border-dashed border-border bg-muted flex items-center justify-center">
                  <span className="text-[10px] text-muted-foreground text-center px-1">{e.label}失败</span>
                </div>
              )}
              <div className="flex items-center justify-between mt-0.5">
                <span className="text-[10px] text-muted-foreground/70 truncate">{e.label}</span>
                {src && (
                  <button
                    onClick={() => onTweak(e.file)}
                    className="text-[10px] font-bold text-purple hover:underline cursor-pointer"
                    aria-label={`微调 ${e.label}`}
                  >
                    <Pencil className="w-3 h-3 inline" />
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}