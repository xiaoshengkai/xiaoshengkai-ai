import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createEmptyStore } from "../merchant-takeout/lib/defaults";
import { applyReference, resolveReference } from "../merchant-takeout/lib/reference";

function storeWithArea(area = 20) {
  const store = createEmptyStore("参考值店");
  store.profile.city = "杭州";
  store.locations = [{
    id: "location-1", name: "地址", address: "", lng: 120, lat: 30, deliveryRadius: 3,
    poi: [], poiStats: null, competitors: "", competitorList: [], selected: true,
    costs: { annualRent: 0, rentPaymentMonths: 12, deposit: 0, depositRefundable: true, transferFee: 0,
      propertyFee: 0, agencyFee: 0, renovation: 0, waterPrice: 0, waterUsage: 0, electricityPrice: 0,
      electricityUsage: 0, gasPrice: 0, gasUsage: 0, area, floor: "", pickupConvenience: "", conditions: "" },
  }];
  return store;
}

test("租金、水电、装修快捷值按面积和周期换算且不写 evidence", () => {
  const store = storeWithArea();
  const rentTarget = "location:location-1:annualRent" as const;
  const rent = applyReference(store, rentTarget, resolveReference(store, rentTarget)!, "preset", "mid")!;
  const utilities = applyReference(rent, "costs:monthlyFixed:utilities", resolveReference(rent, "costs:monthlyFixed:utilities")!, "preset", "mid")!;
  const renovation = applyReference(utilities, "costs:oneTime:renovation", resolveReference(utilities, "costs:oneTime:renovation")!, "preset", "mid")!;

  assert.equal(rent.locations[0].costs.annualRent, 65 * 1.15 * 12 * 20);
  assert.equal(utilities.costs.monthlyFixed.utilities, 40 * 20);
  assert.equal(renovation.costs.oneTime.renovation, 29900);
  assert.equal("fieldEvidence" in renovation, false);
});

test("reference context delegates band conversion and updates from latest store", () => {
  const source = readFileSync(new URL("../merchant-takeout/client/components/reference-context.tsx", import.meta.url), "utf8");
  assert.match(source, /updateStore\(\(current\)\s*=>/);
  assert.match(source, /applyReference\(current,/);
});
