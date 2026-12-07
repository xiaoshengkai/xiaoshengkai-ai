import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import type { MerchantStore, StoreLocation } from "../merchant-takeout/lib/types";

// 隔离真实店铺数据（先设 env 再动态 import，与 store 测试同套路）
process.env.MERCHANT_TAKEOUT_DIR = mkdtempSync(path.join(tmpdir(), "merchant-takeout-copy-"));

const { createStore, writeStore, readStore, copyStore } = await import("../merchant-takeout/lib/store");
const { merchantTakeoutHandlers } = await import("../merchant-takeout/server/route");

test.after(() => {
  rmSync(process.env.MERCHANT_TAKEOUT_DIR!, { recursive: true, force: true });
});

/** 六关数据齐全的源店：第 2 关已选址，第 6 关只有部分字段（销量不足 12 月，第 6 关未有效通关） */
function makeSource(): MerchantStore {
  const s = createStore("源店");
  const location: StoreLocation = {
    id: "loc-1",
    name: "候选1",
    address: "某某路 1 号",
    lng: 120.1,
    lat: 30.2,
    deliveryRadius: 3,
    poi: ["学校 A"],
    competitors: "500m 内一家同品类店",
    competitorList: [],
    selected: true,
    costs: {
      annualRent: 96000,
      rentPaymentMonths: 3,
      deposit: 24000,
      depositRefundable: true,
      transferFee: 0,
      propertyFee: 300,
      agencyFee: 0,
      renovation: 50000,
      waterPrice: 4,
      waterUsage: 20,
      electricityPrice: 1,
      electricityUsage: 2000,
      gasPrice: 3,
      gasUsage: 100,
      area: 30,
      floor: "1F",
      pickupConvenience: "临街",
      conditions: "可办证",
    },
  };
  return writeStore({
    ...s,
    profile: {
      ...s.profile,
      category: "快餐",
      city: "杭州",
      availableCapital: 100000,
      targetNetProfit: 10000,
      openMonth: "2027-01",
      audience: { students: 60, workers: 20, residents: 10, shoppers: 5, other: 5, confirmed: true },
      businessHours: ["lunch", "dinner"],
    },
    locations: [location],
    costs: {
      oneTime: { ...s.costs.oneTime, renovation: 50000, equipment: 20000 },
      monthlyFixed: { ...s.costs.monthlyFixed, rent: 8000, utilities: 1000 },
    },
    staffing: {
      base: [{ id: "staff-1", role: "老板", count: 1, monthlySalary: 8000 }],
      tiers: [],
    },
    materials: [{ id: "mat-1", name: "鸡肉", kind: "ingredient", unit: "克", unitCost: 0.02, lossRate: 0.05 }],
    products: [
      {
        id: "prod-1",
        type: "single",
        name: "炸鸡",
        price: 20,
        packagingFee: 1,
        recipe: [{ materialId: "mat-1", quantity: 200 }],
      },
    ],
    baskets: [{ id: "basket-1", name: "一单", items: [{ productId: "prod-1", quantity: 1 }], orderShare: 100 }],
    platformRules: { ...s.platformRules, confirmed: true },
    activities: {
      list: [{ id: "act-1", type: "fullReduction", threshold: 20, reduction: 5, merchantShare: 1 }],
      stackOrder: ["act-1"],
    },
    sales: [{ monthIndex: 1, naturalOrders: 100, promotionBudget: 0, promotionOrders: 0 }],
    loss: { orderLossRate: 0.01, lossAmountPerOrder: 5, confirmed: true },
    tax: { rate: 0.03, base: "preTaxProfit", confirmed: true },
    gameProgress: { completedLevels: [1, 2, 3, 4, 5] },
    fieldEvidence: {
      "staff:staff-1:monthlySalary": { source: "user", status: "confirmed", appliedValue: 8000 },
      "location:loc-1:annualRent": { source: "user", status: "confirmed", appliedValue: 96000 },
      "sales:1:naturalOrders": { source: "ai", status: "confirmed", appliedValue: 100 },
    },
  });
}

test("copyStore：复制 1/3/4/5 关，重置 2/6 关与身份", () => {
  const source = makeSource();
  const copy = copyStore(source.id, "源店 - 副本");
  assert.ok(copy, "应返回新店");
  assert.notEqual(copy.id, source.id, "新店应有新 id");
  assert.equal(copy.profile.name, "源店 - 副本");
  assert.equal(copy.status, "simulation");

  // 第 1 关：定位起航
  assert.equal(copy.profile.category, "快餐");
  assert.equal(copy.profile.city, "杭州");
  assert.equal(copy.profile.availableCapital, 100000);
  assert.equal(copy.profile.targetNetProfit, 10000);
  // 第 2 关：黄金选址清空
  assert.equal(copy.locations.length, 0);
  // 第 3 关：成本防线
  assert.equal(copy.costs.oneTime.renovation, 50000);
  assert.equal(copy.costs.monthlyFixed.rent, 8000);
  assert.equal(copy.staffing.base[0].role, "老板");
  // 第 4 关：菜单炼金（内部引用保留）
  assert.equal(copy.materials[0].id, "mat-1");
  assert.equal(copy.products[0].id, "prod-1");
  assert.equal(copy.products[0].recipe[0].materialId, "mat-1");
  assert.equal(copy.baskets[0].items[0].productId, "prod-1");
  // 第 5 关：平台攻坚
  assert.equal(copy.platformRules.confirmed, true);
  assert.equal(copy.activities.list.length, 1);
  // 第 6 关：流量决战清空
  assert.equal(copy.profile.openMonth, "");
  assert.equal(copy.profile.audience?.confirmed, false);
  assert.equal(copy.profile.businessHours?.length, 0);
  assert.equal(copy.sales.length, 0);
  assert.equal(copy.annualForecast, undefined);
  assert.equal(copy.loss.confirmed, false);
  assert.equal(copy.tax.confirmed, false);

  // 证据：人员保留，选址/销量删除
  assert.ok(copy.fieldEvidence?.["staff:staff-1:monthlySalary"]);
  assert.equal(copy.fieldEvidence?.["location:loc-1:annualRent"], undefined);
  assert.equal(copy.fieldEvidence?.["sales:1:naturalOrders"], undefined);

  // 通关进度：源店有效通关 [1,2,3,4,5]，复制后仅 1/3/4/5
  assert.deepEqual(copy.gameProgress?.completedLevels, [1, 3, 4, 5]);

  // 源店不受影响
  const srcAfter = readStore(source.id)!;
  assert.equal(srcAfter.locations.length, 1);
  assert.equal(srcAfter.profile.name, "源店");
  assert.deepEqual(srcAfter.gameProgress?.completedLevels, [1, 2, 3, 4, 5]);

  // 新店已持久化
  assert.equal(readStore(copy.id)?.id, copy.id);
});

test("copyStore：源店不存在/非法 id 返回 null", () => {
  assert.equal(copyStore("not-a-uuid", "x"), null);
  assert.equal(copyStore("00000000-0000-0000-0000-000000000000", "x"), null);
});

function makePostReq(body: unknown): NextRequest {
  return new NextRequest("http://localhost/api/tools/merchant-takeout", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

test("POST copyFromId：走复制分支返回新店", async () => {
  const source = makeSource();
  const res = await merchantTakeoutHandlers.POST(makePostReq({ name: "快店", copyFromId: source.id }));
  const data = await res.json();
  assert.equal(res.status, 200);
  assert.equal(data.ok, true);
  assert.equal(data.store.profile.name, "快店");
  assert.notEqual(data.store.id, source.id);
});

test("POST copyFromId：来源店不存在 404", async () => {
  const res = await merchantTakeoutHandlers.POST(
    makePostReq({ name: "快店", copyFromId: "00000000-0000-0000-0000-000000000000" }),
  );
  assert.equal(res.status, 404);
});

test("POST copyFromId：缺名称仍 400；无 copyFromId 仍普通创建", async () => {
  const noName = await merchantTakeoutHandlers.POST(makePostReq({ copyFromId: "whatever" }));
  assert.equal(noName.status, 400);

  const plain = await merchantTakeoutHandlers.POST(makePostReq({ name: "普通创建" }));
  const data = await plain.json();
  assert.equal(plain.status, 200);
  assert.equal(data.store.profile.name, "普通创建");
  assert.equal(data.store.locations.length, 0);
});
