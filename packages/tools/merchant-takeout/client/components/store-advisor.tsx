"use client";

import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { X, Send, RotateCcw, Bot, Trash2, Loader2 } from "lucide-react";
import { toast } from "sonner";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { BASE } from "../../../client/base";
import type { AdvisorMessage, StoreAdvisorConversation } from "../../lib/advisor-store";

interface StoreAdvisorProps {
  storeId: string;
  storeName: string;
}

interface ConversationResponse {
  ok: boolean;
  conversation?: StoreAdvisorConversation | null;
  error?: string;
}

// 与 lib/advisor ADVISOR_MAX_MESSAGE_LEN 一致（服务端兜底钳制，客户端仅计数展示）
const MAX_MESSAGE_LEN = 1000;

/** 待确认的用户消息（乐观展示：sending → failed 可重试；成功后被服务端会话替换） */
interface PendingMessage {
  content: string;
  status: "sending" | "failed";
}

/**
 * 开店 AI 助手：所有工作台视图右下角悬浮入口，桌面右侧栏 / 手机全屏。
 * 会话按店铺持久化；打开即单次幂等 POST checkup（已有会话直接返回，空会话生成体检）；
 * 消息 Markdown 渲染（助手）+ 气泡 block/min-w-0 防 inline-flex 溢出；只给建议不修改数据。
 */
export default function StoreAdvisor({ storeId, storeName }: StoreAdvisorProps) {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<AdvisorMessage[]>([]);
  const [loading, setLoading] = useState(false); // 初始加载 / 体检
  const [sending, setSending] = useState(false);
  const [pending, setPending] = useState<PendingMessage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const listRef = useRef<HTMLDivElement>(null);

  // 打开时单次幂等 checkup：已有会话立即返回，空会话生成体检（省一次 GET 往返）
  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${BASE}/api/tools/merchant-takeout/advisor`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ storeId, action: "checkup" }),
      });
      const data = (await res.json()) as ConversationResponse;
      if (!res.ok || !data.ok) throw new Error(data.error || "加载失败");
      setMessages(data.conversation?.messages ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "加载失败");
    } finally {
      setLoading(false);
    }
  }, [storeId]);

  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length, loading, sending, pending, error]);

  const post = useCallback(
    async (message: string) => {
      setSending(true);
      setPending({ content: message, status: "sending" });
      setError(null);
      try {
        const res = await fetch(`${BASE}/api/tools/merchant-takeout/advisor`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ storeId, message }),
        });
        const data = (await res.json()) as ConversationResponse;
        if (!res.ok || !data.ok) throw new Error(data.error || "发送失败");
        setMessages(data.conversation?.messages ?? []);
        setPending(null);
      } catch (e) {
        setPending({ content: message, status: "failed" });
        setError(e instanceof Error ? e.message : "发送失败");
      } finally {
        setSending(false);
      }
    },
    [storeId],
  );

  const submit = () => {
    const text = input.trim().slice(0, MAX_MESSAGE_LEN);
    if (!text || sending || loading) return;
    setInput("");
    void post(text);
  };

  // 失败重试：有失败消息则重发该消息；否则重新执行加载/体检
  const retry = () => {
    if (sending) return;
    if (pending?.status === "failed") void post(pending.content);
    else void load();
  };

  const clear = async () => {
    if (!window.confirm("清空与开店助手的全部对话？清空后将重新生成体检报告。")) return;
    try {
      const res = await fetch(`${BASE}/api/tools/merchant-takeout/advisor?storeId=${storeId}`, { method: "DELETE" });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || "清空失败");
      toast("🟢 对话已清空");
      setPending(null);
      await load();
    } catch (e) {
      toast(`🔴 ${e instanceof Error ? e.message : "清空失败"}`);
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      submit();
    }
  };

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
                <button onClick={() => void clear()} className="brutal-btn p-1 bg-card" aria-label="清空对话" title="清空对话">
                  <Trash2 className="w-4 h-4" />
                </button>
                <button onClick={() => setOpen(false)} className="brutal-btn p-1 bg-card" aria-label="关闭助手">
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div ref={listRef} className="flex-1 overflow-auto px-3 py-3 space-y-2">
              {loading && (
                <div className="flex justify-start">
                  <div className="brutal-chip bg-muted px-2.5 py-1.5 text-sm text-muted-foreground inline-flex items-center gap-1.5">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" /> 正在体检店铺数据…
                  </div>
                </div>
              )}
              {messages.map((m) => (
                <div key={m.id} className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}>
                  {m.role === "user" ? (
                    // 用户消息纯文本；block + min-w-0 覆盖 brutal-chip 的 inline-flex（防长文本横向溢出）
                    <div className="brutal-chip bg-primary text-primary-foreground block min-w-0 max-w-[85%] px-2.5 py-1.5 text-sm whitespace-pre-wrap break-words">
                      {m.content}
                    </div>
                  ) : (
                    // 助手消息 Markdown：关键数字加粗/列表有重点；表格与代码块单独横向滚动
                    <div className="brutal-chip bg-muted block min-w-0 max-w-[85%] px-2.5 py-1.5 prose prose-sm max-w-none overflow-hidden">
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
                        {m.content}
                      </ReactMarkdown>
                    </div>
                  )}
                </div>
              ))}

              {/* 乐观用户气泡：发送中立即可见，失败保留可重试 */}
              {pending && (
                <div className="flex justify-end">
                  <div className="brutal-chip bg-primary text-primary-foreground block min-w-0 max-w-[85%] px-2.5 py-1.5 text-sm whitespace-pre-wrap break-words opacity-80">
                    {pending.content}
                    <div className="text-[10px] font-bold mt-0.5 text-primary-foreground/70">
                      {pending.status === "sending" ? "发送中…" : "发送失败"}
                    </div>
                  </div>
                </div>
              )}
              {sending && pending?.status === "sending" && (
                <div className="flex justify-start">
                  <div className="brutal-chip bg-muted px-2.5 py-1.5 text-sm text-muted-foreground inline-flex items-center gap-1.5">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" /> 助手正在分析…
                  </div>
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
                  placeholder={sending ? "等待回复…" : "问点什么（如：我最该优化什么？定价合理吗？）"}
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
    </>
  );
}
