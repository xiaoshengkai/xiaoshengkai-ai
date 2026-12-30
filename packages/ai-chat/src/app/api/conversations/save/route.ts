import { writeConversation } from "../_lib/store";

export async function POST(req: Request) {
  try {
  const { id, title, messages, model, mode, webSearch } = await req.json();
  if (!id || !messages) {
    return Response.json({ error: "id 和 messages 必填" }, { status: 400 });
  }

  console.log(`[conv:save] id=${id} title="${title || ""}" messages=${messages.length} model=${model || "deepseek"} mode=${mode || "chat"} webSearch=${webSearch ?? false}`);
  writeConversation(id, title, messages, model, mode, webSearch);
  return Response.json({ ok: true, id });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : '保存失败' }, { status: 409 });
  }
}
