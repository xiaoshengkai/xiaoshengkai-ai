import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// ponytail: CONVERSATIONS_DIR 测试缝隙，隔离真实 data/conversations
process.env.CONVERSATIONS_DIR = mkdtempSync(path.join(tmpdir(), "conv-store-"));

const { writeConversation, renameConversation, readConversation } = await import(
  "../src/app/api/conversations/_lib/store"
);

test.after(() => {
  rmSync(process.env.CONVERSATIONS_DIR!, { recursive: true, force: true });
});

test('检查点不覆盖原历史，普通保存保留检查点；历史修改使检查点失效', async () => {
  const { saveConversationContext } = await import('../src/app/api/conversations/_lib/store');
  const { prefixHash } = await import('../src/lib/chat/context');
  const messages = [{ id: 'u', role: 'user', parts: [{ type: 'text', text: '原始事实' }] }];
  writeConversation('conv-context', '标题', messages);
  const context = { summary: '阶段摘要', through: 1, prefixHash: prefixHash(messages), createdAt: Date.now() };
  saveConversationContext('conv-context', context);
  writeConversation('conv-context', '标题', [...messages, { id: 'v', role: 'user' }]);
  assert.deepEqual(readConversation('conv-context')?.context, context);
  assert.equal(readConversation('conv-context')?.messages.length, 2);
  writeConversation('conv-context', '标题', [{ ...messages[0], parts: [{ type: 'text', text: '修改事实' }] }, { id: 'v', role: 'user' }]);
  assert.equal(readConversation('conv-context')?.context, undefined);
  assert.throws(() => saveConversationContext('conv-context', context), /变化/);
});

test('整理后旧客户端短快照不能覆盖完整历史；工具截断输入可以完整还原', async () => {
  const { saveConversationContext, restoreTrimmedOutputs, trimToolOutputs } = await import('../src/app/api/conversations/_lib/store');
  const { prefixHash } = await import('../src/lib/chat/context');
  const messages = [{ id: 'u', role: 'user', parts: [{ type: 'text', text: '原文' }] },
    { id: 'a', role: 'assistant', parts: [{ type: 'dynamic-tool', toolCallId: 'call-1', state: 'output-available',
      input: { details: '完整输入' }, output: { text: '长'.repeat(500) + '中间关键事实' } }] }];
  const record = writeConversation('conv-safe', '标题', messages);
  const trimmed = trimToolOutputs(record);
  assert.deepEqual(restoreTrimmedOutputs(trimmed.messages, record.messages), messages);
  saveConversationContext('conv-safe', { summary: '摘要', through: 1, prefixHash: prefixHash(messages.slice(0, 1)), createdAt: 1 });
  assert.throws(() => writeConversation('conv-safe', '标题', messages.slice(0, 1)), /历史已更新/);
  assert.equal(readConversation('conv-safe')?.messages.length, 2);
});

test("重命名后再次 save 不覆盖用户改的标题", () => {
  writeConversation("conv-t1", "首条消息自动标题", [{ role: "user" }]);

  const renamed = renameConversation("conv-t1", "我的重命名");
  assert.equal(renamed?.title, "我的重命名");

  writeConversation("conv-t1", "新的首条消息", [{ role: "user" }, { role: "assistant" }]);
  assert.equal(readConversation("conv-t1")?.title, "我的重命名");
});

test("重命名不存在的对话返回 null", () => {
  assert.equal(renameConversation("conv-nope", "x"), null);
});

test("mode 字段持久化，缺省默认 chat", () => {
  writeConversation("conv-m1", "标题", [{ role: "user" }], "deepseek", "plan");
  assert.equal(readConversation("conv-m1")?.mode, "plan");

  writeConversation("conv-m1", "标题2", [{ role: "user" }]);
  assert.equal(readConversation("conv-m1")?.mode, "plan");

  writeConversation("conv-m2", "标题", [{ role: "user" }]);
  assert.equal(readConversation("conv-m2")?.mode, "chat");
});

test("webSearch 字段持久化，缺省默认 false", () => {
  writeConversation("conv-w1", "标题", [{ role: "user" }], "deepseek", "build", true);
  assert.equal(readConversation("conv-w1")?.webSearch, true);

  writeConversation("conv-w1", "标题2", [{ role: "user" }]);
  assert.equal(readConversation("conv-w1")?.webSearch, true);

  writeConversation("conv-w2", "标题", [{ role: "user" }]);
  assert.equal(readConversation("conv-w2")?.webSearch, false);
});
