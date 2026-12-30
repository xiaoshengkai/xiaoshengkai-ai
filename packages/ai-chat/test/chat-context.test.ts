import test from 'node:test';
import assert from 'node:assert/strict';
import { buildContext, contextWindow, estimateTokens, historyText, prefixHash, searchHistory, type HistoryMessage } from '../src/lib/chat/context';
import { validateHistory } from '../src/lib/chat/validate-history';

const message = (id: string, text: string, role = 'user'): HistoryMessage => ({ id, role, parts: [{ type: 'text', text }] });

test('实际型号窗口：已核实型号与显式覆盖，未知型号保守处理', () => {
  assert.equal(contextWindow('deepseek-v4-pro'), 1_000_000);
  assert.equal(contextWindow('MiniMax-M4'), 1_000_000);
  assert.equal(contextWindow('unknown'), 32_768);
  assert.equal(contextWindow('MiniMax-M4', { 'MiniMax-M4': 128_000 }), 128_000);
});

test('摘要输入包含所有文本、工具输入输出、附件引用，排除 reasoning', () => {
  const text = historyText([{ id: 'a', role: 'assistant', parts: [
    { type: 'text', text: '早期决定' }, { type: 'text', text: '后续修正' },
    { type: 'reasoning', text: 'PRIVATE-REASONING' },
    { type: 'dynamic-tool', toolName: 'generateImage', state: 'output-available', input: { width: 2500 }, output: { url: '/downloads/a.png' } },
    { type: 'file', mediaType: 'image/png', url: '/uploads/ref.png' },
  ] }]);
  for (const fact of ['早期决定', '后续修正', '2500', '/downloads/a.png', '/uploads/ref.png']) assert.ok(text.includes(fact));
  assert.ok(!text.includes('PRIVATE-REASONING'));
});

test('未达阈值不调用摘要；失效检查点不能隐藏已编辑原文', async () => {
  const messages = [message('a', '已编辑历史'), message('b', '继续')];
  const context = { summary: '旧摘要', through: 1, prefixHash: 'stale', createdAt: 0 };
  const result = await buildContext({ messages, context, window: 32_768, fixedTokens: 100,
    summarize: async () => { throw new Error('不应调用'); } });
  assert.deepEqual(result.messages, messages);
  assert.equal(result.context, undefined);
});

test('分块完整覆盖大输入，保留最近原文，检查点可复用且二次更新保留前摘要', async () => {
  const messages = [message('a', '开头事实-' + '中'.repeat(40_000) + '-末尾事实'), message('b', '结果', 'assistant'), message('c', '最新问题')];
  const inputs: string[] = [];
  const summarize = async (text: string) => { inputs.push(text); return { text: '## 目标\n- 早期事实及文件\n## 决策与事实\n- 继续\n## 下一步\n- 验证', inputTokens: 100, outputTokens: 20 }; };
  const result = await buildContext({ messages, window: 32_768, fixedTokens: 100, summarize });
  assert.ok(inputs.length > 1);
  assert.ok(inputs.some(x => x.includes('开头事实')));
  assert.ok(inputs.some(x => x.includes('末尾事实')));
  assert.equal(result.messages.at(-1)?.id, 'c');
  assert.equal(result.context?.prefixHash, prefixHash(messages.slice(0, result.context!.through)));
  const reused = await buildContext({ messages, context: result.context, window: 32_768, fixedTokens: 100,
    summarize: async () => { throw new Error('不能重复整理'); } });
  assert.equal(reused.changed, false);
  const updated = await buildContext({ messages: [...messages, message('d', '新问题')], context: result.context,
    window: 32_768, fixedTokens: 100, force: true, summarize });
  assert.ok(updated.context!.summary.includes('早期事实'));
  assert.equal(messages[0].parts[0].text?.length, 40010);
});

test('空白/不完整摘要与过大末轮均拒绝切换，不修改原文', async () => {
  const messages = [message('a', '中'.repeat(40_000)), message('b', '最新')];
  await assert.rejects(buildContext({ messages, window: 32_768, fixedTokens: 100,
    summarize: async () => ({ text: '最后一条回复', inputTokens: 1, outputTokens: 1 }) }), /摘要/);
  await assert.rejects(buildContext({ messages: [message('a', '中'.repeat(40_000))], window: 32_768, fixedTokens: 100,
    summarize: async () => { throw new Error('不应调用'); } }), /最近一轮/);
  assert.equal(messages.length, 2);
});

test('历史查回返回带索引的命中片段，长记录中间信息能查询，返回量有界', () => {
  const messages = [message('a', '前'.repeat(5000) + '旺拾聚 门头2500×650' + '后'.repeat(5000)), message('b', '其他')];
  const found = searchHistory(messages, { query: '旺拾聚', limit: 3 });
  assert.equal(found[0].index, 0);
  assert.ok(found[0].text.includes('门头2500×650'));
  assert.ok(found[0].text.length < 4000);
  assert.equal(searchHistory(messages, { start: 1, limit: 1 })[0].id, 'b');
  assert.ok(estimateTokens('中文') >= 2);
});

test('API 拒绝重复ID、非法parts与越界会话ID', () => {
  assert.equal(validateHistory([message('a', '内容')], 'conv-abc'), null);
  assert.match(validateHistory([message('a', '内容'), message('a', '重复')])!, /重复/);
  assert.match(validateHistory([message('a', '内容')], '../escape')!, /ID/);
  assert.match(validateHistory([{ id: 'a', role: 'user', parts: [null] }])!, /片段/);
});

test('分块中途失败不返回部分检查点；二次整理输入包含前次摘要', async () => {
  const messages = [message('a', '中'.repeat(40_000)), message('b', '最近')];
  let calls = 0;
  await assert.rejects(buildContext({ messages, window: 32_768, fixedTokens: 100,
    summarize: async () => { if (++calls === 2) throw new Error('模拟服务商失败');
      return { text: '## 目标\n- 初始\n## 决策与事实\n- 早期主题\n## 下一步\n- 继续', inputTokens: 2, outputTokens: 2 }; } }), /模拟服务商失败/);
  assert.ok(calls > 1);
  const context = { summary: '旧主题：店铺选址与菜单', through: 1, prefixHash: prefixHash(messages.slice(0, 1)), createdAt: 1 };
  let input = '';
  await buildContext({ messages: [...messages, message('c', '下一轮')], context, window: 32_768, fixedTokens: 100, force: true,
    summarize: async text => { input += text; return { text: '## 目标\n- 店铺\n## 决策与事实\n- 菜单\n## 下一步\n- 验证', inputTokens: 2, outputTokens: 2 }; } });
  assert.ok(input.includes('旧主题：店铺选址与菜单'));
});
