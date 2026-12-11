import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyStore } from '../merchant-takeout/lib/defaults';
import { marketCapacity, forecastBlockers, capacityReviewKey } from '../merchant-takeout/lib/market-capacity';
import { buildAnnualMonths } from '../merchant-takeout/lib/annual-forecast';
import { predictAnnualForecast, applyAnnualForecast } from '../merchant-takeout/lib/annual-forecast';
import { merchantStoreV5Schema } from '../merchant-takeout/lib/schema';
import { forecastEvidenceKey, isForecastStale } from '../merchant-takeout/lib/forecast-utils';
import type { MerchantStore } from '../merchant-takeout/lib/types';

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
  assert.match(forecastEvidenceKey(s), /^evidence-v3:/);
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
