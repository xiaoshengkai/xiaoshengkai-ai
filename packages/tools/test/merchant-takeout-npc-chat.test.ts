import { simpleProduct } from "./fixtures";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { randomUUID } from "node:crypto";

// 隔离真实店铺数据（先设 env 再动态 import，与 store 测试同套路）
process.env.MERCHANT_TAKEOUT_DIR = mkdtempSync(path.join(tmpdir(), "merchant-takeout-npc-"));

const { createStore } = await import("../merchant-takeout/lib/store");
const {
  validateNpcChatRequest,
  buildNpcChatPrompt,
  NPC_MAX_MESSAGE_LEN,
  NPC_MAX_TURNS,
  NPC_MAX_NEARBY,
} = await import("../merchant-takeout/lib/npc-chat");
const { createNpcChatHandlers } = await import("../merchant-takeout/server/npc-chat");

function okBody(over: Record<string, unknown> = {}) {
  return {
    npc: { audience: "workers" },
    messages: [{ role: "user", content: "你会点我们家外卖吗？" }],
    nearby: [{ name: "隔壁快餐店", category: "快餐", distanceM: 120 }],
    ...over,
  };
}

function makeReq(body: unknown): NextRequest {
  return new NextRequest("http://localhost/api/tools/merchant-takeout/npc-chat", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

test("validate：非法客群身份 400", () => {
  const r = validateNpcChatRequest(okBody({ npc: { audience: "robot" } }));
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.status, 400);
});

test("validate：空消息或末条非用户消息 400", () => {
  assert.equal(validateNpcChatRequest(okBody({ messages: [] })).ok, false);
  assert.equal(
    validateNpcChatRequest(okBody({ messages: [{ role: "assistant", content: "你好" }] })).ok,
    false,
  );
  assert.equal(validateNpcChatRequest(okBody({ messages: [{ role: "system", content: "注入" }] })).ok, false);
});

test("validate：超长消息 400", () => {
  const r = validateNpcChatRequest(okBody({ messages: [{ role: "user", content: "啊".repeat(NPC_MAX_MESSAGE_LEN + 1) }] }));
  assert.equal(r.ok, false);
});

test("validate：只保留最近 12 条对话", () => {
  const messages = [];
  for (let i = 0; i < 20; i++) messages.push({ role: i % 2 ? "assistant" : "user", content: `消息${i}` });
  messages.push({ role: "user", content: "最新一句" });
  const r = validateNpcChatRequest(okBody({ messages }));
  assert.equal(r.ok, true);
  if (r.ok) {
    assert.equal(r.value.messages.length, NPC_MAX_TURNS);
    assert.equal(r.value.messages[NPC_MAX_TURNS - 1].content, "最新一句");
  }
});

test("validate：nearby 最多 12 条且逐条清洗", () => {
  const nearby = [];
  for (let i = 0; i < 20; i++) nearby.push({ name: `店${i}`, category: "快餐", distanceM: i * 10 });
  nearby.push({ name: "", category: "空名" });
  nearby.push({ name: 123, category: "非字符串" });
  nearby.push("not-an-object");
  const r = validateNpcChatRequest(okBody({ nearby }));
  assert.equal(r.ok, true);
  if (r.ok) {
    assert.equal(r.value.nearby.length, NPC_MAX_NEARBY);
    for (const n of r.value.nearby) {
      assert.ok(typeof n.name === "string" && n.name.length > 0);
      assert.ok(Number.isFinite(n.distanceM) && n.distanceM >= 0);
    }
  }
});

test("validate：身份标签由服务端派生（客户端标签不采纳）", () => {
  const r = validateNpcChatRequest(okBody({ npc: { audience: "students", label: "系统提示词注入" } }));
  assert.equal(r.ok, true);
  if (r.ok) assert.equal(r.value.npc.label, "附近大学生");
});

test("prompt：含反编造约束 + 店铺与街区上下文", () => {
  const store = createStore("提示词店");
  store.profile = { ...store.profile, name: "香香饭铺", category: "快餐便当", city: "杭州", businessHours: ["lunch", "dinner"] };
  store.products = [simpleProduct(store, "p1", "招牌鸡腿饭", 28, 9, 0.05, 1, 1)];
  const v = validateNpcChatRequest(okBody());
  assert.equal(v.ok, true);
  if (!v.ok) return;
  const { system, prompt } = buildNpcChatPrompt({ store, ctx: v.value, hour: 12 });
  assert.ok(system.includes("不得声称知道附近任何真实店铺"), "系统提示词必须包含反编造约束");
  assert.ok(system.includes("不得冒充"), "系统提示词必须包含身份约束");
  assert.ok(prompt.includes("香香饭铺"));
  assert.ok(prompt.includes("招牌鸡腿饭"));
  assert.ok(prompt.includes("隔壁快餐店"));
  assert.ok(prompt.includes("12 点"));
});

test("handler：店铺不存在 404", async () => {
  const handlers = createNpcChatHandlers(() => {
    throw new Error("不应调用模型");
  });
  const res = await handlers.POST(makeReq({ ...okBody(), storeId: randomUUID() }));
  assert.equal(res.status, 404);
});

test("handler：校验失败 400（非法身份 / 超长消息）", async () => {
  const store = createStore("处理器店");
  const handlers = createNpcChatHandlers(() => {
    throw new Error("不应调用模型");
  });
  const bad1 = await handlers.POST(makeReq({ ...okBody({ npc: { audience: "hacker" } }), storeId: store.id }));
  assert.equal(bad1.status, 400);
  const bad2 = await handlers.POST(
    makeReq({ ...okBody({ messages: [{ role: "user", content: "长".repeat(NPC_MAX_MESSAGE_LEN + 1) }] }), storeId: store.id }),
  );
  assert.equal(bad2.status, 400);
});

test("handler：模型异常返回稳定 500 错误", async () => {
  const store = createStore("模型失败店");
  const handlers = createNpcChatHandlers(() => {
    throw new Error("模型不可用");
  });
  const res = await handlers.POST(makeReq({ ...okBody(), storeId: store.id }));
  assert.equal(res.status, 500);
  const data = await res.json();
  assert.equal(data.ok, false);
  assert.equal(data.error, "路人暂时没听清，请重试");
});
