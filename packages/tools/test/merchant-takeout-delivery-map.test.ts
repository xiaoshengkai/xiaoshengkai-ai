import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import React from "react";
import DeliveryMap from "../merchant-takeout/client/components/delivery-map";
import { createEmptyStore } from "../merchant-takeout/lib/defaults";
import * as deliveryMap from "../merchant-takeout/lib/delivery-map";
import type { DemandDestination } from "../merchant-takeout/lib/types";
import { allocateAudienceDestinations, createDemandSubjects, type DestinationAllocation } from "../merchant-takeout/lib/delivery-demand";
import {
  buildDeliveryMapRoutes,
  buildMapSignature,
  createReplacingTimer,
  buildDeliveryStaticRows,
  deliveryAnimationCounts,
} from "../merchant-takeout/lib/delivery-map";

const origin = { lng: 120.5, lat: 30 };

test("目的地点按总订单占比放大，低占比仍可见且异常值安全", () => {
  const size = deliveryMap.deliveryMarkerSize;
  assert.equal(typeof size, "function");
  assert.equal(size(0), 12);
  assert.ok(size(0.3) > size(0.03));
  assert.ok(size(0.03) > size(0.003));
  assert.ok(size(0.3) >= 30);
  assert.equal(size(1), 44);
  assert.equal(size(NaN), 12);
  assert.equal(size(-1), 12);
});

test("真实组件容器明确百分比尺寸，重试先切 loading 再挂载", () => {
  const store = createEmptyStore("地图");
  store.locations = [{ id: "loc", name: "店铺", selected: true, ...origin }] as typeof store.locations;
  store.profile.audience = { students: 0, residents: 100, workers: 0, shoppers: 0, other: 0, confirmed: true };
  store.deliveryDemand = { locationId: "loc", destinations: [allocation({}).destination] } as typeof store.deliveryDemand;
  store.deliveryDemand!.subjects = createDemandSubjects(store.deliveryDemand!.destinations);
  store.deliveryDemand!.modelVersion = 2;
  const internals = (React as any).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  const previous = internals.H;
  internals.H = {
    useState: (initial: unknown) => [initial, () => {}],
    useRef: () => ({ current: null }),
    useMemo: (fn: () => unknown) => fn(),
    useEffect: () => {},
  };
  try {
    const tree = DeliveryMap({ store });
    const nodes = (node: any): any[] => Array.isArray(node) ? node.flatMap(nodes) : node && typeof node === "object" ? [node, ...nodes(node.props?.children)] : [];
    const container = nodes(tree).find((node) => node.props?.ref);
    assert.deepEqual(container.props.style, { width: "100%", height: "100%" });
  } finally { internals.H = previous; }
  const source = readFileSync(new URL("../merchant-takeout/client/components/delivery-map.tsx", import.meta.url), "utf8");
  assert.match(source, /setStatus\("loading"\);\s*setRetry/);
  assert.match(source, /mountDeliveryMap\(/);
});

function mapHarness(t: TestContext, width = 600, height = 400) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let changed: () => void = () => {};
  let disconnected = 0;
  const container = { clientWidth: width, clientHeight: height };
  const events = new Map<string, () => void>();
  const statuses: string[] = [];
  let created = 0;
  let destroyed = 0;
  let resized = 0;
  let fitted = 0;
  const map = {
    on: (name: string, callback: () => void) => events.set(name, callback),
    off: (name: string) => events.delete(name),
    resize: () => { resized++; },
    destroy: () => { destroyed++; },
  };
  assert.equal(typeof deliveryMap.mountDeliveryMap, "function");
  const dispose = deliveryMap.mountDeliveryMap({
    container,
    create: () => { created++; return map; },
    fit: () => { fitted++; },
    onStatus: (status) => statuses.push(status),
    observe: (callback) => { changed = callback; return { disconnect: () => { disconnected++; } }; },
  });
  return { container, events, statuses, dispose, change: () => changed(), counts: () => ({ created, destroyed, resized, fitted, disconnected }) };
}

test("map 构造和 fit 不代表 ready，必须 complete 且正尺寸；resize 和 cleanup", (t) => {
  const h = mapHarness(t);
  assert.equal(h.counts().created, 1);
  assert.deepEqual(h.statuses, []);
  const complete = h.events.get("complete")!;
  h.container.clientHeight = 0;
  h.change();
  complete();
  assert.deepEqual(h.statuses, []);
  h.container.clientHeight = 400;
  h.change();
  assert.deepEqual(h.statuses, ["ready"]);
  assert.equal(h.counts().resized, 1);
  h.container.clientWidth = 700;
  h.change();
  assert.equal(h.counts().resized, 2);
  h.change();
  assert.equal(h.counts().resized, 2, "同尺寸不重复 resize");
  h.dispose();
  complete();
  h.change();
  t.mock.timers.tick(15000);
  assert.deepEqual(h.statuses, ["ready"]);
  assert.equal(h.events.size, 0);
  assert.equal(h.counts().destroyed, 1);
  assert.equal(h.counts().disconnected, 1);
});

test("15s complete 超时进入 fallback 并清理，晚事件忽略", (t) => {
  const h = mapHarness(t);
  const complete = h.events.get("complete")!;
  t.mock.timers.tick(14999);
  assert.deepEqual(h.statuses, []);
  t.mock.timers.tick(1);
  assert.deepEqual(h.statuses, ["error"]);
  complete();
  h.dispose();
  assert.deepEqual(h.statuses, ["error"]);
  assert.equal(h.counts().destroyed, 1);
  assert.equal(h.counts().disconnected, 1);
});

test("retry hidden 容器在可见正尺寸后才 create；dispose 前未创建也能清理", (t) => {
  const h = mapHarness(t, 0, 0);
  assert.equal(h.counts().created, 0);
  h.container.clientWidth = 600;
  h.change();
  assert.equal(h.counts().created, 0);
  h.container.clientHeight = 400;
  h.change();
  assert.equal(h.counts().created, 1);
  assert.deepEqual(h.statuses, []);
  h.events.get("complete")!();
  assert.deepEqual(h.statuses, ["ready"]);
  h.dispose();
});

test("dispose 后 complete 不更新状态且取消 timeout", (t) => {
  const h = mapHarness(t);
  const complete = h.events.get("complete")!;
  h.dispose();
  complete();
  t.mock.timers.tick(15000);
  assert.deepEqual(h.statuses, []);
});

function allocation(destination: Partial<DemandDestination>, share = 0.25): DestinationAllocation {
  return {
    destination: {
      id: "destination",
      name: "阳光小区",
      kind: "residents",
      address: "解放路 1 号",
      lng: 120.52,
      lat: 30.02,
      enabled: true,
      sizeMode: "default",
      ...destination,
    },
    withinGroupShare: 1,
    totalOrderShare: share,
  };
}

test("buildDeliveryMapRoutes：优先使用真实骑行路径", () => {
  const realPath = [origin, { lng: 120.51, lat: 30.01 }, { lng: 120.52, lat: 30.02 }];
  const [route] = buildDeliveryMapRoutes(origin, [allocation({
    routeStatus: "ready",
    routeDistanceSource: "riding",
    routePath: realPath,
    routeDistanceKm: 3.2,
  })]);

  assert.deepEqual(route.path, realPath);
  assert.equal(route.estimated, false);
  assert.equal(route.distanceKm, 3.2);
});

test("buildDeliveryMapRoutes：旧路径或失败路径不能冒充真实骑行路线", () => {
  const realPath = [origin, { lng: 120.52, lat: 30.02 }];
  for (const destination of [
    { routeStatus: "failed" as const, routeDistanceSource: "riding" as const, routePath: realPath },
    { routeStatus: "ready" as const, routeDistanceSource: "straight-estimate" as const, routePath: realPath },
    { routeStatus: "ready" as const, routeDistanceSource: "riding" as const, routePath: [origin] },
  ]) {
    const [route] = buildDeliveryMapRoutes(origin, [allocation(destination)]);
    assert.equal(route.estimated, true);
    assert.deepEqual(route.path, [origin, { lng: 120.52, lat: 30.02 }]);
  }
});

test("buildDeliveryMapRoutes：缺少真实路径时使用店址到目的地直线并标为估算", () => {
  const [route] = buildDeliveryMapRoutes(origin, [allocation({ routeStatus: "failed" })]);

  assert.deepEqual(route.path, [origin, { lng: 120.52, lat: 30.02 }]);
  assert.equal(route.estimated, true);
  assert.ok(route.distanceKm > 0);
});

test("buildDeliveryStaticRows：提供有效距离与订单占比", () => {
  const routes = buildDeliveryMapRoutes(origin, [allocation({
    routeStatus: "ready",
    routeDistanceSource: "riding",
    routeDistanceKm: 2.4,
    routePath: [origin, { lng: 120.52, lat: 30.02 }],
  }, 0.375)]);
  const [row] = buildDeliveryStaticRows(routes);

  assert.equal(row.name, "阳光小区");
  assert.equal(row.kind, "residents");
  assert.equal(row.distanceKm, 2.4);
  assert.equal(row.estimated, false);
  assert.equal(row.sharePercent, 37.5);
});

test("buildMapSignature：相同地图数据的新引用保持同一签名", () => {
  const location = { id: "store-1", name: "门店", lng: 120.5, lat: 30 };
  const routes = buildDeliveryMapRoutes(origin, [allocation({
    id: "route-1",
    routeStatus: "ready",
    routeDistanceSource: "riding",
    routePath: [origin, { lng: 120.52, lat: 30.02 }],
  })]);

  assert.equal(
    buildMapSignature(location, routes),
    buildMapSignature({ ...location }, structuredClone(routes)),
  );
});

test("buildMapSignature：路线来源变化会改变签名", () => {
  const location = { id: "store-1", name: "门店", lng: 120.5, lat: 30 };
  const riding = buildDeliveryMapRoutes(origin, [allocation({
    routeStatus: "ready",
    routeDistanceSource: "riding",
    routePath: [origin, { lng: 120.52, lat: 30.02 }],
  })]);
  const estimated = buildDeliveryMapRoutes(origin, [allocation({
    routeStatus: "ready",
    routeDistanceSource: "straight-estimate",
    routePath: [origin, { lng: 120.52, lat: 30.02 }],
  })]);

  assert.notEqual(buildMapSignature(location, riding), buildMapSignature(location, estimated));
});

test("buildMapSignature：同一引用内 effect 消费的地图数据变化会改变签名", () => {
  const location = { id: "store-1", name: "门店", lng: 120.5, lat: 30 };
  const routes = buildDeliveryMapRoutes(origin, [allocation({
    routeStatus: "ready",
    routeDistanceSource: "riding",
    routeDistanceKm: 2.4,
    routePath: [origin, { lng: 120.52, lat: 30.02 }],
  })]);
  const route = routes[0];
  const mutations = [
    () => { location.name = "新门店"; },
    () => { location.lng += 0.001; },
    () => { location.lat += 0.001; },
    () => { route.destination.name = "新小区"; },
    () => { route.destination.kind = "workers"; },
    () => { route.destination.lng += 0.001; },
    () => { route.destination.lat += 0.001; },
    () => { route.share += 0.01; },
    () => { route.distanceKm += 0.1; },
    () => { route.estimated = true; },
    () => { route.destination.routeStatus = "failed"; },
    () => { route.destination.routeDistanceSource = "straight-estimate"; },
    () => { route.path[0].lng += 0.001; },
  ];

  for (const mutate of mutations) {
    const before = buildMapSignature(location, routes);
    mutate();
    assert.notEqual(buildMapSignature(location, routes), before);
  }
});

test("deliveryAnimationSegmentDuration：2/3/100 点路径总时长均为 4500ms", () => {
  assert.equal(typeof deliveryMap.deliveryAnimationSegmentDuration, "function");
  for (const length of [2, 3, 100]) {
    const path = Array.from({ length }, (_, index) => ({ lng: origin.lng + index * 0.001, lat: origin.lat }));
    const duration = deliveryMap.deliveryAnimationSegmentDuration(path);
    assert.equal(duration, 4500 / (length - 1));
    assert.ok(Math.abs(duration * (length - 1) - 4500) < 1e-9);
  }
});

test("动画组件使用逐段时长 helper，路径不足 2 点不启动", () => {
  const source = readFileSync(new URL("../merchant-takeout/client/components/delivery-map.tsx", import.meta.url), "utf8");
  assert.match(source, /if \(path\.length < 2\) return;\s*const duration = deliveryAnimationSegmentDuration\(path\);\s*for/);
  assert.match(source, /marker\.moveAlong\(path, \{ duration, autoRotation: false \}\)/);
});

test("deliveryAnimationCounts：80+ 各色正占比路线各有一个点，零占比无动画", () => {
  const kinds = ["students", "residents", "workers", "shoppers"] as const;
  const routes = buildDeliveryMapRoutes(origin, Array.from({ length: 304 }, (_, index) => allocation({ id: `d-${index}`, kind: kinds[index % 4] }, index === 303 ? 0 : index === 0 ? 0.5 : 0.00001)));
  const counts = deliveryAnimationCounts(routes);
  assert.deepEqual(counts, routes.map((route) => route.share > 0 ? 1 : 0));
  for (const kind of kinds) assert.ok(routes.some((route, i) => route.destination.kind === kind && counts[i] === 1));
});

test("动画间隔按相对最大占比变化，小占比仍有差异且在 3..30 秒", () => {
  assert.equal(typeof deliveryMap.deliveryAnimationIntervals, "function");
  const routes = buildDeliveryMapRoutes(origin, [0.5, 0.005, 0.0005, 0].map((share) => allocation({}, share)));
  const intervals = deliveryMap.deliveryAnimationIntervals(routes);
  assert.equal(intervals[0], 3000);
  assert.ok(intervals[0] < intervals[1] && intervals[1] < intervals[2]);
  assert.ok(intervals.slice(0, 3).every((ms) => ms >= 3000 && ms <= 30000));
  assert.equal(intervals[3], 0);
  const source = readFileSync(new URL("../merchant-takeout/client/components/delivery-map.tsx", import.meta.url), "utf8");
  assert.match(source, /deliveryAnimationIntervals\(routes\)/);
  assert.match(source, /prefers-reduced-motion: reduce/);
  assert.match(source, /timer\.schedule\(move, 0\)/);
});

test("300 居民经真实分配到地图仍全有动画，四种颜色均不丢失", () => {
  const destinations = [
    ...Array.from({ length: 300 }, (_, i) => allocation({ id: `r-${i}`, kind: "residents" }).destination),
    allocation({ id: "students", kind: "students", name: "绍兴大学南山校区" }).destination,
    allocation({ id: "workers", kind: "workers" }).destination,
    allocation({ id: "shoppers", kind: "shoppers" }).destination,
  ];
  const routes = buildDeliveryMapRoutes(origin, allocateAudienceDestinations({ students: 58, residents: 30, workers: 8, shoppers: 4, other: 0, confirmed: true }, destinations, origin, createDemandSubjects(destinations)));
  assert.equal(routes.length, 303);
  assert.ok(routes.every((route) => route.share > 0));
  assert.ok(deliveryAnimationCounts(routes).every((count) => count === 1));
});

test("createReplacingTimer：每个 marker 只保留一个 timer 并清理当前 id", () => {
  let nextId = 0;
  const callbacks = new Map<number, () => void>();
  const cleared: number[] = [];
  const timer = createReplacingTimer(
    (callback) => {
      callbacks.set(++nextId, callback);
      return nextId;
    },
    (id) => {
      cleared.push(id);
      callbacks.delete(id);
    },
  );

  timer.schedule(() => undefined, 10);
  timer.schedule(() => undefined, 10);
  assert.deepEqual(cleared, [1]);
  assert.deepEqual([...callbacks.keys()], [2]);
  timer.clear();
  assert.deepEqual(cleared, [1, 2]);
  assert.equal(callbacks.size, 0);
});
