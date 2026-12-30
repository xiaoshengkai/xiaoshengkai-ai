import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchBalance } from '../llm/balance.js';

test('火山按付费可用余额判断状态，不查询免费包', async () => {
  process.env.VOLCENGINE_ACCESS_KEY = 'test';
  process.env.VOLCENGINE_SECRET_KEY = 'test';
  const original = global.fetch;
  let balance = '12.50';
  global.fetch = async url => {
    assert.match(url, /billing\.volcengineapi\.com.*QueryBalanceAcct/);
    return new Response(JSON.stringify({ Result: { AvailableBalance: balance } }));
  };
  try {
    const result = await fetchBalance('volcengine');
    assert.equal(result.available, true);
    assert.match(result.balanceText, /12.50/);
    balance = '0';
    assert.equal((await fetchBalance('volcengine')).available, false);
    balance = '';
    assert.equal((await fetchBalance('volcengine')).available, null);
  } finally { global.fetch = original; }
});
