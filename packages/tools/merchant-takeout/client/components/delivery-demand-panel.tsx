"use client";

import { useCallback, useState } from "react";
import { Search, MapPin, Loader2, Trash2, Plus, Users, CheckCircle2, AlertTriangle, Navigation, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { BASE } from "../../../client/base";
import type { MerchantStore, DemandDestination, DemandDestinationKind, AudienceBasketPreferences } from "../../lib/types";
import { loadAMap } from "./amap-loader";
import {
  selectDemandDestinations,
  allocateAudienceDestinations,
  deriveDistanceMix,
  demandCoverage,
  type DestinationAllocation,
} from "../../lib/delivery-demand";
import { calculateProfitDistribution, type ProfitDistribution } from "../../lib/profit-distribution";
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
  residents: "120300",
  workers: "120200",
  shoppers: "060100",
};

const SIZE_LABELS: Record<string, string> = { small: "小", medium: "中", large: "大" };

interface DeliveryDemandPanelProps {
  store: MerchantStore;
  onChange: (store: MerchantStore) => void;
}

type Phase = "idle" | "searching" | "editing" | "routing" | "results";

export default function DeliveryDemandPanel({ store, onChange }: DeliveryDemandPanelProps) {
  const [phase, setPhase] = useState<Phase>(store.deliveryDemand ? "results" : "idle");
  const [destinations, setDestinations] = useState<DemandDestination[]>(store.deliveryDemand?.destinations ?? []);
  const [searching, setSearching] = useState(false);
  const [routing, setRouting] = useState(false);
  const [routeProgress, setRouteProgress] = useState({ done: 0, total: 0 });
  const [distribution, setDistribution] = useState<ProfitDistribution | null>(null);
  const [allocations, setAllocations] = useState<DestinationAllocation[]>([]);
  const [derivedMix, setDerivedMix] = useState(store.platformRules.deliveryDistanceMix ?? null);
  const [prefs, setPrefs] = useState<AudienceBasketPreferences | null>(store.deliveryDemand?.basketPreferences ?? null);
  const [prefsLoading, setPrefsLoading] = useState(false);
  const [prefsConfirmed, setPrefsConfirmed] = useState(store.deliveryDemand?.preferencesConfirmed ?? false);

  const location = store.locations.find((l) => l.selected);
  const audience = store.profile.audience;

  const fetchPrefs = useCallback(async () => {
    setPrefsLoading(true);
    try {
      const res = await fetch(`${BASE}/api/tools/merchant-takeout/basket-preference`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ storeId: store.id }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || "获取失败");
      if (data.preferences && Object.keys(data.preferences).length > 0) {
        setPrefs(data.preferences);
        setPrefsConfirmed(false);
        toast("🟢 AI 已生成购物篮偏好建议，请确认后生效");
      } else {
        toast("⚠️ AI 未给出有效建议，请手动调整");
      }
      if (data.notes?.length) data.notes.forEach((n: string) => toast(`ℹ️ ${n}`));
    } catch (e) {
      toast(`🔴 ${e instanceof Error ? e.message : "获取失败"}`);
    } finally {
      setPrefsLoading(false);
    }
  }, [store.id]);

  const setPref = (bucket: string, basketId: string, value: number) => {
    setPrefs((prev) => {
      const next = { ...(prev ?? {}) };
      const bucketPrefs = { ...(next[bucket as keyof AudienceBasketPreferences] ?? {}) };
      bucketPrefs[basketId] = value / 100;
      next[bucket as keyof AudienceBasketPreferences] = bucketPrefs;
      return next;
    });
    setPrefsConfirmed(false);
  };

  const prefTotal = (bucket: string): number => {
    const p = prefs?.[bucket as keyof AudienceBasketPreferences];
    if (!p) return 0;
    return Math.round(Object.values(p).reduce((s, n) => s + n, 0) * 100);
  };

  const patchDest = (id: string, p: Partial<DemandDestination>) => {
    setDestinations((prev) => prev.map((d) => (d.id === id ? { ...d, ...p } : d)));
  };

  const removeDest = (id: string) => {
    setDestinations((prev) => prev.filter((d) => d.id !== id));
  };

  const addDest = () => {
    setDestinations((prev) => [
      ...prev,
      {
        id: uid(),
        name: "",
        kind: "residents",
        address: "",
        lng: 0,
        lat: 0,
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
    setSearching(true);
    setPhase("searching");
    try {
      const amap = await loadAMap();
      const center = [location.lng, location.lat];
      const radius = Math.max(location.deliveryRadius, 1) * 1000;
      const allPois: DemandDestination[] = [];

      const searchKind = (kind: DemandDestinationKind): Promise<void> =>
        new Promise((resolve) => {
          try {
            const ps = new amap.PlaceSearch({ type: KIND_SEARCH_CODES[kind], pageSize: 50 });
            ps.searchNearBy("", center, radius, (status: string, result: any) => {
              const pois = status === "complete" && result?.poiList?.pois ? result.poiList.pois : [];
              for (const p of pois) {
                const lng = p.location?.lng ?? p.location?.getLng?.();
                const lat = p.location?.lat ?? p.location?.getLat?.();
                if (typeof lng !== "number" || typeof lat !== "number" || !p.name?.trim()) continue;
                allPois.push({
                  id: uid(),
                  amapId: String(p.id ?? ""),
                  name: String(p.name).trim(),
                  kind,
                  address: String(p.address || ""),
                  lng,
                  lat,
                  enabled: true,
                  sizeMode: "default",
                  routeStatus: "pending",
                });
              }
              resolve();
            });
          } catch {
            resolve();
          }
        });

      await Promise.all((Object.keys(KIND_SEARCH_CODES) as DemandDestinationKind[]).map((k) => searchKind(k)));

      const selected = selectDemandDestinations({ lng: location.lng, lat: location.lat }, allPois);
      if (selected.length === 0) {
        toast("未搜到需求目的地，请手动添加或检查配送半径");
        setPhase("editing");
        return;
      }
      setDestinations(selected);
      setPhase("editing");
      toast(`搜到 ${selected.length} 个需求目的地（去重后），请补规模后计算路线`);
    } catch (e) {
      toast(`🔴 ${e instanceof Error ? e.message : "搜索失败"}`);
      setPhase("editing");
    } finally {
      setSearching(false);
    }
  }, [location]);

  const calculateRoutes = useCallback(async () => {
    if (!location) return;
    const enabled = destinations.filter((d) => d.enabled && d.name.trim() && Number.isFinite(d.lng) && Number.isFinite(d.lat));
    if (enabled.length === 0) {
      toast("没有启用的目的地");
      return;
    }
    setRouting(true);
    setPhase("routing");
    setRouteProgress({ done: 0, total: enabled.length });
    try {
      const amap = await loadAMap();
      const updated = [...destinations];

      for (let i = 0; i < enabled.length; i++) {
        const dest = enabled[i];
        const idx = updated.findIndex((d) => d.id === dest.id);

        try {
          const riding = new amap.Riding({ policy: 0 });
          const routeResult = await new Promise<{ distance: number; duration: number }>((resolve, reject) => {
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
                  });
                } else {
                  reject(new Error("no route"));
                }
              },
            );
          });

          updated[idx] = {
            ...updated[idx],
            routeDistanceKm: Math.round(routeResult.distance * 100) / 100,
            routeDurationMin: routeResult.duration,
            routeFetchedAt: Date.now(),
            routeStatus: "ready",
          };
        } catch {
          updated[idx] = { ...updated[idx], routeStatus: "failed", routeDistanceKm: undefined, routeDurationMin: undefined };
        }

        setRouteProgress({ done: i + 1, total: enabled.length });
        setDestinations(updated.map((d) => ({ ...d })));
      }

      // 计算利润分布
      setDestinations(updated);
      const testStore: MerchantStore = {
        ...store,
        deliveryDemand: {
          locationId: location.id,
          radiusKm: location.deliveryRadius,
          destinations: updated,
          preferencesConfirmed: prefsConfirmed,
          basketPreferences: prefs ?? undefined,
        },
      };
      const dist = calculateProfitDistribution(testStore);
      if (dist) {
        setDistribution(dist);
        const allocs = allocateAudienceDestinations(audience ?? { students: 0, workers: 0, residents: 0, shoppers: 0, other: 100, confirmed: true }, updated);
        setAllocations(allocs);
        const mix = deriveDistanceMix(audience ?? { students: 0, workers: 0, residents: 0, shoppers: 0, other: 100, confirmed: true }, allocs, store.platformRules.deliveryDistanceMix);
        setDerivedMix(mix);
        setPhase("results");
        toast(`路线计算完成（${updated.filter((d) => d.routeStatus === "ready").length}/${enabled.length} 成功）`);
      } else {
        toast("⚠️ 数据不完整，无法计算利润分布（请检查客群、菜单、销量）");
        setPhase("editing");
      }
    } catch (e) {
      toast(`🔴 ${e instanceof Error ? e.message : "路线计算失败"}`);
      setPhase("editing");
    } finally {
      setRouting(false);
    }
  }, [location, destinations, store, audience, prefsConfirmed, prefs]);

  const applyToModel = useCallback(() => {
    if (!location || !derivedMix) return;
    const newStore: MerchantStore = {
      ...store,
      deliveryDemand: {
        locationId: location.id,
        radiusKm: location.deliveryRadius,
        destinations,
        preferencesConfirmed: prefsConfirmed,
        basketPreferences: prefs ?? undefined,
        analyzedAt: Date.now(),
      },
      platformRules: {
        ...store.platformRules,
        deliveryDistanceMix: { ...derivedMix, confirmed: true },
      },
    };
    onChange(newStore);
    toast("🟢 配送客群模型已应用到经营基准");
  }, [location, derivedMix, destinations, store, onChange, prefsConfirmed, prefs]);

  const coverage = demandCoverage(destinations);

  return (
    <div className="brutal bg-card p-4 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-foreground">配送客群分析</h3>
          <p className="text-[11px] text-muted-foreground mt-0.5">
            以店铺为中心搜索 4km 内大学/小区/写字楼/商场，按骑行路线和客群结构计算利润范围
          </p>
        </div>
      </div>

      {/* 操作按钮 */}
      <div className="flex gap-2 flex-wrap">
        <button
          onClick={() => void searchPois()}
          disabled={searching || !location}
          className="brutal-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold bg-blue text-white disabled:opacity-50"
        >
          {searching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
          {searching ? "搜索中…" : destinations.length === 0 ? "分析配送客群" : "重新搜索"}
        </button>
        {destinations.length > 0 && (
          <button
            onClick={() => void calculateRoutes()}
            disabled={routing}
            className="brutal-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold bg-primary text-primary-foreground disabled:opacity-50"
          >
            {routing ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" /> {routeProgress.done}/{routeProgress.total}
              </>
            ) : (
              <>
                <Navigation className="w-3.5 h-3.5" /> 计算骑行路线与利润范围
              </>
            )}
          </button>
        )}
        {phase === "results" && distribution && derivedMix && (
          <button
            onClick={applyToModel}
            className="brutal-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold bg-lime text-white"
          >
            <CheckCircle2 className="w-3.5 h-3.5" /> 应用到经营模型
          </button>
        )}
      </div>

      {/* 客群购物篮偏好 */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="text-xs font-bold text-foreground">客群购物篮偏好</div>
          <div className="flex items-center gap-2">
            {store.baskets.length > 0 && (
              <button
                onClick={() => void fetchPrefs()}
                disabled={prefsLoading}
                className="brutal-btn inline-flex items-center gap-1.5 px-2 py-1 text-[11px] font-bold bg-blue text-white disabled:opacity-50"
              >
                {prefsLoading ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3" />} AI 估算偏好
              </button>
            )}
            <label className="flex items-center gap-1 text-[11px] cursor-pointer">
              <input
                type="checkbox"
                checked={prefsConfirmed}
                onChange={() => setPrefsConfirmed(!prefsConfirmed)}
                className="accent-foreground"
              />
              <span className={prefsConfirmed ? "text-lime font-bold" : "text-muted-foreground"}>
                {prefsConfirmed ? "✓ 已确认" : "待确认"}
              </span>
            </label>
          </div>
        </div>
        {!prefsConfirmed && (
          <div className="text-[10px] text-muted-foreground">
            未确认时利润分布使用全店购物篮占比；确认后每类客群独立使用偏好占比
          </div>
        )}
        {prefs && store.baskets.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {(["students", "workers", "residents", "shoppers", "other"] as const).map((bucket) => {
              const bucketPrefs = prefs[bucket];
              if (!bucketPrefs) return null;
              const total = prefTotal(bucket);
              const bucketLabel = bucket === "students" ? "大学生" : bucket === "workers" ? "上班族" : bucket === "residents" ? "居民" : bucket === "shoppers" ? "商圈" : "其他";
              return (
                <div key={bucket} className="brutal bg-muted/20 p-2 space-y-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-bold text-foreground">{bucketLabel}</span>
                    <span className={`font-mono font-bold ${Math.abs(total - 100) < 1 ? "text-lime" : "text-orange"}`}>
                      合计 {total}%
                    </span>
                  </div>
                  {store.baskets.map((b) => {
                    const pct = Math.round((bucketPrefs[b.id] ?? 0) * 100);
                    return (
                      <div key={b.id} className="flex items-center gap-1.5">
                        <span className="text-[10px] text-muted-foreground truncate flex-1">{b.name}</span>
                        <NumberField
                          value={pct}
                          onChange={(v) => setPref(bucket, b.id, v)}
                          ariaLabel={`${bucketLabel} × ${b.name} 占比`}
                        />
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 目的地列表 */}
      {destinations.length > 0 && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[11px] text-muted-foreground">
            <span>
              {destinations.filter((d) => d.enabled).length} 个启用 · 上限 30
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
                  onChange={() => patchDest(d.id, { enabled: !d.enabled })}
                  className="accent-foreground"
                  aria-label={`启用 ${d.name}`}
                />
                <select
                  value={d.kind}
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
                  onChange={(e) => patchDest(d.id, { name: e.target.value })}
                  placeholder="名称"
                  className="flex-1 min-w-0 px-2 py-1 text-xs font-bold border-2 border-border bg-card"
                  aria-label="目的地名称"
                />
                {d.routeStatus === "ready" && d.routeDistanceKm !== undefined && (
                  <span className="text-[11px] font-mono text-lime shrink-0">{d.routeDistanceKm}km</span>
                )}
                {d.routeStatus === "failed" && (
                  <span className="text-[11px] text-orange shrink-0" title="骑行路线查询失败">
                    <AlertTriangle className="w-3 h-3" />
                  </span>
                )}
                <button
                  onClick={() => removeDest(d.id)}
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
                        onChange={(v) => patchDest(d.id, { exactSize: v })}
                        ariaLabel="精确规模"
                      />
                      <span className="text-[10px] text-muted-foreground">人/户</span>
                    </div>
                  ) : (
                    <select
                      value={d.sizeClass ?? "medium"}
                      onChange={(e) => patchDest(d.id, { sizeMode: "class", sizeClass: e.target.value as "small" | "medium" | "large" })}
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
            className="brutal-btn inline-flex items-center gap-1.5 px-2 py-1 text-[11px] font-bold bg-muted/40 text-foreground"
          >
            <Plus className="w-3 h-3" /> 手动添加目的地
          </button>
        </div>
      )}

      {/* 利润分布结果 */}
      {phase === "results" && distribution && (
        <div className="space-y-3">
          <div className="brutal bg-lime-soft/50 p-3 space-y-2">
            <div className="text-xs font-bold text-foreground">利润分布（订单加权 P10 / P50 / P90 / 平均）</div>
            <div className="text-[10px] text-muted-foreground">
              基于骑行路线、规模权重和客群结构的经营情景估算，不等同实际订单预测
            </div>
            <table className="w-full border-collapse text-xs font-mono">
              <thead>
                <tr className="border-b-2 border-border text-left text-[10px] text-muted-foreground">
                  <th className="py-1">指标</th>
                  <th className="py-1 text-right">P10</th>
                  <th className="py-1 text-right">P50</th>
                  <th className="py-1 text-right">P90</th>
                  <th className="py-1 text-right">平均</th>
                </tr>
              </thead>
              <tbody>
                <tr className="border-b border-border">
                  <td className="py-1">配送费/单</td>
                  <td className="py-1 text-right">{money(distribution.deliveryFee.p10)}</td>
                  <td className="py-1 text-right">{money(distribution.deliveryFee.p50)}</td>
                  <td className="py-1 text-right">{money(distribution.deliveryFee.p90)}</td>
                  <td className="py-1 text-right font-bold">{money(distribution.deliveryFee.weightedAvg)}</td>
                </tr>
                <tr className="border-b border-border">
                  <td className="py-1">贡献利润/单</td>
                  <td className="py-1 text-right">{money(distribution.contribution.p10)}</td>
                  <td className="py-1 text-right">{money(distribution.contribution.p50)}</td>
                  <td className="py-1 text-right">{money(distribution.contribution.p90)}</td>
                  <td className="py-1 text-right font-bold">{money(distribution.contribution.weightedAvg)}</td>
                </tr>
                <tr>
                  <td className="py-1">最终净利润/单</td>
                  <td className="py-1 text-right">{money(distribution.finalNet.p10)}</td>
                  <td className="py-1 text-right">{money(distribution.finalNet.p50)}</td>
                  <td className="py-1 text-right">{money(distribution.finalNet.p90)}</td>
                  <td className="py-1 text-right font-bold">{money(distribution.finalNet.weightedAvg)}</td>
                </tr>
              </tbody>
            </table>
          </div>

          <div className="brutal bg-yellow-soft/50 p-3 space-y-2">
            <div className="text-xs font-bold text-foreground">首年经营情景</div>
            <div className="grid grid-cols-3 gap-2 text-xs font-mono">
              <div className="border-2 border-border p-2">
                <div className="text-[10px] text-muted-foreground">保守</div>
                <div className="text-sm font-black">{money(distribution.annualScenarios.conservative)}</div>
              </div>
              <div className="border-2 border-border p-2 bg-muted/20">
                <div className="text-[10px] text-muted-foreground">基准</div>
                <div className="text-sm font-black">{money(distribution.annualScenarios.baseline)}</div>
              </div>
              <div className="border-2 border-border p-2">
                <div className="text-[10px] text-muted-foreground">乐观</div>
                <div className="text-sm font-black">{money(distribution.annualScenarios.optimistic)}</div>
              </div>
            </div>
          </div>

          {derivedMix && (
            <div className="brutal bg-muted/40 p-3 space-y-1">
              <div className="text-xs font-bold text-foreground">推导距离分布（{derivedMix.confirmed ? "已确认" : "待确认"}）</div>
              <div className="text-[11px] font-mono text-muted-foreground">
                0-1km: {derivedMix.within1Km}% · 1-2km: {derivedMix.within2Km}% · 2-2.5km: {derivedMix.within2_5Km}% · 2.5-4km: {derivedMix.from2_5To4Km}% · 4km+: {derivedMix.beyond4Km}%
              </div>
            </div>
          )}

          {coverage.warnings.length > 0 && (
            <div className="brutal bg-orange-soft p-2 text-[11px] text-muted-foreground space-y-0.5">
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
          请先在第 2 关选定经营地址后再分析配送客群
        </div>
      )}
    </div>
  );
}
