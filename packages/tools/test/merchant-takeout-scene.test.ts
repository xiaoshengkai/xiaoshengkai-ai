import test from "node:test";
import assert from "node:assert/strict";
import { createEmptyStore } from "../merchant-takeout/lib/defaults";
import type { MerchantStore } from "../merchant-takeout/lib/types";
import {
  FACILITIES,
  ALL_OBSTACLES,
  WALLS,
  SPAWN,
  RIDER_STOOLS,
  RIDER_STAND,
  RIDER_ROUTE,
  KITCHEN_WPS,
  EXPEDITOR_WPS,
  KITCHEN_DOOR,
  HALL_DIVIDE_Z,
  buildBlockedCells,
  findPath,
  hasArrived,
  isBusinessHour,
  nextPosition,
  deriveStoreScene,
  worldToCell,
  cellToWorld,
} from "../merchant-takeout/lib/store-scene";

function baseStore(): MerchantStore {
  return createEmptyStore("场景店");
}

function completeStore(): MerchantStore {
  const store = baseStore();
  store.profile = {
    ...store.profile,
    category: "快餐便当",
    city: "杭州",
    availableCapital: 100000,
    targetNetProfit: 20000,
    openMonth: "2026-09",
    audience: { students: 40, workers: 30, residents: 20, shoppers: 5, other: 5, confirmed: true },
    businessHours: ["lunch", "dinner"],
  };
  store.locations = [
    { id: "l1", name: "店", address: "某路 1 号", lng: 120.1, lat: 30.2, deliveryRadius: 3, poi: [], competitors: "", competitorList: [], selected: true, costs: { annualRent: 120000, rentPaymentMonths: 12, deposit: 0, depositRefundable: true, transferFee: 0, propertyFee: 0, agencyFee: 0, renovation: 0, waterPrice: 0, waterUsage: 0, electricityPrice: 0, electricityUsage: 0, gasPrice: 0, gasUsage: 0, area: 0, floor: "", pickupConvenience: "", conditions: "" } },
  ];
  store.staffing = { base: [{ id: "s1", role: "老板", count: 1, monthlySalary: 8000 }], tiers: [] };
  store.fieldEvidence = { "staff:s1:monthlySalary": { source: "user", status: "confirmed", appliedValue: 8000, confirmedAt: Date.now() } };
  store.products = [{ id: "p1", name: "招牌饭", price: 30, ingredientCost: 8, lossRate: 0.1, packagingCost: 1, packagingFee: 1 }];
  store.baskets = [{ id: "b1", name: "单份套餐", items: [{ productId: "p1", quantity: 1 }], orderShare: 100 }];
  store.platformRules = { ...store.platformRules, commissionRate: 0.1, confirmed: true };
  store.loss = { orderLossRate: 0, lossAmountPerOrder: 0, confirmed: true };
  store.tax = { rate: 0, base: "preTaxProfit", confirmed: true };
  store.sales = Array.from({ length: 12 }, (_, i) => ({ monthIndex: i + 1, naturalOrders: 100, promotionBudget: 100, promotionOrders: 10 }));
  store.gameProgress = { completedLevels: [1, 2, 3, 4, 5, 6] };
  return store;
}

test("设施定义齐全且 key 唯一", () => {
  const keys = FACILITIES.map((f) => f.key);
  assert.ok(keys.length >= 20, `应有至少 20 个设施，实际 ${keys.length}`);
  assert.equal(new Set(keys).size, keys.length);
});

test("每个设施锚点位于可行走格", () => {
  const blocked = buildBlockedCells();
  for (const f of FACILITIES) {
    const cell = worldToCell(f.anchor);
    assert.ok(!blocked.has(`${cell.cx},${cell.cz}`), `${f.label}（${f.key}）锚点被阻挡`);
  }
});

test("出生点到每个设施锚点都有路径", () => {
  const blocked = buildBlockedCells();
  for (const f of FACILITIES) {
    const path = findPath(SPAWN, f.anchor, blocked);
    assert.ok(path.length > 0, `到 ${f.label} 无路径`);
  }
});

test("前厅 → 后厨必须经门洞连通（出餐口不可穿行）", () => {
  const blocked = buildBlockedCells();
  // 出餐口窗台格被阻挡（传菜窗不能走人）
  const winCell = worldToCell({ x: -1.8, z: 1.4 });
  assert.ok(blocked.has(`${winCell.cx},${winCell.cz}`), "出餐口窗台应阻挡通行");
  // 门洞格可行走
  const doorCell = worldToCell(KITCHEN_DOOR);
  assert.ok(!blocked.has(`${doorCell.cx},${doorCell.cz}`), "后厨门洞应可通行");
  // 前厅 → 后厨存在路径（绕行门洞）
  const path = findPath({ x: -1.8, z: 2.4 }, { x: 0, z: -5.5 }, blocked);
  assert.ok(path.length > 0, "前厅到后厨应有路径");
});

test("骑手动线全部锁定前厅与店外（z > 分界）", () => {
  const riderPoints = [RIDER_STAND, ...RIDER_STOOLS, ...Object.values(RIDER_ROUTE)];
  for (const p of riderPoints) {
    assert.ok(p.z > HALL_DIVIDE_Z, `骑手点 (${p.x},${p.z}) 越过隔墙进入后厨`);
  }
});

test("后厨店员巡逻点全部在后厨（z < 分界）", () => {
  for (const p of KITCHEN_WPS) {
    assert.ok(p.z < HALL_DIVIDE_Z, `后厨点 (${p.x},${p.z}) 越过隔墙`);
  }
});

test("出餐员巡逻点全部在前厅（z > 分界）", () => {
  for (const p of EXPEDITOR_WPS) {
    assert.ok(p.z > HALL_DIVIDE_Z, `出餐员点 (${p.x},${p.z}) 进入后厨`);
  }
});

test("店外（人行道）与店内连通：可走出门也可走回来", () => {
  const blocked = buildBlockedCells();
  const out = findPath(SPAWN, { x: 0, z: 11.5 }, blocked);
  assert.ok(out.length > 0, "店内走不到店外");
  const back = findPath({ x: 0, z: 11.5 }, SPAWN, blocked);
  assert.ok(back.length > 0, "店外走不回店内");
});

test("路径不穿越阻挡格（除起点外全部可走）", () => {
  const blocked = buildBlockedCells();
  const path = findPath(SPAWN, { x: 0, z: -7 }, blocked);
  assert.ok(path.length > 0);
  for (let i = 1; i < path.length; i++) {
    const cell = worldToCell(path[i]);
    assert.ok(!blocked.has(`${cell.cx},${cell.cz}`), `路径第 ${i} 点进入阻挡格`);
  }
});

test("同格目标直达（单路径点）", () => {
  const blocked = buildBlockedCells();
  const path = findPath({ x: 0, z: 8 }, { x: 0.2, z: 8.3 }, blocked);
  assert.equal(path.length, 1);
});

test("寻路确定性", () => {
  const blocked = buildBlockedCells();
  const a = findPath(SPAWN, { x: -1.4, z: -2.2 }, blocked);
  const b = findPath(SPAWN, { x: -1.4, z: -2.2 }, blocked);
  assert.deepEqual(a, b);
});

test("格坐标与世界坐标往返一致", () => {
  const p = cellToWorld(5, 30);
  const c = worldToCell(p);
  assert.equal(c.cx, 5);
  assert.equal(c.cz, 30);
});

test("斜向输入归一化不加速", () => {
  const p = { x: 0, z: 0 };
  const diag = nextPosition(p, { x: 1, z: 1 }, 1, 1, []);
  const axis = nextPosition(p, { x: 1, z: 0 }, 1, 1, []);
  assert.ok(Math.abs(Math.hypot(diag.x, diag.z) - Math.hypot(axis.x, axis.z)) < 1e-9);
});

test("大 delta 被限制防止穿墙", () => {
  const moved = nextPosition({ x: 0, z: 0 }, { x: 1, z: 0 }, 10, 100, []);
  assert.ok(moved.x <= 0.5 + 1e-9, `步长应被钳制，实际 ${moved.x}`);
});

test("键盘直移撞隔墙时分轴滑动", () => {
  // 从门洞西侧正对隔墙推进：应被挡住
  const wall = WALLS.find((w) => Math.abs(w.x + 0.4) < 0.1 && Math.abs(w.z - 1.4) < 0.1)!;
  const p = { x: -0.4, z: 1.9 };
  const blockedMove = nextPosition(p, { x: 0, z: -1 }, 5, 0.05, [wall]);
  assert.deepEqual(blockedMove, p, "正对隔墙应原地不动");
  const slide = nextPosition(p, { x: 1, z: -1 }, 5, 0.05, [wall]);
  assert.ok(slide.x > p.x, "斜向移动应沿 x 轴滑出");
});

test("到达判定", () => {
  assert.ok(hasArrived({ x: 1, z: 1 }, { x: 1.1, z: 1.1 }, 0.25));
  assert.ok(!hasArrived({ x: 1, z: 1 }, { x: 2, z: 1 }, 0.25));
});

test("营业时段：lunch/dinner/lateNight 与默认营业", () => {
  assert.equal(isBusinessHour(["lunch"], 12), true);
  assert.equal(isBusinessHour(["lunch"], 15), false);
  assert.equal(isBusinessHour(["dinner"], 18), true);
  assert.equal(isBusinessHour(["lateNight"], 23), true);
  assert.equal(isBusinessHour(["lateNight"], 0), true);
  assert.equal(isBusinessHour(["lateNight"], 12), false);
  assert.equal(isBusinessHour(undefined, 3), true, "未配置默认营业");
  assert.equal(isBusinessHour([], 3), true, "空配置默认营业");
});

test("空店铺派生：六关未完成、零成长、确定输出", () => {
  const scene = deriveStoreScene(baseStore());
  assert.equal(scene.levels.length, 6);
  assert.equal(scene.growthStage, 0);
  assert.ok(scene.levels.every((l) => !l.completed));
  assert.deepEqual(deriveStoreScene(baseStore()).levels, scene.levels);
});

test("通关后成长阶段正确，删除关键资料后回退", () => {
  const store = completeStore();
  assert.equal(deriveStoreScene(store).growthStage, 6);
  store.locations = [];
  const scene = deriveStoreScene(store);
  assert.ok(!scene.effectiveLevels.includes(2));
  assert.ok(scene.growthStage < 6);
});

test("人员可视数量封顶", () => {
  const store = baseStore();
  store.staffing = { base: [{ id: "s1", role: "工人", count: 50, monthlySalary: 3000 }], tiers: [] };
  assert.equal(deriveStoreScene(store).caps.staff, 5);
});

test("骑手可视数量由峰值订单派生并封顶", () => {
  const store = baseStore();
  store.sales = [
    { monthIndex: 1, naturalOrders: 1500, promotionBudget: 0, promotionOrders: 0 },
    { monthIndex: 2, naturalOrders: 100, promotionBudget: 0, promotionOrders: 0 },
  ];
  assert.equal(deriveStoreScene(store).caps.riders, 6);
});
