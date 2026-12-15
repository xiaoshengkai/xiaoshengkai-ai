import test from "node:test";
import assert from "node:assert/strict";
import { createEmptyStore } from "../merchant-takeout/lib/defaults";
import type { MerchantStore, StoreBasket, StoreMaterial, StoreProduct } from "../merchant-takeout/lib/types";
import { applyCopiedMenu } from "../merchant-takeout/lib/materials";
import { merchantStoreV5Schema } from "../merchant-takeout/lib/schema";

const mat = (id: string, name: string): StoreMaterial => ({ id, name, kind: "ingredient", unit: "份", unitCost: 1, lossRate: 0 });
const prod = (id: string, name: string, materialId: string): StoreProduct => ({
  id, name, price: 10, packagingFee: 0, recipe: [{ materialId, quantity: 1 }], optionGroups: [],
});
const basket = (id: string, productId: string): StoreBasket => ({
  id, name: "篮", items: [{ productId, quantity: 1 }], orderShare: 100,
});

function withDemandPrefs(s: MerchantStore): MerchantStore {
  s.locations = [{
    id: "loc", name: "店址", address: "", lng: 120, lat: 30, deliveryRadius: 3, poi: [], poiStats: null, competitors: "", competitorList: [], selected: true,
    costs: { annualRent: 0, rentPaymentMonths: 12, deposit: 0, depositRefundable: true, transferFee: 0, propertyFee: 0, agencyFee: 0, renovation: 0, waterPrice: 0, waterUsage: 0, electricityPrice: 0, electricityUsage: 0, gasPrice: 0, gasUsage: 0, area: 0, floor: "", pickupConvenience: "", conditions: "" },
  }];
  s.deliveryDemand = {
    modelVersion: 2,
    locationId: "loc",
    radiusKm: 3,
    subjects: [],
    destinations: [],
    basketPreferences: { students: { oldBasket: 1 } },
    preferencesConfirmed: true,
    analyzedAt: null,
    distanceMix: { within1Km: 100, within2Km: 0, within2_5Km: 0, from2_5To4Km: 0, beyond4Km: 0, confirmed: false },
  };
  return s;
}

test("整菜单覆盖：深拷贝物料/商品/购物篮，清空购物篮偏好，其余字段不变", () => {
  const target = withDemandPrefs(createEmptyStore("A店"));
  target.profile.category = "炸鸡汉堡";
  const source = createEmptyStore("B店");
  source.materials = [mat("m1", "翅根")];
  source.products = [prod("p1", "翅根套餐", "m1")];
  source.baskets = [basket("b1", "p1")];

  const next = applyCopiedMenu(target, source);
  assert.deepEqual(next.materials, source.materials);
  assert.deepEqual(next.products, source.products);
  assert.deepEqual(next.baskets, source.baskets);
  assert.equal(next.profile.name, "A店");
  assert.equal(next.profile.category, "炸鸡汉堡");
  assert.equal(next.deliveryDemand?.basketPreferences, null);
  assert.equal(next.deliveryDemand?.preferencesConfirmed, false);

  // 深拷贝隔离：修改来源不影响已复制结果
  source.materials[0].name = "改过";
  source.products[0].price = 999;
  source.baskets[0].name = "改过";
  assert.equal(next.materials[0].name, "翅根");
  assert.equal(next.products[0].price, 10);
  assert.equal(next.baskets[0].name, "篮");

  assert.doesNotThrow(() => merchantStoreV5Schema.parse(next));
});

test("空菜单也可复制且通过 schema，无 deliveryDemand 时不影响结构", () => {
  const target = createEmptyStore("A店");
  const source = createEmptyStore("B店");
  source.materials = [];
  source.products = [];
  source.baskets = [];
  const next = applyCopiedMenu(target, source);
  assert.equal(next.materials.length, 0);
  assert.equal(next.products.length, 0);
  assert.equal(next.baskets.length, 0);
  assert.doesNotThrow(() => merchantStoreV5Schema.parse(next));
});
