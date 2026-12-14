import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCapacityAdvice } from '../merchant-takeout/lib/capacity-advice';
import { adoptCapacityShares } from '../merchant-takeout/lib/market-capacity';
import { createEmptyStore } from '../merchant-takeout/lib/defaults';
import { forecastEvidenceKey } from '../merchant-takeout/lib/forecast-utils';
import { requestCapacityAdvice } from '../merchant-takeout/lib/capacity-advice';

const output = { orders: { low: 300, base: 600, high: 900 }, basis: ['相近竞店月售作为校准'], limitations: ['人口规模使用假设'], missing: ['平台曝光数据'], competitorCalibrated: true };
test('空正文/截断最多补一次，正常正文校验失败或鉴权错误不重试', async () => {
  let calls = 0;
  const result = await requestCapacityAdvice(async budget => {
    calls++;
    assert.ok(budget >= 8000);
    return { text: calls === 1 ? '' : JSON.stringify(output), finishReason: calls === 1 ? 'length' : 'stop', usage: { outputTokens: 8000, reasoningTokens: 8000 } };
  }, 30000);
  assert.equal(calls, 2);
  assert.equal(result.shares.base, .02);
  calls = 0;
  await assert.rejects(requestCapacityAdvice(async () => { calls++; return { text: '', finishReason: 'length' }; }, 30000), /完整/);
  assert.equal(calls, 2);
  calls = 0;
  await assert.rejects(requestCapacityAdvice(async () => { calls++; throw new Error('HTTP 401'); }, 30000), /401/);
  assert.equal(calls, 1);
  calls = 0;
  await assert.rejects(requestCapacityAdvice(async () => { calls++; return { text: JSON.stringify({ ...output, orders: { low: 600, base: 300, high: 900 } }), finishReason: 'stop' }; }, 30000));
  assert.equal(calls, 1);
});
test('成熟期月单除以同一份区域需求，产能仅提示不暗中修改', () => {
  const advice = parseCapacityAdvice(JSON.stringify(output), 30000, 500);
  assert.deepEqual(advice.shares, { low: .01, base: .02, high: .03 });
  assert.equal(advice.orders.base, 600);
  assert.equal(advice.overCapacity, true);
  assert.equal(advice.competitorCalibrated, true);
});
test('拒绝空输出、零容量、逆序、负数和超过100%的份额，不填默认值', () => {
  assert.throws(() => parseCapacityAdvice('', 30000));
  assert.throws(() => parseCapacityAdvice(JSON.stringify(output), 0));
  assert.throws(() => parseCapacityAdvice(JSON.stringify(output), 500));
  assert.throws(() => parseCapacityAdvice(JSON.stringify({ ...output, orders: { low: 700, base: 600, high: 900 } }), 30000));
  assert.throws(() => parseCapacityAdvice(JSON.stringify({ ...output, orders: { low: -1, base: 600, high: 900 } }), 30000));
  assert.throws(() => parseCapacityAdvice(JSON.stringify({ ...output, basis: [] }), 30000));
});

test('采用仅填份额并撤确认，保留销量；手工编辑或资料变化拒绝旧建议', () => {
  const store = createEmptyStore('采用份额');
  store.profile.marketCapacity = { mode: 'capacity', shareLow: 0, shareBase: 0, shareHigh: 0, confirmed: true, reviewedKey: 'old' };
  const key = forecastEvidenceKey(store);
  const shares = { low: .01, base: .02, high: .03 };
  const result = adoptCapacityShares(store, key, shares);
  assert.equal(result.profile.marketCapacity?.shareBase, .02);
  assert.equal(result.profile.marketCapacity?.confirmed, false);
  assert.equal(result.profile.marketCapacity?.reviewedKey, undefined);
  assert.equal(result.sales, store.sales);
  assert.equal(result.annualForecast, store.annualForecast);
  const edited = { ...store, profile: { ...store.profile, marketCapacity: { ...store.profile.marketCapacity!, shareBase: .015 } } };
  assert.equal(adoptCapacityShares(edited, key, shares), edited);
  const changed = { ...store, profile: { ...store.profile, category: '炸鸡' } };
  assert.equal(adoptCapacityShares(changed, key, shares), changed);
});
