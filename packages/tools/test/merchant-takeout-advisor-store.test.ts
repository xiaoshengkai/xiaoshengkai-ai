import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// 隔离真实对话数据（先设 env 再动态 import，与 store 测试同套路）
process.env.MERCHANT_TAKEOUT_ADVISOR_DIR = mkdtempSync(path.join(tmpdir(), "merchant-takeout-advisor-"));

const { readAdvisor, appendAdvisorExchange, deleteAdvisor } = await import(
  "../merchant-takeout/lib/advisor-store"
);

test.after(() => {
  rmSync(process.env.MERCHANT_TAKEOUT_ADVISOR_DIR!, { recursive: true, force: true });
});

const STORE_ID = "11111111-1111-1111-1111-111111111111";

test("readAdvisor：不存在返回 null；非法 id 返回 null（路径穿越防线）", () => {
  assert.equal(readAdvisor(STORE_ID), null);
  assert.equal(readAdvisor("not-a-uuid"), null);
  assert.equal(readAdvisor("../../../etc/passwd"), null);
});

test("appendAdvisorExchange：用户+助手一轮写入并往返一致", () => {
  const conv = appendAdvisorExchange(STORE_ID, { user: "我的定价合理吗？", assistant: "先看单笔贡献利润…" });
  assert.equal(conv.storeId, STORE_ID);
  assert.equal(conv.messages.length, 2);
  assert.equal(conv.messages[0].role, "user");
  assert.equal(conv.messages[0].content, "我的定价合理吗？");
  assert.equal(conv.messages[1].role, "assistant");
  assert.ok(conv.messages[0].id && conv.messages[1].id, "消息应有 id");

  const read = readAdvisor(STORE_ID)!;
  assert.deepEqual(read.messages.map((m) => m.role), ["user", "assistant"]);
  assert.equal(read.createdAt, conv.createdAt);
  assert.ok(read.updatedAt >= read.createdAt);
});

test("appendAdvisorExchange：仅助手消息（首次体检）也合法", () => {
  const conv = appendAdvisorExchange(STORE_ID, { assistant: "当前最优先的 3 件事…" });
  assert.equal(conv.messages.length, 3);
  assert.equal(conv.messages[2].role, "assistant");
});

test("appendAdvisorExchange：非法 id 抛错；超 100 条截断最旧", () => {
  assert.throws(() => appendAdvisorExchange("not-a-uuid", { assistant: "x" }), /非法/);

  // 补到 103 条（原 3 + 50 轮）→ 只保留最近 100，裁掉最早 3 条
  for (let i = 0; i < 50; i++) {
    appendAdvisorExchange(STORE_ID, { user: `问${i}`, assistant: `答${i}` });
  }
  const conv = readAdvisor(STORE_ID)!;
  assert.equal(conv.messages.length, 100, "应截断到 100 条");
  assert.equal(conv.messages[0].content, "问0", "最早的体检消息被裁掉");
});

test("deleteAdvisor：删除后 read 返回 null；重复删除返回 false", () => {
  assert.equal(readAdvisor(STORE_ID) !== null, true);
  assert.equal(deleteAdvisor(STORE_ID), true);
  assert.equal(readAdvisor(STORE_ID), null);
  assert.equal(deleteAdvisor(STORE_ID), false);
  assert.equal(deleteAdvisor("not-a-uuid"), false);
});

test("readAdvisor 拒绝坏磁盘记录", () => {
  writeFileSync(
    path.join(process.env.MERCHANT_TAKEOUT_ADVISOR_DIR!, `${STORE_ID}.json`),
    JSON.stringify({ storeId: STORE_ID, messages: [], createdAt: 1, updatedAt: 1, extra: true }),
  );
  assert.throws(() => readAdvisor(STORE_ID));
});
