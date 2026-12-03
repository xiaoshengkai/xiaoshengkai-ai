"use client";

import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import { useParams, useRouter } from "next/navigation";
import { BASE } from "@/lib/utils/utils";
import { ImageViewerProvider } from "@/components/ui/image-viewer";
import FloorplanViewer from "@/components/workflow/floorplan-viewer/floorplan-viewer";
import type { FloorplanGenerateOutput } from "@/components/workflow/floorplan-viewer/types";

type PageState = "loading" | "notFound" | "wrongTemplate" | "notCompleted" | "ready";

export default function FloorplanDesignPage() {
  const params = useParams();
  const id = params.id as string;
  const router = useRouter();
  const [state, setState] = useState<PageState>("loading");
  const [fpOutput, setFpOutput] = useState<FloorplanGenerateOutput | null>(null);
  const [tweakFile, setTweakFile] = useState<string | null>(null);
  const [tweakFeedback, setTweakFeedback] = useState("");
  const [tweaking, setTweaking] = useState(false);

  useEffect(() => {
    let dead = false;
    fetch(`${BASE}/api/workflows/execution/${id}`)
      .then(r => (r.ok ? r.json() : null))
      .then((data: any) => {
        if (dead) return;
        if (!data) { setState("notFound"); return; }
        if (data.template !== "floorplan-remodel") { setState("wrongTemplate"); return; }
        const gs = data.steps?.find((s: any) => s.id === "generate");
        if (!gs || gs.status !== "completed") { setState("notCompleted"); return; }
        try {
          const out = typeof gs.output === "string" ? JSON.parse(gs.output) : gs.output;
          setFpOutput(out);
          setState("ready");
        } catch { setState("notFound"); }
      })
      .catch(() => { if (!dead) setState("notFound"); });
    return () => { dead = true; };
  }, [id]);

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
        // brief reload to pick up tweaked image
        window.setTimeout(() => window.location.reload(), 2000);
      } else {
        setTweaking(false);
      }
    } catch { setTweaking(false); }
  }, [id, tweakFeedback, tweakFile]);

  return (
    <div className="h-dvh flex flex-col overflow-hidden bg-muted/10">
      {/* top bar */}
      <div className="shrink-0 flex items-center gap-3 px-4 py-2 border-b-2 border-border bg-card">
        <button
          onClick={() => router.push(`/workflow/execution/${id}`)}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-bold border-2 border-border bg-muted text-foreground cursor-pointer hover:bg-card"
        >
          ← 返回执行详情
        </button>
        <span className="text-sm font-black text-foreground truncate">户型设计工作室</span>
      </div>

      {/* main content */}
      <div className="flex-1 min-h-0 overflow-auto">
        {state === "loading" && (
          <div className="flex items-center justify-center h-full text-xs text-muted-foreground">加载中…</div>
        )}
        {state === "notFound" && (
          <div className="flex flex-col items-center justify-center h-full gap-2 text-xs text-muted-foreground">
            <p>执行不存在或已删除</p>
            <button onClick={() => router.push("/workflow")} className="text-blue underline">返回工作流</button>
          </div>
        )}
        {state === "wrongTemplate" && (
          <div className="flex flex-col items-center justify-center h-full gap-2 text-xs text-muted-foreground">
            <p>该执行不是户型改造项目</p>
            <button onClick={() => router.push(`/workflow/execution/${id}`)} className="text-blue underline">返回执行详情</button>
          </div>
        )}
        {state === "notCompleted" && (
          <div className="flex flex-col items-center justify-center h-full gap-2 text-xs text-muted-foreground">
            <p>方案尚未生成完成</p>
            <button onClick={() => router.push(`/workflow/execution/${id}`)} className="text-blue underline">返回执行详情</button>
          </div>
        )}
        {state === "ready" && fpOutput && (
          <ImageViewerProvider>
            <div className="p-4 h-full">
              <FloorplanViewer output={fpOutput} executionId={id} onTweak={onTweak} />
            </div>

            {/* 微调对话框 */}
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
                    <button
                      onClick={() => setTweakFile(null)}
                      className="px-3 py-1.5 text-xs font-bold border-2 border-border bg-muted cursor-pointer"
                    >
                      取消
                    </button>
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