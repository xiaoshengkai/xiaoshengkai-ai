"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Navigation } from "lucide-react";
import type { MerchantStore, DemandDestinationKind } from "../../lib/types";
import { allocateAudienceDestinations, currentDeliveryDemand } from "../../lib/delivery-demand";
import {
  buildDeliveryMapRoutes,
  buildMapSignature,
  buildDeliveryStaticRows,
  createReplacingTimer,
  deliveryAnimationCounts,
  deliveryMarkerSize,
  deliveryAnimationIntervals,
  deliveryAnimationSegmentDuration,
  mountDeliveryMap,
  type DeliveryMapRoute,
} from "../../lib/delivery-map";
import { formatMoney } from "../../lib/numbers";
import { loadAMap } from "./amap-loader";

const KIND_COLORS: Record<DemandDestinationKind, string> = {
  students: "#2563eb",
  residents: "#16a34a",
  workers: "#ea580c",
  shoppers: "#9333ea",
};

const KIND_LABELS: Record<DemandDestinationKind, string> = {
  students: "大学/学生",
  residents: "住宅小区",
  workers: "写字楼",
  shoppers: "商场",
};

export default function DeliveryMap({ store }: { store: MerchantStore }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<any>(null);
  const [selected, setSelected] = useState<DeliveryMapRoute | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [retry, setRetry] = useState(0);
  const location = store.locations.find((item) => item.selected);
  const audience = store.profile.audience;
  const demand = currentDeliveryDemand(store);
  const destinations = demand?.destinations ?? [];
  const routes = useMemo(() => {
    if (!location || !audience) return [];
    return buildDeliveryMapRoutes(
      { lng: location.lng, lat: location.lat },
      allocateAudienceDestinations(audience, destinations, { lng: location.lng, lat: location.lat }, demand?.subjects),
      destinations,
    );
  }, [location, audience, destinations, demand?.subjects]);
  const mapSignature = location ? buildMapSignature(location, routes) : "";
  const rows = useMemo(() => buildDeliveryStaticRows(routes), [routes]);

  useEffect(() => {
    if (!location || routes.length === 0 || !containerRef.current) return;
    let disposed = false;
    let disposeMap: (() => void) | undefined;
    const listeners: Array<() => void> = [];
    const timers = new Set<ReturnType<typeof createReplacingTimer>>();
    const clearTimers = () => timers.forEach((timer) => timer.clear());
    setStatus("loading");

    loadAMap().then((AMap) => {
      if (disposed || !containerRef.current) return;
      const overlays: any[] = [];
      const listen = (target: any, event: string, callback: () => void) => {
        target.on(event, callback);
        listeners.push(() => target.off(event, callback));
      };
      disposeMap = mountDeliveryMap({
        container: containerRef.current,
        create: () => new AMap.Map(containerRef.current, { zoom: 13, center: [location.lng, location.lat] }),
        observe: (callback) => {
          const observer = new ResizeObserver(callback);
          observer.observe(containerRef.current!);
          return observer;
        },
        onStatus: setStatus,
        cleanup: () => {
          mapRef.current = null;
          disposed = true;
          listeners.forEach((off) => off());
          clearTimers();
        },
        fit: (map) => map.setFitView(overlays, false, [36, 36, 36, 36]),
        initialize: (map) => {
          mapRef.current = map;
          const storeMarker = new AMap.Marker({
            position: [location.lng, location.lat],
            title: `我的店铺：${store.profile.name}`,
            content: '<div aria-label="我的店铺" style="width:26px;height:26px;border-radius:50% 50% 50% 0;transform:rotate(-45deg);background:#f97316;border:2px solid white;box-sizing:border-box;display:grid;place-items:center"><span style="transform:rotate(45deg);color:white;font-size:18px;line-height:1">⌂</span></div>',
            offset: new AMap.Pixel(-13, -26),
            zIndex: 10000,
          });
          storeMarker.setMap(map);
          const storeLabel=document.createElement('div');
          storeLabel.textContent=`我的店铺：${store.profile.name}`;
          const storeInfo=new AMap.InfoWindow({content:storeLabel,offset:new AMap.Pixel(0,-26)});
          listen(storeMarker,'click',()=>storeInfo.open(map,[location.lng,location.lat]));
          listen(storeMarker,'mouseover',()=>storeInfo.open(map,[location.lng,location.lat]));
          overlays.push(storeMarker);

          for (const route of routes) {
            const color = KIND_COLORS[route.destination.kind];
            const size = deliveryMarkerSize(route.share);
            const path = route.path.map((point) => [point.lng, point.lat]);
            if (route.share > 0) {
            const line = new AMap.Polyline({
              path,
              strokeColor: color,
              strokeOpacity: route.estimated ? 0.55 : 0.85,
              strokeWeight: Math.max(2, Math.min(10, 2 + route.share * 20)),
              strokeStyle: route.estimated ? "dashed" : "solid",
              lineJoin: "round",
            });
            line.setMap(map);
            overlays.push(line);
            }

            const marker = new AMap.Marker({
              position: [route.destination.lng, route.destination.lat],
              title: route.destination.name,
              content: `<div style="box-sizing:border-box;width:${size}px;height:${size}px;border-radius:50%;background:${color};border:2px solid #1c1917"></div>`,
              offset: new AMap.Pixel(-size / 2, -size / 2),
              zIndex: 110 + Math.round(route.share * 100),
            });
            listen(marker, "click", () => { if (!disposed) setSelected(route); });
            marker.setMap(map);
            overlays.push(marker);
          }

          if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
            const intervals = deliveryAnimationIntervals(routes);
            deliveryAnimationCounts(routes).forEach((count, routeIndex) => {
              const route = routes[routeIndex];
              const path = route.path.map((point) => [point.lng, point.lat]);
              if (path.length < 2) return;
              const duration = deliveryAnimationSegmentDuration(path);
              for (let index = 0; index < count; index++) {
                const marker = new AMap.Marker({
                  position: path[0],
                  content: `<div style="width:6px;height:6px;border-radius:50%;background:${KIND_COLORS[route.destination.kind]}"></div>`,
                  offset: new AMap.Pixel(-3, -3),
                  zIndex: 120,
                });
                marker.setMap(map);
                overlays.push(marker);
                const timer = createReplacingTimer(window.setTimeout, window.clearTimeout);
                timers.add(timer);
                const interval = intervals[routeIndex];
                const move = () => {
                  if (!disposed) marker.moveAlong(path, { duration, autoRotation: false });
                };
                listen(marker, "moveend", () => { if (!disposed) timer.schedule(move, interval); });
                timer.schedule(move, 0);
              }
            });
          }
        },
      });
    }).catch(() => {
      clearTimers();
      disposeMap?.();
      if (!disposed) setStatus("error");
    });

    return () => {
      disposed = true;
      clearTimers();
      disposeMap?.();
    };
  }, [mapSignature, retry]);

  if (!location || routes.length === 0) return null;

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-3 flex-wrap text-[10px] text-muted-foreground">
        <span className="font-bold text-foreground">预计订单流向</span>
        <span className="font-bold text-orange">⌂ 我的店铺</span>
        {(Object.keys(KIND_COLORS) as DemandDestinationKind[]).map((kind) => (
          <span key={kind} className="flex items-center gap-1">
            <span className="w-2 h-2 rounded-full inline-block" style={{ background: KIND_COLORS[kind] }} />
            {KIND_LABELS[kind]}
          </span>
        ))}
        <span>· 实线 = 真实骑行路线 · 虚线 = 直线估算 · 点越大、线越粗 = 预计占比越高</span>
      </div>

      <div className="relative brutal bg-muted/10 h-[420px] sm:h-[600px]">
        {status === 'ready' && <button type="button" onClick={()=>mapRef.current?.setZoomAndCenter(16,[location.lng,location.lat])} className="absolute right-3 top-3 z-10 brutal-btn bg-card px-3 py-2 text-xs font-bold">⌂ 定位我的店铺</button>}
        <div ref={containerRef} style={{ width: "100%", height: "100%" }} className={`absolute inset-0 ${status === "error" ? "hidden" : ""}`} />
        {status === "loading" && (
          <div className="absolute inset-0 grid place-items-center bg-card/80 text-sm font-bold text-foreground">高德地图加载中...</div>
        )}
        {status === "ready" && !selected && (
          <div className="absolute top-2 left-2 text-[10px] text-muted-foreground bg-card/80 px-2 py-1 border-2 border-border pointer-events-none">
            点击目的地查看详情
          </div>
        )}
        {status === "error" && (
          <div className="h-full overflow-auto p-3 bg-card">
            <div className="flex items-center justify-between gap-2 mb-2">
              <div className="font-bold text-sm text-foreground">地图暂不可用，目的地列表</div>
              <button type="button" onClick={() => { setStatus("loading"); setRetry((value) => value + 1); }} className="brutal-btn px-2 py-1 text-xs">
                重试加载地图
              </button>
            </div>
            <div className="divide-y-2 divide-border border-2 border-border">
              {rows.map((row) => (
                <div key={row.id} className="grid grid-cols-[1fr_auto] gap-2 p-2 text-xs">
                  <span className="font-bold text-foreground">{row.name} · {KIND_LABELS[row.kind]}</span>
                  <span className="font-mono text-right">{row.distanceKm.toFixed(2)}km（{row.estimated ? "估算" : "骑行"}） · {row.sharePercent.toFixed(1)}%</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {selected && (
        <div className="brutal bg-card p-2 text-xs space-y-1">
          <div className="flex items-center justify-between">
            <span className="font-bold text-foreground">{selected.destination.name}</span>
            <button onClick={() => setSelected(null)} className="text-muted-foreground text-[10px]">关闭</button>
          </div>
          <div className="flex flex-wrap items-baseline gap-x-1 gap-y-0.5 font-mono">
            <span className="text-muted-foreground">类型</span>
            <span style={{ color: KIND_COLORS[selected.destination.kind] }}>{KIND_LABELS[selected.destination.kind]}</span>
            <span className="text-muted-foreground mx-0.5">｜</span>
            <span className="text-muted-foreground">有效距离</span>
            <span className="font-bold">{selected.distanceKm.toFixed(2)}km（{selected.estimated ? "估算" : "骑行"}）</span>
            <span className="text-muted-foreground mx-0.5">｜</span>
            <span className="text-muted-foreground">占总订单</span>
            <span className="font-bold">{(selected.share * 100).toFixed(1)}%</span>
          </div>
          <div className="text-[10px] text-muted-foreground flex items-center gap-1">
            <Navigation className="w-3 h-3" />
            按{selected.estimated ? "估算" : "骑行"} {selected.distanceKm.toFixed(2)}km 计算，配送费约为
            {formatMoney(2.8 + Math.max(0, Math.ceil((selected.distanceKm - 2.5) / 0.5)) * 0.35)}
          </div>
        </div>
      )}
    </div>
  );
}
