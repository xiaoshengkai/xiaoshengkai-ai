/** API 边界校验：摘要/聊天/保存共用，避免无效 ID、重复消息和 malformed parts 写入历史。 */
export function validateHistory(messages: unknown, conversationId?: unknown): string | null {
  if (conversationId !== undefined && (typeof conversationId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(conversationId))) return '无效的对话 ID';
  if (!Array.isArray(messages) || !messages.length) return 'messages 必须是非空消息数组';
  const ids = new Set<string>();
  for (const message of messages) {
    if (!message || !['user', 'assistant', 'system'].includes(message.role) || !Array.isArray(message.parts)) return '无效的消息结构';
    if (typeof message.id !== 'string' || !message.id || ids.has(message.id)) return '消息 ID 缺失或重复';
    ids.add(message.id);
    for (const part of message.parts) {
      if (!part || typeof part.type !== 'string' || (part.type === 'text' && typeof part.text !== 'string')) return '无效的消息片段';
    }
  }
  return null;
}
