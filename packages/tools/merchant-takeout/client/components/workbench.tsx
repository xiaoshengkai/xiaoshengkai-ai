"use client";

import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import type { MerchantStore, MerchantLevelId } from "../../lib/types";
import { BASE } from "../../../client/base";
import { getLevelReadiness } from "../../lib/game";
import { useAutoSave } from "./use-auto-save";
import LevelMap from "./level-map";
import LevelPage from "./level-page";
import LevelResult from "./level-result";
import BusinessResult from "./business-result";

type View =
  | { kind: "map" }
  | { kind: "level"; level: MerchantLevelId }
  | { kind: "result" };

function parseView(params: URLSearchParams): View {
  const level = Number(params.get("level"));
  if (level >= 1 && level <= 6) return { kind: "level", level: level as MerchantLevelId };
  if (params.get("result") === "1") return { kind: "result" };
  return { kind: "map" };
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

  const go = (query: string) => {
    setResult(null);
    router.push(`/tools/merchant-takeout/${store.id}${query}`);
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

  if (view.kind === "result") {
    return <BusinessResult store={store} onBack={() => go("")} onUpdate={setStore} />;
  }

  if (view.kind === "level") {
    if (result && result.level === view.level) {
      const nextLevel = view.level === 6 ? null : ((view.level + 1) as MerchantLevelId);
      return (
        <LevelResult
          store={store}
          baseline={result.baseline}
          level={view.level}
          onNext={() => (nextLevel ? go(`?level=${nextLevel}`) : go("?result=1"))}
          onMap={() => go("")}
        />
      );
    }
    return (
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
    );
  }

  return (
    <LevelMap
      store={store}
      onOpenLevel={(level) => go(`?level=${level}`)}
      onOpenResult={() => go("?result=1")}
      onBack={() => router.push("/tools/merchant-takeout")}
      onUpdate={setStore}
    />
  );
}
