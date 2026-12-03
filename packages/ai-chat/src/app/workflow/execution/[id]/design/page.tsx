"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import { useParams, useRouter } from "next/navigation";
import { BASE } from "@/lib/utils/utils";
import { ImageViewerProvider } from "@/components/ui/image-viewer";
import FloorplanViewer from "@/components/workflow/floorplan-viewer/floorplan-viewer";
import StructureEditor from "@/components/workflow/floorplan-viewer/structure-editor";
import type { FloorplanGenerateOutput } from "@/components/workflow/floorplan-viewer/types";

type PageState = "loading" | "notFound" | "wrongTemplate" | "confirming" | "designing" | "ready";

export default function FloorplanDesignPage() {
  const params = useParams();
  const id = params.id as string;
  const router = useRouter();
  const [state, setState] = useState<PageState>("loading");
  const [fpOutput, setFpOutput] = useState<FloorplanGenerateOutput | null>(null);
  const [tweakFile, setTweakFile] = useState<string | null>(null);
  const [tweakFeedback, setTweakFeedback] = useState("");
  const [tweaking, setTweaking] = useState(false);
  const [progress, setProgress] = useState("");
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const fetchExecution = useCallback(async () => {
    const res = await fetch(`${BASE}/api/workflows/execution/${id}`);
    if (!res.ok) return null;
    return res.json();
  }, [id]);

  useEffect(() => {
    let dead = false;
    (async () => {
      const data = await fetchExecution();
      if (dead) return;
      if (!data) { setState("notFound"); return; }
      if (data.template !== "floorplan-remodel") { setState("wrongTemplate"); return; }

      const ps = data.steps?.find((s: any) => s.id === "parse");
      const gs = data.steps?.find((s: any) => s.id === "generate");

      // 优先检查模型状态（确认/设计/就绪）
      try {
        const mr = await fetch(`${BASE}/api/workflows/execution/${id}/floorplan-model`);
        if (mr.ok) {
          const mm = await mr.json();
          if (mm.ok && mm.model) {
            if (mm.model.status === "needs_confirmation" || !mm.model.structure.confirmedAt) {
              setState("confirming"); return;
            }
            if (mm.model.status === "confirmed") {
              // 已确认但未生成 → 触发 auto
              if (gs?.status !== "completed" && gs?.status !== "running") {
                fetch(`${BASE}/api/workflows/execution/${id}/auto`, { method: "POST" }).catch(() => {});
              }
              setState("designing"); return;
            }
          }
        }
      } catch { /* model API 不可用时回退旧流程 */ }

      // 旧流程 / generate 完成
      if (gs?.status === "completed") {
        try {
          const out = typeof gs.output === "string" ? JSON.parse(gs.output) : gs.output;
          setFpOutput(out);
          setState("ready");
          return;
        } catch { setState("notFound"); return; }
      }
      if (gs?.status === "running") { setProgress(gs.progress || "正在生成方案…"); setState("designing"); return; }
      if (ps?.status === "completed" && !gs) { setState("notFound"); return; }
      setState("notFound");
    })();
    return () => { dead = true; };
  }, [id, fetchExecution]);

  // 轮询 designing 状态
  useEffect(() => {
    if (state !== "designing") return;
    pollRef.current = setInterval(async () => {
      const data = await fetchExecution();
      if (!data) return;
      const gs = data.steps?.find((s: any) => s.id === "generate");
      if (gs?.status === "completed") {
        clearInterval(pollRef.current!);
        try {
          const out = typeof gs.output === "string" ? JSON.parse(gs.output) : gs.output;
          setFpOutput(out);
          setState("ready");
        } catch { setState("notFound"); }
      } else if (gs?.progress) {
        setProgress(gs.progress);
      }
    }, 3000);
    return () => { if (pollRef.current) clearInterval(pollRef.current); };
  }, [state, id, fetchExecution]);

  const onTweak = useCallback((file: string) => {
    setTweakFile(file);
    setTweakFeedback("");
  }, []);

  const handleTweakSubmit = useCallback(async () => {
    if (!tweakFeedback.trim() || !tweakFile) return;
    setTweaking(true);
    try {
      const res = await fetch(`${BASE}/api/workflows/execution/${id}/tweak`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "ai", feedback: tweakFeedback, imagePaths: [], pages: [tweakFile] }),
      });
      const data = await res.json();
      if (data.ok) {
        setTweakFile(null);
        setTweakFeedback("");
        window.setTimeout(() => window.location.reload(), 2000);
      } else {
        setTweaking(false);
      }
    } catch { setTweaking(false); }
  }, [id, tweakFeedback, tweakFile]);

  return (
    <div className="h-dvh flex flex-col overflow-hidden bg-muted/10">
      <div className="shrink-0 flex items-center gap-3 px-4 py-2 border-b-2 border-border bg-card">
        <button
          onClick={() => router.push(`/workflow/execution/${id}`)}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-bold border-2 border-border bg-muted text-foreground cursor-pointer hover:bg-card"
        >
          ← 返回执行详情
        </button>
        <span className="text-sm font-black text-foreground truncate">
          户型设计工作室{state === "confirming" ? " · 结构校正" : state === "designing" ? " · 生成中" : ""}
        </span>
      </div>

      <div className="flex-1 min-h-0 overflow-auto">
        {state === "loading" && (
          <div className="flex items-center justify-center h-full text-xs text-muted-foreground">加载中…</div>
        )}
        {state === "notFound" && (
          <div className="flex flex-col items-center justify-center h-full gap-2 text-xs text-muted-foreground">
            <p>执行不存在或未就绪</p>
            <button onClick={() => router.push(`/workflow/execution/${id}`)} className="text-blue underline">返回执行详情</button>
          </div>
        )}
        {state === "wrongTemplate" && (
          <div className="flex flex-col items-center justify-center h-full gap-2 text-xs text-muted-foreground">
            <p>该执行不是户型改造项目</p>
            <button onClick={() => router.push(`/workflow/execution/${id}`)} className="text-blue underline">返回执行详情</button>
          </div>
        )}
        {state === "confirming" && (
          <div className="p-4 h-full">
            <StructureEditor
              executionId={id}
              onConfirmed={() => setState("designing")}
            />
          </div>
        )}
        {state === "designing" && (
          <div className="flex flex-col items-center justify-center h-full gap-3 text-xs text-muted-foreground p-4">
            <p className="font-bold text-sm text-foreground">生成改造方案中…</p>
            {progress && <p className="text-muted-foreground">{progress}</p>}
          </div>
        )}
        {state === "ready" && fpOutput && (
          <ImageViewerProvider>
            <div className="p-4 h-full">
              <FloorplanViewer output={fpOutput} executionId={id} onTweak={onTweak} />
            </div>
            {tweakFile && (
              <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center" onClick={() => setTweakFile(null)}>
                <div
                  className="brutal bg-card p-4 w-[90vw] max-w-md space-y-3"
                  style={{ border: "3px solid var(--border)", boxShadow: "4px 4px 0 var(--border)" }}
                  onClick={e => e.stopPropagation()}
                >
                  <h3 className="text-sm font-black text-foreground">AI 微调效果图</h3>
                  <p className="text-xs text-muted-foreground">描述你对当前效果图的修改要求</p>
                  <textarea
                    value={tweakFeedback}
                    onChange={e => setTweakFeedback(e.target.value)}
                    placeholder="如：把餐桌改成圆桌，墙刷成浅灰色…"
                    className="w-full px-3 py-2 text-sm border-2 border-[var(--border)] rounded-none bg-card resize-none"
                    rows={4}
                    autoFocus
                  />
                  <div className="flex justify-end gap-2">
                    <button onClick={() => setTweakFile(null)} className="px-3 py-1.5 text-xs font-bold border-2 border-border bg-muted cursor-pointer">取消</button>
                    <button
                      onClick={handleTweakSubmit}
                      disabled={!tweakFeedback.trim() || tweaking}
                      className="px-3 py-1.5 text-xs font-bold text-white border-2 border-border cursor-pointer disabled:opacity-40"
                      style={{ background: tweaking ? "var(--muted-foreground)" : "var(--purple)", boxShadow: "2px 2px 0 var(--border)" }}
                    >
                      {tweaking ? "提交中…" : "提交微调"}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </ImageViewerProvider>
        )}
      </div>
    </div>
  );
}