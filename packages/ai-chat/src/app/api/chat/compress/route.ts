import { getChatStrategy } from '@/lib/strategies/chat-strategy';
import { getProviderConfig } from '@/lib/settings/dispatcher';
import { prepareChatContext } from '../context-manager';
import { validateHistory } from '@/lib/chat/validate-history';

export async function POST(req: Request) {
  try {
    const { messages, conversationId, mode = 'chat', webSearch = false } = await req.json();
    const error = validateHistory(messages, conversationId);
    if (error) return Response.json({ error }, { status: 400 });
    if (!conversationId) return Response.json({ error: '请先保存对话后再整理' }, { status: 400 });
    const config = getProviderConfig('chat');
    const strategy = getChatStrategy();
    const result = await prepareChatContext({ id: conversationId, incoming: messages,
      mode: ['chat', 'plan', 'build'].includes(mode) ? mode : 'chat', webSearch: webSearch === true,
      actualModel: config.model, config, model: strategy.createModel(config.model, config),
      fixedTokens: 4096, force: true, signal: req.signal });
    return Response.json({ changed: result.changed, through: result.context?.through ?? 0, usage: result.usage, model: config.model });
  } catch (error) {
    console.error('POST /api/chat/compress error:', error);
    return Response.json({ error: error instanceof Error ? error.message : '整理失败，原历史已保留' }, { status: 500 });
  }
}
