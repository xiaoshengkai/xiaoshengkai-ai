"use client";

import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { X, Send, RotateCcw, Bot, Trash2, Loader2 } from "lucide-react";
import { toast } from "sonner";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { BASE } from "../../../client/base";
import { useToolsUi } from "../../../client/ui";
import type { AdvisorMessage, StoreAdvisorConversation } from "../../lib/advisor-store";
import { merchantErrorMessage, useMerchantApi } from "./api";

interface StoreAdvisorProps {
  storeId: string;
  storeName: string;
}

// 与 lib/advisor ADVISOR_MAX_MESSAGE_LEN 一致（服务端兜底钳制，客户端仅计数展示）
const MAX_MESSAGE_LEN = 1000;

/** 待确认的用户消息（乐观展示；失败标记可重发，成功后被服务端会话替换） */
interface PendingMessage {
  content: string;
  status: "sending" | "failed";
}

/** SSE 事件（每行 data: JSON） */
type AdvisorEvent =
  | { type: "delta"; text: string }
  | { type: "done"; conversation: StoreAdvisorConversation }
  | { type: "error"; error: string };

/**
 * 开店 AI 助手：全视图右下角悬浮入口，桌面右侧栏 / 手机全屏。
 * 真实流式打字（SSE delta → requestAnimationFrame 合并渲染）；reasoning 思考不展示；
 * Markdown 渲染 + 气泡防溢出；清空用统一 ConfirmDialog（失败恢复原消息）；只给建议不修改数据。
 */
export default function StoreAdvisor({ storeId, storeName }: StoreAdvisorProps) {
  const { ConfirmDialog } = useToolsUi();
  const api = useMerchantApi();
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<AdvisorMessage[]>([]);
  const [loading, setLoading] = useState(false); // 初始加载 / 体检
  const [sending, setSending] = useState(false);
  const [pending, setPending] = useState<PendingMessage | null>(null);
  const [streaming, setStreaming] = useState<string | null>(null); // null=非流式；""=分析中；非空=正文逐增
  const [error, setError] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [clearConfirm, setClearConfirm] = useState(false);
  const [clearBusy, setClearBusy] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const requestRef = useRef<AbortController | null>(null);
  const loadingRef = useRef(false);

  // 消费 SSE 流：delta 增量经 rAF 合并渲染；done 替换为持久化会话；error 抛错由调用方处理
  const consumeStream = useCallback(async (body: ReadableStream<Uint8Array>): Promise<void> => {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let acc = "";
    let raf = 0;
    const flush = () => {
      raf = 0;
      setStreaming(acc);
    };
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const blocks = buffer.split("\n\n");
        buffer = blocks.pop() ?? "";
        for (const block of blocks) {
          const line = block.trim();
          if (!line.startsWith("data:")) continue;
          let event: AdvisorEvent;
          try {
            event = JSON.parse(line.slice(5).trim()) as AdvisorEvent;
          } catch {
            continue; // 容错：忽略无法解析的事件块
          }
          if (event.type === "delta") {
            acc += event.text;
            if (!raf) raf = requestAnimationFrame(flush);
          } else if (event.type === "done") {
            if (raf) cancelAnimationFrame(raf);
            setMessages(event.conversation?.messages ?? []);
            setPending(null);
            setStreaming(null);
            return;
          } else if (event.type === "error") {
            throw new Error(event.error || "发送失败");
          }
        }
      }
      throw new Error("连接中断，请重试");
    } finally {
      if (raf) cancelAnimationFrame(raf);
      try {
        await reader.cancel();
      } catch {
        /* 已释放 */
      }
    }
  }, []);

  // 打开时单次幂等 checkup：已有会话直接返回，空会话流式生成体检
  const load = useCallback(async () => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    const controller = new AbortController();
    requestRef.current?.abort();
    requestRef.current = controller;
    setLoading(true);
    setError(null);
    setStreaming("");
    try {
      const res = await api(`${BASE}/api/tools/merchant-takeout/advisor`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ storeId, action: "checkup" }),
        signal: controller.signal,
      });
      if (!res.ok || !res.body) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || "加载失败");
      }
      await consumeStream(res.body);
    } catch (e) {
      if (controller.signal.aborted) return;
      setError(merchantErrorMessage(e, "加载失败"));
      setStreaming(null);
    } finally {
      if (requestRef.current === controller) {
        requestRef.current = null;
        loadingRef.current = false;
        if (!controller.signal.aborted) setLoading(false);
      }
    }
  }, [api, storeId, consumeStream]);

  useEffect(() => {
    if (open) void load();
    else {
      requestRef.current?.abort();
      requestRef.current = null;
      loadingRef.current = false;
      setLoading(false);
      setSending(false);
      setStreaming(null);
      setPending((current) => current?.status === "sending" ? { ...current, status: "failed" } : current);
    }
  }, [open, load]);

  useEffect(() => () => requestRef.current?.abort(), []);

  // 流式正文变化时自动滚底
  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length, loading, sending, pending, streaming, error]);

  const post = useCallback(
    async (message: string) => {
      const controller = new AbortController();
      requestRef.current?.abort();
      requestRef.current = controller;
      setSending(true);
      setPending({ content: message, status: "sending" });
      setError(null);
      setStreaming("");
      try {
        const res = await api(`${BASE}/api/tools/merchant-takeout/advisor`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ storeId, message }),
          signal: controller.signal,
        });
        if (!res.ok || !res.body) {
          const data = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(data.error || "发送失败");
        }
        await consumeStream(res.body);
      } catch (e) {
        if (controller.signal.aborted) return;
        setPending({ content: message, status: "failed" });
        setStreaming(null);
        setError(merchantErrorMessage(e, "发送失败"));
      } finally {
        if (requestRef.current === controller) requestRef.current = null;
        if (!controller.signal.aborted) setSending(false);
      }
    },
    [api, storeId, consumeStream],
  );

  const submit = () => {
    const text = input.trim().slice(0, MAX_MESSAGE_LEN);
    if (!text || sending || loading) return;
    setInput("");
    void post(text);
  };

  // 失败重试：有失败消息则重发该消息；否则重新执行加载/体检
  const retry = () => {
    if (sending || loading) return;
    if (pending?.status === "failed") void post(pending.content);
    else void load();
  };

  // 清空：确认后立即清空页面 → DELETE → 流式新体检；DELETE 失败恢复原消息
  const doClear = useCallback(async () => {
    if (clearBusy || sending || loading) return;
    setClearBusy(true);
    setClearConfirm(false);
    const snapshot = messages;
    setMessages([]);
    setPending(null);
    setStreaming(null);
    setError(null);
    try {
      requestRef.current?.abort();
      requestRef.current = null;
      loadingRef.current = false;
      const res = await api(`${BASE}/api/tools/merchant-takeout/advisor?storeId=${storeId}`, { method: "DELETE" });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) throw new Error(data.error || "清空失败");
      toast("🟢 对话已清空");
      await load();
    } catch (e) {
      setMessages(snapshot); // 删除失败：恢复原消息
      setStreaming(null);
      const message = merchantErrorMessage(e, "清空失败");
      setError(message);
      if (message) toast(`🔴 ${message}`);
    } finally {
      setClearBusy(false);
    }
  }, [api, clearBusy, sending, loading, messages, storeId, load]);

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      submit();
    }
  };

  // 助手 Markdown 气泡（不用 brutal-chip：避开 inline-flex 溢出与全局等宽粗体）
  const AssistantBubble = ({ content }: { content: string }) => (
    <div className="max-w-[85%] min-w-0 overflow-hidden border-2 border-border bg-muted/60 px-3 py-2 shadow-[var(--shadow-sm)]">
      <div className="prose prose-sm max-w-none break-words text-foreground [&_p]:my-1 [&_p:first-child]:mt-0 [&_p:last-child]:mb-0 [&_ul]:my-1.5 [&_ul]:pl-5 [&_ol]:my-1.5 [&_ol]:pl-5 [&_li]:my-0.5 [&_strong]:font-black [&_a]:break-all [&_a]:text-primary [&_a]:underline [&_h1]:text-base [&_h1]:font-black [&_h2]:text-sm [&_h2]:font-black [&_h3]:text-xs [&_h3]:font-bold [&_h2,&_h3,&_h1]:my-2 [&_pre]:overflow-x-auto [&_pre]:text-xs [&_code]:text-xs [&_table]:text-xs [&_blockquote]:my-1.5 [&_blockquote]:border-l-2 [&_blockquote]:border-border [&_blockquote]:pl-2 [&_blockquote]:text-muted-foreground">
        <ReactMarkdown
          remarkPlugins={[remarkGfm]}
          components={{
            a: (props) => <a {...props} className="break-all" target="_blank" rel="noreferrer" />,
            pre: (props) => <pre {...props} className="overflow-x-auto" />,
            table: (props) => (
              <div className="overflow-x-auto">
                <table {...props} />
              </div>
            ),
          }}
        >
          {content}
        </ReactMarkdown>
      </div>
    </div>
  );

  return (
    <>
      {/* 悬浮入口 */}
      <button
        onClick={() => setOpen(true)}
        className="fixed bottom-4 right-4 z-40 brutal-btn inline-flex items-center gap-1.5 px-3 py-2 text-xs font-black bg-primary text-primary-foreground shadow-lg"
        aria-label="打开开店 AI 助手"
      >
        <Bot className="w-4 h-4" /> 开店 AI 助手
      </button>

      {/* 侧栏（打开时遮罩阻断底层交互，含 3D 场景） */}
      {open && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/20" onClick={() => setOpen(false)}>
          <div
            className="brutal bg-card border-l-[3px] border-border w-full sm:max-w-[400px] h-full flex flex-col pointer-events-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2 px-3 py-2 border-b-2 border-border shrink-0">
              <div className="min-w-0">
                <div className="text-sm font-black font-heading truncate">开店 AI 助手</div>
                <div className="text-[10px] text-muted-foreground truncate">{storeName || "我的外卖店"} · 基于当前模拟数据，仅供经营决策参考</div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  onClick={() => setClearConfirm(true)}
                  disabled={clearBusy || sending || loading || messages.length === 0}
                  className="brutal-btn p-1 bg-card disabled:opacity-40"
                  aria-label="清空对话"
                  title="清空对话"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
                <button onClick={() => setOpen(false)} className="brutal-btn p-1 bg-card" aria-label="关闭助手">
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div ref={listRef} className="flex-1 overflow-auto px-3 py-3 space-y-2">
              {messages.map((m) => (
                <div key={m.id} className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}>
                  {m.role === "user" ? (
                    <div className="max-w-[85%] min-w-0 px-2.5 py-1.5 text-sm whitespace-pre-wrap break-words border-2 border-border bg-primary text-primary-foreground shadow-[var(--shadow-sm)]">
                      {m.content}
                    </div>
                  ) : (
                    <AssistantBubble content={m.content} />
                  )}
                </div>
              ))}

              {/* 乐观用户气泡：发送中正常显示（不标注状态），失败才标记 */}
              {pending && (
                <div className="flex justify-end">
                  <div className="max-w-[85%] min-w-0 px-2.5 py-1.5 text-sm whitespace-pre-wrap break-words border-2 border-border bg-primary text-primary-foreground shadow-[var(--shadow-sm)] opacity-80">
                    {pending.content}
                    {pending.status === "failed" && (
                      <div className="text-[10px] font-bold mt-0.5 text-primary-foreground/70">发送失败</div>
                    )}
                  </div>
                </div>
              )}

              {/* 分析指示器：在用户消息/流式气泡之后（不在最顶部） */}
              {(loading || sending) && (streaming === null || streaming === "") && (
                <div className="flex justify-start">
                  <div className="brutal-chip bg-muted px-2.5 py-1.5 text-sm text-muted-foreground inline-flex items-center gap-1.5">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" /> {loading ? "正在体检店铺数据…" : "助手正在分析…"}
                  </div>
                </div>
              )}

              {/* 流式正文（未闭合 Markdown 标记由后续 token 自动补全样式） */}
              {streaming !== null && streaming.length > 0 && (
                <div className="flex justify-start">
                  <AssistantBubble content={streaming} />
                </div>
              )}

              {error && (
                <div className="brutal bg-orange-soft p-2.5 text-xs space-y-2">
                  <div>{error}</div>
                  <button
                    onClick={retry}
                    disabled={sending || loading}
                    className="brutal-btn px-2 py-1 text-xs font-bold bg-card inline-flex items-center gap-1 disabled:opacity-50"
                  >
                    <RotateCcw className="w-3 h-3" /> {pending?.status === "failed" ? "重发消息" : "重新体检"}
                  </button>
                </div>
              )}
            </div>

            <div className="px-3 pb-2 pt-1 border-t-2 border-border shrink-0 space-y-2">
              <div className="flex gap-2 items-end">
                <textarea
                  value={input}
                  onChange={(e) => setInput(e.target.value.slice(0, MAX_MESSAGE_LEN))}
                  onKeyDown={onKeyDown}
                  placeholder={sending || loading ? "等待回复…" : "问点什么（如：我最该优化什么？定价合理吗？）"}
                  rows={2}
                  disabled={sending || loading}
                  maxLength={MAX_MESSAGE_LEN}
                  aria-label="向开店助手提问"
                  className="flex-1 px-2 py-1.5 text-sm border-2 border-border bg-card resize-none disabled:opacity-60"
                />
                <button
                  onClick={submit}
                  disabled={sending || loading || !input.trim()}
                  className="brutal-btn px-3 py-2 text-xs font-black bg-primary text-primary-foreground inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  <Send className="w-3.5 h-3.5" /> 发送
                </button>
              </div>
              <div className="text-right text-[10px] font-mono text-muted-foreground">
                {input.length}/{MAX_MESSAGE_LEN}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 清空确认：统一 ConfirmDialog（替代 window.confirm） */}
      <ConfirmDialog
        open={clearConfirm}
        onOpenChange={(next) => {
          if (!next) setClearConfirm(false);
        }}
        title="清空助手对话"
        description="将删除该店铺与开店 AI 助手的全部对话。清空后会重新生成店铺体检，确定继续？"
        onConfirm={doClear}
      />
    </>
  );
}
