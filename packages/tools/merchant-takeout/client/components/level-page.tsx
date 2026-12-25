"use client";

import { useEffect, useRef, type Dispatch, type SetStateAction } from "react";
import { ArrowLeft, ArrowRight, AlertTriangle, CheckCircle2, Trophy } from "lucide-react";
import type { MerchantStore, MerchantLevelId } from "../../lib/types";
import { getLevelMeta, getLevelReadiness } from "../../lib/game";
import type { SaveStatus } from "./use-auto-save";
import { LEVEL_ICONS } from "./level-icons";
import ProfileEditor from "./profile-editor";
import LocationEditor from "./location-editor";
import LocationCostForm from "./location-cost-form";
import CompetitorSection from "./competitor-section";
import CostEditor from "./cost-editor";
import StaffEditor from "./staff-editor";
import MaterialEditor from "./material-editor";
import ProductEditor from "./product-editor";
import MenuCopyPanel from "./menu-copy-panel";
import MenuAssistantPanel from "./menu-assistant-panel";
import BasketEditor from "./basket-editor";
import DeliveryDemandPanel from "./delivery-demand-panel";
import DemandSupportPanel from "./demand-support-panel";
import BasketPrefMatrix from "./basket-pref-matrix";
import PlatformRulesEditor from "./platform-rules-editor";
import ActivityEditor from "./activity-editor";
import AudienceMixEditor from "./audience-mix-editor";
import AnnualForecastPanel from "./annual-forecast-panel";
import RiskTaxEditor from "./risk-tax-editor";
import { ReferenceProvider } from "./reference-context";
import BasketWaterfallPanel from "./basket-waterfall-panel";
import { invalidateChangedDeliveryModel } from "../../lib/delivery-demand";
import { sanitizeBasketPreferences } from "../../lib/client-state";
import { applyCopiedMenu } from "../../lib/materials";
import { DesignStudioButton } from './design-studio';

interface LevelPageProps {
  store: MerchantStore;
  level: MerchantLevelId;
  onChange: Dispatch<SetStateAction<MerchantStore>>;
  saveStatus: SaveStatus;
  saveError: string | null;
  onRetrySave: () => void;
  onFlushSave?:(store?: MerchantStore)=>Promise<MerchantStore|undefined>;
  onForecastApplied?:(saved:MerchantStore,requested:MerchantStore)=>void;
  onReloadLatest?: () => void;
  onForceSave?: () => void;
  onBack: () => void;
  onComplete: (baseline: MerchantStore) => void;
}

function LevelBody({
  store,
  level,
  onChange,
  saveStatus,saveError,onRetrySave,onFlushSave,onForecastApplied,onReloadLatest,onForceSave,
}: {
  store: MerchantStore;
  level: MerchantLevelId;
  onChange: Dispatch<SetStateAction<MerchantStore>>;
  saveStatus?:SaveStatus;saveError?:string|null;onRetrySave?:()=>void;
  onFlushSave?:(store?: MerchantStore)=>Promise<MerchantStore|undefined>;
  onForecastApplied?:(saved:MerchantStore,requested:MerchantStore)=>void;
  onReloadLatest?: () => void;
  onForceSave?: () => void;
}) {
  const set = (patch: Partial<MerchantStore>) => {
    const next = { ...store, ...patch };
    const sanitized = patch.baskets ? sanitizeBasketPreferences(next, patch.baskets) : next;
    onChange(invalidateChangedDeliveryModel(store, sanitized));
  };
  const selectedLocation = store.locations.find((l) => l.selected) ?? null;

  switch (level) {
    case 1:
      return <div className="space-y-4"><ProfileEditor profile={store.profile} onChange={(profile) => set({ profile })} /><DesignStudioButton store={store} kind="sign" onFlushSave={onFlushSave} /></div>;
    case 2:
      return (
        <div className="space-y-4">
          <details open className="brutal p-3"><summary className="cursor-pointer text-sm font-bold">经营地址与地图 · {selectedLocation?.name || '尚未选定地址'}</summary><LocationEditor
            locations={store.locations}
            onChange={(locations) => set({ locations })}
            city={store.profile.city}
          /></details>
      {selectedLocation && (
        <details open className="brutal p-3"><summary className="cursor-pointer text-sm font-bold">场地成本 · 年租 ¥{selectedLocation.costs.annualRent}</summary><LocationCostForm
          location={selectedLocation}
          onChange={(patch) =>
            set({
              locations: store.locations.map((l) =>
                l.id === selectedLocation.id ? { ...l, ...patch } : l,
              ),
            })
          }
        /></details>
      )}
      {selectedLocation && (
        <details open className="brutal p-3"><summary className="cursor-pointer text-sm font-bold">竞店采样 · {selectedLocation.competitorList.length} 家竞店</summary><CompetitorSection
          storeId={store.id}
          location={selectedLocation}
          onSave={async competitorList => {
            const next = { ...store, locations: store.locations.map(l => l.id === selectedLocation.id ? { ...l, competitorList } : l) };
            if (!onFlushSave || !await onFlushSave(next)) throw new Error('竞店保存失败，请重试保存');
          }}
          onChange={(patch) =>
            set({
              locations: store.locations.map((l) =>
                l.id === selectedLocation.id ? { ...l, ...patch } : l,
              ),
            })
          }
        /></details>
      )}
          {selectedLocation && <details open className="brutal p-3"><summary className="cursor-pointer text-sm font-bold">配送覆盖分析 · {store.deliveryDemand?.subjects.length ?? 0} 个主体 · {store.deliveryDemand?.distanceMix.confirmed ? '已确认' : '待确认'}</summary><DeliveryDemandPanel store={store} onChange={onChange} saveStatus={saveStatus} saveError={saveError} onRetrySave={onRetrySave} onReloadLatest={onReloadLatest} onForceSave={onForceSave} /></details>}
        </div>
      );
    case 3:
      return (
        <div className="space-y-4">
          <CostEditor costs={store.costs} onChange={(costs) => set({ costs })} />
          <StaffEditor staffing={store.staffing} onChange={(staffing) => set({ staffing })} />
        </div>
      );
    case 4:
      return (
        <div className="space-y-4">
          <DesignStudioButton store={store} kind="menu" onFlushSave={onFlushSave} />
          <MenuCopyPanel store={store} onApply={(source) => onChange(invalidateChangedDeliveryModel(store, applyCopiedMenu(store, source)))} />
          <MaterialEditor materials={store.materials} products={store.products} onChange={(materials) => set({ materials })} />
          <ProductEditor
            storeId={store.id}
            materials={store.materials}
            products={store.products}
            baskets={store.baskets}
            onChange={(products) => set({ products })}
          />
          <MenuAssistantPanel store={store} onChange={onChange} />
          <BasketEditor
            store={store}
            onChange={(baskets) => set({ baskets })}
          />
          <BasketWaterfallPanel store={store} />
        </div>
      );
    case 5:
      return (
        <div className="space-y-4">
          <PlatformRulesEditor
            rules={store.platformRules}
            onChange={(platformRules) => set({ platformRules })}
            city={store.profile.city}
          />
          <ActivityEditor activities={store.activities} onChange={(activities) => set({ activities })} />
          <BasketWaterfallPanel store={store} />
        </div>
      );
    case 6:
      return (
        <div className="space-y-4">
          <AudienceMixEditor store={store} onChange={(profile) => set({ profile })} />
          <BasketPrefMatrix store={store} onChange={onChange} />
          <AnnualForecastPanel store={store} onUpdate={onChange} onFlushSave={onFlushSave} onForecastApplied={onForecastApplied} />
          <DemandSupportPanel store={store} />
          <RiskTaxEditor
            loss={store.loss}
            tax={store.tax}
            onChange={(patch) => set(patch)}
          />
        </div>
      );
  }
}

export default function LevelPage({
  store,
  level,
  onChange,
  saveStatus,
  saveError,
  onRetrySave,
  onFlushSave,
  onForecastApplied,
  onReloadLatest,
  onForceSave,
  onBack,
  onComplete,
}: LevelPageProps) {
  const meta = getLevelMeta(level);
  const readiness = getLevelReadiness(store, level);
  const Icon = LEVEL_ICONS[meta.icon];
  // 进入关卡时的经营指标基线，仅用于通关后的前后对比，不落盘
  const baselineRef = useRef<MerchantStore>(store);
  useEffect(() => {
    baselineRef.current = store;
    // Baseline belongs to the entered level, not the mounted workbench lifetime.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [level]);

  return (
    <div className="flex flex-col gap-4 p-4 @container">
      {/* 关卡封面 */}
      <div className="brutal bg-card p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className={`w-11 h-11 border-2 border-border flex items-center justify-center shrink-0 ${meta.accent}`}>
              <Icon className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-mono text-muted-foreground">关卡 0{meta.id}</div>
              <h2 className="text-lg font-black font-heading text-foreground truncate">{meta.name}</h2>
              <p className="text-xs text-muted-foreground mt-0.5">{meta.goal}</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {saveStatus === "saving" && (
              <span className="brutal-chip px-2 py-0.5 text-[11px] bg-blue-soft">保存中…</span>
            )}
            {saveStatus === "saved" && (
              <span className="brutal-chip px-2 py-0.5 text-[11px] bg-lime-soft">已保存</span>
            )}
            {saveStatus === "conflict" && (
              <span className="brutal-chip px-2 py-0.5 text-[11px] bg-orange-soft">保存冲突</span>
            )}
            {saveStatus === "error" && (
              <button
                onClick={onRetrySave}
                title={saveError || undefined}
                className="brutal-btn px-2 py-0.5 text-[11px] bg-orange-soft text-foreground"
              >
                保存失败·重试
              </button>
            )}
            <button
              onClick={() => onComplete(baselineRef.current)}
              disabled={!readiness.ready}
              className="brutal-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-black bg-primary text-primary-foreground disabled:opacity-50"
            >
              <Trophy className="w-4 h-4" /> 结算并通关
            </button>
            <button
              onClick={onBack}
              className="brutal-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold bg-card text-foreground shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> 关卡地图
            </button>
          </div>
        </div>
        {saveStatus === "conflict" && (
          <div role="alert" className="mt-3 flex flex-wrap items-center gap-2 border-2 border-border bg-orange-soft p-2 text-xs">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span className="min-w-0 flex-1 font-bold">{saveError || "店铺已在其他标签页更新，请选择加载最新版本或以本页覆盖保存"}</span>
            {onReloadLatest && <button type="button" onClick={onReloadLatest} className="brutal-btn bg-card px-2.5 py-1.5 font-bold text-foreground">加载最新版本</button>}
            {onForceSave && <button type="button" onClick={onForceSave} className="brutal-btn bg-orange px-2.5 py-1.5 font-bold text-white">以本页覆盖保存</button>}
          </div>
        )}
      </div>

      {/* 任务清单 */}
      <div className="brutal bg-card p-4">
        <div className="flex items-center justify-between gap-3 mb-2">
          <span className="text-sm font-bold text-foreground">本关任务</span>
          <span className="text-xs font-mono text-muted-foreground">
            {readiness.completedTasks}/{readiness.totalTasks}
          </span>
        </div>
        <ul className="space-y-1.5">
          {meta.checks.map((c) => {
            const ok = c.test(store);
            return (
              <li key={c.label} className="flex items-center gap-2 text-xs">
                {ok ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-lime shrink-0" />
                ) : (
                  <AlertTriangle className="w-3.5 h-3.5 text-orange shrink-0" />
                )}
                <span className={ok ? "text-foreground" : "text-muted-foreground"}>{c.label}</span>
              </li>
            );
          })}
        </ul>
      </div>

      {/* 关卡表单 */}
      <ReferenceProvider store={store} updateStore={onChange}>
        <LevelBody store={store} level={level} onChange={onChange} saveStatus={saveStatus} saveError={saveError} onRetrySave={onRetrySave} onFlushSave={onFlushSave} onForecastApplied={onForecastApplied} onReloadLatest={onReloadLatest} onForceSave={onForceSave} />
      </ReferenceProvider>
    </div>
  );
}
