"use client";

import { useEffect, useState } from "react";
import type { MerchantStore } from "../../lib/types";
import {
  buildNeighborhood,
  classifyKind,
  NEIGHBORHOOD_SEARCH_GROUPS,
  NEARBY_RADIUS_M,
  selectBalancedPois,
  type NeighborhoodKind,
  type NeighborhoodShop,
  type NearbyPoi,
} from "../../lib/neighborhood";
import { loadAMap } from "./amap-loader";

export interface NeighborhoodState {
  status: "loading" | "ready" | "fallback";
  shops: NeighborhoodShop[];
  message?: string;
}

const LOAD_TIMEOUT_MS = 10000;

/** 高德 POI → NearbyPoi 规范化（距离由 buildNeighborhood 按坐标重算） */
function normalizePoi(p: any, fallbackKind: NeighborhoodKind): NearbyPoi | null {
  const lng = p.location?.lng ?? p.location?.getLng?.();
  const lat = p.location?.lat ?? p.location?.getLat?.();
  const name = typeof p.name === "string" ? p.name.trim() : "";
  if (!name || typeof lng !== "number" || !Number.isFinite(lng) || typeof lat !== "number" || !Number.isFinite(lat)) return null;
  const category = String(p.type || "商铺");
  return {
    id: String(p.id ?? ""),
    name,
    category,
    address: String(p.address || ""),
    lng,
    lat,
    distanceM: 0,
    kind: classifyKind(category, fallbackKind),
  };
}

/**
 * 附近真实街区：以选中店址为中心并行查高德 500 米内多类临街商铺
 * （餐饮/购物/生活服务/医药/银行，细分由 classifyKind 归类），分类均衡后压缩映射为 3D 街区建筑。
 * 仅当前会话内存态，不写回店铺数据。
 * 未选址 / Key 缺失 / 查询失败或超时 → fallback 保留默认街景，不伪造 POI。
 */
export function useNeighborhood(store: MerchantStore): NeighborhoodState {
  const location = store.locations.find((l) => l.selected);
  const centerKey =
    location && Number.isFinite(location.lng) && Number.isFinite(location.lat)
      ? `${location.id}:${location.lng}:${location.lat}`
      : "";
  const [state, setState] = useState<NeighborhoodState>({ status: "loading", shops: [] });

  useEffect(() => {
    let cancelled = false;
    if (!centerKey) {
      setState({ status: "fallback", shops: [], message: "完成选址后加载附近真实街区" });
      return;
    }
    const [, lngStr, latStr] = centerKey.split(":");
    const center = { lng: Number(lngStr), lat: Number(latStr) };
    setState({ status: "loading", shops: [] });

    const timer = window.setTimeout(() => {
      if (!cancelled) setState((s) => (s.status === "loading" ? { status: "fallback", shops: [], message: "附近街区加载超时，已保留默认街景" } : s));
    }, LOAD_TIMEOUT_MS);

    const searchGroup = (amap: any, group: { kind: NeighborhoodKind; type: string }): Promise<NearbyPoi[]> =>
      new Promise<NearbyPoi[]>((resolve) => {
        try {
          const ps = new amap.PlaceSearch({ type: group.type, pageSize: 20, pageIndex: 1, extensions: "base" });
          ps.searchNearBy("", [center.lng, center.lat], NEARBY_RADIUS_M, (status: string, result: any) => {
            const pois = status === "complete" && result?.poiList?.pois ? result.poiList.pois : [];
            const normalized: NearbyPoi[] = [];
            for (const p of pois) {
              const np = normalizePoi(p, group.kind);
              if (np) normalized.push(np);
            }
            resolve(normalized);
          });
        } catch {
          resolve([]); // 单组失败不影响其他类别
        }
      });

    loadAMap()
      .then((amap: any) => {
        return Promise.all(NEIGHBORHOOD_SEARCH_GROUPS.map((g) => searchGroup(amap, g)));
      })
      .then((groups: NearbyPoi[][]) => {
        if (cancelled) return;
        window.clearTimeout(timer);
        const selected = selectBalancedPois(center, groups.flat());
        const shops = buildNeighborhood(center, selected);
        if (shops.length > 0) {
          setState({ status: "ready", shops });
        } else {
          setState({ status: "fallback", shops: [], message: "附近暂无商铺数据，已保留默认街景" });
        }
      })
      .catch(() => {
        if (cancelled) return;
        window.clearTimeout(timer);
        setState({ status: "fallback", shops: [], message: "高德地图暂不可用，已保留默认街景" });
      });

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [centerKey]);

  return state;
}
