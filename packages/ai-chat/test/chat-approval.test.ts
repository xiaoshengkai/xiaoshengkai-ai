import test from "node:test";
import assert from "node:assert/strict";
import { pendingApprovalCount } from "../src/lib/chat-approval";
import type { UIMessage } from "ai";

test("静态和动态审批均计数，已响应和旧轮次不计入", () => {
  const message: UIMessage = { id: "a", role: "assistant", parts: [
    { type: "tool-writeFile", toolCallId: "1", state: "approval-requested", input: {}, approval: { id: "a1" } },
    { type: "dynamic-tool", toolName: "exec", toolCallId: "2", state: "approval-requested", input: {}, approval: { id: "a2" } },
    { type: "tool-writeFile", toolCallId: "3", state: "approval-responded", input: {}, approval: { id: "a3", approved: false } },
  ] };
  assert.equal(pendingApprovalCount([message]), 2);
  assert.equal(pendingApprovalCount([message, { id: "u", role: "user", parts: [] }]), 0);
});
