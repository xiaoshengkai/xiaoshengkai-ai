import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { forecastEvidenceKey } from '../merchant-takeout/lib/forecast-utils';
import { parseCapacityAdvice } from '../merchant-takeout/lib/capacity-advice';

const dir = mkdtempSync(path.join(tmpdir(), 'capacity-advice-'));
process.env.MERCHANT_TAKEOUT_DIR = dir;
const { createStore, writeStore } = await import('../merchant-takeout/lib/store');
const { createCapacityAdviceHandlers } = await import('../merchant-takeout/server/capacity-advice');
test.after(() => rmSync(dir, { recursive: true, force: true }));
const req = (body: unknown) => new NextRequest('http://localhost/api/tools/merchant-takeout/capacity-advice', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const noModel = (() => { throw new Error('不得调用模型'); }) as never;

test('缺店、未保存、错误模式、无需求、未知字段在模型前拦截', async () => {
  const handler = createCapacityAdviceHandlers(noModel);
  const s = createStore('份额店');
  assert.equal((await handler.POST(req({ storeId: crypto.randomUUID(), evidenceKey: 'x' }))).status, 404);
  assert.equal((await handler.POST(req({ storeId: s.id, evidenceKey: 'old' }))).status, 409);
  assert.equal((await handler.POST(req({ storeId: s.id, evidenceKey: forecastEvidenceKey(s) }))).status, 400);
  assert.equal((await handler.POST(req({ storeId: s.id, evidenceKey: 'x', invented: true }))).status, 400);
});

test('返回建议不写盘，请求期间资料变化则409，模型失败502不写参数', async () => {
  let s = createStore('不写盘');
  s.profile.marketCapacity = { mode: 'capacity', shareLow: null, shareBase: null, shareHigh: null, confirmed: false };
  s.locations = [{ id: 'l', name: '地址', address: '', lng: 120, lat: 30, deliveryRadius: 3, poi: [], poiStats: null, competitors: '', competitorList: [], selected: true, costs: { annualRent: 0, rentPaymentMonths: 12, deposit: 0, depositRefundable: true, transferFee: 0, propertyFee: 0, agencyFee: 0, renovation: 0, waterPrice: 0, waterUsage: 0, electricityPrice: 0, electricityUsage: 0, gasPrice: 0, gasUsage: 0, area: 0, floor: '', pickupConvenience: '', conditions: '' } }];
  s.deliveryDemand = { modelVersion: 2, locationId: 'l', radiusKm: 3, subjects: [{ id: 's', name: '大学', kind: 'students', destinationIds: ['d'], representativeDestinationId: 'd', scale: { mode: 'exact', value: 10000, unit: 'people', sizeClass: null, basis: 'verified' } }], destinations: [{ id: 'd', amapId: null, name: '大学', kind: 'students', address: '', lng: 120, lat: 30, enabled: true, sizeMode: 'default', exactSize: null, sizeClass: null, childPois: null, routeStatus: null, routeDistanceKm: null, routeDurationMin: null, routeFetchedAt: null, routeErrorKind: null, routeError: null, routePath: null, routeDistanceSource: null }], basketPreferences: null, preferencesConfirmed: false, analyzedAt: null, distanceMix: { within1Km: 100, within2Km: 0, within2_5Km: 0, from2_5To4Km: 0, beyond4Km: 0, confirmed: false } };
  s = writeStore(s);
  const body = { storeId: s.id, evidenceKey: forecastEvidenceKey(s) };
  const before = readFileSync(path.join(dir, `${s.id}.json`), 'utf8');
  const advice = parseCapacityAdvice(JSON.stringify({ sharesPercent: { low: 1, base: 2, high: 3 }, basis: ['情景依据'], limitations: [], missing: [], competitorCalibrated: false }), 10000);
  const success = await createCapacityAdviceHandlers(noModel, async () => advice).POST(req(body));
  assert.equal(success.status, 200);
  assert.equal((await success.json()).evidenceKey, body.evidenceKey);
  assert.equal(readFileSync(path.join(dir, `${s.id}.json`), 'utf8'), before);
  const failed = await createCapacityAdviceHandlers(noModel, async () => { throw new Error('模型不可用'); }).POST(req(body));
  assert.equal(failed.status, 502);
  assert.equal(readFileSync(path.join(dir, `${s.id}.json`), 'utf8'), before);
  const changed = await createCapacityAdviceHandlers(noModel, async () => { writeStore({ ...s, profile: { ...s.profile, category: '汉堡' } }); return advice; }).POST(req(body));
  assert.equal(changed.status, 409);
});
