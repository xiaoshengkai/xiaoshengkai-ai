"use client";

type Mode = "chat" | "plan" | "build";

type PetMood =
  | "idle"
  | "thinking"
  | "talking"
  | "searching"
  | "planning"
  | "working"
  | "busy"
  | "worried";

interface DesktopPetProps {
  status: string;
  mode: Mode;
  webSearch: boolean;
  uploading: boolean;
}

function moodOf(status: string, mode: Mode, webSearch: boolean, uploading: boolean): PetMood {
  if (uploading) return "busy";
  if (status === "submitted") return "thinking";
  if (status === "streaming") return webSearch ? "searching" : "talking";
  if (status === "error") return "worried";
  if (mode === "plan") return "planning";
  if (mode === "build") return "working";
  return "idle";
}

const MOOD_LABEL: Record<PetMood, string> = {
  idle: "待命中",
  thinking: "思考中",
  talking: "回复中",
  searching: "联网搜索中",
  planning: "规划中",
  working: "干活中",
  busy: "上传中",
  worried: "出错了",
};

/** 小盛开桌宠：SVG/CSS 轻量实现，与 3D 店铺角色同 IP；仅宽屏浮动展示，不抢焦点 */
export default function DesktopPet({ status, mode, webSearch, uploading }: DesktopPetProps) {
  const mood = moodOf(status, mode, webSearch, uploading);
  const talking = mood === "talking";
  const thinking = mood === "thinking";

  return (
    <div
      className="hidden 2xl:flex pointer-events-none absolute bottom-40 right-6 z-10 flex-col items-center gap-1"
      aria-hidden="true"
    >
      <div className={mood === "idle" || mood === "planning" ? "pet-bob" : ""}>
        <svg viewBox="0 0 100 100" width="88" height="88" className="drop-shadow-[3px_3px_0_rgba(28,25,23,1)]">
          {/* 店长帽 */}
          <path d="M34 30 L66 30 L62 14 L38 14 Z" fill="#1c1917" stroke="#1c1917" strokeWidth="3" strokeLinejoin="round" />
          <rect x="30" y="26" width="40" height="5" fill="#1c1917" />

          {/* 身体 */}
          <rect x="22" y="28" width="56" height="52" rx="14" fill="#ffe135" stroke="#1c1917" strokeWidth="4" />

          {/* 眼睛 */}
          {mood === "thinking" || mood === "searching" ? (
            <>
              <circle cx="42" cy="48" r="5" fill="#1c1917" />
              <circle cx="58" cy="48" r="5" fill="#1c1917" />
              <circle cx="43" cy="47" r="1.6" fill="#fff" />
              <circle cx="59" cy="47" r="1.6" fill="#fff" />
            </>
          ) : mood === "worried" ? (
            <>
              <line x1="36" y1="42" x2="48" y2="45" stroke="#1c1917" strokeWidth="4" strokeLinecap="round" />
              <line x1="64" y1="42" x2="52" y2="45" stroke="#1c1917" strokeWidth="4" strokeLinecap="round" />
              <circle cx="42" cy="50" r="4" fill="#1c1917" />
              <circle cx="58" cy="50" r="4" fill="#1c1917" />
            </>
          ) : (
            <>
              <circle cx="42" cy="48" r="5" fill="#1c1917" />
              <circle cx="58" cy="48" r="5" fill="#1c1917" />
              <circle cx="43" cy="47" r="1.6" fill="#fff" />
              <circle cx="59" cy="47" r="1.6" fill="#fff" />
            </>
          )}

          {/* 嘴巴 */}
          {talking ? (
            <ellipse className="pet-mouth" cx="50" cy="63" rx="7" ry="6" fill="#1c1917" />
          ) : mood === "worried" ? (
            <path d="M42 66 Q50 60 58 66" fill="none" stroke="#1c1917" strokeWidth="3.5" strokeLinecap="round" />
          ) : mood === "busy" || mood === "working" ? (
            <line x1="44" y1="64" x2="56" y2="64" stroke="#1c1917" strokeWidth="3.5" strokeLinecap="round" />
          ) : thinking || mood === "planning" ? (
            <line x1="46" y1="64" x2="54" y2="64" stroke="#1c1917" strokeWidth="3.5" strokeLinecap="round" />
          ) : (
            <path d="M42 60 Q50 70 58 60" fill="none" stroke="#1c1917" strokeWidth="3.5" strokeLinecap="round" />
          )}

          {/* 思考气泡点 */}
          {thinking && (
            <>
              <circle cx="68" cy="20" r="2.5" fill="#1c1917" opacity="0.5" />
              <circle cx="74" cy="12" r="3" fill="#1c1917" opacity="0.75" />
              <circle cx="82" cy="4" r="3.5" fill="#1c1917" />
            </>
          )}
          {mood === "searching" && (
            <g stroke="#1c1917" strokeWidth="3" fill="none">
              <circle cx="72" cy="18" r="7" />
              <line x1="77" y1="23" x2="84" y2="30" strokeLinecap="round" />
            </g>
          )}
        </svg>
      </div>
      <span className="text-[10px] font-mono text-muted-foreground bg-background/80 px-1.5 py-0.5 border border-border">
        {MOOD_LABEL[mood]}
      </span>
    </div>
  );
}
