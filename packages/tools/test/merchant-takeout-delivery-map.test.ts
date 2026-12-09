import test from "node:test";
import assert from "node:assert/strict";
import type { DemandDestination } from "../merchant-takeout/lib/types";
import type { DestinationAllocation } from "../merchant-takeout/lib/delivery-demand";
import {
  buildDeliveryMapRoutes,
  buildMapSignature,
  createReplacingTimer,
  buildDeliveryStaticRows,
  deliveryAnimationCounts,
  DELIVERY_ANIMATION_LIMIT,
} from "../merchant-takeout/lib/delivery-map";

const origin = { lng: 120.5, lat: 30 };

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

test("deliveryAnimationCounts：按占比分配且总数不超过上限", () => {
  const routes = buildDeliveryMapRoutes(origin, Array.from({ length: 40 }, (_, index) => allocation({ id: `d-${index}` }, index === 0 ? 0.5 : 0.01)));
  const counts = deliveryAnimationCounts(routes);

  assert.ok(counts.reduce((sum, count) => sum + count, 0) <= DELIVERY_ANIMATION_LIMIT);
  assert.ok(counts[0] > counts[1]);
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
