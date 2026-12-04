"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { X, Send, RotateCcw } from "lucide-react";
import type { StreetNpc } from "../../lib/neighborhood";
import { NPC_MAX_MESSAGE_LEN } from "../../lib/neighborhood";

export interface NpcChatMsg {
  role: "user" | "assistant";
  content: string;
}

/** 首次打开的本地招呼（不调模型） */
export const NPC_GREETINGS: Record<StreetNpc["audience"], string> = {
  students: "老板好呀～我下课路过，闻着挺香的，这家是新开的吗？",
  workers: "老板你好，我就在旁边楼里上班，中午经常发愁吃啥。",
  residents: "老板好，我就住这附近小区，家里不想做饭的时候就点外卖。",
  shoppers: "老板你好，我今天过来逛街，随便看看街上有什么吃的。",
  other: "老板你好，路过顺便看看。",
};

const AUDIENCE_NOTE: Record<StreetNpc["audience"], string> = {
  students: "模拟身份 · 附近大学生",
  workers: "模拟身份 · 附近上班族",
  residents: "模拟身份 · 周边居民",
  shoppers: "模拟身份 · 商圈顾客",
  other: "模拟身份 · 附近路人",
};

interface NpcChatPanelProps {
  npc: StreetNpc;
  messages: NpcChatMsg[];
  sending: boolean;
  error: string | null;
  onClose: () => void;
  onSend: (text: string) => void;
  onRetry: () => void;
}

/** 路人聊天侧栏：会话消息由父层按 NPC ID 保留（仅当前页面会话，不持久化） */
export default function NpcChatPanel({ npc, messages, sending, error, onClose, onSend, onRetry }: NpcChatPanelProps) {
  const [input, setInput] = useState("");
  const listRef = useRef<HTMLDivElement>(null);

  // 新消息自动滚到底
  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length, sending, error]);

  const submit = () => {
    const text = input.trim().slice(0, NPC_MAX_MESSAGE_LEN);
    if (!text || sending) return;
    setInput("");
    onSend(text);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      submit();
    }
  };

  return (
    <div className="absolute inset-0 z-30 flex justify-end bg-black/20" onClick={onClose}>
      <div
        className="brutal bg-card border-l-[3px] border-border w-full sm:max-w-sm h-full flex flex-col pointer-events-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-2 px-3 py-2 border-b-2 border-border shrink-0">
          <div className="min-w-0">
            <div className="text-sm font-black font-heading truncate">{npc.label}</div>
            <div className="text-[10px] font-mono text-muted-foreground truncate">{AUDIENCE_NOTE[npc.audience]}</div>
          </div>
          <button onClick={onClose} className="brutal-btn p-1 bg-card shrink-0" aria-label="关闭聊天">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div ref={listRef} className="flex-1 overflow-auto px-3 py-3 space-y-2">
          {messages.map((m, i) => (
            <div key={i} className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}>
              <div
                className={`max-w-[85%] px-2.5 py-1.5 text-sm whitespace-pre-wrap break-words ${
                  m.role === "user" ? "brutal-chip bg-primary text-primary-foreground" : "brutal-chip bg-muted"
                }`}
              >
                {m.content}
              </div>
            </div>
          ))}
          {sending && (
            <div className="flex justify-start">
              <div className="brutal-chip bg-muted px-2.5 py-1.5 text-sm text-muted-foreground">路人正在回话…</div>
            </div>
          )}
          {error && (
            <div className="brutal bg-orange-soft p-2.5 text-xs space-y-2">
              <div>{error}</div>
              <button onClick={onRetry} className="brutal-btn px-2 py-1 text-xs font-bold bg-card inline-flex items-center gap-1">
                <RotateCcw className="w-3 h-3" /> 重试
              </button>
            </div>
          )}
        </div>

        <div className="px-3 pb-2 pt-1 border-t-2 border-border shrink-0 space-y-2">
          <p className="text-[10px] text-muted-foreground leading-relaxed">
            AI 模拟路人反馈，仅供经营参考，不代表真实个人或真实店铺数据。
          </p>
          <div className="flex gap-2 items-end">
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value.slice(0, NPC_MAX_MESSAGE_LEN))}
              onKeyDown={onKeyDown}
              placeholder={sending ? "等待回复…" : "问问 TA 的口味和价格偏好（Enter 发送）"}
              rows={2}
              disabled={sending}
              maxLength={NPC_MAX_MESSAGE_LEN}
              aria-label={`对${npc.label}说话`}
              className="flex-1 px-2 py-1.5 text-sm border-2 border-border bg-card resize-none disabled:opacity-60"
            />
            <button
              onClick={submit}
              disabled={sending || !input.trim()}
              className="brutal-btn px-3 py-2 text-xs font-black bg-primary text-primary-foreground inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <Send className="w-3.5 h-3.5" /> 发送
            </button>
          </div>
          <div className="text-right text-[10px] font-mono text-muted-foreground">
            {input.length}/{NPC_MAX_MESSAGE_LEN}
          </div>
        </div>
      </div>
    </div>
  );
}
