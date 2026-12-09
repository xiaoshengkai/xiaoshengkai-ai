import type { DemandDestinationKind } from "./types";
import type { DestinationAllocation } from "./delivery-demand";
import { effectiveDistanceKm } from "./delivery-demand";

export const DELIVERY_ANIMATION_LIMIT = 18;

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
): DeliveryMapRoute[] {
  return allocations.map(({ destination, totalOrderShare }) => {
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
  const totalShare = routes.reduce((sum, route) => sum + Math.max(0, route.share), 0);
  if (totalShare === 0) return routes.map(() => 0);
  const budget = Math.min(DELIVERY_ANIMATION_LIMIT, Math.max(3, routes.length * 2));
  const raw = routes.map((route) => (Math.max(0, route.share) / totalShare) * budget);
  const counts = raw.map(Math.floor);
  const order = raw.map((value, index) => ({ index, remainder: value - counts[index] }))
    .sort((a, b) => b.remainder - a.remainder);
  for (let i = counts.reduce((sum, count) => sum + count, 0); i < budget; i++) {
    counts[order[i % order.length].index]++;
  }
  return counts;
}
