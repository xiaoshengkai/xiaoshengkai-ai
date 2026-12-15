import test from 'node:test';
import assert from 'node:assert/strict';
import { calibrateShare, marketReview } from '../merchant-takeout/lib/market-review';
import { createEmptyStore } from '../merchant-takeout/lib/defaults';
import { createLocationDraft } from '../merchant-takeout/client/components/location-editor';
import { createDemandSubjects } from '../merchant-takeout/lib/delivery-demand';
import { marketCapacity } from '../merchant-takeout/lib/market-capacity';
import type { DemandDestination } from '../merchant-takeout/lib/types';

test('校准拒绝无需求、非法天数和缺少订单来源，不凭空生成份额', () => {
  const s = createEmptyStore('test');
  const input = { calendarMonth: '2027-02', operatingMonth: 1, orders: 100, operatingDays: 28, source: '平台自然订单' };
  assert.throws(() => calibrateShare(s, input), /需求/);
  assert.throws(() => calibrateShare(s, { ...input, operatingDays: 31 }), /自然天数/);
  assert.throws(() => calibrateShare(s, { ...input, source: '' }), /来源/);
  assert.equal(marketReview(s).ordersAtOnePercent, 0);
});

test('同口径自然订单反推份额，可还原已知份额且不改写销量', () => {
  const s = createEmptyStore('校准');
  s.locations = [createLocationDraft({ name:'店', address:'', lng:120, lat:30 }, true, 'loc')];
  s.locations[0].deliveryRadius = 3;
  const d: DemandDestination = { id:'d', name:'社区', kind:'residents', address:'', lng:120.01, lat:30, enabled:true, amapId:null, sizeMode:'default', exactSize:null, sizeClass:null, childPois:null, routeStatus:null, routeDistanceKm:null, routeDurationMin:null, routeFetchedAt:null, routeErrorKind:null, routeError:null, routePath:null, routeDistanceSource:null };
  s.deliveryDemand = { modelVersion:2, locationId:'loc', radiusKm:3, destinations:[d], subjects:createDemandSubjects([d]), basketPreferences:null, preferencesConfirmed:false, analyzedAt:null, distanceMix:{within1Km:0,within2Km:0,within2_5Km:100,from2_5To4Km:0,beyond4Km:0,confirmed:false} };
  const expected = .05;
  const orders = marketCapacity(s, 5).total * expected;
  const result = calibrateShare(s, { calendarMonth:'2027-05', operatingMonth:5, orders, operatingDays:30, source:'实际订单' });
  assert.ok(Math.abs(result.share - expected) < 1e-10);
  assert.deepEqual(s.sales, []);
});
