import test from "node:test";
import assert from "node:assert/strict";
import { config } from "../../tasks/beike-houses/config.js";
import { windowKey, collectWindow, summarizeDay, rulesKey } from "../../tasks/beike-houses/collection.js";
import { applyFilters } from "../../tasks/beike-houses/filter.js";

const at = (s) => new Date(`${s}+08:00`);
const house = (id, totalPrice = 70) => ({ id, totalPrice, rooms: 3, unitPrice: 7000 });

test("only 25 community IDs, priority and inclusive budgets", () => {
  assert.equal(config.communities.length, 25);
  assert.equal(new Set(config.communities.map(c => c.id)).size, 25);
  assert.deepEqual(config.communities.slice(0, 5).map(c => c.name), ["金地·蘭悦", "星尚·悦湖苑", "凤鸣湾", "天樾东府", "樾芯城"]);
  assert.equal(config.communities.find(c => c.name === "星尚·悦湖苑").priceMax, 105);
  for (const name of ["悦隽府", "中天观樾诚品", "宝龙世家(越城区)"]) assert.equal(config.communities.find(c => c.name === name).priceMax, 75);
});

test("per-community inclusive prices and room requirements apply by ID", () => {
  for(const community of config.communities) {
    const h={...house("a",community.priceMax),resblockId:community.id,rooms:community.minRooms};
    assert.equal(applyFilters([h],config).length,1);
    assert.equal(applyFilters([{...h,totalPrice:community.priceMax+0.01}],config).length,0);
    assert.equal(community.minRooms,0);
    assert.equal(applyFilters([{...h,rooms:1}],config).length,1);
  }
  assert.equal(applyFilters([{...house("x"),resblockId:"unknown"}],config).length,0);
});

test("Beijing weekday windows, no wake-up catch-up outside slot", () => {
  assert.equal(windowKey(at("2026-12-22T10:00:00")), "2026-12-22T10:00");
  assert.equal(windowKey(at("2026-12-22T10:15:00")), null);
  assert.equal(windowKey(at("2026-12-22T19:30:00")), "2026-12-22T19:30");
  assert.equal(windowKey(at("2026-12-22T20:00:00")), "2026-12-22T20:00");
  assert.equal(windowKey(at("2026-12-22T21:30:00")), "2026-12-22T21:30");
  assert.equal(windowKey(at("2026-12-22T22:00:00")), "2026-12-22T22:00");
  assert.equal(windowKey(at("2026-12-22T22:30:00")), null);
  assert.equal(windowKey(at("2026-12-26T10:00:00")), null);
});

test("two communities per slot, persists each success, duplicate slot does not request", async () => {
  const day = { date: "2026-12-22", results: {}, windows: [], requests: 0 };
  let requests = 0, saves = 0;
  const options = { now: at("2026-12-22T10:00:00"), save: () => { saves++; }, fetchCommunity: async c => {
    requests++; return { complete: true, houses: [house(c.id)], requests: 1 };
  } };
  await collectWindow(day, options);
  assert.equal(requests, 2);
  assert.ok(saves >= 3);
  await collectWindow(day, options);
  assert.equal(requests, 2);
  assert.equal(Object.keys(day.results).length, 2);
});

test("risk stops globally and next window makes no requests", async () => {
  const day = { date: "2026-12-22", results: {}, windows: [], requests: 0 };
  await collectWindow(day, { now: at("2026-12-22T10:00:00"), save() {}, fetchCommunity: async () => {
    throw Object.assign(new Error("verification"), { code: "CAPTCHA", requests: 1 });
  } });
  assert.equal(day.paused.code, "CAPTCHA");
  await collectWindow(day, { now: at("2026-12-22T10:30:00"), save() {}, fetchCommunity() { assert.fail("paused"); } });
  assert.equal(day.requests, 1);
});

test("transient failure stops slot, retries next slot, max twice per community", async () => {
  const day = { date: "2026-12-22", results: {}, windows: [], requests: 0 };
  const options = { save() {}, fetchCommunity: async () => { throw Object.assign(new Error("network"), { code: "NETWORK", requests: 1 }); } };
  await collectWindow(day, { ...options, now: at("2026-12-22T10:00:00") });
  assert.equal(day.requests, 1);
  await collectWindow(day, { ...options, now: at("2026-12-22T10:30:00") });
  assert.equal(day.results[config.communities[0].id].attempts, 2);
  await collectWindow(day, { ...options, now: at("2026-12-22T11:00:00") });
  assert.equal(Object.keys(day.results).length, 2);
});

test("partial/missing observations carry dates and never cause removal; scope change resets baseline", () => {
  const [a,b] = config.communities;
  const previous = { date: "2026-12-21", meta: { rulesKey: rulesKey(), communities: {
    [a.id]: { complete: true, fetchedAt: "old" }, [b.id]: { complete: true, fetchedAt: "old" },
  } }, houses: [{ ...house("old-a"), communityId:a.id, observedAt:"old" }, { ...house("old-b"), communityId:b.id, observedAt:"old" }] };
  const day = { date: "2026-12-22", results: { [a.id]: { complete:false, houses: [house("new-a")], fetchedAt:"new", status:"partial" } } };
  const summary = summarizeDay(day, previous, {});
  assert.equal(summary.changes, null);
  assert.equal(summary.houses.find(h=>h.id==="old-b").observedAt, "old");
  assert.equal(summary.meta.communities[b.id].complete, false);
  const changed = summarizeDay(day, { ...previous, meta:{} }, {});
  assert.equal(changed.changes, null);
});
