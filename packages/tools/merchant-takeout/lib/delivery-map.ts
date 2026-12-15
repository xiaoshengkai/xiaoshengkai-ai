import type { DemandDestinationKind, DemandDestination } from "./types";
import type { DestinationAllocation } from "./delivery-demand";
import { effectiveDistanceKm } from "./delivery-demand";

type RenderMap = {
  on(event: "complete", callback: () => void): unknown;
  off(event: "complete", callback: () => void): unknown;
  resize(): void;
  destroy(): void;
};

/** 固定占比尺度，避免切换筛选后同一目的地大小漂移。 */
export function deliveryMarkerSize(share: number): number {
  const value = Number.isFinite(share) ? Math.min(1, Math.max(0, share)) : 0;
  return Math.round(12 + 32 * Math.sqrt(value));
}

/** 生命周期只管理渲染就绪与资源回收；覆盖物仍由组件创建。 */
export function mountDeliveryMap<M extends RenderMap>(options: {
  container: { clientWidth: number; clientHeight: number };
  create: () => M;
  initialize?: (map: M) => void;
  fit: (map: M) => void;
  onStatus: (status: "ready" | "error") => void;
  observe: (callback: () => void) => { disconnect(): void };
  cleanup?: () => void;
}) {
  let map: M | undefined;
  let disposed = false;
  let complete = false;
  let ready = false;
  let width = 0;
  let height = 0;
  const positiveSize = () => options.container.clientWidth > 0 && options.container.clientHeight > 0;
  const markReady = () => {
    if (disposed || ready || !complete || !positiveSize()) return;
    ready = true;
    clearTimeout(timer);
    options.onStatus("ready");
  };
  const onComplete = () => { if (!disposed) { complete = true; markReady(); } };
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    clearTimeout(timer);
    observer.disconnect();
    map?.off("complete", onComplete);
    options.cleanup?.();
    map?.destroy();
  };
  const fail = () => { if (!disposed) { dispose(); options.onStatus("error"); } };
  const update = () => {
    if (disposed) return;
    if (!positiveSize()) { width = 0; height = 0; return; }
    try {
      const changed = width !== options.container.clientWidth || height !== options.container.clientHeight;
      width = options.container.clientWidth;
      height = options.container.clientHeight;
      if (!map) {
        map = options.create();
        map.on("complete", onComplete);
        options.initialize?.(map);
        options.fit(map);
      } else if (changed) {
        // AMap JS API 2.0 官方 Map 成员函数：resize()。
        map.resize();
        options.fit(map);
      }
      markReady();
    } catch { fail(); }
  };
  const timer = setTimeout(fail, 15000);
  const observer = options.observe(update);
  update();
  return dispose;
}

export interface DeliveryMapRoute {
  destination: DestinationAllocation["destination"];
  share: number;
  path: Array<{ lng: number; lat: number }>;
  distanceKm: number;
  estimated: boolean;
}

export interface DeliveryStaticRow {
  id: string;
  name: string;
  kind: DemandDestinationKind;
  distanceKm: number;
  estimated: boolean;
  sharePercent: number;
}

export function buildDeliveryMapRoutes(
  origin: { lng: number; lat: number },
  allocations: DestinationAllocation[],
  destinations: DemandDestination[] = [],
): DeliveryMapRoute[] {
  // 学生已按校区聚合成一个配送点；非代表成员（学院/楼栋）不再作为流量点展示
  const rows = [...allocations, ...destinations.filter(d => !allocations.some(a => a.destination.id === d.id) && d.kind !== "students").map(destination => ({ destination, totalOrderShare: 0, withinGroupShare: 0 }))];
  const pointKey = (point: { name: string; lng: number; lat: number }) => JSON.stringify([point.name, point.lng, point.lat]);
  const seen = new Set(rows.map(row => pointKey(row.destination)));
  for (const { destination } of [...rows]) {
    destination.childPois?.forEach((child, index) => {
      const key = pointKey(child);
      if (seen.has(key)) return;
      seen.add(key);
      rows.push({ destination: {
      ...destination, ...child, id: `${destination.id}:child:${index}`, childPois: null,
      routeStatus: null, routeDistanceKm: null, routeDurationMin: null, routeFetchedAt: null,
      routeErrorKind: null, routeError: null, routePath: null, routeDistanceSource: null,
    }, totalOrderShare: 0, withinGroupShare: 0 });
    });
  }
  return rows.map(({ destination, totalOrderShare }) => {
    const realPath = destination.routePath?.filter((point) => Number.isFinite(point.lng) && Number.isFinite(point.lat));
    const estimated = destination.routeStatus !== "ready"
      || destination.routeDistanceSource !== "riding"
      || !realPath
      || realPath.length < 2;
    return {
      destination,
      share: totalOrderShare,
      path: estimated ? [origin, { lng: destination.lng, lat: destination.lat }] : realPath,
      distanceKm: effectiveDistanceKm(origin, destination),
      estimated,
    };
  });
}

export function buildMapSignature(
  location: { id?: string; name?: string; address?: string; lng: number; lat: number },
  routes: DeliveryMapRoute[],
): string {
  return JSON.stringify([
    location.name, location.lng, location.lat,
    routes.map((route) => [
      route.destination.name,
      route.destination.kind,
      route.destination.lng,
      route.destination.lat,
      route.share,
      route.distanceKm,
      route.estimated,
      route.destination.routeStatus,
      route.destination.routeDistanceSource,
      route.path.map(({ lng, lat }) => [lng, lat]),
    ]),
  ]);
}

export function createReplacingTimer(
  setTimer: (callback: () => void, delay: number) => number,
  clearTimer: (id: number) => void,
) {
  let id: number | null = null;
  return {
    schedule(callback: () => void, delay: number) {
      if (id !== null) clearTimer(id);
      id = setTimer(() => {
        id = null;
        callback();
      }, delay);
    },
    clear() {
      if (id !== null) clearTimer(id);
      id = null;
    },
  };
}

export function buildDeliveryStaticRows(routes: DeliveryMapRoute[]): DeliveryStaticRow[] {
  return routes.map((route) => ({
    id: route.destination.id,
    name: route.destination.name,
    kind: route.destination.kind,
    distanceKm: route.distanceKm,
    estimated: route.estimated,
    sharePercent: Math.round(route.share * 1000) / 10,
  }));
}

export function deliveryAnimationCounts(routes: DeliveryMapRoute[]): number[] {
  return routes.map((route) => route.share > 0 ? 1 : 0);
}

export function deliveryAnimationSegmentDuration(path: readonly unknown[]): number {
  // moveAlong 的 duration 是每段时长，整条路线目标为 4500ms。
  return 4500 / Math.max(1, path.length - 1);
}

export function deliveryAnimationIntervals(routes: DeliveryMapRoute[]): number[] {
  const maxShare = routes.reduce((max, route) => Math.max(max, route.share), 0);
  // 有界连续映射：小占比仍可区分，且不会因绝对占比小而一起卡在最大间隔。
  return routes.map((route) => route.share > 0 ? 30000 - 27000 * Math.sqrt(route.share / maxShare) : 0);
}
