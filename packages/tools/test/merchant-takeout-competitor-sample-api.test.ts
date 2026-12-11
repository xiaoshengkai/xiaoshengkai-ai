import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { NextRequest } from 'next/server';

const dir = mkdtempSync(path.join(tmpdir(), 'competitor-api-'));
process.env.MERCHANT_TAKEOUT_DIR = dir;
const { createStore, writeStore } = await import('../merchant-takeout/lib/store');
const { createCompetitorSampleHandler } = await import('../merchant-takeout/server/competitor-sample');
test.after(() => rmSync(dir, { recursive: true, force: true }));

const pixels = await sharp({ create: { width: 10, height: 10, channels: 3, background: 'white' } }).png().toBuffer();
function req(id: string, mode: string, count = 1, competitorId = '') {
  const form = new FormData();
  form.set('storeId', id); form.set('mode', mode); form.set('competitorId', competitorId);
  for (let i = 0; i < count; i++) form.append('images', new File([new Uint8Array(pixels)], `${i}.png`, { type: 'image/png' }));
  return new NextRequest('http://localhost/api/tools/merchant-takeout/competitor-sample', { method: 'POST', body: form });
}

test('多图列表识别返回多店，原图入媒体库且识别不写店铺', async () => {
  const store = createStore('多店采样');
  const before = readFileSync(path.join(dir, `${store.id}.json`), 'utf8');
  let images = 0;
  const handler = createCompetitorSampleHandler(async params => {
    images = params.images.length;
    return { text: '{"competitors":[{"name":"A店","monthlyOrders":900},{"name":"B店","monthlyOrders":2000}]}' };
  }, () => 'abcdefghijklmnop');
  const response = await handler(req(store.id, 'list', 12));
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.drafts.length, 2);
  assert.equal(images, 12);
  assert.equal(body.images.length, 12);
  assert.equal(readFileSync(path.join(dir, `${store.id}.json`), 'utf8'), before);
});

test('菜单必须绑定存在竞店；无效模式、13张拒绝且不调用模型', async () => {
  const store = createStore('边界店');
  let called = 0;
  const handler = createCompetitorSampleHandler(async () => { called++; return { text: '{}' }; });
  assert.equal((await handler(req(store.id, 'menu', 1, 'missing'))).status, 400);
  assert.equal((await handler(req(store.id, 'invalid'))).status, 400);
  assert.equal((await handler(req(store.id, 'list', 13))).status, 400);
  assert.equal(called, 0);
});

test('菜单返回商品不返回店铺月售，第一次解析失败只重试一次', async () => {
  const store = createStore('菜单店');
  store.locations = [{ id: 'loc', name: '', address: '', lng: 120, lat: 30, deliveryRadius: 3, poi: [], poiStats: null, competitors: '', competitorList: [{ id: 'c', name: '炸鸡A', category: '', distance: 1, monthlyOrders: 900, avgTicket: 0, rating: 0, activities: '', hours: '', note: '', hotProducts: [] }], selected: true, costs: { annualRent: 0, rentPaymentMonths: 12, deposit: 0, depositRefundable: true, transferFee: 0, propertyFee: 0, agencyFee: 0, renovation: 0, waterPrice: 0, waterUsage: 0, electricityPrice: 0, electricityUsage: 0, gasPrice: 0, gasUsage: 0, area: 0, floor: '', pickupConvenience: '', conditions: '' } }];
  writeStore(store);
  let calls = 0;
  const handler = createCompetitorSampleHandler(async () => ({ text: ++calls === 1 ? '' : '{"products":[{"name":"全鸡","actualPrice":20}]}' }), () => 'abcdefghijklmnop');
  const response = await handler(req(store.id, 'menu', 2, 'c'));
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.products[0].actualPrice, 20);
  assert.equal('draft' in body, false);
  assert.equal(calls, 2);
});
