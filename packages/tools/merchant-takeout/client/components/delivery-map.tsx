"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Navigation } from "lucide-react";
import type { MerchantStore, DemandDestinationKind } from "../../lib/types";
import { allocateAudienceDestinations, effectiveDistanceKm } from "../../lib/delivery-demand";
import { formatMoney } from "../../lib/numbers";

const money = formatMoney;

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

interface DeliveryMapProps {
  store: MerchantStore;
}

interface Particle {
  routeIdx: number;
  progress: number; // 0→1 从店铺到目的地
  speed: number;
}

interface RouteInfo {
  dest: { id: string; name: string; kind: DemandDestinationKind; lng: number; lat: number; routeDistanceKm?: number; routeStatus?: string };
  share: number; // 0~1 占总订单比例
  weight: number; // polyline 粗细
  particleRate: number; // 粒子生成频率
}

/**
 * 粒子发散地图（经营结算）：从店铺向各需求目的地持续发射粒子。
 * 颜色 = 客群类型；路线粗细/粒子频率 = 订单权重；目的地点大小 = 规模。
 * 点击目的地显示骑行距离、订单占比和配送费。
 */
export default function DeliveryMap({ store }: DeliveryMapProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState<RouteInfo | null>(null);
  const particlesRef = useRef<Particle[]>([]);
  const routesRef = useRef<RouteInfo[]>([]);
  const rafRef = useRef<number>(0);

  const location = store.locations.find((l) => l.selected);
  const audience = store.profile.audience;
  const destinations = store.deliveryDemand?.destinations ?? [];

  const routes = useMemo(() => {
    if (!location || !audience) return [];
    const allocs = allocateAudienceDestinations(audience, destinations, { lng: location.lng, lat: location.lat });
    return allocs.map((a) => ({
      dest: a.destination,
      share: a.totalOrderShare,
      weight: Math.max(1, Math.round(a.totalOrderShare * 20)),
      particleRate: Math.max(0.002, a.totalOrderShare * 0.15),
    }));
  }, [location, audience, destinations]);

  useEffect(() => {
    routesRef.current = routes;
  }, [routes]);

  // 画布：投影 + 粒子动画
  useEffect(() => {
    if (!location || routes.length === 0) return;
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    // 计算经纬度范围
    const lngs = [location.lng, ...routes.map((r) => r.dest.lng)];
    const lats = [location.lat, ...routes.map((r) => r.dest.lat)];
    const minLng = Math.min(...lngs), maxLng = Math.max(...lngs);
    const minLat = Math.min(...lats), maxLat = Math.max(...lats);
    const lngRange = Math.max(maxLng - minLng, 0.001);
    const latRange = Math.max(maxLat - minLat, 0.001);
    const padding = 40;

    const project = (lng: number, lat: number): [number, number] => {
      const w = canvas.width, h = canvas.height;
      const x = padding + ((lng - minLng) / lngRange) * (w - padding * 2);
      const y = padding + (1 - (lat - minLat) / latRange) * (h - padding * 2);
      return [x, y];
    };

    const resize = () => {
      const rect = container.getBoundingClientRect();
      canvas.width = rect.width;
      canvas.height = rect.height;
    };
    resize();
    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(container);

    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    let lastTime = 0;
    let particleAcc = 0;

    const animate = (time: number) => {
      const dt = Math.min((time - lastTime) / 1000, 0.1);
      lastTime = time;
      const currentRoutes = routesRef.current;

      // 清空
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      const [storeX, storeY] = project(location.lng, location.lat);

      // 画路线（直线近似；粒子沿此移动）
      for (const route of currentRoutes) {
        const [dx, dy] = project(route.dest.lng, route.dest.lat);
        ctx.strokeStyle = KIND_COLORS[route.dest.kind] + "40";
        ctx.lineWidth = route.weight;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(storeX, storeY);
        ctx.lineTo(dx, dy);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // 画店铺
      ctx.fillStyle = "#1c1917";
      ctx.beginPath();
      ctx.arc(storeX, storeY, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#f59e0b";
      ctx.lineWidth = 3;
      ctx.stroke();

      // 画目的地
      for (const route of currentRoutes) {
        const [dx, dy] = project(route.dest.lng, route.dest.lat);
        const size = 4 + Math.min(8, route.share * 40);
        ctx.fillStyle = KIND_COLORS[route.dest.kind];
        ctx.beginPath();
        ctx.arc(dx, dy, size, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "#1c1917";
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }

      // 粒子生成与移动（尊重 reduced-motion）
      if (!reduceMotion) {
        for (const route of currentRoutes) {
          particleAcc += route.particleRate * dt;
          if (particleAcc >= 1) {
            particleAcc -= 1;
            particlesRef.current.push({
              routeIdx: currentRoutes.indexOf(route),
              progress: 0,
              speed: 0.3 + Math.random() * 0.4,
            });
          }
        }

        particlesRef.current = particlesRef.current.filter((p) => {
          p.progress += p.speed * dt;
          if (p.progress >= 1) return false;

          const route = currentRoutes[p.routeIdx];
          if (!route) return false;
          const [dx, dy] = project(route.dest.lng, route.dest.lat);
          const px = storeX + (dx - storeX) * p.progress;
          const py = storeY + (dy - storeY) * p.progress;

          ctx.fillStyle = KIND_COLORS[route.dest.kind];
          ctx.beginPath();
          ctx.arc(px, py, 2.5, 0, Math.PI * 2);
          ctx.fill();

          return true;
        });
      }

      rafRef.current = requestAnimationFrame(animate);
    };

    rafRef.current = requestAnimationFrame(animate);

    // 点击检测
    const onClick = (e: MouseEvent) => {
      const rect = canvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      for (const route of routesRef.current) {
        const [dx, dy] = project(route.dest.lng, route.dest.lat);
        if (Math.hypot(x - dx, y - dy) < 15) {
          setSelected(route);
          return;
        }
      }
      setSelected(null);
    };
    canvas.addEventListener("click", onClick);

    return () => {
      cancelAnimationFrame(rafRef.current);
      resizeObserver.disconnect();
      canvas.removeEventListener("click", onClick);
      particlesRef.current = [];
    };
  }, [location, routes]);

  if (!location || routes.length === 0) return null;

  return (
    <div className="space-y-2">
      {/* 图例 */}
      <div className="flex items-center gap-3 flex-wrap text-[10px] text-muted-foreground">
        <span className="font-bold text-foreground">预计订单流向</span>
        {(Object.keys(KIND_COLORS) as DemandDestinationKind[]).map((k) => (
          <span key={k} className="flex items-center gap-1">
            <span className="w-2 h-2 rounded-full inline-block" style={{ background: KIND_COLORS[k] }} />
            {KIND_LABELS[k]}
          </span>
        ))}
        <span>· 点大小 = 订单权重 · 线宽 = 预计占比 · 虚线 = 方向示意</span>
      </div>

      {/* 画布 */}
      <div ref={containerRef} className="relative brutal bg-muted/10 h-[320px] sm:h-[400px]">
        <canvas ref={canvasRef} className="absolute inset-0 w-full h-full cursor-pointer" />
        {!selected && (
          <div className="absolute top-2 left-2 text-[10px] text-muted-foreground bg-card/80 px-2 py-1 border-2 border-border pointer-events-none">
            点击目的地查看详情
          </div>
        )}
      </div>

      {/* 选中目的地详情 */}
      {selected && (
        <div className="brutal bg-card p-2 text-xs space-y-1">
          <div className="flex items-center justify-between">
            <span className="font-bold text-foreground">{selected.dest.name}</span>
            <button onClick={() => setSelected(null)} className="text-muted-foreground text-[10px]">
              关闭
            </button>
          </div>
          <div className="flex flex-wrap items-baseline gap-x-1 gap-y-0.5 font-mono">
            <span className="text-muted-foreground">类型</span>
            <span style={{ color: KIND_COLORS[selected.dest.kind] }}>{KIND_LABELS[selected.dest.kind]}</span>
            <span className="text-muted-foreground mx-0.5">｜</span>
            <span className="text-muted-foreground">有效距离</span>
            <span className="font-bold">
              {selected.dest.routeStatus === "ready" && selected.dest.routeDistanceKm
                ? `${selected.dest.routeDistanceKm}km（骑行）`
                : location
                  ? `${effectiveDistanceKm({ lng: location.lng, lat: location.lat }, selected.dest)}km（估算）`
                  : "—"}
            </span>
            <span className="text-muted-foreground mx-0.5">｜</span>
            <span className="text-muted-foreground">占总订单</span>
            <span className="font-bold">{(selected.share * 100).toFixed(1)}%</span>
          </div>
          {selected.dest.routeDistanceKm && (
            <div className="text-[10px] text-muted-foreground flex items-center gap-1">
              <Navigation className="w-3 h-3" />
              按骑行 {selected.dest.routeDistanceKm}km 计算，配送费约为
              {formatMoney(
                // 用简单估算（绍兴合同基础）
                2.8 + Math.max(0, Math.ceil((selected.dest.routeDistanceKm - 2.5) / 0.5)) * 0.35
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
