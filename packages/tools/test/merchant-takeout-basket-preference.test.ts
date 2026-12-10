import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import type { MerchantStore } from "../merchant-takeout/lib/types";
import { simpleProduct } from "./fixtures";

process.env.MERCHANT_TAKEOUT_DIR = mkdtempSync(path.join(tmpdir(), "mt-basket-pref-"));

const { createStore, writeStore } = await import("../merchant-takeout/lib/store");
const { parseBasketPreferenceJson } = await import("../merchant-takeout/lib/basket-preference");
const { createBasketPreferenceHandlers } = await import("../merchant-takeout/server/basket-preference");

test.after(() => {
  rmSync(process.env.MERCHANT_TAKEOUT_DIR!, { recursive: true, force: true });
});

function makeStore(): MerchantStore {
  const s = createStore("偏好店");
  const p1 = simpleProduct(s, "p1", "低价套餐", 16.88, 5, 0.05, 0.5, 0);
  const p2 = simpleProduct(s, "p2", "主力套餐", 19.88, 7, 0.05, 0.5, 0);
  s.products = [p1, p2];
  s.baskets = [
    { id: "b1", name: "低价篮", items: [{ productId: p1.id, quantity: 1 }], orderShare: 40 },
    { id: "b2", name: "主力篮", items: [{ productId: p2.id, quantity: 1 }], orderShare: 60 },
  ];
  return writeStore(s);
}

test("parseBasketPreferenceJson：合法建议 + 归一化 + 无效 id 过滤", () => {
  const s = makeStore();
  const json = JSON.stringify({
    preferences: {
      students: { b1: 0.7, b2: 0.3, "invalid": 0.5 },
      workers: { b1: 0.2, b2: 0.8 },
      residents: { b1: 0.3, b2: 0.7 },
      shoppers: { b1: 0.4, b2: 0.6 },
      other: { b1: 0.5, b2: 0.5 },
    },
  });
  const r = parseBasketPreferenceJson(json, s)!;
  assert.ok(r, "应解析成功");
  assert.ok(r.preferences.students, "学生偏好存在");
  const studentPrefs = r.preferences.students!;
  const total = Object.values(studentPrefs).reduce((s, n) => s + n, 0);
  assert.ok(Math.abs(total - 1) < 0.01, `学生偏好合计≈1，实际 ${total}`);
  assert.ok(!("invalid" in studentPrefs), "无效 basketId 应被移除");
  assert.ok(r.notes.some((n) => n.includes("无效")), "应有移除说明");
});

test("parseBasketPreferenceJson：非 JSON 返回 null", () => {
  const s = makeStore();
  assert.equal(parseBasketPreferenceJson("不输出", s), null);
});

test("parseBasketPreferenceJson：拒绝 AI 输出未知字段", () => {
  const s = makeStore();
  assert.equal(parseBasketPreferenceJson(JSON.stringify({ preferences: {}, extra: true }), s), null);
});

test("parseBasketPreferenceJson：空偏好返回空对象 + 回退提示", () => {
  const s = makeStore();
  const json = JSON.stringify({ preferences: {} });
  const r = parseBasketPreferenceJson(json, s)!;
  assert.ok(r);
  assert.equal(Object.keys(r.preferences).length, 0);
  assert.ok(r.notes.some((n) => n.includes("回退")));
});

test("POST basket-preference：缺店 404 / 无购物篮 400 / 模型失败 500", async () => {
  const failModel = () => { throw new Error("no model"); };
  const handlers = createBasketPreferenceHandlers(failModel);

  const notFound = new NextRequest("http://localhost/api/tools/merchant-takeout/basket-preference", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ storeId: randomUUID() }),
  });
  assert.equal((await handlers.POST(notFound)).status, 404);

  const empty = createStore("空篮店");
  const noBaskets = new NextRequest("http://localhost/api/tools/merchant-takeout/basket-preference", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ storeId: empty.id }),
  });
  assert.equal((await handlers.POST(noBaskets)).status, 400);

  const s = makeStore();
  const fail = new NextRequest("http://localhost/api/tools/merchant-takeout/basket-preference", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ storeId: s.id }),
  });
  assert.equal((await handlers.POST(fail)).status, 500);
});
