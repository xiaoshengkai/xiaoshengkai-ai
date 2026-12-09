import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import BasketEditor from "../merchant-takeout/client/components/basket-editor";
import { calculateBasket } from "../merchant-takeout/lib/calculate";
import { createEmptyStore } from "../merchant-takeout/lib/defaults";
import { formatMoney } from "../merchant-takeout/lib/numbers";
import { simpleProduct } from "./fixtures";

test("BasketEditor 使用完整 store 的当前选址配送 mix", () => {
  const store = createEmptyStore("编辑器配送店");
  store.products = [simpleProduct(store, "p1", "饭", 30, 8, 0, 0, 0)];
  store.baskets = [{ id: "b1", name: "单人餐", items: [{ productId: "p1", quantity: 1 }], orderShare: 100 }];
  store.locations = [{
    id: "location-1", name: "测试地址", address: "测试路 1 号", selected: true,
    lng: 120, lat: 30, deliveryRadius: 4, poi: [], competitors: "", competitorList: [],
    costs: {
      annualRent: 0, rentPaymentMonths: 1, deposit: 0, depositRefundable: true,
      transferFee: 0, propertyFee: 0, agencyFee: 0, renovation: 0,
      waterPrice: 0, waterUsage: 0, electricityPrice: 0, electricityUsage: 0,
      gasPrice: 0, gasUsage: 0, area: 20, floor: "1F", pickupConvenience: "", conditions: "",
    },
  }];
  store.deliveryDemand = { locationId: "location-1", radiusKm: 4, destinations: [], preferencesConfirmed: false };
  store.platformRules = {
    ...store.platformRules,
    commissionRate: 0,
    commissionBase: { includeProduct: false, includePackagingFee: false, includeDeliveryFee: false },
    deliveryPricing: {
      mode: "distance", baseDistanceKm: 1, baseFee: 1,
      tiers: [{ fromKm: 1, toKm: 2, stepKm: 1, feePerStep: 10 }],
      maxDistanceKm: 4, roundMode: "ceil",
    },
    deliveryDistanceMix: {
      within1Km: 0, within2Km: 100, within2_5Km: 0, from2_5To4Km: 0, beyond4Km: 0, confirmed: true,
    },
  };
  const expected = calculateBasket(store.baskets[0], store.products, store.materials, store, store.activities);
  const html = renderToStaticMarkup(createElement(BasketEditor, { store, onChange: () => {} }));

  assert.match(html, new RegExp(`贡献 ${formatMoney(expected.contribution).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
});
