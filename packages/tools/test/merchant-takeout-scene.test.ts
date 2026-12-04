import test from "node:test";
import assert from "node:assert/strict";
import { createEmptyStore } from "../merchant-takeout/lib/defaults";
import type { MerchantStore } from "../merchant-takeout/lib/types";
import {
  FACILITIES,
  ALL_OBSTACLES,
  WALLS,
  SPAWN,
  DOOR_TOILET,
  DOOR_WAREHOUSE,
  doorEndpoint,
  doorYaw,
  RIDER_STOOLS,
  RIDER_STAND,
  RIDER_ROUTE,
  KITCHEN_WPS,
  EXPEDITOR_WPS,
  KITCHEN_DOOR,
  HALL_DIVIDE_Z,
  KITCHEN_PASS,
  HALL_PASS,
  PACKING,
  RIDER_PICKUP,
  COOK_STATIONS,
  SIDEWALK_ROUTES,
  STORE_BOUNDS,
  buildBlockedCells,
  buildHallBlockedCells,
  buildKitchenBlockedCells,
  clampWalkTarget,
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
  assert.ok(keys.length >= 21, `应有至少 21 个设施（含今日菜单），实际 ${keys.length}`);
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

test("代表月人员：中位销量触发阶梯档（与财务口径一致）", () => {
  const store = baseStore();
  store.staffing = {
    base: [{ id: "b1", role: "老板", count: 1, monthlySalary: 8000 }],
    tiers: [
      { minMonthlyOrders: 1000, members: [{ id: "t1", role: "店员", count: 1, monthlySalary: 1500 }] },
      { minMonthlyOrders: 2000, members: [{ id: "t2", role: "店员", count: 1, monthlySalary: 1500 }] },
    ],
  };
  // 中位 1500 → 触发 1000 档 → 基础1 + 档1 = 2
  store.sales = Array.from({ length: 12 }, (_, i) => ({ monthIndex: i + 1, naturalOrders: 1200 + i * 60, promotionBudget: 0, promotionOrders: 0 }));
  assert.equal(deriveStoreScene(store).caps.staff, 2, "中位1500应=基础1+1000档1");
});

test("代表月人员：高档触发取最高档（不叠加）", () => {
  const store = baseStore();
  store.staffing = {
    base: [{ id: "b1", role: "老板", count: 1, monthlySalary: 8000 }],
    tiers: [
      { minMonthlyOrders: 1000, members: [{ id: "t1", role: "店员", count: 1, monthlySalary: 1500 }] },
      { minMonthlyOrders: 2000, members: [{ id: "t2", role: "店员", count: 2, monthlySalary: 1500 }] },
    ],
  };
  // 中位 2500 → 触发 2000 档（累计2）→ 基础1 + 档2 = 3
  store.sales = Array.from({ length: 12 }, (_, i) => ({ monthIndex: i + 1, naturalOrders: 2200 + i * 60, promotionBudget: 0, promotionOrders: 0 }));
  assert.equal(deriveStoreScene(store).caps.staff, 3, "中位2500应=基础1+2000档2");
});

test("代表月人员：低销量只有基础", () => {
  const store = baseStore();
  store.staffing = {
    base: [{ id: "b1", role: "老板", count: 1, monthlySalary: 8000 }],
    tiers: [{ minMonthlyOrders: 1000, members: [{ id: "t1", role: "店员", count: 1, monthlySalary: 1500 }] }],
  };
  store.sales = Array.from({ length: 12 }, (_, i) => ({ monthIndex: i + 1, naturalOrders: 500, promotionBudget: 0, promotionOrders: 0 }));
  assert.equal(deriveStoreScene(store).caps.staff, 1, "中位500应=基础1");
});

test("骑手可视数量由峰值订单派生并封顶", () => {
  const store = baseStore();
  store.sales = [
    { monthIndex: 1, naturalOrders: 1500, promotionBudget: 0, promotionOrders: 0 },
    { monthIndex: 2, naturalOrders: 100, promotionBudget: 0, promotionOrders: 0 },
  ];
  assert.equal(deriveStoreScene(store).caps.riders, 6);
});


/* ── 订单交接链路 v4 ── */

test("封门图：骑手/出餐员从前厅到不了后厨（门洞封死）", () => {
  const hallBlocked = buildHallBlockedCells();
  const targets = [
    { x: 0, z: -5.5 }, // 后厨巡逻点
    KITCHEN_PASS, // 出餐口后厨侧
    { x: 1.2, z: -4.2 }, // 灶台
  ];
  for (const t of targets) {
    const path = findPath({ x: -1.8, z: 2.4 }, t, hallBlocked);
    assert.equal(path.length, 0, `前厅到 (${t.x},${t.z}) 应不可达`);
  }
});

test("封门图：后厨店员从后厨到不了前厅（同样封门）", () => {
  const kitchenBlocked = buildKitchenBlockedCells();
  const path = findPath({ x: 1.2, z: -4.2 }, { x: -1.7, z: 5.5 }, kitchenBlocked);
  assert.equal(path.length, 0, "后厨到前厅收银台应不可达");
});

test("订单交接点分区正确", () => {
  assert.ok(KITCHEN_PASS.z < HALL_DIVIDE_Z, "出餐口后厨侧应在后厨");
  assert.ok(HALL_PASS.z > HALL_DIVIDE_Z, "出餐口前厅侧应在前厅");
  assert.ok(PACKING.z > HALL_DIVIDE_Z, "收银打包位应在前厅");
  assert.ok(RIDER_PICKUP.z > HALL_DIVIDE_Z, "骑手取餐位应在前厅");
  for (const st of COOK_STATIONS) {
    assert.ok(st.z < HALL_DIVIDE_Z, `后厨工位 (${st.x},${st.z}) 不应在前厅`);
  }
});

test("骑手取餐链路：凳子 → 收银台 → 门口（封门图全部可达且不进后厨）", () => {
  const hallBlocked = buildHallBlockedCells();
  const stool = RIDER_STOOLS[1];
  const leg1 = findPath(stool, RIDER_PICKUP, hallBlocked);
  assert.ok(leg1.length > 0, "凳子到收银台取餐位应有路径");
  const leg2 = findPath(RIDER_PICKUP, { x: 0, z: 8.2 }, hallBlocked);
  assert.ok(leg2.length > 0, "取餐位到入户门应有路径");
  for (const leg of [leg1, leg2]) {
    for (const p of leg) {
      assert.ok(p.z > HALL_DIVIDE_Z || p.z > 8, `路径点 (${p.x},${p.z}) 进入了后厨`);
    }
  }
});

test("出餐员链路：出餐口前厅侧 → 收银打包位（封门图可达）", () => {
  const hallBlocked = buildHallBlockedCells();
  const path = findPath(HALL_PASS, PACKING, hallBlocked);
  assert.ok(path.length > 0, "出餐口到收银台应有路径");
});

test("点击目标钳制到可行走边界（沿街 x ±6.9，z 不上马路 ≤12.2）", () => {
  const t = clampWalkTarget({ x: 999, z: 999 });
  assert.ok(t.x <= 6.9 && t.z <= 12.2, `钳制后 (${t.x},${t.z}) 应在边界内`);
  const t0 = clampWalkTarget({ x: -999, z: -999 });
  assert.ok(t0.x >= -6.9 && t0.z >= -8.9, `钳制后 (${t0.x},${t0.z}) 应在边界内`);
  const t2 = clampWalkTarget({ x: 0, z: 5 });
  assert.deepEqual(t2, { x: 0, z: 5 }, "界内目标不变");
});


/* ── 门几何 v5 ── */

test("厕所门几何：闭合覆盖门洞，打开进厕所内部", () => {
  const closed = doorEndpoint(DOOR_TOILET, false);
  assert.ok(Math.abs(closed.x - (-0.3)) < 1e-9 && Math.abs(closed.z - (-6.4)) < 1e-9, "闭合末端应到洞右缘 -0.3");
  const opened = doorEndpoint(DOOR_TOILET, true);
  assert.ok(Math.abs(opened.x - (-1.7)) < 1e-9 && Math.abs(opened.z - (-7.8)) < 1e-9, "打开末端应进厕所内部 z-7.8");
});

test("仓库门几何：闭合覆盖门洞，打开进仓库内部", () => {
  const closed = doorEndpoint(DOOR_WAREHOUSE, false);
  assert.ok(Math.abs(closed.x - 1.9) < 1e-9 && Math.abs(closed.z - 2.9) < 1e-9, "闭合末端应到洞后缘 z2.9");
  const opened = doorEndpoint(DOOR_WAREHOUSE, true);
  assert.ok(Math.abs(opened.x - 3.3) < 1e-9 && Math.abs(opened.z - 4.3) < 1e-9, "打开末端应进仓库内部 x3.3");
});

test("门闭合障碍正确覆盖门洞（关门时不可穿）", () => {
  const blocked = buildBlockedCells([DOOR_TOILET.closedBlock, DOOR_WAREHOUSE.closedBlock]);
  const tCell = worldToCell({ x: -1.0, z: -6.4 }); // 厕所门洞中点
  assert.ok(blocked.has(tCell.cx + "," + tCell.cz), "厕所门洞应被关闭门板阻挡");
  const wCell = worldToCell({ x: 1.9, z: 3.6 }); // 仓库门洞中点
  assert.ok(blocked.has(wCell.cx + "," + wCell.cz), "仓库门洞应被关闭门板阻挡");
});

test("门 yaw：闭合方向向量与 openDir 相差 90°", () => {
  const tc = doorYaw(DOOR_TOILET, false);
  const to = doorYaw(DOOR_TOILET, true);
  const diff = Math.abs(((to - tc) % (Math.PI * 2) + Math.PI * 3) % (Math.PI * 2) - Math.PI);
  assert.ok(Math.abs(diff - Math.PI / 2) < 1e-9, "厕所门开合方向应相差 90°");
  const wc = doorYaw(DOOR_WAREHOUSE, false);
  const wo = doorYaw(DOOR_WAREHOUSE, true);
  const diff2 = Math.abs(((wo - wc) % (Math.PI * 2) + Math.PI * 3) % (Math.PI * 2) - Math.PI);
  assert.ok(Math.abs(diff2 - Math.PI / 2) < 1e-9, "仓库门开合方向应相差 90°");
});

/* ── 街区路人动线 ── */

test("路人动线路点全部位于可行走区（人行道内、不被障碍阻挡）", () => {
  const blocked = buildBlockedCells();
  for (const route of SIDEWALK_ROUTES) {
    for (const wp of route) {
      assert.ok(
        wp.x >= STORE_BOUNDS.minX && wp.x <= STORE_BOUNDS.maxX && wp.z >= STORE_BOUNDS.minZ && wp.z <= STORE_BOUNDS.maxZ,
        `路点 ${wp.x},${wp.z} 越出可走边界`,
      );
      const cell = worldToCell(wp);
      assert.ok(!blocked.has(`${cell.cx},${cell.cz}`), `路点 ${wp.x},${wp.z} 所在格被阻挡`);
    }
  }
});

test("路人动线整段采样不穿障碍（立牌/停车区）", () => {
  for (const route of SIDEWALK_ROUTES) {
    for (let i = 1; i < route.length; i++) {
      const a = route[i - 1];
      const b = route[i];
      const len = Math.hypot(b.x - a.x, b.z - a.z);
      const steps = Math.max(2, Math.ceil(len / 0.25));
      for (let s = 0; s <= steps; s++) {
        const t = s / steps;
        const p = { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t };
        for (const o of ALL_OBSTACLES) {
          const hit = Math.abs(p.x - o.x) <= o.w / 2 + 0.3 && Math.abs(p.z - o.z) <= o.d / 2 + 0.3;
          assert.ok(!hit, `动线穿过障碍（中心 ${o.x},${o.z}）于 ${p.x.toFixed(2)},${p.z.toFixed(2)}`);
        }
      }
    }
  }
});

test("玩家可从出生点走到每条路人动线（A* 可达）", () => {
  const blocked = buildBlockedCells();
  for (const route of SIDEWALK_ROUTES) {
    for (const wp of route) {
      const path = findPath(SPAWN, wp, blocked);
      assert.ok(path.length > 0, `从出生点到 ${wp.x},${wp.z} 不可达`);
    }
  }
});
