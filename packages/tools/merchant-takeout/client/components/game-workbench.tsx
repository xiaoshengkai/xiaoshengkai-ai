"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, X, Gamepad2, ClipboardList, RotateCcw, Store, Zap, Lightbulb } from "lucide-react";
import type { MerchantStore, MerchantLevelId } from "../../lib/types";
import { BASE } from "../../../client/base";
import { deriveStoreScene, FACILITIES, type FacilityJump } from "../../lib/store-scene";
import { buildStreetNpcs, npcIdentitySignature, resolveNpcAudience, NPC_MAX_TURNS, type StreetNpc } from "../../lib/neighborhood";
import { calculateProductCost } from "../../lib/materials";
import type { SceneProgress } from "../../lib/types";
import { getLevelMeta } from "../../lib/game";
import { LEVEL_ICONS } from "./level-icons";
import type { SaveStatus } from "./use-auto-save";
import { useMerchantApi } from "./api";
import { useNeighborhood } from "./use-neighborhood";
import NpcChatPanel, { NPC_GREETINGS, type NpcChatMsg } from "./npc-chat-panel";
import StoreScene3D, { type OrderStats } from "./store-scene-3d";
import { STATUS_META } from "./meta";
import { finishNpcRequest, isCurrentNpcRequest, isMerchantAuthError, updateNpcRequestState, type NpcRequestState } from "../../lib/client-state";
import DesignStudio, { designUrl } from './design-studio';
import type { DesignKind, DesignState } from '../../lib/design';

interface GameWorkbenchProps {
  store: MerchantStore;
  /** 关卡表单抽屉内容（由 workbench 传入，复用 LevelPage/LevelResult/BusinessResult） */
  drawer: ReactNode;
  saveStatus: SaveStatus;
  saveError: string | null;
  onOpenLevel: (level: MerchantLevelId) => void;
  onOpenResult: () => void;
  onCloseDrawer: () => void;
  onBackToList: () => void;
  onSwitchForm: () => void;
  onWebglError: () => void;
  onSceneProgress?: (updater: (prev: SceneProgress) => SceneProgress) => void;
}

function money(n: number | null | undefined): string {
  if (n === null || n === undefined || Number.isNaN(n)) return "—";
  return `¥${Math.round(n).toLocaleString("zh-CN")}`;
}

/** 设备信息面板数据（纯展示派生；组件内使用以访问订单统计） */
function makePanelInfo(orderStats: OrderStats) {
  return function panelInfo(store: MerchantStore, key: string): { title: string; rows: string[]; jump: FacilityJump } | null {
  const scene = deriveStoreScene(store);
  const loc = store.locations.find((l) => l.selected);
  const products = store.products;
  // 成本由物料配方派生（缺配方的商品按 0 展示，通关门禁另管）
  const costs = products.map((p) => calculateProductCost(p, store.materials));
  const avgCost = costs.length ? costs.reduce((s, c) => s + c.foodCost + c.lossCost, 0) / costs.length : 0;
  const avgLoss = costs.length ? costs.reduce((s, c) => s + c.lossCost, 0) / costs.length : 0;
  const avgPackaging = costs.length ? costs.reduce((s, c) => s + c.packagingCost, 0) / costs.length : 0;
  const avgPrice = products.length ? products.reduce((s, p) => s + p.price, 0) / products.length : 0;
  const staffCount = store.staffing.base.reduce((s, m) => s + (m.count || 0), 0);
  const staffCost = store.staffing.base.reduce((s, m) => s + (m.count || 0) * (m.monthlySalary || 0), 0);

  switch (key) {
    case "taskboard":
      return { title: "任务板", rows: [], jump: "tasks" };
    case "sign":
      return {
        title: "门头招牌",
        rows: [
          `店名：${store.profile.name || "未命名"}`,
          `品类：${store.profile.category || "未设置"}`,
          `城市：${store.profile.city || "未设置"}`,
          `状态：${STATUS_META[store.status]?.label ?? "模拟中"}`,
        ],
        jump: 1,
      };
    case "map":
      return {
        title: "选址地图",
        rows: [
          `配送半径：${loc?.deliveryRadius ? `${loc.deliveryRadius} km` : "待选址"}`,
          `年租金：${money(loc?.costs.annualRent)}`,
          `周边竞店：${loc?.competitorList?.length ?? 0} 家`,
        ],
        jump: 2,
      };
    case "fridge":
      return {
        title: "冰柜",
        rows: [
          `在售商品：${products.length} 个`,
          `平均食材成本：${money(avgCost)}/份`,
          `平均损耗率：${(avgLoss * 100).toFixed(1)}%`,
        ],
        jump: 4,
      };
    case "stove":
      return {
        title: "灶台/炸炉",
        rows: [
          `制作商品：${products.length} 个`,
          `平均客单价：${money(avgPrice)}`,
          `设备投入：${money(store.costs.oneTime.equipment)}`,
        ],
        jump: 4,
      };
    case "prep":
      return {
        title: "腌制台",
        rows: [
          `在售商品：${products.length} 个`,
          `平均食材成本：${money(avgCost)}/份`,
          `平均损耗率：${(avgLoss * 100).toFixed(1)}%`,
        ],
        jump: 4,
      };
    case "schedule":
      return {
        title: "排班板",
        rows: [`基础人员：${staffCount} 人`, `月人工成本：${money(staffCost)}`],
        jump: 3,
      };
    case "sink":
      return {
        title: "洗菜池",
        rows: [`平均损耗率：${(avgLoss * 100).toFixed(1)}%`, "保持食材新鲜，损耗越低利润越稳"],
        jump: "none",
      };
    case "menu":
      return {
        title: "今日菜单",
        rows: products.length
          ? products.slice(0, 6).map((p) => `${p.name}　¥${p.price}`)
          : ["还没有上架商品"],
        jump: 4,
      };
    case "cashier":
      return {
        title: "收银打包台",
        rows: [
          `待打包：${orderStats.packing} 单`,
          `待骑手取餐：${orderStats.waitingPickup} 单`,
          `单均包装耗材：约 ${money(avgPackaging)}`,
        ],
        jump: 4,
      };
    case "terminal":
      return {
        title: "接单终端",
        rows: [
          `制作中：${orderStats.making} 单`,
          `待打包：${orderStats.packing} 单`,
          `待取餐：${orderStats.waitingPickup} 单`,
          `在场骑手：${orderStats.riders} 人`,
          `平台扣点：${store.platformRules.commissionRate != null ? `${(store.platformRules.commissionRate * 100).toFixed(1)}%` : "待确认"}`,
          `活动方案：${store.activities.list.length} 个`,
        ],
        jump: 5,
      };
    case "window":
      return {
        title: "出餐口",
        rows: [
          `制作中：${orderStats.making} 单`,
          `待打包：${orderStats.packing} 单`,
          `待骑手取餐：${orderStats.waitingPickup} 单`,
          `在场骑手：${orderStats.riders} 人`,
        ],
        jump: "none",
      };
    case "warehouse":
      return {
        title: "仓库",
        rows: [
          `首批原料：${money(store.costs.oneTime.initialInventory)}`,
          `单均食材+损耗：约 ${money(avgCost)}`,
        ],
        jump: 3,
      };
    case "toilet":
      return {
        title: "厕所",
        rows: [`平均损耗率：${(avgLoss * 100).toFixed(1)}%`, "保持卫生，减少食材损耗"],
        jump: "none",
      };
    case "lamp":
      return { title: "吊灯", rows: [], jump: "none" };
    default:
      return { title: "设施", rows: [], jump: "none" };
  }
  };
}

export default function GameWorkbench({
  store,
  drawer,
  saveStatus,
  saveError,
  onOpenLevel,
  onOpenResult,
  onCloseDrawer,
  onBackToList,
  onSwitchForm,
  onWebglError,
  onSceneProgress,
}: GameWorkbenchProps) {
  const [panelKey, setPanelKey] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [orderStats, setOrderStats] = useState<OrderStats>({ making: 0, packing: 0, waitingPickup: 0, riders: 0 });
  const [showHint, setShowHint] = useState(true);
  const [exterior, setExterior] = useState(false);
  const [audioOn, setAudioOn] = useState(false);
  const api = useMerchantApi();
  const [designKind, setDesignKind] = useState<DesignKind | null>(null);
  const [publishedSign, setPublishedSign] = useState<string | undefined>();
  const refreshSign = async () => {
    try {
      const response = await api(designUrl(store.id, 'sign'), { cache: 'no-store' });
      const data = await response.json();
      if (response.ok && data.ok) {
        const state = data.state as DesignState;
        setPublishedSign(state.publishedId ? designUrl(store.id, 'sign', state.publishedId) : undefined);
      }
    } catch { /* 已发布贴图加载失败时保留原招牌 */ }
  };
  useEffect(() => { void refreshSign(); }, [store.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const refresh = () => void refreshSign();
    window.addEventListener('mt-design-published', refresh);
    return () => window.removeEventListener('mt-design-published', refresh);
  }, [store.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const nb = useNeighborhood(store);
  const scene = deriveStoreScene(store);
  const drawerOpen = drawer !== null;

  /* ── 街区路人（身份 = 已确认客群优先，否则 POI 推断；仅当前会话内存态） ── */
  const location = store.locations.find((l) => l.selected);
  const locSig = location ? `${location.id}:${location.lng}:${location.lat}` : "";
  const audienceSig = JSON.stringify(store.profile.audience ?? null);
  // ponytail: poi/poiStats 微调不重建路人（身份分布粗粒度即可），选址或客群确认才重算
  const streetNpcs = useMemo(
    () => buildStreetNpcs(resolveNpcAudience(store, location)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [locSig, audienceSig],
  );

  /* ── 路人聊天（按 NPC ID 保留当前页面会话，不持久化、不改经营数据） ── */
  const [activeNpc, setActiveNpc] = useState<StreetNpc | null>(null);
  const [chats, setChats] = useState<Record<string, NpcChatMsg[]>>({});
  const [chatRequests, setChatRequests] = useState<Record<string, NpcRequestState>>({});
  const chatGenerations = useRef<Record<string, number>>({});
  const chatControllers = useRef<Record<string, AbortController>>({});
  const npcSignatures = useRef<Record<string, string>>({});
  const previousNpcSignatures = useRef<Record<string, string>>({});
  const currentNpcSignatures = Object.fromEntries(streetNpcs.map((npc) => [npc.id, npcIdentitySignature(npc)]));
  npcSignatures.current = currentNpcSignatures;

  useEffect(() => {
    const changedIds = streetNpcs
      .filter((npc) => previousNpcSignatures.current[npc.id] && previousNpcSignatures.current[npc.id] !== currentNpcSignatures[npc.id])
      .map((npc) => npc.id);
    previousNpcSignatures.current = currentNpcSignatures;
    if (!changedIds.length) return;
    for (const id of changedIds) {
      chatControllers.current[id]?.abort();
      delete chatControllers.current[id];
      chatGenerations.current[id] = (chatGenerations.current[id] ?? 0) + 1;
    }
    setChats((prev) => Object.fromEntries(Object.entries(prev).filter(([id]) => !changedIds.includes(id))));
    setChatRequests((prev) => Object.fromEntries(Object.entries(prev).filter(([id]) => !changedIds.includes(id))));
    setActiveNpc((prev) => prev ? streetNpcs.find((npc) => npc.id === prev.id) ?? null : null);
  }, [streetNpcs]);

  const postReply = async (npc: StreetNpc, msgs: NpcChatMsg[]) => {
    const generation = (chatGenerations.current[npc.id] ?? 0) + 1;
    const signature = npcIdentitySignature(npc);
    chatGenerations.current[npc.id] = generation;
    chatControllers.current[npc.id]?.abort();
    const controller = new AbortController();
    chatControllers.current[npc.id] = controller;
    setChatRequests((prev) => updateNpcRequestState(prev, npc.id, { sending: true, error: null, generation }));
    try {
      const res = await api(`${BASE}/api/tools/merchant-takeout/npc-chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          storeId: store.id,
          npc: { audience: npc.audience },
          messages: msgs.slice(-NPC_MAX_TURNS),
          nearby: nb.shops.map((s) => ({ name: s.name, category: s.category, distanceM: s.distanceM })),
        }),
        signal: controller.signal,
      });
      const data = await res.json().catch(() => ({ ok: false }));
      if (res.ok && data.ok) {
        setChats((prev) => isCurrentNpcRequest(generation, chatGenerations.current[npc.id], signature, npcSignatures.current[npc.id])
          ? { ...prev, [npc.id]: [...(prev[npc.id] ?? []), { role: "assistant", content: String(data.reply) }] }
          : prev);
      } else {
        setChatRequests((prev) => isCurrentNpcRequest(generation, prev[npc.id]?.generation ?? -1, signature, npcSignatures.current[npc.id])
          ? updateNpcRequestState(prev, npc.id, { sending: false, error: String(data.error ?? "路人暂时没听清，请重试"), generation })
          : prev);
      }
    } catch (error) {
      if (!controller.signal.aborted && !isMerchantAuthError(error)) {
        setChatRequests((prev) => isCurrentNpcRequest(generation, prev[npc.id]?.generation ?? -1, signature, npcSignatures.current[npc.id])
          ? updateNpcRequestState(prev, npc.id, { sending: false, error: "网络异常，请重试", generation })
          : prev);
      }
    } finally {
      if (chatControllers.current[npc.id] === controller) delete chatControllers.current[npc.id];
      if (isCurrentNpcRequest(generation, chatGenerations.current[npc.id], signature, npcSignatures.current[npc.id])) {
        setChatRequests((prev) => finishNpcRequest(prev, npc.id, generation));
      }
    }
  };

  const openNpc = (npc: StreetNpc) => {
    setPanelKey(null);
    setActiveNpc(npc);
    setChats((prev) =>
      prev[npc.id] ? prev : { ...prev, [npc.id]: [{ role: "assistant", content: NPC_GREETINGS[npc.audience] }] },
    );
  };

  const closeNpc = () => {
    if (activeNpc) chatControllers.current[activeNpc.id]?.abort();
    setActiveNpc(null);
  };

  const sendNpcMessage = (text: string) => {
    if (!activeNpc || chatRequests[activeNpc.id]?.sending) return;
    const trimmed = text.trim().slice(0, 500);
    if (!trimmed) return;
    const npc = activeNpc;
    const next = [...(chats[npc.id] ?? []), { role: "user" as const, content: trimmed }];
    setChats((prev) => ({ ...prev, [npc.id]: next }));
    void postReply(npc, next);
  };

  const retryNpcMessage = () => {
    if (!activeNpc || chatRequests[activeNpc.id]?.sending) return;
    void postReply(activeNpc, chats[activeNpc.id] ?? []);
  };

  const simulateOrder = () => {
    window.dispatchEvent(new Event("mt-simulate-order"));
    setPanelKey(null);
  };

  // 猫命名：首次投喂后（sceneProgress.cat 无名字时）触发
  const catName = store.sceneProgress?.cat?.name;
  const showCatNaming = !catName && (store.sceneProgress?.cat?.affinity ?? 0) >= 10;
  const [catNameInput, setCatNameInput] = useState("");
  const saveCatName = () => {
    const name = catNameInput.trim().slice(0, 20).replace(/[\x00-\x1f]/g, "");
    if (!name) return;
    onSceneProgress?.((prev) => ({ ...prev, cat: { ...prev.cat, name } }));
    setCatNameInput("");
  };

  const toggleView = () => {
    setExterior((v) => !v);
    setPanelKey(null);
    window.dispatchEvent(new Event("mt-toggle-view"));
  };

  const handleFacility = (key: string) => {
    if (key === "screen") {
      onOpenResult();
      return;
    }
    if (panelKey !== null && panelKey === key) return;
    const info = makePanelInfo(orderStats)(store, key);
    if (!info) return; // 未配置面板的设施不弹窗
    setPanelKey(key);
  };

  const info = panelKey ? makePanelInfo(orderStats)(store, panelKey) : null;
  const jumpDef = panelKey ? FACILITIES.find((f) => f.key === panelKey)?.jump : undefined;
  const saveChip =
    saveStatus === "saving" ? "保存中…" : saveStatus === "saved" ? "已保存" : saveStatus === "conflict" ? "保存冲突" : saveStatus === "error" ? (saveError ? "保存失败" : "保存失败·重试") : null;

  return (
    <div className="relative h-dvh overflow-hidden">
      {/* 3D 场景 */}
      <StoreScene3D
        store={store}
        signImageUrl={publishedSign}
        interactive={!drawerOpen && !panelKey && !activeNpc && !designKind}
        onOpenFacility={handleFacility}
        onHover={setHover}
        onWebglError={onWebglError}
        onOrderStats={setOrderStats}
        onFirstInteract={() => setShowHint(false)}
        onSceneProgress={onSceneProgress}
        neighborhood={nb.shops}
        streetNpcs={streetNpcs}
        onOpenNpc={openNpc}
        activeNpcId={activeNpc?.id ?? null}
      />

      {/* 顶部 HUD */}
      <div className="absolute top-0 inset-x-0 z-20 flex items-start justify-between gap-2 p-3 pointer-events-none">
        <div className="brutal bg-card px-3 py-1.5 pointer-events-auto flex items-center gap-2 max-w-[50%]">
          <Gamepad2 className="w-4 h-4 shrink-0" />
          <span className="text-sm font-black font-heading truncate">{store.profile.name || "我的外卖店"}</span>
          <span className="text-[11px] font-mono text-muted-foreground shrink-0">任务 {scene.growthStage}/6</span>
          {saveChip && (
            <span
              className={`brutal-chip px-1.5 py-0.5 text-[10px] shrink-0 ${
                saveStatus === "error" || saveStatus === "conflict" ? "bg-orange-soft" : "bg-lime-soft"
              }`}
            >
              {saveChip}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5 pointer-events-auto shrink-0">
          <button
            onClick={() => window.dispatchEvent(new Event("mt-reset-camera"))}
            className="brutal-btn inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-bold bg-card"
            title="重置视角"
          >
            <RotateCcw className="w-3.5 h-3.5" /> 视角
          </button>
          <button
            onClick={() => {
              setAudioOn((v) => !v);
              window.dispatchEvent(new Event("mt-toggle-audio"));
            }}
            className={`brutal-btn inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-bold ${audioOn ? "bg-primary text-primary-foreground" : "bg-card"}`}
            title={audioOn ? "关闭音效" : "开启音效"}
          >
            {audioOn ? "🔊" : "🔇"} 音效
          </button>
          <button
            onClick={toggleView}
            className={`brutal-btn inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-bold ${exterior ? "bg-primary text-primary-foreground" : "bg-card"}`}
            title={exterior ? "返回店内经营现场" : "查看店铺完整外观"}
          >
            <Store className="w-3.5 h-3.5" /> {exterior ? "返回店内" : "店铺外观"}
          </button>
          <button onClick={onSwitchForm} className="brutal-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold bg-primary text-primary-foreground" title="切换到数据工作台">
            <ClipboardList className="w-3.5 h-3.5" /> 数据工作台
          </button>
          <button onClick={onBackToList} className="brutal-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold bg-card" title="返回店铺列表">
            <ArrowLeft className="w-3.5 h-3.5" /> 列表
          </button>
        </div>
      </div>

      {/* 首次操作提示 */}
      {showHint && !drawerOpen && !panelKey && !activeNpc && (
        <div className="absolute top-16 left-1/2 -translate-x-1/2 z-20 brutal-chip px-3 py-1.5 text-xs bg-background/95 pointer-events-none">
          点击移动 · 拖动旋转 · 滚轮缩放 · 点击附近路人聊聊消费偏好 · 绿植/猫/凳子/吊灯可互动
        </div>
      )}

      {/* 附近街区加载/降级提示 */}
      {(nb.status === "loading" || (nb.status === "fallback" && nb.message)) && !activeNpc && (
        <div className="absolute top-16 left-3 z-20 brutal-chip px-2.5 py-1 text-[11px] bg-background/90 pointer-events-none max-w-[60vw]">
          {nb.status === "loading" ? "正在加载附近街区…" : nb.message}
        </div>
      )}

      {/* 路人聊天侧栏（关闭后该 NPC 恢复行走；会话保留到刷新页面） */}
      {activeNpc && (
        <NpcChatPanel
          npc={activeNpc}
          messages={chats[activeNpc.id] ?? []}
          sending={chatRequests[activeNpc.id]?.sending ?? false}
          error={chatRequests[activeNpc.id]?.error ?? null}
          onClose={closeNpc}
          onSend={sendNpcMessage}
          onRetry={retryNpcMessage}
        />
      )}

      {/* 猫命名面板（首次投喂后，仅一次） */}
      {showCatNaming && (
        <div className="absolute bottom-4 right-4 z-30 brutal bg-card p-4 w-64 pointer-events-auto">
          <div className="text-sm font-bold mb-2">🐱 给流浪猫取个名字？</div>
          <input
            type="text"
            value={catNameInput}
            onChange={(e) => setCatNameInput(e.target.value.slice(0, 20))}
            placeholder="1-20 字"
            className="w-full px-2 py-1.5 text-sm border-2 border-border bg-card"
            aria-label="猫的名字"
          />
          <div className="flex gap-2 mt-2">
            <button onClick={saveCatName} className="brutal-btn flex-1 px-2 py-1.5 text-xs font-bold bg-primary text-primary-foreground">
              保存
            </button>
            <button
              onClick={() => onSceneProgress?.((prev) => ({ ...prev, cat: { ...prev.cat, name: "" } }))}
              className="brutal-btn flex-1 px-2 py-1.5 text-xs font-bold bg-card"
            >
              以后再说
            </button>
          </div>
        </div>
      )}

      {/* 悬停设施名 */}
      {hover && !drawerOpen && !panelKey && !activeNpc && (
        <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-20 brutal-chip px-2.5 py-1 text-xs bg-background/90 pointer-events-none">
          {hover}
        </div>
      )}

      {/* 设备信息面板 */}
      {panelKey && info && (
        <div className="absolute inset-0 z-30 flex justify-end bg-black/20" onClick={() => setPanelKey(null)}>
          <div
            className="brutal bg-card w-full sm:max-w-sm h-full sm:h-auto sm:mt-16 sm:mr-4 p-4 overflow-auto pointer-events-auto sm:max-h-[70vh]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2 mb-3">
              <h3 className="text-base font-black font-heading">{info.title}</h3>
              <button onClick={() => setPanelKey(null)} className="brutal-btn p-1 bg-card" aria-label="关闭">
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* 任务板 = 任务列表 */}
            {panelKey === "taskboard" ? (
              <div className="space-y-2">
                {scene.levels.map((lv) => {
                  const Icon = LEVEL_ICONS[getLevelMeta(lv.level).icon];
                  return (
                    <button
                      key={lv.level}
                      onClick={() => {
                        setPanelKey(null);
                        onOpenLevel(lv.level);
                      }}
                      className="brutal w-full bg-card p-2.5 text-left cursor-pointer flex items-center gap-2.5 hover:bg-muted"
                    >
                      <div className={`w-8 h-8 border-2 border-border flex items-center justify-center shrink-0 ${lv.completed ? "bg-lime" : "bg-muted"}`}>
                        <Icon className="w-4 h-4" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs font-mono text-muted-foreground">0{lv.level}</span>
                          <span className="text-sm font-bold truncate">{lv.name}</span>
                          {lv.completed && <span className="brutal-chip px-1 py-0 text-[9px] bg-lime-soft">已通关</span>}
                          {!lv.completed && lv.ready && <span className="brutal-chip px-1 py-0 text-[9px] bg-yellow-soft">可通关</span>}
                        </div>
                        <div className="text-[11px] text-muted-foreground truncate">{lv.goal}</div>
                        <div className="text-[10px] font-mono text-muted-foreground">{lv.completedTasks}/{lv.totalTasks} 任务</div>
                      </div>
                    </button>
                  );
                })}
                <button
                  onClick={() => {
                    setPanelKey(null);
                    onOpenResult();
                  }}
                  disabled={scene.growthStage < 6}
                  className="brutal-btn w-full px-3 py-2 text-sm font-black bg-foreground text-background disabled:opacity-50"
                >
                  经营结算
                </button>
              </div>
            ) : (
              <>
                <ul className="space-y-1.5 mb-4">
                  {info.rows.map((r) => (
                    <li key={r} className="text-sm text-foreground/90">{r}</li>
                  ))}
                </ul>
                {(panelKey === 'sign' || panelKey === 'menu') && <button type="button" className="brutal-btn w-full mb-3 px-3 py-2 text-sm font-bold bg-yellow-soft" onClick={() => { setDesignKind(panelKey === 'sign' ? 'sign' : 'menu'); setPanelKey(null); }}>查看成品 / 编辑与制作</button>}
                {jumpDef !== undefined && jumpDef !== "none" && jumpDef !== "tasks" && jumpDef !== "result" && (
                  <button
                    onClick={() => {
                      const target = jumpDef as MerchantLevelId;
                      setPanelKey(null);
                      onOpenLevel(target);
                    }}
                    className="brutal-btn w-full px-3 py-2 text-sm font-black bg-primary text-primary-foreground"
                  >
                    打开「{getLevelMeta(jumpDef as MerchantLevelId).name}」表单
                  </button>
                )}
                {panelKey === "lamp" && (
                  <div className="text-sm text-muted-foreground flex items-center gap-2">
                    <Lightbulb className="w-4 h-4" /> 点击吊灯已切换店内灯光
                  </div>
                )}
                {panelKey === "window" && (
                  <button
                    onClick={simulateOrder}
                    className="brutal-btn w-full px-3 py-2 text-sm font-black bg-blue text-white inline-flex items-center justify-center gap-1.5"
                  >
                    <Zap className="w-4 h-4" /> 模拟一单（演示订单流程）
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* 关卡表单抽屉（复用现有 LevelPage / BusinessResult） */}
      {designKind && <DesignStudio storeId={store.id} kind={designKind} viewPublished onClose={() => { setDesignKind(null); void refreshSign(); }} onPublished={() => void refreshSign()} />}
      {drawer && (
        <div className="absolute inset-0 z-40 flex justify-end bg-black/30" onClick={onCloseDrawer}>
          <div
            className="brutal bg-card border-l-[3px] border-border w-full sm:w-[min(820px,94vw)] h-full overflow-auto pointer-events-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sticky top-0 z-10 bg-card border-b-2 border-border px-3 py-2 flex items-center justify-between">
              <span className="text-xs font-mono text-muted-foreground">3D 店铺 · 表单</span>
              <button onClick={onCloseDrawer} className="brutal-btn p-1 bg-card" aria-label="关闭表单，返回店铺">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-1 @container">{drawer}</div>
          </div>
        </div>
      )}
    </div>
  );
}
