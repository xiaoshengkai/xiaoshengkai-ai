"use client";

import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import type { MerchantStore, MerchantLevelId } from "../../lib/types";
import { BASE } from "../../../client/base";
import { getLevelReadiness } from "../../lib/game";
import { defaultSceneProgress } from "../../lib/scene-progress";
import { useAutoSave } from "./use-auto-save";
import LevelMap from "./level-map";
import LevelPage from "./level-page";
import LevelResult from "./level-result";
import BusinessResult from "./business-result";
import GameWorkbench from "./game-workbench";
import StoreAdvisor from "./store-advisor";
import PrintableReport from "./printable-report";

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

  const save = async (s: MerchantStore) => {
    const res = await fetch(`${BASE}/api/tools/merchant-takeout?id=${s.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(s),
    });
    if (!res.ok) throw new Error("保存失败");
  };
  const { status, saveNow, error } = useAutoSave(store, save);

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
      await save(nextStore);
      setStore(nextStore);
      setResult({ level, baseline });
    } catch {
      // 保存失败不盖章，保留输入；自动保存状态已在行动栏提示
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
