import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyStore } from '../merchant-takeout/lib/defaults';
import { marketCapacity, forecastBlockers, capacityReviewKey } from '../merchant-takeout/lib/market-capacity';
import { buildAnnualMonths } from '../merchant-takeout/lib/annual-forecast';
import { predictAnnualForecast, applyAnnualForecast } from '../merchant-takeout/lib/annual-forecast';
import { merchantStoreV5Schema } from '../merchant-takeout/lib/schema';
import { forecastEvidenceKey, isForecastStale } from '../merchant-takeout/lib/forecast-utils';
import type { MerchantStore } from '../merchant-takeout/lib/types';
import { capacityFlow } from '../merchant-takeout/lib/demand-flow';
import { calculateSimulation, buildPhases } from '../merchant-takeout/lib/calculate';
import { calculateProfitDistribution } from '../merchant-takeout/lib/profit-distribution';
import { simpleProduct } from './fixtures';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NextRequest } from 'next/server';
import { compactForecast } from '../merchant-takeout/lib/forecast-snapshot';
import { computeConfidence } from '../merchant-takeout/lib/predict-sales';

test('主三档只改变份额，人口压力测试单列；假设人口不评高可信', () => {
  const s = fixture();
  s.deliveryDemand!.subjects[0].scale = { mode: 'default', value: null, unit: 'people', sizeClass: null, basis: 'default' };
  const market = marketCapacity(s);
  assert.equal(market.conservative, market.total * .01);
  assert.equal(market.optimistic, market.total * .03);
  assert.ok(market.stressLow < market.conservative);
  assert.ok(market.stressHigh > market.optimistic);
  assert.equal(computeConfidence(s, true).confidence, 'low');
});

test('紧凑快照去除路线重复，往返保留月度分配', async () => {
  const s = fixture();
  const draft = await predictAnnualForecast(s, { openMonth: s.profile.openMonth, audience: s.profile.audience, businessHours: s.profile.businessHours });
  const compact = compactForecast(draft);
  assert.ok(JSON.stringify(compact).length < JSON.stringify(draft).length);
  assert.ok(compact.demandSnapshot);
  assert.ok(compact.months.every(m => !m.demandFlow));
  const applied = applyAnnualForecast(s, compact);
  assert.deepEqual(capacityFlow(applied, 3, 1).audience, capacityFlow(s, 3).audience);
  assert.equal(capacityFlow(applied, 3, 1).allocations[0].distanceKm, capacityFlow(s, 3).allocations[0].distanceKm);
});

test('容量采用接口接受自动占比与快照，拒绝改写快照', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'capacity-flow-'));
  process.env.MERCHANT_TAKEOUT_DIR = dir;
  try {
    const { writeStore, readStore } = await import('../merchant-takeout/lib/store');
    const { createSalesPredictionHandlers } = await import('../merchant-takeout/server/sales-prediction');
    const s = merchantStoreV5Schema.parse(fixture());
    s.profile.audience.confirmed = false;
    s.profile.marketCapacity!.reviewedKey = capacityReviewKey(s);
    const saved = writeStore(s);
    const draft = await predictAnnualForecast(saved, { openMonth: s.profile.openMonth, audience: capacityFlow(s).audience, businessHours: s.profile.businessHours });
    const handlers = createSalesPredictionHandlers(() => { throw new Error('不调用模型'); });
    const send = (forecast: typeof draft) => handlers.POST(new NextRequest('http://localhost/api/tools/merchant-takeout/sales-prediction', { method: 'POST', body: JSON.stringify({ storeId: s.id, forecast, apply: true }) }));
    const bad = structuredClone(draft);
    bad.months[0].demandFlow!.allocations[0].destination.name = '改写';
    assert.equal((await send(bad)).status, 400);
    const response = await send(draft);
    assert.equal(response.status, 200, JSON.stringify(await response.json()));
    assert.deepEqual(readStore(s.id)!.annualForecast!.demandSnapshot, compactForecast(draft).demandSnapshot);
  } finally {
    delete process.env.MERCHANT_TAKEOUT_DIR;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('容量快照贯穿经营成本与利润，主体和地址变化不漂移历史配送距离', async () => {
  const s = fixture();
  s.products = [simpleProduct(s, 'p', '套餐', 20, 5, 0, 0, 0)];
  s.baskets = [{ id: 'b', name: '套餐', items: [{ productId: 'p', quantity: 1 }], orderShare: 100 }];
  s.platformRules.deliveryPricing = { mode: 'distance', baseDistanceKm: 2.5, baseFee: 3, tiers: [{ fromKm: 2.5, toKm: null, stepKm: .5, feePerStep: 1 }], maxDistanceKm: 10, roundMode: 'ceil' };
  const adopted = applyAnnualForecast(s, await predictAnnualForecast(s, { openMonth: s.profile.openMonth, audience: s.profile.audience, businessHours: s.profile.businessHours }));
  assert.doesNotThrow(() => merchantStoreV5Schema.parse(adopted));
  const costs = calculateSimulation(adopted, buildPhases(adopted));
  const profit = calculateProfitDistribution(adopted);
  assert.ok(profit);
  adopted.deliveryDemand!.destinations[0].enabled = false;
  adopted.locations[0].lng = 121;
  assert.deepEqual(calculateSimulation(adopted, buildPhases(adopted)), costs);
  assert.deepEqual(calculateProfitDistribution(adopted), profit);
});

test('统一分配采用真实与默认规模、过滤禁用校门及范围外主体', () => {
  const s = fixture();
  const d = s.deliveryDemand!;
  d.destinations[0] = { ...d.destinations[0], routeStatus: 'ready', routeDistanceKm: 1, routeDurationMin: 5, routeFetchedAt: 1, routePath: [{ lng: 120, lat: 30 }, { lng: 120.01, lat: 30 }], routeDistanceSource: 'riding', routeErrorKind: null, routeError: null };
  const gate = { ...d.destinations[0], id: 'gate', name: '测试大学南山校区南门', enabled: false, routeDistanceKm: 4 };
  d.destinations.push(gate);
  d.subjects[0].destinationIds.push('gate');
  assert.equal(marketCapacity(s).rows[0].distance, 1);
  assert.equal(capacityFlow(s).allocations[0].destination.id, 'd');
  d.destinations[0].kind = 'residents';
  d.subjects[0].kind = 'residents';
  d.subjects[0].scale.unit = 'households';
  d.subjects[0].destinationIds = ['d'];
  d.destinations = [d.destinations[0], { ...structuredClone(d.destinations[0]), id: 'unknown' }];
  d.subjects.push({ ...structuredClone(d.subjects[0]), id: 'unknown', destinationIds: ['unknown'], representativeDestinationId: 'unknown', scale: { mode: 'default', value: null, sizeClass: null, unit: 'households', basis: 'default' } });
  const flow = capacityFlow(s);
  assert.ok(Math.abs(flow.allocations[0].totalOrderShare / flow.allocations[1].totalOrderShare - 20) < 1e-9);
  assert.equal(flow.audience.residents, 100);
  assert.ok(Math.abs(flow.allocations.reduce((n, a) => n + a.totalOrderShare, 0) - 1) < 1e-9);
  d.destinations[1].routeDistanceKm = 4;
  assert.equal(capacityFlow(s).allocations.length, 1, '半径外主体不分配订单');
  const before = capacityFlow(s);
  d.subjects.reverse();
  assert.deepEqual(capacityFlow(s), before);
});

test('营业天数影响需求，新预测快照不随主体变更漂移', async () => {
  const s = fixture();
  const config = { openMonth: s.profile.openMonth, audience: s.profile.audience, businessHours: s.profile.businessHours };
  const before = buildAnnualMonths(s, config);
  s.profile.forecastAssumptions = { captureLow: .3, captureBase: .5, captureHigh: .8, promotionBudget: 0, incrementalCostLow: null, incrementalCostBase: null, incrementalCostHigh: null, dailyCapacity: null, operatingDays: 15 };
  const after = buildAnnualMonths(s, config);
  assert.equal(after[0].baseline, Math.round(marketCapacity(s, 3).baseline * .45 * .5));
  assert.ok(after[0].baseline < before[0].baseline);
  const adopted = applyAnnualForecast(s, await predictAnnualForecast(s, config));
  const frozen = capacityFlow(adopted, 3, 1);
  adopted.deliveryDemand!.destinations[0].enabled = false;
  assert.deepEqual(capacityFlow(adopted, 3, 1), frozen);
  assert.equal(capacityFlow(adopted).allocations.length, 0);
});

function fixture(): MerchantStore {
  const s = createEmptyStore('容量店');
  s.profile.openMonth = '2027-03';
  s.profile.audience = { students: 100, residents: 0, workers: 0, shoppers: 0, other: 0, confirmed: true };
  s.profile.businessHours = ['lunch', 'dinner', 'lateNight'];
  s.profile.marketCapacity = { mode: 'capacity', shareLow: .01, shareBase: .02, shareHigh: .03, confirmed: true };
  s.locations = [{ id: 'loc', name: '店址', address: '', lng: 120, lat: 30, deliveryRadius: 3, poi: [], poiStats: null, competitors: '', competitorList: [], selected: true, costs: { annualRent: 0, rentPaymentMonths: 12, deposit: 0, depositRefundable: true, transferFee: 0, propertyFee: 0, agencyFee: 0, renovation: 0, waterPrice: 0, waterUsage: 0, electricityPrice: 0, electricityUsage: 0, gasPrice: 0, gasUsage: 0, area: 0, floor: '', pickupConvenience: '', conditions: '' } }];
  s.deliveryDemand = { modelVersion: 2, locationId: 'loc', radiusKm: 3, subjects: [{ id: 'campus', name: '测试大学南山校区', kind: 'students', destinationIds: ['d'], representativeDestinationId: 'd', scale: { mode: 'exact', value: 10000, unit: 'people', sizeClass: null, basis: 'verified' } }], destinations: [{ id: 'd', amapId: null, name: '测试大学南山校区', kind: 'students', address: '', lng: 120, lat: 30, enabled: true, sizeMode: 'default', exactSize: null, sizeClass: null, childPois: null, routeStatus: null, routeDistanceKm: null, routeDurationMin: null, routeFetchedAt: null, routeErrorKind: null, routeError: null, routePath: null, routeDistanceSource: null }], basketPreferences: null, preferencesConfirmed: false, analyzedAt: null, distanceMix: { within1Km: 100, within2Km: 0, within2_5Km: 0, from2_5To4Km: 0, beyond4Km: 0, confirmed: false } };
  s.profile.marketCapacity!.reviewedKey = capacityReviewKey(s);
  return s;
}

test('容量按人数线性增长，份额0为0，无份额或未确认拒绝预测', () => {
  const s = fixture();
  const initial = marketCapacity(s);
  assert.ok(initial.baseline > 0);
  s.deliveryDemand!.subjects[0].scale.value = 20000;
  assert.equal(marketCapacity(s).baseline, initial.baseline * 2);
  s.profile.marketCapacity!.shareBase = 0;
  s.profile.marketCapacity!.shareLow = 0;
  assert.equal(marketCapacity(s).baseline, 0);
  s.profile.marketCapacity!.shareBase = null;
  assert.ok(forecastBlockers(s).some(x => x.includes('份额')));
  s.profile.marketCapacity!.confirmed = false;
  assert.ok(forecastBlockers(s).some(x => x.includes('确认')));
});

test('容量模式不乘竞店capture、不叠加时段1.1、不重复扣学生季节', () => {
  const s = fixture();
  const capacity = marketCapacity(s);
  const months = buildAnnualMonths(s, { openMonth: s.profile.openMonth, audience: s.profile.audience, businessHours: s.profile.businessHours });
  assert.equal(months[0].baseline, Math.round(capacity.baseline * 1.1 * .45));
  assert.equal(months[4].baseline, Math.round(capacity.baseline * .5));
  assert.equal(months[0].promotionOrders, 0);
  assert.ok(!forecastBlockers(s).length);
});

test('同校区附属主体不复制人数，未知规模明确标记，算法指纹升级', () => {
  const s = fixture();
  const before = marketCapacity(s).baseline;
  s.deliveryDemand!.subjects.push({ ...structuredClone(s.deliveryDemand!.subjects[0]), id: 'building', name: '测试大学南山校区教学楼' });
  assert.equal(marketCapacity(s).baseline, before);
  s.deliveryDemand!.subjects.forEach(x => { x.scale.mode = 'default'; x.scale.value = null; });
  assert.ok(marketCapacity(s).unknown > 0);
  assert.match(forecastEvidenceKey(s), /^evidence-v7:/);
});

test('容量产能封顶、参数变化重新确认，v5保存兼容且旧算法预测失效', async () => {
  const s = fixture();
  assert.doesNotThrow(() => merchantStoreV5Schema.parse(s));
  const draft = await predictAnnualForecast(s, { openMonth: s.profile.openMonth, audience: s.profile.audience, businessHours: s.profile.businessHours });
  const adopted = applyAnnualForecast(s, draft);
  assert.equal(isForecastStale(adopted), false);
  adopted.annualForecast!.evidenceKey = 'evidence-v2:old';
  const sales = structuredClone(adopted.sales);
  assert.equal(isForecastStale(adopted), true);
  assert.deepEqual(adopted.sales, sales);
  s.deliveryDemand!.subjects[0].scale.value = 11000;
  assert.ok(forecastBlockers(s).some(x => x.includes('重新确认')));
  s.profile.marketCapacity!.reviewedKey = capacityReviewKey(s);
  s.profile.forecastAssumptions = { captureLow: .3, captureBase: .5, captureHigh: .8, promotionBudget: 9999, incrementalCostLow: 1, incrementalCostBase: 1, incrementalCostHigh: 1, dailyCapacity: 1, operatingDays: 30 };
  const months = buildAnnualMonths(s, draft.config);
  assert.ok(months.every(m => m.baseline <= 30 && m.optimistic <= 30 && m.promotionOrders === 0));
});
