"use client";
import { capacityFlow } from '../../lib/demand-flow';

import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { Search, MapPin, Loader2, Trash2, Plus, CheckCircle2, AlertTriangle, Navigation, RotateCw } from "lucide-react";
import { toast } from "sonner";
import type { MerchantStore, DemandDestination, DemandDestinationKind, DemandSubject, DeliveryDemandModel, PoiSearchRecord } from "../../lib/types";
import DemandSubjectEditor from "./demand-subject-editor";
import { loadAMap } from "./amap-loader";
import {
  selectDemandDestinations,
  allocateAudienceDestinations,
  setDemandDestinationEnabled,
  applyDeliveryAnalysis,
  deriveDistanceMix,
  hasDisabledDemandRepresentative,
  demandCoverage,
  classifyDemandPoi,
  createDemandSubjects,
  createDeliveryAnalysisSignature,
  parseAmapRidingResult,
  formatRouteDuration,
  manualDestinationLocation,
  isCurrentGeneration,
  invalidateDeliveryModel,
  currentDeliveryDemand,
  deliveryInputs,
  invalidateMismatchedDeliveryModel,
  ROUTE_MAX_RECOMMENDED,
  calculatePendingRoutes,
  classifyAmapError,
  createAmapRequestQueue,
  routeAnalysisPhase,
  searchDemandPoiPages,
  patchDemandDestination,
  poiSearchBlocksConfirm,
  acceptPoiSample,
  canAcceptPoiSample,
  type AmapAttempt,
  type DestinationAllocation,
} from "../../lib/delivery-demand";
import NumberField from "./number-field";
import type { SaveStatus } from "./use-auto-save";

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
  residents: "120300", // 住宅区（含住宅小区/宿舍），不混入写字楼/园区
  workers: "120200",
  shoppers: "060100",
};

/** 分析半径范围 */
const ANALYSIS_RADIUS_MIN = 1;
const ANALYSIS_RADIUS_MAX = 8;
const ANALYSIS_RADIUS_DEFAULT = 4;

interface DeliveryDemandPanelProps {
  store: MerchantStore;
  onChange: Dispatch<SetStateAction<MerchantStore>>;
  saveStatus?:SaveStatus; saveError?:string|null; onRetrySave?:()=>void;
  onReloadLatest?: () => void; onForceSave?: () => void;
}

type Phase = "idle" | "searching" | "editing" | "routing" | "done";

/**
 * 配送覆盖模型（第 2 关·黄金选址）：只负责地理事实采集——
 * 搜索目的地 → 楼栋聚合 → 补规模 → 计算骑行路线 → 推导距离分布 → 确认写入。
 * 不展示利润分布（经营结算）和购物篮偏好（第 6 关）。
 */
export default function DeliveryDemandPanel({ store, onChange,saveStatus,saveError,onRetrySave,onReloadLatest,onForceSave }: DeliveryDemandPanelProps) {
  const location = store.locations.find((l) => l.selected);
  const demand = currentDeliveryDemand(store);
  const [phase, setPhase] = useState<Phase>(demand?.distanceMix.confirmed ? "done" : demand ? "editing" : "idle");
  const [destinations, setDestinations] = useState<DemandDestination[]>(demand?.destinations ?? []);
  const [subjects, setSubjects] = useState<DemandSubject[]>(demand?.subjects ?? []);
  const [radiusKm, setRadiusKm] = useState(demand?.radiusKm ?? ANALYSIS_RADIUS_DEFAULT);
  const [searching, setSearching] = useState(false);
  const [routing, setRouting] = useState(false);
  const [routeProgress, setRouteProgress] = useState({ done: 0, total: 0 });
  const [derivedMix, setDerivedMix] = useState(demand?.distanceMix ?? null);
  const [allocations, setAllocations] = useState<DestinationAllocation[]>([]);
  const [analysisSignature, setAnalysisSignature] = useState<string | null>(null);
  const [poiSearch, setPoiSearch] = useState<PoiSearchRecord | null>(demand?.poiSearch ?? (demand && !demand.distanceMix.confirmed
    ? { kinds: [], complete: false, failedPages: [], pauseReason: null, acceptedSampleAt: null } : null));
  const searchGeneration = useRef(0);
  const routeGeneration = useRef(0);
  const [amapQueue] = useState(createAmapRequestQueue);
  const operationController = useRef<AbortController | null>(null);
  const [confirmationRequested,setConfirmationRequested]=useState(false);
  useEffect(()=>{
    if(!searching&&!routing&&demand?.distanceMix.confirmed){
      setDerivedMix(demand.distanceMix);setPhase('done');
    }
  },[demand?.distanceMix,searching,routing]);
  const [poiPage,setPoiPage]=useState(1);
  useEffect(()=>{
    if(!confirmationRequested)return;
    if(saveStatus==='saved'){toast('配送覆盖模型已保存确认');setConfirmationRequested(false);}
    if(saveStatus==='error'){toast.error(saveError||'保存失败，请重试');setConfirmationRequested(false);}
    if(saveStatus==='conflict'){toast.error(saveError||'店铺已在其他标签页更新，请选择加载最新版本或覆盖保存');setConfirmationRequested(false);}
  },[saveStatus,saveError,confirmationRequested]);

  const capacityMode = store.profile.marketCapacity?.mode === 'capacity';
  const audience = capacityMode ? capacityFlow(store).audience : store.profile.audience;
  const busy = searching || routing;
  const locationSignature = `${location?.id ?? ""}:${location?.name ?? ""}:${location?.address ?? ""}:${location?.lng ?? ""}:${location?.lat ?? ""}:${radiusKm}`;
  const inputSignature = capacityMode ? `${locationSignature}:capacity:${JSON.stringify(store.profile.audiencePotential)}` : `${locationSignature}:${audience?.students ?? ""}:${audience?.residents ?? ""}:${audience?.workers ?? ""}:${audience?.shoppers ?? ""}:${audience?.other ?? ""}:${audience?.confirmed ?? ""}`;
  const previousLocationSignature = useRef(locationSignature);
  const previousInputSignature = useRef(inputSignature);

  const invalidateAnalysis = useCallback(() => {
    setDerivedMix(null);
    setAllocations([]);
    setAnalysisSignature(null);
    setPhase("editing");
  }, []);

  useEffect(() => {
    if (invalidateMismatchedDeliveryModel(store) !== store) onChange(current => invalidateMismatchedDeliveryModel(current));
  }, [store, onChange]);

  useEffect(() => {
    if (previousInputSignature.current === inputSignature) return;
    previousInputSignature.current = inputSignature;
    const locationChanged = previousLocationSignature.current !== locationSignature;
    if (locationChanged) {
      previousLocationSignature.current = locationSignature;
      setDestinations([]);
      setSubjects([]);
      setPoiSearch({ kinds: [], complete: false, failedPages: [], pauseReason: "选址或半径已变化，请重新搜索", acceptedSampleAt: null });
    }
    invalidateAnalysis();
    operationController.current?.abort();
    amapQueue.reset();
    searchGeneration.current++;
    routeGeneration.current++;
    setSearching(false);
    setRouting(false);
    onChange(current => deliveryInputs(current) === deliveryInputs(store)
      ? current.deliveryDemand && !locationChanged
        ? { ...current, deliveryDemand: { ...current.deliveryDemand, analyzedAt: null, distanceMix: { ...current.deliveryDemand.distanceMix, confirmed: false } } }
        : invalidateDeliveryModel(current)
      : current);
  }, [inputSignature, invalidateAnalysis, store, onChange, amapQueue]);

  useEffect(() => () => operationController.current?.abort(), []);

  const startOperation = () => {
    operationController.current?.abort();
    const controller = new AbortController();
    operationController.current = controller;
    amapQueue.reset();
    return controller;
  };

  const draftModel = (pois = destinations, nextSubjects = subjects, nextPoiSearch: PoiSearchRecord | null = poiSearch): DeliveryDemandModel => ({
    modelVersion: 2, locationId: location!.id, radiusKm, destinations: pois, subjects: nextSubjects,
    basketPreferences: demand?.basketPreferences ?? null, preferencesConfirmed: demand?.preferencesConfirmed ?? false,
    analyzedAt: null, poiSearch: nextPoiSearch,
    distanceMix: { ...(demand?.distanceMix ?? { within1Km: 0, within2Km: 0, within2_5Km: 100, from2_5To4Km: 0, beyond4Km: 0 }), confirmed: false },
  });
  const saveDraft = (pois: DemandDestination[], nextSubjects: DemandSubject[], isCurrent = () => true, nextPoiSearch: PoiSearchRecord | null = poiSearch) => {
    setDestinations(pois);
    setSubjects(nextSubjects);
    if (location) onChange(current => {
      if (!isCurrent() || deliveryInputs(current) !== deliveryInputs(store)) return current;
      const previous = currentDeliveryDemand(current);
      return { ...current, deliveryDemand: { ...draftModel(pois, nextSubjects, nextPoiSearch),
        basketPreferences: previous?.basketPreferences ?? null, preferencesConfirmed: previous?.preferencesConfirmed ?? false,
        distanceMix: { ...(previous?.distanceMix ?? draftModel().distanceMix), confirmed: false },
      } };
    });
  };

  const patchDest = (id: string, p: Partial<DemandDestination>) => {
    invalidateAnalysis();
    if (p.enabled !== undefined) {
      const model = setDemandDestinationEnabled(draftModel(), id, p.enabled);
      saveDraft(model.destinations, model.subjects);
      return;
    }
    const pois = destinations.map((d) => (d.id === id ? patchDemandDestination(d, p) : d));
    const nextSubjects = subjects.flatMap(s => {
      if (!s.destinationIds.includes(id) || !p.kind || p.kind === s.kind) return [s];
      const members = s.destinationIds.filter(member => member !== id);
      return [...(members.length ? [{ ...s, pickupDestinationId: s.pickupDestinationId && members.includes(s.pickupDestinationId) ? s.pickupDestinationId : undefined, destinationIds: members, representativeDestinationId: members.includes(s.representativeDestinationId) ? s.representativeDestinationId : members[0] }] : []), ...createDemandSubjects(pois.filter(d => d.id === id), subjects.map(s => s.id))];
    });
    saveDraft(pois, nextSubjects);
  };

  const removeDest = (id: string) => {
    invalidateAnalysis();
    const pois = destinations.filter(d => d.id !== id);
    const nextSubjects = subjects.flatMap(s => {
      const members = s.destinationIds.filter(member => member !== id);
      return members.length ? [{ ...s, pickupDestinationId: s.pickupDestinationId && members.includes(s.pickupDestinationId) ? s.pickupDestinationId : undefined, destinationIds: members, representativeDestinationId: members.includes(s.representativeDestinationId) ? s.representativeDestinationId : members[0] }] : [];
    });
    saveDraft(pois, nextSubjects);
  };

  const addDest = () => {
    if (!location) return;
    invalidateAnalysis();
    const pois: DemandDestination[] = [
      ...destinations,
      {
        id: uid(),
        amapId: null,
        name: "",
        kind: "residents",
        address: "",
        ...manualDestinationLocation(location),
        enabled: true,
        sizeMode: "default",
        exactSize: null,
        sizeClass: null,
        routeDistanceKm: null,
        routeDurationMin: null,
        routeFetchedAt: null,
        routeStatus: "pending",
        routeErrorKind: null,
        routeError: null,
        routePath: null,
        routeDistanceSource: null,
        childPois: null,
      },
    ];
    saveDraft(pois, [...subjects, ...createDemandSubjects(pois.slice(-1), subjects.map(s => s.id))]);
  };

  const searchPois = useCallback(async () => {
    if (!location) {
      toast("请先在选址关卡选定经营地址");
      return;
    }
    const generation = ++searchGeneration.current;
    routeGeneration.current++;
    const controller = startOperation();
    invalidateAnalysis();
    const pendingSearch: PoiSearchRecord = { kinds: [], complete: false, failedPages: [], pauseReason: "搜索尚未完成，请重新搜索", acceptedSampleAt: null };
    setPoiSearch(pendingSearch);
    saveDraft(destinations, subjects, () => generation === searchGeneration.current && !controller.signal.aborted, pendingSearch);
    setSearching(true);
    setPhase("searching");
    try {
      const amap = await loadAMap();
      const center = [location.lng, location.lat];
      const radius = Math.max(radiusKm, ANALYSIS_RADIUS_MIN) * 1000;
      const allPois: DemandDestination[] = [];
      let rawCount = 0;
      let excludedCount = 0;
      const searchResult = await searchDemandPoiPages(
        Object.keys(KIND_SEARCH_CODES) as DemandDestinationKind[],
        amapQueue,
        (kind, page) => new Promise<AmapAttempt<{ pois: any[]; count?: number }>>((resolve) => {
          let settled = false;
          let timer: number;
          const finish = (result: AmapAttempt<{ pois: any[]; count?: number }>) => {
            if (settled) return;
            settled = true;
            window.clearTimeout(timer);
            resolve(result);
          };
          timer = window.setTimeout(() => finish({ ok: false, kind: "timeout", evidence: "PlaceSearch timeout" }), 15000);
          try {
            const ps = new amap.PlaceSearch({ type: KIND_SEARCH_CODES[kind], pageSize: 50, pageIndex: page });
            ps.searchNearBy("", center, radius, (status: string, result: any) => {
              if (status === "complete") {
                const count = result?.poiList?.count;
                finish({ ok: true, value: { pois: result?.poiList?.pois ?? [], count: count == null || count === "" ? undefined : Number(count) } });
              } else {
                finish({ ok: false, kind: classifyAmapError(status, result), evidence: { status, result } });
              }
            });
          } catch (error) {
            finish({ ok: false, kind: "service-unavailable", evidence: error instanceof Error ? error.message : error });
          }
        }),
        { signal: controller.signal },
      );
      if (generation !== searchGeneration.current || controller.signal.aborted) return;

      for (const { pois } of searchResult.pages) {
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
              exactSize: null,
              sizeClass: null,
              routeDistanceKm: null,
              routeDurationMin: null,
              routeFetchedAt: null,
              routeStatus: "pending",
              routeErrorKind: null,
              routeError: null,
              routePath: null,
              routeDistanceSource: null,
              childPois: null,
            });
          }
      }

      const selected = selectDemandDestinations({ lng: location.lng, lat: location.lat }, allPois);
      const failedPages = searchResult.failedPages;
      const failures = [...searchResult.failedByKind].map(([reason, count]) => `${reason} ${count} 页`).join("、");
      const paused = searchResult.pauseReason ? `，已暂停：${searchResult.pauseReason}` : "";
      const nextPoiSearch: PoiSearchRecord = {
        kinds: searchResult.kindStats,
        complete: !searchResult.pauseReason && failedPages.length === 0 && !searchResult.cancelled,
        failedPages: failedPages.map(({ kind, page, reason }) => ({ kind, page, reason })),
        pauseReason: searchResult.pauseReason ?? null,
        acceptedSampleAt: null,
      };
      setPoiSearch(nextPoiSearch);
      saveDraft(selected, createDemandSubjects(selected), () => generation === searchGeneration.current && !controller.signal.aborted, nextPoiSearch);
      if (selected.length === 0) {
        toast(`${excludedCount > 0 ? `搜到 ${excludedCount} 个 POI 但全部被过滤（中小学/培训等）` : "未搜到需求目的地"}${failures ? `，失败：${failures}` : ""}${paused}，请手动添加或检查分析半径`);
        setPhase("editing");
        return;
      }
      setPhase("editing");
      toast(`有效 POI ${rawCount}（排除 ${excludedCount} 个中小学/培训等）→ 保留 ${selected.length} 个目的地${failures ? `，失败：${failures}` : ""}${paused}，请管理主体规模后计算路线`);
    } catch (e) {
      if (!isCurrentGeneration(generation, searchGeneration.current)) return;
      const failedSearch: PoiSearchRecord = { kinds: [], complete: false, failedPages: [], pauseReason: e instanceof Error ? e.message : "unknown", acceptedSampleAt: null };
      setPoiSearch(failedSearch);
      saveDraft(destinations, subjects, () => generation === searchGeneration.current && !controller.signal.aborted, failedSearch);
      toast(`🔴 ${e instanceof Error ? e.message : "搜索失败"}`);
      setPhase("editing");
    } finally {
      if (isCurrentGeneration(generation, searchGeneration.current)) setSearching(false);
    }
  }, [location, radiusKm, store, onChange, invalidateAnalysis, amapQueue]);

  const calculateRoutes = useCallback(async () => {
    if (!location) return;
    const enabled = destinations.filter((d) => d.enabled && d.name.trim() && Number.isFinite(d.lng) && Number.isFinite(d.lat) && (d.lng !== 0 || d.lat !== 0));
    if (enabled.length === 0) {
      toast("没有启用的目的地");
      return;
    }
    if (enabled.length > ROUTE_MAX_RECOMMENDED) {
      const minutes = Math.max(1, Math.ceil(enabled.length * 0.6 / 60));
      toast(`⚠️ ${enabled.length} 个目的地，预计约 ${minutes} 分钟；每 20 个自动保存，中断后可续算`);
    }
    const generation = ++routeGeneration.current;
    searchGeneration.current++;
    const controller = startOperation();
    invalidateAnalysis();
    setRouting(true);
    setPhase("routing");
    setRouteProgress({ done: 0, total: enabled.length });
    try {
      const routeResult = await calculatePendingRoutes(
        location,
        destinations,
        amapQueue,
        async (dest) => {
          const amap = await loadAMap();
          return new Promise((resolve) => {
          let settled = false;
          let timer: number;
          const finish = (result: AmapAttempt<{ distance: number; duration: number; path: Array<{ lng: number; lat: number }> }>) => {
            if (settled) return;
            settled = true;
            window.clearTimeout(timer);
            resolve(result);
          };
          timer = window.setTimeout(() => finish({ ok: false, kind: "timeout", evidence: "Riding timeout" }), 15000);
          try {
            new amap.Riding({ policy: 0 }).search(
              [location.lng, location.lat],
              [dest.lng, dest.lat],
              (status: string, result: any) => {
                finish(parseAmapRidingResult(status, result));
              },
            );
          } catch (error) {
            finish({ ok: false, kind: "service-unavailable", evidence: error instanceof Error ? error.message : error });
          }
          });
        },
        Date.now(),
        (done, total) => {
          if (!controller.signal.aborted) setRouteProgress({ done, total });
        },
        {
          signal: controller.signal,
          partialEvery: 20,
          onPartial: (updated) => {
            if (generation !== routeGeneration.current || controller.signal.aborted) return;
            saveDraft(updated, subjects, () => generation === routeGeneration.current && !controller.signal.aborted);
          },
        },
      );
      if (generation !== routeGeneration.current || controller.signal.aborted) return;
      const updated = routeResult.destinations;

      // 推导距离分布（使用实际目的地分配，不再传空数组）
      setDestinations(updated);
      const fallback = demand?.distanceMix;
      const defaultAudience = { students: 0, workers: 0, residents: 0, shoppers: 0, other: 100, confirmed: true };
      const capacity = capacityMode ? capacityFlow({ ...store, deliveryDemand: draftModel(updated) }) : null;
      const allocs = capacity?.allocations ?? allocateAudienceDestinations(
        audience ?? defaultAudience,
        updated,
        location ? { lng: location.lng, lat: location.lat } : undefined,
        subjects,
      );
      const mix = deriveDistanceMix(capacity?.audience ?? audience ?? defaultAudience, allocs, location, fallback);
      setDerivedMix(mix);
      setAllocations(allocs);
      const summary = routeResult.summary;
      saveDraft(updated, subjects, () => generation === routeGeneration.current && !controller.signal.aborted);
      const completion = routeAnalysisPhase(summary, poiSearchBlocksConfirm(poiSearch), updated, subjects);
      setAnalysisSignature(completion.confirmable ? createDeliveryAnalysisSignature(location, radiusKm, updated, audience, subjects) : null);
      setPhase(completion.phase);
      toast(poiSearchBlocksConfirm(poiSearch)
        ? "POI 搜索不完整，请接受样本后重新计算路线"
        : `路线：复用 ${summary.reused}，新增成功 ${summary.succeeded}，仍失败 ${summary.failed}，估算 ${summary.estimated}${summary.pending ? `，待计算 ${summary.pending}` : ""}${summary.pauseReason ? `，已暂停：${summary.pauseReason}` : ""}`);
    } catch (e) {
      if (!isCurrentGeneration(generation, routeGeneration.current)) return;
      toast(`🔴 ${e instanceof Error ? e.message : "路线计算失败"}`);
      setPhase("editing");
    } finally {
      if (isCurrentGeneration(generation, routeGeneration.current)) setRouting(false);
    }
  }, [location, radiusKm, destinations, subjects, store, audience, invalidateAnalysis, amapQueue, poiSearch]);

  const rederive = () => {
    if (!location || !audience?.confirmed) { toast("请先确认客群占比"); return; }
    const pending = destinations.filter(d => d.enabled && d.routeStatus !== "ready" && d.routeStatus !== "failed").length;
    const blockedPoi = poiSearchBlocksConfirm(poiSearch);
    const sizesComplete = subjects.every(s => s.scale.mode !== "exact" || (s.scale.value !== null && s.scale.value > 0));
    const disabledRep = hasDisabledDemandRepresentative(destinations, subjects);
    const completion = routeAnalysisPhase({ pending }, blockedPoi, destinations, subjects);
    const capacity = capacityMode ? capacityFlow({ ...store, deliveryDemand: draftModel() }) : null;
    const allocs = capacity?.allocations ?? allocateAudienceDestinations(audience, destinations, location, subjects);
    const nextMix = deriveDistanceMix(capacity?.audience ?? audience, allocs, location, demand?.distanceMix);
    const sig = createDeliveryAnalysisSignature(location, radiusKm, destinations, audience, subjects);
    setAllocations(allocs);
    setDerivedMix(nextMix);
    setAnalysisSignature(completion.confirmable ? sig : null);
    setPhase(completion.phase);

    if (!completion.confirmable) {
      const reasons: string[] = [];
      if (blockedPoi) reasons.push("POI 搜索不完整，请先接受已返回样本或重新搜索");
      if (pending > 0) reasons.push(`还有 ${pending} 个目的地未计算骑行路线，请先点「计算骑行路线」`);
      if (!sizesComplete) reasons.push("有主体数值规模未填写正数，请补齐");
      if (disabledRep) reasons.push("有启用成员所在主体的代表点被禁用，请重新选择代表点");
      toast(`已重算距离分布，但暂不能确认：${reasons.join("；") || "条件不足"}`);
      return;
    }
    if (demand?.distanceMix.confirmed) {
      toast("当前模型已确认，无需重复确认");
      return;
    }
    const analyzedAt = Date.now();
    onChange(current => deliveryInputs(current) === deliveryInputs(store)
      ? applyDeliveryAnalysis(current, location.id, radiusKm, destinations, { ...nextMix, confirmed: true }, analyzedAt, subjects, capacity ?? undefined) : current);
    setConfirmationRequested(true);
    toast("已重新推导距离分布并自动确认，等待保存…");
  };

  const acceptSample = useCallback(() => {
    if (!poiSearch || !canAcceptPoiSample(poiSearch)) return;
    const next = acceptPoiSample(poiSearch);
    setPoiSearch(next);
    if (location) onChange(current => {
      if (deliveryInputs(current) !== deliveryInputs(store)) return current;
      const previous = currentDeliveryDemand(current);
      return { ...current, deliveryDemand: { ...(previous ?? draftModel(destinations, subjects, next)), poiSearch: next } };
    });
    toast("已按已返回 POI 样本继续分析（非全量）");
  }, [poiSearch, location, store, onChange, destinations, subjects]);

  const applyToModel = useCallback(() => {
    if(demand?.distanceMix.confirmed){toast(saveStatus==='conflict'?'店铺已在其他标签页更新，请选择加载最新版本或覆盖保存':saveStatus==='error'?'模型保存失败，请点击重试保存':saveStatus==='saving'?'正在保存，请稍候':'当前模型已确认，无需重复确认');return;}
    if (poiSearchBlocksConfirm(poiSearch)) {
      toast("POI 搜索不完整，请先接受样本或重新搜索");
      setAnalysisSignature(null);
      return;
    }
    if (!location || !derivedMix || analysisSignature !== createDeliveryAnalysisSignature(location, radiusKm, destinations, audience, subjects)) {
      toast("分析输入已变化，请重新计算路线");
      invalidateAnalysis();
      return;
    }
    const analyzedAt = Date.now();
    onChange(current => deliveryInputs(current) === deliveryInputs(store)
      ? applyDeliveryAnalysis(current, location.id, radiusKm, destinations, { ...derivedMix, confirmed: true }, analyzedAt, subjects, capacityMode ? capacityFlow({ ...current, deliveryDemand: draftModel() }) : undefined) : current);
    setConfirmationRequested(true);
    toast("模型已确认，等待保存…");
  }, [location, radiusKm, derivedMix, analysisSignature, destinations, subjects, audience, demand, store, onChange, invalidateAnalysis, poiSearch,saveStatus]);

  const coverage = demandCoverage(destinations, subjects);

  return (
    <div className="brutal bg-card p-4 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-foreground">配送覆盖分析</h3>
          <p className="text-[11px] text-muted-foreground mt-0.5">
            搜索大学/小区/写字楼/商场，保留所有 POI，手动确认同类主体归组，计算骑行路线并推导配送距离分布
          </p>
        </div>
      </div>

      {/* 操作按钮 */}
      <div className="flex gap-2 flex-wrap items-center">
        {destinations.length > 0 && (
          <button
            type="button"
            disabled={busy}
            onClick={rederive}
            className={`brutal-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold disabled:opacity-50 ${demand?.distanceMix.confirmed ? "bg-card text-foreground" : "bg-orange text-white"}`}
          >
            <RotateCw className="w-3.5 h-3.5" /> 重新推导距离分布（复用路线）
          </button>
        )}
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
        {destinations.length > 0 && (
          <button
            onClick={applyToModel}
            disabled={busy || (!demand?.distanceMix.confirmed && (phase !== 'done' || !derivedMix))}
            className="brutal-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold bg-lime text-white disabled:opacity-50"
          >
            <CheckCircle2 className="w-3.5 h-3.5" /> {demand?.distanceMix.confirmed ? '配送覆盖模型已确认' : '确认配送覆盖模型'}
          </button>
        )}
      </div>
      <div role="status" className="text-xs text-muted-foreground">{demand?.distanceMix.confirmed ? <>当前模型已确认 · {saveStatus==='saving'?'保存中…':saveStatus==='error'?'保存失败':saveStatus==='conflict'?'保存冲突（其他标签页已更新）':`确认时间 ${demand.analyzedAt ? new Date(demand.analyzedAt).toLocaleString('zh-CN'):'未知'}`}</> : <span className="font-bold text-orange">主体或 POI 已变化：点击「重新推导距离分布（复用路线）」将自动确认模型。</span>}{saveStatus==='error'&&<button type="button" onClick={onRetrySave} className="ml-2 underline">重试保存</button>}{saveStatus==='conflict'&&<span className="ml-2 inline-flex flex-wrap gap-2"><button type="button" onClick={onReloadLatest} className="underline">加载最新版本</button><button type="button" onClick={onForceSave} className="underline">以本页覆盖保存</button></span>}</div>

      {poiSearch && !searching && (
        <div role="status" className="text-[11px] space-y-1">
          {poiSearch.complete
            ? <div className="text-muted-foreground">POI 搜索完成。</div>
            : <div className="text-orange">POI 搜索不完整或历史完整性未知，不能视为全量。{canAcceptPoiSample(poiSearch) ? "可接受已返回 POI 作为样本继续分析。" : "API 查询失败或未完成，请重新搜索。"}</div>}
          {poiSearch.kinds.length > 0 && (
            <div className="space-y-0.5">
              {poiSearch.kinds.map(({ kind, declared, fetched }) => (
                <div key={kind}>
                  {KIND_LABELS[kind]}：获取 {fetched}{declared != null ? ` / 接口声明 ${declared}` : "（总数未知）"}
                </div>
              ))}
            </div>
          )}
          {poiSearch.failedPages.map(({ kind, page, reason }, i) => (
            <div key={i}>
              {KIND_LABELS[kind]} 第 {page} 页：
              {reason === "incomplete" ? "API 截断：返回数量不足 count（提前空页/短页或结果缺失）"
                : reason === "repeated-page" ? "API 截断：返回重复页，已停止翻页"
                  : `API 查询失败：${reason}`}。已保留返回结果，不绕过 API 限制。
            </div>
          ))}
          {poiSearch.pauseReason && <div>已暂停：{poiSearch.pauseReason}</div>}
          {canAcceptPoiSample(poiSearch) && poiSearch.acceptedSampleAt == null && (
            <button type="button" onClick={acceptSample} disabled={busy} className="brutal-btn px-2 py-1 text-[11px] font-bold bg-orange text-white">
              接受已返回 POI，按样本继续分析
            </button>
          )}
          {!poiSearch.complete && poiSearch.acceptedSampleAt != null && (
            <div className="text-orange">已按非全量样本继续分析。</div>
          )}
        </div>
      )}

      {/* 目的地列表 */}
      {location && subjects.length > 0 && <DemandSubjectEditor storeId={store.id} model={draftModel()} origin={location} disabled={busy} onPatchDestination={patchDest} onRemoveDestination={removeDest} onChange={model => {
        invalidateAnalysis(); saveDraft(model.destinations, model.subjects);
      }} />}
      {destinations.length > 0 && (
        <details className="space-y-1.5"><summary className="cursor-pointer font-bold text-xs">高级 POI 编辑（{destinations.length} 个，坐标/类型/删除，点击展开）</summary>
          <div className="flex items-center justify-between text-[11px] text-muted-foreground">
            <span>
              共 {destinations.length} 个，{destinations.filter((d) => d.enabled).length} 个启用（建议 {ROUTE_MAX_RECOMMENDED} 个，非硬上限）
            </span>
            <span>
              路线覆盖 {Math.round(coverage.routeCoverage * 100)}% · 规模覆盖 {Math.round(coverage.scaleCoverage * 100)}% ·
              资料依据：核实 {coverage.basisCounts.verified} / 估计 {coverage.basisCounts.estimated} / 未提供 {coverage.basisCounts.default}
            </span>
          </div>

          <div className="flex gap-3 text-xs"><button type="button" disabled={poiPage<=1} onClick={()=>setPoiPage(p=>p-1)}>上一页</button><span>{poiPage} / {Math.ceil(destinations.length/20)||1}</span><button type="button" disabled={poiPage*20>=destinations.length} onClick={()=>setPoiPage(p=>p+1)}>下一页</button></div>
          {destinations.slice((poiPage-1)*20,poiPage*20).map((d) => (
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
                  <span className="text-[11px] font-mono text-lime shrink-0" title={formatRouteDuration(d.routeDurationMin!)}>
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
                      routeDistanceKm: null,
                      routeDurationMin: null,
                      routeFetchedAt: null,
                      routeErrorKind: null,
                      routeError: null,
                      routePath: null,
                      routeDistanceSource: null,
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
                      routeDistanceKm: null,
                      routeDurationMin: null,
                      routeFetchedAt: null,
                      routeErrorKind: null,
                      routeError: null,
                      routePath: null,
                      routeDistanceSource: null,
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
        </details>
      )}

      {/* 距离分布确认 */}
      {derivedMix && (
        <div className="brutal bg-muted/40 p-3 space-y-1">
          <div className="text-xs font-bold text-foreground">推导距离分布（{derivedMix.confirmed ? "已确认" : "待确认"}）</div>
          {poiSearchBlocksConfirm(poiSearch)
            ? <div className="text-[10px] text-orange">POI 搜索不完整，请接受样本或重新搜索</div>
            : phase !== "done" && <div className="text-[10px] text-orange">路线查询已暂停，仍有目的地待计算，暂不能确认。</div>}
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
