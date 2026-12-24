import { test } from "node:test";
import assert from "node:assert/strict";
import { toModelMessages } from "../src/app/api/chat/to-model-messages";

type AnyMsg = Parameters<typeof toModelMessages>[0];

test("旧轮次已批准但无结果的 exec 不再生成可执行审批响应", () => {
  const out = toModelMessages([
    { role: "assistant", parts: [
      { type: "step-start" },
      { type: "dynamic-tool", toolName: "writeFile", toolCallId: "written", state: "output-available", input: {}, output: "ok" },
      { type: "step-start" },
      { type: "dynamic-tool", toolName: "exec", toolCallId: "unknown", state: "approval-responded", input: {}, approval: { id: "old", approved: true } },
    ] },
    { role: "user", parts: [{ type: "text", text: "只换墙面风格" }] },
  ]);
  assert.equal(out.length, 4);
  assert.match(JSON.stringify(out[2]), /执行结果未知/);
  assert.doesNotMatch(JSON.stringify(out), /tool-approval-response/);
  assert.doesNotMatch(JSON.stringify(out), /"toolCallId":"unknown"/);
});

test("step-start 分隔完整工具往返，最终步骤仍可审批续跑", () => {
  const out = toModelMessages([{ role: "assistant", parts: [
    { type: "step-start" },
    { type: "tool-readFile", toolCallId: "read", state: "output-available", input: {}, output: "ok" },
    { type: "step-start" },
    { type: "tool-exec", toolCallId: "run", state: "approval-responded", input: {}, approval: { id: "now", approved: true } },
  ] }]);
  assert.deepEqual(out.map((m) => m.role), ["assistant", "tool", "assistant", "tool"]);
  assert.match(JSON.stringify(out[3]), /tool-approval-response/);
});

test("待审批历史明确说明未执行，不产生悬空工具调用", () => {
  const out = toModelMessages([{ role: "assistant", parts: [{
    type: "dynamic-tool", toolName: "writeFile", toolCallId: "pending", state: "approval-requested",
    approval: { id: "p" }, input: {},
  }] }]);
  assert.match(JSON.stringify(out), /尚未执行/);
  assert.doesNotMatch(JSON.stringify(out), /tool-call/);
});

test("审批响应保留调用、审批请求与用户决定，供 SDK 续执行或拒绝", () => {
  for (const approved of [true, false]) {
    const out = toModelMessages([{ role: "assistant", parts: [{
      type: "tool-exec", toolCallId: "call-1", state: "approval-responded",
      input: { command: "test" }, approval: { id: "approval-1", approved, reason: "用户决定" },
    }] }] as AnyMsg);
    assert.deepEqual(out, [
      { role: "assistant", content: [
        { type: "tool-call", toolCallId: "call-1", toolName: "exec", input: { command: "test" } },
        { type: "tool-approval-request", approvalId: "approval-1", toolCallId: "call-1" },
      ] },
      { role: "tool", content: [
        { type: "tool-approval-response", approvalId: "approval-1", approved, reason: "用户决定" },
      ] },
    ]);
  }
});

test("拒绝执行的历史仍保留明确的工具结果", () => {
  const out = toModelMessages([{ role: "assistant", parts: [{
    type: "tool-exec", toolCallId: "call-1", state: "output-denied", input: {},
  }] }] as AnyMsg);
  assert.equal(out.length, 2);
  assert.match(JSON.stringify(out[1]), /拒绝/);
});

test("assistant: 保留 reasoning + text + tool-call，并补 role:tool 结果", () => {
  const msgs = [
    { role: "user", parts: [{ type: "text", text: "q1" }] },
    {
      role: "assistant",
      parts: [
        { type: "step-start" },
        { type: "reasoning", text: "我在想…" },
        { type: "text", text: "答案" },
        { type: "dynamic-tool", toolCallId: "c1", toolName: "yapiApi", state: "output-available", input: { url: "x" }, output: { ok: true } },
      ],
    },
  ];
  const out = toModelMessages(msgs as AnyMsg);
  assert.equal(out.length, 3); // user, assistant, tool
  const assistant = out[1] as { content: { type: string; toolCallId?: string }[] };
  assert.deepEqual(assistant.content.map((p) => p.type), ["reasoning", "text", "tool-call"]);
  assert.equal(assistant.content[2].toolCallId, "c1");
  const tool = out[2] as { role: string; content: { type: string; output: unknown }[] };
  assert.equal(tool.role, "tool");
  assert.equal(tool.content[0].type, "tool-result");
  assert.deepEqual(tool.content[0].output, { type: "json", value: { ok: true } });
});

test("未完成 tool 态跳过（不留悬空 tool-call）", () => {
  const out = toModelMessages([
    { role: "assistant", parts: [
      { type: "text", text: "x" },
      { type: "dynamic-tool", toolCallId: "c1", toolName: "t", state: "input-streaming", input: {} },
    ] },
  ] as AnyMsg);
  assert.equal(out.length, 1);
  assert.deepEqual((out[0] as { content: { type: string }[] }).content.map((p) => p.type), ["text"]);
});

test("output-error → error-text 结果", () => {
  const out = toModelMessages([
    { role: "assistant", parts: [
      { type: "dynamic-tool", toolCallId: "c1", toolName: "t", state: "output-error", input: {}, errorText: "boom" },
    ] },
  ] as AnyMsg);
  const tool = out[1] as { content: { output: { type: string; value: string } }[] };
  assert.equal(tool.content[0].output.type, "error-text");
  assert.equal(tool.content[0].output.value, "boom");
});

test("tool-${name} 静态 part：工具名从 type 派生，input 兜底 rawInput", () => {
  const out = toModelMessages([
    { role: "assistant", parts: [
      { type: "text", text: "x" },
      { type: "tool-exec", toolCallId: "c1", state: "output-error", rawInput: { command: "cp x y" }, errorText: "boom" },
    ] },
  ] as AnyMsg);
  const assistant = out[0] as { content: { type: string; toolName?: string; input?: unknown }[] };
  const toolCall = assistant.content.find((p) => p.type === "tool-call")!;
  assert.equal(toolCall.toolName, "exec");
  assert.deepEqual(toolCall.input, { command: "cp x y" });
  const tool = out[1] as { content: { output: { type: string; value: string } }[] };
  assert.equal(tool.content[0].output.type, "error-text");
  assert.equal(tool.content[0].output.value, "boom");
});

test("不截断：大 output 完整保留", () => {
  const big = "x".repeat(50000);
  const out = toModelMessages([
    { role: "assistant", parts: [
      { type: "dynamic-tool", toolCallId: "c1", toolName: "t", state: "output-available", input: {}, output: big },
    ] },
  ] as AnyMsg);
  const tool = out[1] as { content: { output: { value: string } }[] };
  assert.equal(tool.content[0].output.value.length, 50000);
});

test("user: text + file 保留", () => {
  const out = toModelMessages([
    { role: "user", parts: [
      { type: "text", text: "hi" },
      { type: "file", mediaType: "image/png", data: "AAA" },
    ] },
  ] as AnyMsg);
  assert.deepEqual((out[0] as { content: { type: string }[] }).content.map((p) => p.type), ["text", "file"]);
});
