"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Search, MapPin, Loader2, Trash2, Plus, Users, CheckCircle2, AlertTriangle, Navigation } from "lucide-react";
import { toast } from "sonner";
import type { MerchantStore, DemandDestination, DemandDestinationKind } from "../../lib/types";
import { loadAMap } from "./amap-loader";
import {
  selectDemandDestinations,
  allocateAudienceDestinations,
  deriveDistanceMix,
  demandCoverage,
  classifyDemandPoi,
  applyDestinationSizeSelection,
  createDeliveryAnalysisSignature,
  effectiveDistanceKm,
  extractRoutePath,
  finalizeRouteResult,
  manualDestinationLocation,
  isCurrentGeneration,
  invalidateDeliveryModel,
  currentDeliveryDemand,
  invalidateMismatchedDeliveryModel,
  ROUTE_MAX_RECOMMENDED,
  type DestinationAllocation,
} from "../../lib/delivery-demand";
import { formatMoney } from "../../lib/numbers";
import NumberField from "./number-field";

const money = formatMoney;

const uid = () =>
  typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random()}`;

const KIND_LABELS: Record<DemandDestinationKind, string> = {
  students: "大学/学生",
  residents: "住宅小区",
  workers: "写字楼/产业园",
  shoppers: "商场/商圈",
};

const KIND_SEARCH_CODES: Record<DemandDestinationKind, string> = {
  students: "141200",
  residents: "120000", // 住宅大类（含小区/公寓/社区，覆盖更广）
  workers: "120200",
  shoppers: "060100",
};

/** 分析半径范围 */
const ANALYSIS_RADIUS_MIN = 1;
const ANALYSIS_RADIUS_MAX = 8;
const ANALYSIS_RADIUS_DEFAULT = 4;

interface DeliveryDemandPanelProps {
  store: MerchantStore;
  onChange: (store: MerchantStore) => void;
}

type Phase = "idle" | "searching" | "editing" | "routing" | "done";

/**
 * 配送覆盖模型（第 2 关·黄金选址）：只负责地理事实采集——
 * 搜索目的地 → 楼栋聚合 → 补规模 → 计算骑行路线 → 推导距离分布 → 确认写入。
 * 不展示利润分布（经营结算）和购物篮偏好（第 6 关）。
 */
export default function DeliveryDemandPanel({ store, onChange }: DeliveryDemandPanelProps) {
  const location = store.locations.find((l) => l.selected);
  const demand = currentDeliveryDemand(store);
  const [phase, setPhase] = useState<Phase>(demand ? "done" : "idle");
  const [destinations, setDestinations] = useState<DemandDestination[]>(demand?.destinations ?? []);
  const [radiusKm, setRadiusKm] = useState(demand?.radiusKm ?? ANALYSIS_RADIUS_DEFAULT);
  const [searching, setSearching] = useState(false);
  const [routing, setRouting] = useState(false);
  const [routeProgress, setRouteProgress] = useState({ done: 0, total: 0 });
  const [derivedMix, setDerivedMix] = useState(store.platformRules.deliveryDistanceMix ?? null);
  const [allocations, setAllocations] = useState<DestinationAllocation[]>([]);
  const [analysisSignature, setAnalysisSignature] = useState<string | null>(null);
  const searchGeneration = useRef(0);
  const routeGeneration = useRef(0);

  const audience = store.profile.audience;
  const busy = searching || routing;
  const locationSignature = `${location?.id ?? ""}:${location?.name ?? ""}:${location?.address ?? ""}:${location?.lng ?? ""}:${location?.lat ?? ""}:${radiusKm}`;
  const inputSignature = `${locationSignature}:${audience?.students ?? ""}:${audience?.residents ?? ""}:${audience?.workers ?? ""}:${audience?.shoppers ?? ""}:${audience?.other ?? ""}:${audience?.confirmed ?? ""}`;
  const previousLocationSignature = useRef(locationSignature);
  const previousInputSignature = useRef(inputSignature);

  const invalidateAnalysis = useCallback(() => {
    setDerivedMix(null);
    setAllocations([]);
    setAnalysisSignature(null);
    setPhase("editing");
  }, []);

  useEffect(() => {
    const invalidated = invalidateMismatchedDeliveryModel(store);
    if (invalidated !== store) onChange(invalidated);
  }, [store, onChange]);

  useEffect(() => {
    if (previousInputSignature.current === inputSignature) return;
    previousInputSignature.current = inputSignature;
    if (previousLocationSignature.current !== locationSignature) {
      previousLocationSignature.current = locationSignature;
      setDestinations([]);
    }
    invalidateAnalysis();
    searchGeneration.current++;
    routeGeneration.current++;
    setSearching(false);
    setRouting(false);
    const invalidated = invalidateDeliveryModel(store);
    if (invalidated !== store) onChange(invalidated);
  }, [inputSignature, invalidateAnalysis, store, onChange]);

  const patchDest = (id: string, p: Partial<DemandDestination>) => {
    invalidateAnalysis();
    setDestinations((prev) => prev.map((d) => (d.id === id ? { ...d, ...p } : d)));
  };

  const removeDest = (id: string) => {
    invalidateAnalysis();
    setDestinations((prev) => prev.filter((d) => d.id !== id));
  };

  const addDest = () => {
    if (!location) return;
    invalidateAnalysis();
    setDestinations((prev) => [
      ...prev,
      {
        id: uid(),
        name: "",
        kind: "residents",
        address: "",
        ...manualDestinationLocation(location),
        enabled: true,
        sizeMode: "default",
        routeStatus: "pending",
      },
    ]);
  };

  const searchPois = useCallback(async () => {
    if (!location) {
      toast("请先在选址关卡选定经营地址");
      return;
    }
    const generation = ++searchGeneration.current;
    routeGeneration.current++;
    invalidateAnalysis();
    setSearching(true);
    setPhase("searching");
    try {
      const amap = await loadAMap();
      const center = [location.lng, location.lat];
      const radius = Math.max(radiusKm, ANALYSIS_RADIUS_MIN) * 1000;
      const allPois: DemandDestination[] = [];
      let rawCount = 0;
      let excludedCount = 0;
      let failedPages = 0;

      // 每类分页搜索（最多 4 页 × 50 = 200 条原始 POI/类）
      const searchKind = async (kind: DemandDestinationKind): Promise<void> => {
        for (let page = 1; page <= 4; page++) {
          const pageResult = await new Promise<{ pois: any[]; failed: boolean }>((resolve) => {
            const timer = window.setTimeout(() => resolve({ pois: [], failed: true }), 8000);
            try {
              const ps = new amap.PlaceSearch({ type: KIND_SEARCH_CODES[kind], pageSize: 50, pageIndex: page });
              ps.searchNearBy("", center, radius, (status: string, result: any) => {
                window.clearTimeout(timer);
                resolve(status === "complete"
                  ? { pois: result?.poiList?.pois ?? [], failed: false }
                  : { pois: [], failed: true });
              });
            } catch {
              window.clearTimeout(timer);
              resolve({ pois: [], failed: true });
            }
          });
          if (generation !== searchGeneration.current) return;
          if (pageResult.failed) {
            failedPages++;
            continue;
          }
          const pois = pageResult.pois;
          if (pois.length === 0) break;
          for (const p of pois) {
            const lng = p.location?.lng ?? p.location?.getLng?.();
            const lat = p.location?.lat ?? p.location?.getLat?.();
            if (typeof lng !== "number" || typeof lat !== "number" || !p.name?.trim()) continue;
            const name = String(p.name).trim();
            const amapType = String(p.type || "");

            // 分类过滤：排除中小学/幼儿园/培训/医院等
            const classified = classifyDemandPoi(name, amapType);
            if (!classified) {
              excludedCount++;
              continue;
            }
            rawCount++;
            allPois.push({
              id: uid(),
              amapId: String(p.id ?? ""),
              name,
              kind: classified,
              address: String(p.address || ""),
              lng,
              lat,
              enabled: true,
              sizeMode: "default",
              routeStatus: "pending",
            });
          }
          if (pois.length < 50) break;
        }
      };

      await Promise.all((Object.keys(KIND_SEARCH_CODES) as DemandDestinationKind[]).map((k) => searchKind(k)));
      if (generation !== searchGeneration.current) return;

      const selected = selectDemandDestinations({ lng: location.lng, lat: location.lat }, allPois);
      if (selected.length === 0) {
        toast(`${excludedCount > 0 ? `搜到 ${excludedCount} 个 POI 但全部被过滤（中小学/培训等）` : "未搜到需求目的地"}${failedPages ? `，另有 ${failedPages} 页搜索失败` : ""}，请手动添加或检查分析半径`);
        setPhase("editing");
        return;
      }
      setDestinations(selected);
      setPhase("editing");
      toast(`有效 POI ${rawCount}（排除 ${excludedCount} 个中小学/培训等）→ 聚合后 ${selected.length} 个目的地${failedPages ? `，${failedPages} 页搜索失败` : ""}，请补规模后计算路线`);
    } catch (e) {
      if (!isCurrentGeneration(generation, searchGeneration.current)) return;
      toast(`🔴 ${e instanceof Error ? e.message : "搜索失败"}`);
      setPhase("editing");
    } finally {
      if (isCurrentGeneration(generation, searchGeneration.current)) setSearching(false);
    }
  }, [location, radiusKm, invalidateAnalysis]);

  const calculateRoutes = useCallback(async () => {
    if (!location) return;
    const enabled = destinations.filter((d) => d.enabled && d.name.trim() && Number.isFinite(d.lng) && Number.isFinite(d.lat) && (d.lng !== 0 || d.lat !== 0));
    if (enabled.length === 0) {
      toast("没有启用的目的地");
      return;
    }
    if (enabled.length > ROUTE_MAX_RECOMMENDED) {
      toast(`⚠️ ${enabled.length} 个超出建议上限 ${ROUTE_MAX_RECOMMENDED}，路线计算可能较慢`);
    }
    const generation = ++routeGeneration.current;
    searchGeneration.current++;
    invalidateAnalysis();
    setRouting(true);
    setPhase("routing");
    setRouteProgress({ done: 0, total: enabled.length });
    try {
      const amap = await loadAMap();
      const updated = [...destinations];

      // 并发 3
      for (let i = 0; i < enabled.length; i += 3) {
        const batch = enabled.slice(i, i + 3);
        const results = await Promise.all(
          batch.map(async (dest) => {
            const idx = updated.findIndex((d) => d.id === dest.id);
            try {
              const riding = new amap.Riding({ policy: 0 });
              const routeResult = await new Promise<{ distance: number; duration: number; path: Array<{ lng: number; lat: number }> }>((resolve, reject) => {
                const timer = window.setTimeout(() => reject(new Error("timeout")), 8000);
                riding.search(
                  [location.lng, location.lat],
                  [dest.lng, dest.lat],
                  (status: string, result: any) => {
                    window.clearTimeout(timer);
                    if (status === "complete" && result?.routes?.[0]) {
                      resolve({
                        distance: result.routes[0].distance / 1000,
                        duration: Math.round(result.routes[0].time / 60),
                        path: extractRoutePath(result.routes[0]),
                      });
                    } else {
                      reject(new Error("no route"));
                    }
                  },
                );
              });
              return { idx, ...finalizeRouteResult(location, dest, routeResult) };
            } catch {
              const estimatedKm = effectiveDistanceKm(location, { ...dest, routeStatus: "failed" });
              const baseFallback = dest.lng === location.lng && dest.lat === location.lat;
              return {
                idx,
                routeDistanceKm: estimatedKm,
                routeDurationMin: undefined,
                routeFetchedAt: Date.now(),
                routeStatus: "failed" as const,
                routePath: undefined,
                routeDistanceSource: baseFallback ? "base-fallback" as const : "straight-estimate" as const,
              };
            }
          }),
        );

        if (generation !== routeGeneration.current) return;
        for (const r of results) {
          updated[r.idx] = { ...updated[r.idx], ...r };
        }
        setRouteProgress({ done: Math.min(i + 3, enabled.length), total: enabled.length });
        setDestinations(updated.map((d) => ({ ...d })));
      }

      // 推导距离分布（使用实际目的地分配，不再传空数组）
      setDestinations(updated);
      const fallback = store.platformRules.deliveryDistanceMix;
      const defaultAudience = { students: 0, workers: 0, residents: 0, shoppers: 0, other: 100, confirmed: true };
      const allocs = allocateAudienceDestinations(
        audience ?? defaultAudience,
        updated,
        location ? { lng: location.lng, lat: location.lat } : undefined,
      );
      const mix = deriveDistanceMix(audience ?? defaultAudience, allocs, location, fallback);
      setDerivedMix(mix);
      setAllocations(allocs);
      setAnalysisSignature(createDeliveryAnalysisSignature(location, radiusKm, updated, audience));
      setPhase("done");
      toast(`路线计算完成（${updated.filter((d) => d.routeStatus === "ready").length}/${enabled.length} 成功）`);
    } catch (e) {
      if (!isCurrentGeneration(generation, routeGeneration.current)) return;
      toast(`🔴 ${e instanceof Error ? e.message : "路线计算失败"}`);
      setPhase("editing");
    } finally {
      if (isCurrentGeneration(generation, routeGeneration.current)) setRouting(false);
    }
  }, [location, radiusKm, destinations, store, audience, invalidateAnalysis]);

  const applyToModel = useCallback(() => {
    if (!location || !derivedMix || analysisSignature !== createDeliveryAnalysisSignature(location, radiusKm, destinations, audience)) {
      toast("分析输入已变化，请重新计算路线");
      invalidateAnalysis();
      return;
    }
    const newStore: MerchantStore = {
      ...store,
      deliveryDemand: {
        locationId: location.id,
        radiusKm,
        destinations,
        preferencesConfirmed: demand?.preferencesConfirmed ?? false,
        basketPreferences: demand?.basketPreferences,
        analyzedAt: Date.now(),
      },
      platformRules: {
        ...store.platformRules,
        deliveryDistanceMix: { ...derivedMix, confirmed: true },
      },
    };
    onChange(newStore);
    toast("🟢 配送覆盖模型已确认");
  }, [location, radiusKm, derivedMix, analysisSignature, destinations, audience, demand, store, onChange, invalidateAnalysis]);

  const coverage = demandCoverage(destinations);

  return (
    <div className="brutal bg-card p-4 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-foreground">配送覆盖分析</h3>
          <p className="text-[11px] text-muted-foreground mt-0.5">
            以店铺为中心搜索分析半径内大学/小区/写字楼/商场，合并园区楼栋，计算骑行路线并推导配送距离分布
          </p>
        </div>
      </div>

      {/* 操作按钮 */}
      <div className="flex gap-2 flex-wrap items-center">
        <div className="flex items-center gap-1.5">
          <label className="text-[11px] text-muted-foreground shrink-0" htmlFor="analysis-radius">分析半径</label>
          <NumberField
            id="analysis-radius"
            value={radiusKm}
            onChange={(v) => setRadiusKm(Math.min(ANALYSIS_RADIUS_MAX, Math.max(ANALYSIS_RADIUS_MIN, v)))}
            step={0.5}
            min={ANALYSIS_RADIUS_MIN}
            max={ANALYSIS_RADIUS_MAX}
            disabled={busy}
          />
          <span className="text-[10px] text-muted-foreground shrink-0">km</span>
        </div>
        <button
          onClick={() => void searchPois()}
          disabled={busy || !location}
          className="brutal-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold bg-blue text-white disabled:opacity-50"
        >
          {searching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
          {searching ? "搜索中…" : destinations.length === 0 ? "搜索配送目的地" : "重新搜索"}
        </button>
        {destinations.length > 0 && (
          <button
            onClick={() => void calculateRoutes()}
            disabled={busy}
            className="brutal-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold bg-primary text-primary-foreground disabled:opacity-50"
          >
            {routing ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" /> {routeProgress.done}/{routeProgress.total}
              </>
            ) : (
              <>
                <Navigation className="w-3.5 h-3.5" /> 计算骑行路线
              </>
            )}
          </button>
        )}
        {phase === "done" && derivedMix && (
          <button
            onClick={applyToModel}
            disabled={busy}
            className="brutal-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold bg-lime text-white disabled:opacity-50"
          >
            <CheckCircle2 className="w-3.5 h-3.5" /> 确认配送覆盖模型
          </button>
        )}
      </div>

      {/* 目的地列表 */}
      {destinations.length > 0 && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[11px] text-muted-foreground">
            <span>
              {destinations.filter((d) => d.enabled).length} 个启用（上限 {ROUTE_MAX_RECOMMENDED}）
            </span>
            <span>
              路线覆盖 {Math.round(coverage.routeCoverage * 100)}% · 规模覆盖 {Math.round(coverage.scaleCoverage * 100)}% ·
              可信度 {coverage.confidence === "high" ? "高" : coverage.confidence === "medium" ? "中" : "低"}
            </span>
          </div>

          {destinations.map((d) => (
            <div key={d.id} className={`brutal p-2 space-y-1.5 ${d.enabled ? "bg-muted/20" : "bg-muted/10 opacity-50"}`}>
              <div className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={d.enabled}
                  disabled={busy}
                  onChange={() => patchDest(d.id, { enabled: !d.enabled })}
                  className="accent-foreground"
                  aria-label={`启用 ${d.name}`}
                />
                <select
                  value={d.kind}
                  disabled={busy}
                  onChange={(e) => patchDest(d.id, { kind: e.target.value as DemandDestinationKind })}
                  className="px-1.5 py-1 text-[11px] border-2 border-border bg-card"
                  aria-label="目的地类型"
                >
                  {(Object.keys(KIND_LABELS) as DemandDestinationKind[]).map((k) => (
                    <option key={k} value={k}>{KIND_LABELS[k]}</option>
                  ))}
                </select>
                <input
                  type="text"
                  value={d.name}
                  disabled={busy}
                  onChange={(e) => patchDest(d.id, { name: e.target.value })}
                  placeholder="名称"
                  className="flex-1 min-w-0 px-2 py-1 text-xs font-bold border-2 border-border bg-card"
                  aria-label="目的地名称"
                />
                {d.routeStatus === "ready" && d.routeDistanceKm !== undefined && (
                  <span className="text-[11px] font-mono text-lime shrink-0" title={`约 ${d.routeDurationMin} 分钟`}>
                    {d.routeDistanceKm}km
                  </span>
                )}
                {d.routeStatus === "failed" && (
                  <span className="text-[11px] text-orange shrink-0" title="骑行路线查询失败">
                    <AlertTriangle className="w-3 h-3" />
                  </span>
                )}
                <button
                  onClick={() => removeDest(d.id)}
                  disabled={busy}
                  className="brutal-btn p-1 text-muted-foreground shrink-0"
                  aria-label="删除目的地"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <div className="flex items-center gap-1">
                  <Users className="w-3 h-3 text-muted-foreground" />
                  {d.sizeMode === "exact" ? (
                    <div className="flex items-center gap-1">
                      <NumberField
                        value={d.exactSize ?? 0}
                        disabled={busy}
                        onChange={(v) => patchDest(d.id, { exactSize: v })}
                        ariaLabel="精确规模"
                      />
                      <span className="text-[10px] text-muted-foreground">人/户</span>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => patchDest(d.id, applyDestinationSizeSelection(d, "medium"))}
                        className="brutal-btn px-1.5 py-1 text-[10px] bg-card"
                      >
                        改用档位
                      </button>
                    </div>
                  ) : (
                    <select
                      value={d.sizeClass ?? "medium"}
                      disabled={busy}
                      onChange={(e) => {
                        const next = applyDestinationSizeSelection(d, e.target.value as "small" | "medium" | "large" | "exact");
                        patchDest(d.id, next);
                      }}
                      className="px-1.5 py-1 text-[11px] border-2 border-border bg-card"
                      aria-label="规模档"
                    >
                      <option value="small">小</option>
                      <option value="medium">中（默认）</option>
                      <option value="large">大</option>
                      <option value="exact">精确</option>
                    </select>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-1 w-full">
                  <NumberField
                    value={d.lng}
                    step={0.000001}
                    min={-180}
                    max={180}
                    disabled={busy}
                    ariaLabel={`${d.name || "目的地"}经度`}
                    placeholder="经度"
                    onChange={(lng) => patchDest(d.id, {
                      lng,
                      routeDistanceKm: undefined,
                      routeDurationMin: undefined,
                      routeFetchedAt: undefined,
                      routePath: undefined,
                      routeDistanceSource: undefined,
                      routeStatus: "pending",
                    })}
                  />
                  <NumberField
                    value={d.lat}
                    step={0.000001}
                    min={-90}
                    max={90}
                    disabled={busy}
                    ariaLabel={`${d.name || "目的地"}纬度`}
                    placeholder="纬度"
                    onChange={(lat) => patchDest(d.id, {
                      lat,
                      routeDistanceKm: undefined,
                      routeDurationMin: undefined,
                      routeFetchedAt: undefined,
                      routePath: undefined,
                      routeDistanceSource: undefined,
                      routeStatus: "pending",
                    })}
                  />
                </div>
                {allocations.length > 0 && (() => {
                  const alloc = allocations.find((a) => a.destination.id === d.id);
                  return alloc ? (
                    <span className="text-[10px] font-mono text-primary">
                      占总订单 {(alloc.totalOrderShare * 100).toFixed(1)}%
                    </span>
                  ) : null;
                })()}
              </div>
            </div>
          ))}

          <button
            type="button"
            onClick={addDest}
            disabled={busy}
            className="brutal-btn inline-flex items-center gap-1.5 px-2 py-1 text-[11px] font-bold bg-muted/40 text-foreground"
          >
            <Plus className="w-3 h-3" /> 手动添加目的地
          </button>
        </div>
      )}

      {/* 距离分布确认 */}
      {phase === "done" && derivedMix && (
        <div className="brutal bg-muted/40 p-3 space-y-1">
          <div className="text-xs font-bold text-foreground">推导距离分布（{derivedMix.confirmed ? "已确认" : "待确认"}）</div>
          <div className="text-[11px] font-mono text-muted-foreground">
            0-1km: {derivedMix.within1Km}% · 1-2km: {derivedMix.within2Km}% · 2-2.5km: {derivedMix.within2_5Km}% · 2.5-4km: {derivedMix.from2_5To4Km}% · 4km+: {derivedMix.beyond4Km}%
          </div>
          {coverage.warnings.length > 0 && (
            <div className="text-[10px] text-orange space-y-0.5 mt-1">
              {coverage.warnings.map((w, i) => (
                <div key={i}>· {w}</div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 无选址提示 */}
      {!location && (
        <div className="brutal bg-orange-soft p-3 text-xs text-foreground flex items-center gap-2">
          <MapPin className="w-4 h-4 shrink-0" />
          请先在选址关卡选定经营地址后再分析配送覆盖
        </div>
      )}
    </div>
  );
}
