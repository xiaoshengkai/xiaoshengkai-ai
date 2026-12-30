import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchBalance } from '../llm/balance.js';

test('火山免费包耗尽不能判定付费图片模型不可用', async () => {
  process.env.VOLCENGINE_ACCESS_KEY = 'test';
  process.env.VOLCENGINE_SECRET_KEY = 'test';
  const original = global.fetch;
  global.fetch = async () => new Response(JSON.stringify({ Result: { AFPDaily: { Used: 10, Quota: 10 }, AFPMonthly: { Used: 100, Quota: 100 } } }));
  try {
    const result = await fetchBalance('volcengine');
    assert.equal(result.available, null);
    assert.match(result.note, /不代表/);
  } finally { global.fetch = original; }
});
