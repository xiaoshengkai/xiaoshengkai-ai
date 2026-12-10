import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import type { MerchantStore } from "../merchant-takeout/lib/types";
import { simpleProduct } from "./fixtures";
import { analyzeMarket } from "../merchant-takeout/lib/market-menu";
import { inferProductKind } from "../merchant-takeout/lib/materials";
import { parseMenuProposalJson, medianPackagingFee, parseMenuRenameJson } from "../merchant-takeout/lib/menu-proposal";
import { createMenuProposalHandlers } from "../merchant-takeout/server/menu-proposal";

// 隔离真实店铺数据（先设 env 再动态 import，与 store 测试同套路）
process.env.MERCHANT_TAKEOUT_DIR = mkdtempSync(path.join(tmpdir(), "merchant-takeout-menu-"));
const { createStore, writeStore } = await import("../merchant-takeout/lib/store");

test.after(() => {
  rmSync(process.env.MERCHANT_TAKEOUT_DIR!, { recursive: true, force: true });
});

function baseStore(): MerchantStore {
  const s = createStore("菜单店");
  const p1 = simpleProduct(s, "p1", "现有商品", 20, 5, 0, 1, 2);
  s.products = [p1];
  s.baskets = [{ id: "b1", name: "篮", items: [{ productId: p1.id, quantity: 1 }], orderShare: 100 }];
  return writeStore(s);
}

function aiJson(products: unknown[], suggestedShare?: number): string {
  return JSON.stringify({ suggestedShare, products });
}

function validProduct(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    name: "香辣鸡腿饭",
    price: 18.5,
    weight: 8,
    reason: "贴近主力价",
    recipe: [{ materialId: "p1-ing", quantity: 1 }],
    ...over,
  };
}

test("parseMenuProposalJson：合法提案通过，包装费沿用中位数", () => {
  const s = baseStore();
  const market = null;
  const r = parseMenuProposalJson(aiJson([validProduct()], 30), s, market)!;
  assert.ok(r, "应解析成功");
  assert.equal(r.proposals.length, 1);
  const p = r.proposals[0];
  assert.equal(p.product.name, "香辣鸡腿饭");
  assert.equal(p.product.packagingFee, 2, "沿用现有商品包装费中位数");
  assert.equal(p.product.price, 18.5);
  assert.equal(p.weight, 8);
  assert.ok(p.contribution > 0, "贡献利润应为正");
  assert.ok(p.cost > 0);
  assert.equal(r.suggestedShare, 20, "无市场数据（低可信）回落 20");
});

test("AI duplicate fixed and option recipes are rejected before adoption", () => {
  const store = baseStore();
  const recipe = [{ materialId: "p1-ing", quantity: 1 }, { materialId: "p1-ing", quantity: 1 }];
  const result = parseMenuProposalJson(aiJson([
    validProduct({ name: "重复固定", price: 100, recipe }),
    validProduct({ name: "重复选项", price: 100, optionGroups: [{ name: "组", selectCount: 1, options: [{ name: "选项", recipe }] }] }),
  ]), store, null)!;
  assert.equal(result.proposals.length, 0);
  assert.ok(result.notes.every((note) => note.includes("重复")));
});

test("parseMenuProposalJson：非法项被拒并给出说明", () => {
  const s = baseStore();
  const json = aiJson([
    validProduct(), // 通过
    validProduct({ name: "现有商品" }), // 同名
    validProduct({ name: "坏配方", recipe: [{ materialId: "不存在", quantity: 1 }] }), // 失效引用
    validProduct({ name: "零价", price: 0 }), // 售价非正
    validProduct({ name: "赔本货", price: 0.01 }), // 贡献利润不为正
    { name: "没配方", price: 10, recipe: [] }, // 空配方
  ]);
  const r = parseMenuProposalJson(json, s, null)!;
  assert.equal(r.proposals.length, 1);
  assert.equal(r.notes.length, 5);
  assert.ok(r.notes.some((n) => n.includes("同名")));
  assert.ok(r.notes.some((n) => n.includes("配方")));
  assert.ok(r.notes.some((n) => n.includes("售价")));
  assert.ok(r.notes.some((n) => n.includes("贡献利润")));
});

test("parseMenuProposalJson：偏离价格带过远被拒；份额建议钳 10~50", () => {
  const s = baseStore();
  // 市场带：2 店 6 商品，价格 10~30 → p25=10, p75=30（可用）
  const market = analyzeMarket({
    id: "l1", name: "店", address: "", lng: 0, lat: 0, deliveryRadius: 3, poi: [],
    competitors: "", competitorList: [
      { id: "c1", name: "A店", distance: 0.5, category: "快餐", monthlyOrders: 100, avgTicket: 20, rating: 4.5, activities: "", hours: "", note: "", hotProducts: [
        { id: "h1", name: "甲", actualPrice: 10, monthlySales: 10, note: "" },
        { id: "h2", name: "乙", actualPrice: 20, monthlySales: 10, note: "" },
        { id: "h3", name: "丙", actualPrice: 30, monthlySales: 10, note: "" },
      ] },
      { id: "c2", name: "B店", distance: 0.5, category: "快餐", monthlyOrders: 100, avgTicket: 20, rating: 4.5, activities: "", hours: "", note: "", hotProducts: [
        { id: "h4", name: "丁", actualPrice: 10, monthlySales: 10, note: "" },
        { id: "h5", name: "戊", actualPrice: 20, monthlySales: 10, note: "" },
        { id: "h6", name: "己", actualPrice: 30, monthlySales: 10, note: "" },
      ] },
    ], selected: true,
    costs: { annualRent: 0, rentPaymentMonths: 1, deposit: 0, depositRefundable: true, transferFee: 0, propertyFee: 0, agencyFee: 0, renovation: 0, waterPrice: 0, waterUsage: 0, electricityPrice: 0, electricityUsage: 0, gasPrice: 0, gasUsage: 0, area: 0, floor: "", pickupConvenience: "", conditions: "" },
  })!;
  assert.ok(market);
  assert.equal(market.p75, 30);

  const r = parseMenuProposalJson(
    aiJson([
      validProduct({ price: 25 }),
      validProduct({ name: "天价", price: 200 }), // > 30×3=90 拒绝
    ], 80),
    s,
    market,
  )!;
  assert.equal(r.proposals.length, 1);
  assert.ok(r.notes.some((n) => n.includes("偏离")));
  assert.equal(r.suggestedShare, 50, "AI 建议 80 应钳到 50");
});

test("parseMenuProposalJson：非 JSON 返回 null", () => {
  assert.equal(parseMenuProposalJson("抱歉我无法输出", baseStore(), null), null);
});

test("parseMenuProposalJson：拒绝 AI 输出未知字段", () => {
  assert.equal(parseMenuProposalJson(JSON.stringify({ products: [], extra: true }), baseStore(), null), null);
});

test("parseMenuProposalJson：选项组提案——类型自动判断、非法选项组被拒", () => {
  const s = baseStore(); // 物料：p1-ing（食材）+ p1-pack（包装）
  const withGroups = aiJson([
    validProduct({
      name: "炸鸡套餐",
      price: 60,
      recipe: [{ materialId: "p1-ing", quantity: 2 }],
      optionGroups: [
        {
          name: "小食任选",
          selectCount: 2,
          options: [
            { name: "薯条", recipe: [{ materialId: "p1-ing", quantity: 1 }] },
            { name: "鸡米花", recipe: [{ materialId: "p1-ing", quantity: 1 }, { materialId: "p1-pack", quantity: 1 }] },
            { name: "洋葱圈", recipe: [{ materialId: "p1-ing", quantity: 1 }] },
          ],
        },
      ],
    }),
  ]);
  const ok = parseMenuProposalJson(withGroups, s, null)!;
  assert.equal(ok.proposals.length, 1);
  assert.equal(inferProductKind(ok.proposals[0].product, s.materials), "combo", "存在选项组 → 套餐（自动判断）");
  assert.equal(ok.proposals[0].product.optionGroups?.[0].options.length, 3);
  assert.ok(ok.proposals[0].cost > 0, "成本含选项组平均成本");

  // selectCount 超过选项数 → 拒绝
  const badCount = aiJson([
    validProduct({
      name: "坏选项数",
      optionGroups: [{ name: "小食", selectCount: 5, options: [{ name: "薯条", recipe: [{ materialId: "p1-ing", quantity: 1 }] }] }],
    }),
  ]);
  const rejected = parseMenuProposalJson(badCount, s, null)!;
  assert.equal(rejected.proposals.length, 0);
  assert.ok(rejected.notes.some((n) => n.includes("选择数量")));

  // 选项引用失效物料 → 拒绝
  const badOpt = aiJson([
    validProduct({
      name: "坏选项",
      optionGroups: [{ name: "小食", selectCount: 1, options: [{ name: "幽灵", recipe: [{ materialId: "不存在", quantity: 1 }] }] }],
    }),
  ]);
  const rejected2 = parseMenuProposalJson(badOpt, s, null)!;
  assert.equal(rejected2.proposals.length, 0);
  assert.ok(rejected2.notes.some((n) => n.includes("失效")));
});

test("medianPackagingFee：无商品为 0", () => {
  const s = createStore("空店");
  assert.equal(medianPackagingFee(s), 0);
});

function makePostReq(body: unknown): NextRequest {
  return new NextRequest("http://localhost/api/tools/merchant-takeout/menu-proposal", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

const failModel = () => {
  throw new Error("no model");
};

test("POST menu-proposal：店铺不存在 404；无食材 400", async () => {
  const handlers = createMenuProposalHandlers(failModel);

  const notFound = await handlers.POST(makePostReq({ storeId: randomUUID(), count: 5 }));
  assert.equal(notFound.status, 404);

  const empty = createStore("无食材店");
  const noMaterials = await handlers.POST(makePostReq({ storeId: empty.id, count: 5 }));
  assert.equal(noMaterials.status, 400);
});

test("POST menu-proposal：模型失败降级为稳定错误", async () => {
  const s = baseStore();
  const handlers = createMenuProposalHandlers(failModel);
  const res = await handlers.POST(makePostReq({ storeId: s.id, count: 5 }));
  assert.equal(res.status, 500);
  const data = await res.json();
  assert.equal(data.ok, false);
  assert.equal(typeof data.error, "string");
});

// ── AI 名称优化 ──

function storeWithGroups(): MerchantStore {
  const s = createStore("改名店");
  const p1 = simpleProduct(s, "p1", "套餐1", 30, 5, 0, 1, 2);
  const p2 = simpleProduct(s, "p2", "薯条", 10, 2, 0, 0.5, 1);
  p1.optionGroups = [
    {
      id: "g1",
      name: "小食任选",
      selectCount: 2,
      options: [
        { id: "o1", name: "薯条中份", recipe: [{ materialId: "p1-ing", quantity: 1 }] },
        { id: "o2", name: "鸡米花", recipe: [{ materialId: "p1-ing", quantity: 1 }] },
      ],
    },
  ];
  s.products = [p1, p2];
  return writeStore(s);
}

function renameJson(products: unknown[]): string {
  return JSON.stringify({ products });
}

test("parseMenuRenameJson：合法提案扁平返回，含旧名/新名", () => {
  const s = storeWithGroups();
  const json = renameJson([
    {
      productId: "p1",
      name: "黄金脆骨双拼",
      optionGroups: [{ optionGroupId: "g1", name: "人气小食任选", options: [{ id: "o1", name: "黄金脆薯" }] }],
    },
  ]);
  const r = parseMenuRenameJson(json, s)!;
  assert.ok(r);
  assert.equal(r.renames.length, 3);
  assert.deepEqual(r.renames[0], { id: "p1", oldName: "套餐1", newName: "黄金脆骨双拼" });
  assert.deepEqual(r.renames[1], { id: "g1", oldName: "小食任选", newName: "人气小食任选" });
  assert.deepEqual(r.renames[2], { id: "o1", oldName: "薯条中份", newName: "黄金脆薯" });
});

test("parseMenuRenameJson：无效 id / 空名 / 同名 过滤并说明", () => {
  const s = storeWithGroups();
  const json = renameJson([
    { productId: "不存在", name: "幽灵" },
    { productId: "p1", name: "  " },
    { productId: "p2", name: "薯条" },
    {
      productId: "p1",
      name: "新名",
      optionGroups: [{ optionGroupId: "不存在", name: "x", options: [{ id: "不存在", name: "y" }] }],
    },
  ]);
  const r = parseMenuRenameJson(json, s)!;
  assert.equal(r.renames.length, 1, "只有 p1 → 新名 有效");
  assert.equal(r.renames[0].newName, "新名");
  assert.ok(r.notes.some((n) => n.includes("id 无效")));
});

test("parseMenuRenameJson：商品新名重复或撞其他商品现名被拒", () => {
  const s = storeWithGroups();
  // 两个商品改成同一个新名 → 后者被拒
  const dup = parseMenuRenameJson(renameJson([
    { productId: "p1", name: "双拼招牌" },
    { productId: "p2", name: "双拼招牌" },
  ]), s)!;
  assert.equal(dup.renames.length, 1);
  assert.equal(dup.renames[0].id, "p1");
  assert.ok(dup.notes.some((n) => n.includes("重名")));

  // p2 改成 p1 的现名「套餐1」→ 撞未改名商品现名被拒
  const collide = parseMenuRenameJson(renameJson([{ productId: "p2", name: "套餐1" }]), s)!;
  assert.equal(collide.renames.length, 0);
  assert.ok(collide.notes.some((n) => n.includes("重名")));
});

test("parseMenuRenameJson：非 JSON 返回 null", () => {
  assert.equal(parseMenuRenameJson("不会输出", storeWithGroups()), null);
});

test("POST rename：无商品 400；模型失败 500 稳定错误", async () => {
  const handlers = createMenuProposalHandlers(failModel);
  const empty = createStore("空店");
  const noProducts = await handlers.POST(makePostReq({ storeId: empty.id, action: "rename" }));
  assert.equal(noProducts.status, 400);

  const s = storeWithGroups();
  const fail = await handlers.POST(makePostReq({ storeId: s.id, action: "rename" }));
  assert.equal(fail.status, 500);
  const data = await fail.json();
  assert.equal(data.ok, false);
});
