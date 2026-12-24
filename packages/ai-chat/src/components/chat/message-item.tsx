
"use client";

import { BASE } from "@/lib/utils/utils";
import { useMemo, useState, useCallback, memo } from "react";
import { isToolUIPart, isReasoningUIPart, getToolName, type UIMessage, type ChatAddToolApproveResponseFunction } from "ai";
import { getModelDisplay } from "./_model-display";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeRaw from "rehype-raw";

import { cn } from "@/lib/utils/utils";
import { calculateCost, formatTokens } from "@/lib/utils/cost";
import { BookmarkPlus, Check, X, LoaderCircle } from "lucide-react";
import { toast } from "sonner";
import TooltipIcon from "@/components/ui/tooltip-icon";
import { useMarkdownComponents } from "@/components/chat/markdown-components";
import { useImageViewer } from "@/components/ui/image-viewer";
import NotePreviewCard from "@/components/chat/note-preview-card";

function MessageItem({
  msg,
  isLoading,
  onApproval,
  canApprove = false,
  onAllowAll,
}: {
  msg: UIMessage;
  isLoading: boolean;
  onApproval?: ChatAddToolApproveResponseFunction;
  canApprove?: boolean;
  onAllowAll?: () => void;
}) {
  const markdownComponents = useMarkdownComponents(isLoading);
  const { register, open } = useImageViewer();
  const [saveState, setSaveState] = useState<"idle" | "loading" | "success" | "error">("idle");

  const meta = msg.metadata as {
    usage?: { inputTokens: number; outputTokens: number; totalTokens: number };
    provider?: string;
    model?: string;
    classifyUsage?: { inputTokens: number; outputTokens: number; totalTokens: number };
  } | undefined;

  const modelName = meta?.model || "deepseek-v4-pro";
  const modelDisplay = getModelDisplay(meta?.provider || "deepseek", modelName);
  const classifyName = "deepseek-flash";


  const handleSave = useCallback(async () => {
    if (saveState !== "idle") return;
    const content = msg.parts
      .filter((p) => p.type === "text")
      .map((p) => (p as { text: string }).text)
      .join("\n\n");
    if (!content.trim()) return;

    setSaveState("loading");
    try {
      const res = await fetch(`${BASE}/api/memory`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content }),
      });
      if (!res.ok) throw new Error("save failed");
setSaveState("success");
      toast("已保存到知识库", {
        duration: 1000,
        style: {
          border: "3px solid #000",
          boxShadow: "4px 4px 0 #000",
          background: "var(--lime)",
          color: "#fff",
          fontFamily: "monospace",
          fontSize: "0.75rem",
          padding: "4px 12px",
          width: "auto",
        },
      });
    } catch {
      setSaveState("error");
toast.error("保存失败，请重试", {
        duration: 1000,
        style: {
          border: "3px solid #000",
          boxShadow: "4px 4px 0 #000",
          background: "var(--destructive)",
          color: "#fff",
          fontFamily: "monospace",
          fontSize: "0.75rem",
          padding: "4px 12px",
          width: "auto",
        },
      });
    }
  }, [saveState, msg.parts]);

  return (
    <div>
      <div className={cn("flex gap-3 msg-enter min-w-0", msg.role === "user" ? "justify-end" : "justify-start")}>
        {msg.role !== "user" && (
          <div className="shrink-0 w-8 h-8 bg-primary text-primary-foreground flex items-center justify-center text-[10px] font-mono font-bold mt-0.5 border-2">
            AI
          </div>
        )}
        <div className={msg.role === "user" ? "max-w-[80%] min-w-0" : "w-full md:w-[80%]"}>
          <div
            className={cn("px-4 py-2.5 text-sm border-[3px]", msg.role === "user" ? "bg-ink text-white border-ink" : "bg-card text-foreground shadow-md")}
            style={msg.role === "user" ? { boxShadow: "5px 5px 0 var(--yellow)" } : undefined}
          >
            <div className={msg.role !== "user" ? "prose prose-sm max-w-none overflow-hidden" : "whitespace-pre-wrap break-words"}>
              {msg.parts.map((part, i) => {
                if (part.type === "text") {
                  if (msg.role === "user") {
                    const segments = part.text.split(/(\[(?:图片|视频):[^\]]+\])/g);
                    return (
                      <span key={i}>
                        {segments.map((seg, j) => {
                          const m = seg.match(/^\[(图片|视频):([^\]]+)\]$/);
                          if (m) {
                            const tag = m[1];
                            const url = m[2];
                            if (tag === "视频") {
                              return (
                                <video key={j} src={url} controls className="max-w-full max-h-48 border-[3px] shadow-md mb-2" />
                              );
                            }
                            const index = register(url);
                            return <img key={j} src={url} onClick={() => open(index)} className="max-w-full max-h-48 border-[3px] shadow-md mb-2 cursor-zoom-in" alt="图片" />;
                          }
                          return seg ? <span key={j}>{seg}</span> : null;
                        })}
                      </span>
                    );
                  }

                  return (
                    <ReactMarkdown
                      key={i}
                      remarkPlugins={[remarkGfm]}
                      rehypePlugins={[rehypeRaw]}
                      components={markdownComponents}
                    >
                      {part.text}
                    </ReactMarkdown>
                  );
                }
                if (part.type === "file" && part.mediaType?.startsWith("image/")) {
                  return (
                    <div key={i} className="mb-2">
                      <img src={(part as any).data} alt={(part as any).name || "图片"} className="max-w-full max-h-48 border-[3px] shadow-md" />
                    </div>
                  );
                }
                if (isReasoningUIPart(part)) {
                  return (
                    <details key={i} open={isLoading} className="not-prose mb-2 text-xs opacity-70">
                      <summary className="cursor-pointer hover:opacity-100 transition-opacity">
                        [思考过程]
                      </summary>
                      <div className="mt-1 pl-3 border-l-2 border-current/20 whitespace-pre-wrap italic">
                        {part.text}
                      </div>
                    </details>
                  );
                }
                if (part.type && isToolUIPart(part)) {
                  const toolPart = part as { toolName: string; state: string; output: string; input?: unknown; approval?: { id: string; approved?: boolean } };
                  const name = getToolName(part);
                  if (toolPart.state === "approval-requested" && toolPart.approval?.id) {
                    return <ApprovalCard key={i} name={name} input={toolPart.input} approvalId={toolPart.approval.id} onApproval={canApprove ? onApproval : undefined} onAllowAll={canApprove ? onAllowAll : undefined} />;
                  }
                  if (toolPart.state === "approval-responded") {
                    const ok = toolPart.approval?.approved;
                    return (
                      <span key={i} className={`text-xs font-mono ${ok ? "text-muted-foreground/50" : "text-destructive"}`}>
                        [{name} · {ok ? "已允许" : "已拒绝"}]
                      </span>
                    );
                  }
                  if (name === "generateXiaohongshuNote" && toolPart.state === "output-available") {
                    try {
                      const output = JSON.parse(toolPart.output);
                      if (output?.ok && output?.taskId) {
                        return <NotePreviewCard key={i} taskId={output.taskId} />;
                      }
                    } catch { /* fall through to tool label */ }
                  }
                  return <span key={i} className="text-xs text-muted-foreground/70">[{name} · {toolPart.state === "output-available" ? "已完成" : toolPart.state === "output-error" ? "执行失败" : toolPart.state === "output-denied" ? "已拒绝" : "准备操作，尚未执行"}]</span>;
                }
                return null;
              })}
            </div>
            {msg.role !== "user" && !isLoading && (
              <div className="flex justify-between items-start mt-2">
                <div>
                  {meta?.usage ? (
                    <div className="flex items-center gap-1 text-[11px] font-mono whitespace-nowrap">
                      <span style={{ color: modelDisplay.color }}>
                        {modelDisplay.label}
                      </span>
                      <span className="text-muted-foreground/30">·</span>
                      <span className="text-muted-foreground/50">
                        {formatTokens(meta.usage.totalTokens ?? 0)} tokens
                      </span>
                      <span className="text-muted-foreground/30">·</span>
                      <span className="text-muted-foreground/50">
                        ¥{calculateCost(modelName, meta.usage.inputTokens ?? 0, meta.usage.outputTokens ?? 0).toFixed(4)}
                      </span>
                    </div>
                  ) : (
                    <span />
                  )}
                  {meta?.classifyUsage?.totalTokens ? (
                    <div className="flex items-center gap-1 text-[11px] font-mono mt-0.5">
                      <span className="text-muted-foreground/30">└</span>
                      <span className="text-muted-foreground/50">classify</span>
                      <span className="text-muted-foreground/30">·</span>
                      <span className="text-muted-foreground/50">
                        {formatTokens(meta.classifyUsage.totalTokens)} tokens
                      </span>
                      <span className="text-muted-foreground/30">·</span>
                      <span className="text-muted-foreground/50">
                        ¥{calculateCost(classifyName, meta.classifyUsage.inputTokens, meta.classifyUsage.outputTokens).toFixed(4)}
                      </span>
                    </div>
                  ) : null}
                </div>
                <TooltipIcon
                  icon={
                    saveState === "loading" ? <LoaderCircle className="size-6 p-0.5 animate-spin" /> :
                    saveState === "success" ? <Check className="size-6 p-0.5" /> :
                    saveState === "error" ? <X className="size-6 p-0.5" /> :
                    <BookmarkPlus className="size-6 p-0.5" />
                  }
                  label={
                    saveState === "loading" ? "保存中…" :
                    saveState === "success" ? "已保存" :
                    saveState === "error" ? "保存失败" :
                    "记入知识库"
                  }
                  onClick={handleSave}
                  clickable={saveState === "idle"}
                />
              </div>
            )}
          </div>
        </div>
        {msg.role === "user" && (
          <div className="shrink-0 w-8 h-8 bg-pink text-white flex items-center justify-center text-[10px] font-mono font-bold mt-0.5 border-2">
            ME
          </div>
        )}
      </div>
    </div>
  );
}

export default memo(MessageItem);

function summarizeInput(input: unknown): string {
  if (input == null) return "";
  try {
    const s = typeof input === "string" ? input : JSON.stringify(input);
    return s;
  } catch {
    return String(input);
  }
}

function ApprovalCard({
  name,
  input,
  approvalId,
  onApproval,
  onAllowAll,
}: {
  name: string;
  input: unknown;
  approvalId: string;
  onApproval?: ChatAddToolApproveResponseFunction;
  onAllowAll?: () => void;
}) {
  const [handled, setHandled] = useState<"approved" | "rejected" | null>(null);
  const summary = useMemo(() => summarizeInput(input), [input]);

  const respond = (approved: boolean) => {
    if (handled || !onApproval) return;
    setHandled(approved ? "approved" : "rejected");
    onApproval?.({
      id: approvalId,
      approved,
      ...(approved ? {} : { reason: "用户拒绝" }),
    });
  };

  return (
    <div className="not-prose my-2 border-[3px] border-yellow bg-card shadow-md p-3">
      <div className="text-xs font-mono font-bold mb-1">⚠ 待确认操作：{name}</div>
      {summary && (
        <div className="text-xs font-mono text-muted-foreground/70 whitespace-pre-wrap break-all mb-2 max-h-32 overflow-y-auto">
          {summary}
        </div>
      )}
      <div className="flex gap-2">
        <button type="button" disabled={!!handled || !onAllowAll} onClick={onAllowAll}
          className="brutal-btn bg-blue text-white px-3 py-0.5 text-xs font-mono font-bold cursor-pointer disabled:opacity-40">
          允许后续所有操作
        </button>
        <button
          type="button"
          disabled={!!handled || !onApproval}
          onClick={() => respond(true)}
          className="brutal-btn bg-lime text-white px-3 py-0.5 text-xs font-mono font-bold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
        >
          允许
        </button>
        <button
          type="button"
          disabled={!!handled || !onApproval}
          onClick={() => respond(false)}
          className="brutal-btn bg-destructive text-white px-3 py-0.5 text-xs font-mono font-bold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
        >
          拒绝
        </button>
      </div>
    </div>
  );
}
