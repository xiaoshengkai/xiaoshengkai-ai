import { isToolUIPart, type UIMessage } from "ai";

export function pendingApprovalCount(messages: UIMessage[]): number {
  const last = messages.at(-1);
  if (last?.role !== "assistant") return 0;
  return last.parts.filter((part) => isToolUIPart(part) && part.state === "approval-requested").length;
}
