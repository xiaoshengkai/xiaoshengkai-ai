"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import type { MerchantStore, MerchantLevelId } from "../../lib/types";
import { BASE } from "../../../client/base";
import { getLevelReadiness } from "../../lib/game";
import { defaultSceneProgress } from "../../lib/scene-progress";
import { useAutoSave } from "./use-auto-save";
import { reconcileSavedStore } from "./save-queue";
import LevelMap from "./level-map";
import LevelPage from "./level-page";
import LevelResult from "./level-result";
import BusinessResult from "./business-result";
import GameWorkbench from "./game-workbench";
import StoreAdvisor from "./store-advisor";
import PrintableReport from "./printable-report";
import { merchantErrorMessage, useMerchantApi } from "./api";
import { MerchantSaveConflictError } from "../../lib/client-state";
import { toast } from "sonner";

type ViewMode = "form" | "game";

type View =
  | { mode: ViewMode; kind: "map" }
  | { mode: ViewMode; kind: "level"; level: MerchantLevelId }
  | { mode: ViewMode; kind: "result" };

function parseView(params: URLSearchParams): View {
  const mode: ViewMode = params.get("view") === "game" ? "game" : "form";
  const level = Number(params.get("level"));
  if (level >= 1 && level <= 6) return { mode, kind: "level", level: level as MerchantLevelId };
  if (params.get("result") === "1") return { mode, kind: "result" };
  return { mode, kind: "map" };
}

export default function Workbench({ initialStore }: { initialStore: MerchantStore }) {
  return (
    <Suspense fallback={<div className="p-4 text-sm text-muted-foreground">加载中…</div>}>
      <WorkbenchInner initialStore={initialStore} />
    </Suspense>
  );
}

function WorkbenchInner({ initialStore }: { initialStore: MerchantStore }) {
  const router = useRouter();
  const params = useSearchParams();
  const [store, setStore] = useState<MerchantStore>(initialStore);
  const [result, setResult] = useState<{ level: MerchantLevelId; baseline: MerchantStore } | null>(null);
  const [webglFailed, setWebglFailed] = useState(false);
  const api = useMerchantApi();
  const tabIdRef = useRef(`${Date.now()}-${Math.random()}`);
  const channelRef = useRef<BroadcastChannel | null>(null);

  const save = async (s: MerchantStore) => {
    const res = await api(`${BASE}/api/tools/merchant-takeout?id=${s.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(s),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      if (res.status === 409) throw new MerchantSaveConflictError(data.error || "店铺已在其他标签页更新，请加载最新版本");
      throw new Error(data.error || "保存失败");
    }
    channelRef.current?.postMessage({ type: "saved", tabId: tabIdRef.current, updatedAt: (data.store as MerchantStore).updatedAt });
    return data.store as MerchantStore;
  };
  const { status, saveNow, acceptForecast, error, markConflict, resetBaseline } = useAutoSave(store, save, {
    onSaved: (saved, requested) => setStore((current) => reconcileSavedStore(current, requested, saved)),
  });
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel(`merchant-takeout-store-${store.id}`);
    channelRef.current = channel;
    channel.onmessage = (event: MessageEvent) => {
      if (event.data?.type === "saved" && event.data.tabId !== tabIdRef.current) {
        markConflict("店铺已在其他标签页更新，请加载最新版本或以本页覆盖保存");
      }
    };
    return () => { channelRef.current = null; channel.close(); };
  }, [store.id, markConflict]);

  const reloadLatest = useCallback(async () => {
    try {
      const res = await api(`${BASE}/api/tools/merchant-takeout?id=${store.id}`);
      const data = await res.json();
      if (!res.ok || !data.ok || !data.store) throw new Error(data.error || "加载最新版本失败");
      resetBaseline(data.store as MerchantStore);
      setStore(data.store as MerchantStore);
      toast("已加载最新版本");
    } catch (e) {
      const message = merchantErrorMessage(e, "加载最新版本失败");
      if (message) toast.error(message);
    }
  }, [api, store.id, resetBaseline]);

  const forceOverwrite = useCallback(async () => {
    try {
      const res = await api(`${BASE}/api/tools/merchant-takeout?id=${store.id}`);
      const data = await res.json();
      if (!res.ok || !data.ok || !data.store) throw new Error(data.error || "读取最新版本失败");
      const requested = { ...store, updatedAt: (data.store as MerchantStore).updatedAt };
      const saved = await saveNow(requested);
      if (saved) {
        setStore((current) => reconcileSavedStore(current, requested, saved));
        toast("已用本页内容覆盖保存");
      }
    } catch (e) {
      const message = merchantErrorMessage(e, "覆盖保存失败");
      if (message) toast.error(message);
    }
  }, [api, store, saveNow]);
  const flushEditor = async (next?: MerchantStore) => {
    const saved = await saveNow(next);
    if (next && saved) setStore(current => current.locations === store.locations
      ? { ...current, locations: saved.locations, updatedAt: Math.max(current.updatedAt, saved.updatedAt) }
      : reconcileSavedStore(current, next, saved));
    return saved;
  };

  const view = parseView(params);

  /** query 形如 "level=3" / "result=1" / ""，自动带上当前模式 */
  const go = (query: string) => {
    setResult(null);
    const q = new URLSearchParams(query);
    if (view.mode === "game") q.set("view", "game");
    const s = q.toString();
    router.push(`/tools/merchant-takeout/${store.id}${s ? `?${s}` : ""}`);
  };

  const completeLevel = async (level: MerchantLevelId, baseline: MerchantStore) => {
    if (!getLevelReadiness(store, level).ready) return;
    const nextStore: MerchantStore = {
      ...store,
      gameProgress: {
        completedLevels: Array.from(new Set([...(store.gameProgress?.completedLevels ?? []), level])),
      },
    };
    try {
      const saved = await saveNow(nextStore);
      if (!saved) {
        toast.error(error || "通关保存失败，请重试");
        return;
      }
      setStore(saved);
      setResult({ level, baseline });
    } catch (e) {
      const message = merchantErrorMessage(e, "通关保存失败，请重试");
      if (message) toast.error(message);
    }
  };

  const closeDrawer = () => go("");

  // ── 3D 游戏经营模式（WebGL 失败自动回落表单模式） ──
  if (view.mode === "game" && !webglFailed) {
    const drawer =
      view.kind === "level" ? (
        result && result.level === view.level ? (
          <LevelResult
            store={store}
            baseline={result.baseline}
            level={view.level}
            onNext={() => {
              const nextLevel = view.level === 6 ? null : ((view.level + 1) as MerchantLevelId);
              go(nextLevel ? `level=${nextLevel}` : "result=1");
            }}
            onMap={closeDrawer}
          />
        ) : (
          <LevelPage
            store={store}
            level={view.level}
            onChange={setStore}
            saveStatus={status}
            saveError={error}
            onRetrySave={() => void saveNow()}
            onFlushSave={flushEditor}
            onForecastApplied={(saved,requested)=>setStore(acceptForecast(saved,requested))}
            onReloadLatest={() => void reloadLatest()}
            onForceSave={() => void forceOverwrite()}
            onBack={closeDrawer}
            onComplete={(baseline) => void completeLevel(view.level, baseline)}
          />
        )
      ) : view.kind === "result" ? (
        <BusinessResult store={store} onBack={closeDrawer} onUpdate={setStore} />
      ) : null;

    return (
      <>
        <GameWorkbench
          store={store}
          drawer={drawer}
          saveStatus={status}
          saveError={error}
          onOpenLevel={(level) => go(`level=${level}`)}
          onOpenResult={() => go("result=1")}
          onCloseDrawer={closeDrawer}
          onBackToList={() => router.push("/tools/merchant-takeout")}
          onSwitchForm={() => {
            setWebglFailed(false);
            router.push(`/tools/merchant-takeout/${store.id}`);
          }}
          onWebglError={() => {
            setWebglFailed(true);
            router.push(`/tools/merchant-takeout/${store.id}`);
          }}
          onSceneProgress={(updater) => {
            setStore((prev) => ({ ...prev, sceneProgress: updater(prev.sceneProgress ?? defaultSceneProgress()) }));
          }}
        />
        <StoreAdvisor storeId={store.id} storeName={store.profile.name} />
      </>
    );
  }

  const advisor = <StoreAdvisor storeId={store.id} storeName={store.profile.name} />;

  // ── 打印报告模式：?result=1&print=1 → 只渲染报告 + 自动触发打印 ──
  if (view.kind === "result" && params.get("print") === "1") {
    return <PrintableReport store={store} />;
  }

  // ── 表单数据模式（原工作流） ──
  if (view.kind === "result") {
    return (
      <>
        <BusinessResult store={store} onBack={() => go("")} onUpdate={setStore} />
        {advisor}
      </>
    );
  }

  if (view.kind === "level") {
    if (result && result.level === view.level) {
      const nextLevel = view.level === 6 ? null : ((view.level + 1) as MerchantLevelId);
      return (
        <>
          <LevelResult
            store={store}
            baseline={result.baseline}
            level={view.level}
            onNext={() => (nextLevel ? go(`level=${nextLevel}`) : go("result=1"))}
            onMap={() => go("")}
          />
          {advisor}
        </>
      );
    }
    return (
      <>
        <LevelPage
          store={store}
          level={view.level}
          onChange={setStore}
          saveStatus={status}
          saveError={error}
          onRetrySave={() => void saveNow()}
          onFlushSave={flushEditor}
          onForecastApplied={(saved,requested)=>setStore(acceptForecast(saved,requested))}
          onReloadLatest={() => void reloadLatest()}
          onForceSave={() => void forceOverwrite()}
          onBack={() => go("")}
          onComplete={(baseline) => void completeLevel(view.level, baseline)}
        />
        {advisor}
      </>
    );
  }

  return (
    <>
      <LevelMap
        store={store}
        onOpenLevel={(level) => go(`level=${level}`)}
        onOpenResult={() => go("result=1")}
        onOpenGame={() => router.push(`/tools/merchant-takeout/${store.id}?view=game`)}
        onBack={() => router.push("/tools/merchant-takeout")}
        onUpdate={setStore}
      />
      {advisor}
    </>
  );
}
