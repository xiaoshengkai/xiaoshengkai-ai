import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import PlatformRulesEditor from "../merchant-takeout/client/components/platform-rules-editor";
import StaffEditor from "../merchant-takeout/client/components/staff-editor";
import ProductEditor, { emptyProduct } from "../merchant-takeout/client/components/product-editor";
import BasketEditor from "../merchant-takeout/client/components/basket-editor";
import ActivityEditor from "../merchant-takeout/client/components/activity-editor";
import DemandSubjectEditor from "../merchant-takeout/client/components/demand-subject-editor";
import { inferAudienceMix } from "../merchant-takeout/lib/audience";
import { createDemandSubjects, applyDeliveryAnalysis, updateDemandSubject, groupDemandSubjects, ungroupDemandSubject } from "../merchant-takeout/lib/delivery-demand";
import { createEmptyStore } from "../merchant-takeout/lib/defaults";
import { SHAOXING_CONTRACT } from "../merchant-takeout/lib/platform";
import { applyReferencesToRules, referencesToRulesPatch, type RuleReference } from "../merchant-takeout/lib/rule-search";

process.env.MERCHANT_TAKEOUT_DIR = mkdtempSync(path.join(tmpdir(), "mt-ui-put-"));
const { writeStore } = await import("../merchant-takeout/lib/store");
const { PUT, GET } = await import("../merchant-takeout/server/route");
test.after(() => rmSync(process.env.MERCHANT_TAKEOUT_DIR!, { recursive: true, force: true }));

let finishSearch: (() => void) | undefined;
const fakeWindow = { setTimeout, clearTimeout, AMap: {
  PlaceSearch: class { searchNearBy(_query: string, _center: unknown, _radius: number, callback: Function) {
    if (!finishSearch) finishSearch = () => callback("complete", { poiList: { count: 1, pois: [{ id: "fake-poi", name: "测试大学", type: "大学", location: { lng: 120.01, lat: 30 } }] } });
    else callback("complete", { poiList: { count: 0, pois: [] } });
  } },
  Geocoder: class {}, Riding: class { search(_from: unknown, _to: unknown, callback: Function) {
    callback("complete", { routes: [{ distance: 1500, time: 600, rides: [{ path: [{ lng: 120, lat: 30 }, { lng: 120.01, lat: 30 }] }] }] });
  } }, Marker: class { moveAlong() {} },
} };
Object.assign(globalThis, { window: fakeWindow, document: {} });
const { default: DeliveryDemandPanel } = await import("../merchant-takeout/client/components/delivery-demand-panel");
const { createLocationDraft } = await import("../merchant-takeout/client/components/location-editor");
test.after(() => { Reflect.deleteProperty(globalThis, "window"); Reflect.deleteProperty(globalThis, "document"); });

// Exercise the real JSX event producers without a DOM; only React hooks/router are hosted here.
function editor(render: () => React.ReactNode) {
  const state: any[] = [];
  return () => {
    const internals = (React as any).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
    const previous = internals.H;
    let index = 0;
    internals.H = {
      useState(initial: any) { const i = index++; if (!(i in state)) state[i] = typeof initial === "function" ? initial() : initial; return [state[i], (value: any) => { state[i] = typeof value === "function" ? value(state[i]) : value; }]; },
      useRef(initial: any) { const i = index++; return state[i] ??= { current: initial }; }, useEffect() {},
      useId: () => "test-id", useContext: () => ({ replace() {}, updateStore() {} }), useCallback: (fn: any) => fn,
    };
    try { return render(); } finally { internals.H = previous; }
  };
}
function nodes(tree: any): any[] {
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  return tree && typeof tree === "object" ? [tree, ...nodes(tree.props?.children)] : [];
}
function text(tree: any): string {
  if (Array.isArray(tree)) return tree.map(text).join("");
  return tree && typeof tree === "object" ? text(tree.props?.children) : String(tree ?? "");
}
function click(render: () => React.ReactNode, label: string) {
  const button = nodes(render()).find((node) => node.type === "button" && (node.props["aria-label"] === label || text(node).trim() === label));
  assert.ok(button, label);
  assert.ok(!button.props.disabled, `${label} disabled`);
  return button.props.onClick();
}
async function save(store: ReturnType<typeof createEmptyStore>) {
  const url = `http://localhost/api/tools/merchant-takeout?id=${store.id}`;
  const response = await PUT(new NextRequest(url, { method: "PUT", body: JSON.stringify(store) }));
  const body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  const loaded = await (await GET(new NextRequest(url))).json();
  assert.deepEqual(loaded.store, body.store);
  return loaded.store as typeof store;
}

test("real platform toggle enables then disables priceCharge through PUT and GET", async () => {
  let store = writeStore(createEmptyStore("平台"));
  const render = editor(() => PlatformRulesEditor({ rules: store.platformRules, onChange: (rules) => { store = { ...store, platformRules: rules }; } }));
  click(render, "启用");
  store = await save(store);
  assert.ok(store.platformRules.priceCharge);
  click(render, "已启用");
  assert.equal(store.platformRules.priceCharge, null);
  store = await save(store);
  assert.equal(store.platformRules.priceCharge, null);
});

test("批量相对规模保存：仅更改所选未核实主体，保留已核实数值", async () => {
  let store=writeStore(deliveryStore());
  store.deliveryDemand!.subjects[0].scale={mode:'exact',sizeClass:null,value:800,unit:'households',basis:'verified'};
  const original=structuredClone(store.deliveryDemand!.subjects[0]);
  const render=editor(()=>DemandSubjectEditor({model:store.deliveryDemand!,origin:store.locations[0],onChange:model=>{store={...store,deliveryDemand:model};}}));
  click(render,`全选当前筛选（${store.deliveryDemand!.subjects.length}）`);
  nodes(render()).find(n=>n.props?.['aria-label']==='批量规模档').props.onChange({target:{value:'large'}});
  click(render,'应用到所选（保留已核实/数值规模）');
  assert.deepEqual(store.deliveryDemand!.subjects[0],original);
  assert.ok(store.deliveryDemand!.subjects.slice(1).every(s=>s.scale.sizeClass==='large'&&s.scale.basis==='estimated'));
  await save(store);
});

test("客群主体建议对归组与档位敏感且不固定58%", () => {
  const store=deliveryStore();
  const d=store.deliveryDemand!;
  d.destinations[0].kind='students'; d.subjects[0].kind='students';d.subjects[0].scale.unit='people';
  d.destinations[0].name='绍兴大学南山校区'; d.subjects[0].name='绍兴大学南山校区';
  const first=inferAudienceMix(store.locations[0],'炸鸡汉堡',d);
  d.subjects[0].scale={mode:'class',sizeClass:'large',value:null,unit:'people',basis:'estimated'};
  const second=inferAudienceMix(store.locations[0],'炸鸡汉堡',d);
  assert.ok(second.audience.students>first.audience.students);
  assert.notEqual(first.audience.students,58);
  assert.equal(second.audience.confirmed,false);
});

test('已确认模型刷新后按钮常驻，重复点击不写入，主体摘要显示真实骑行距离',()=>{
  const store=deliveryStore();
  store.deliveryDemand!.distanceMix.confirmed=true;
  let writes=0;
  const render=editor(()=>DeliveryDemandPanel({store,onChange:()=>{writes++;},saveStatus:'saved'}));
  click(render,'配送覆盖模型已确认');
  assert.equal(writes,0);
  click(render,'配送覆盖模型已确认');
  assert.equal(writes,0);
  const subjects=editor(()=>DemandSubjectEditor({model:store.deliveryDemand!,origin:store.locations[0],onChange:()=>{}}));
  const summaries=nodes(subjects()).filter(n=>n.type==='summary').map(text).join('\n');
  assert.match(summaries,/真实骑行/);
  assert.match(summaries,/规模未知/);
});

test("confirmed residents50/other50 survives real PUT and edit+rederive+confirm in one PUT", async () => {
  let store = writeStore(createEmptyStore("confirm"));
  store.locations = [createLocationDraft({ name: "店", address: "", lng: 120, lat: 30 }, true, "l")];
  store.profile.audience = { students: 0, residents: 50, workers: 0, shoppers: 0, other: 50, confirmed: true };
  const destinations = ["a", "b"].map((id, i) => ({ id, amapId: null, name: id, kind: "residents" as const, address: "", lng: 120.01, lat: 30, enabled: true, sizeMode: "default" as const, exactSize: null, sizeClass: null, childPois: null,
    routeStatus: "ready" as const, routeDistanceKm: i ? 5 : 1, routeDurationMin: 10, routeFetchedAt: 1, routeErrorKind: null, routeError: null, routePath: [{ lng: 120, lat: 30 }, { lng: 120.01, lat: 30 }], routeDistanceSource: "riding" as const }));
  const subjects = createDemandSubjects(destinations);
  const mix = { within1Km: 0, within2Km: 0, within2_5Km: 100, from2_5To4Km: 0, beyond4Km: 0, confirmed: true };
  store = applyDeliveryAnalysis(store, "l", 4, destinations, mix, 1, subjects);
  store = await save(store);
  assert.equal(store.deliveryDemand!.distanceMix.confirmed, true);
  assert.equal(store.deliveryDemand!.distanceMix.within2_5Km, 50);
  for (const coalesced of [true, false]) {
    store.deliveryDemand = updateDemandSubject(store.deliveryDemand!, subjects[0].id, { scale: { mode: "class", sizeClass: coalesced ? "large" : "small", value: null, unit: "households", basis: "estimated" } });
    if (!coalesced) store = await save(store);
    const d = store.deliveryDemand!;
    store = applyDeliveryAnalysis(store, "l", 4, d.destinations, mix, 2, d.subjects);
    store = await save(store);
    assert.equal(store.deliveryDemand!.distanceMix.confirmed, true);
    assert.equal(store.deliveryDemand!.analyzedAt, 2);
  }
});

test("subject editor sorts weights from selected origin and disables disabled representatives", () => {
  const origin = { lng: 120, lat: 30 };
  const destinations = ["far", "near"].map((id, i) => ({ id, amapId: null, name: id, kind: "residents" as const, address: "", lng: 119 + i, lat: 30, enabled: true, sizeMode: "default" as const, exactSize: null, sizeClass: null, childPois: null,
    routeStatus: null, routeDistanceKm: null, routeDurationMin: null, routeFetchedAt: null, routeErrorKind: null, routeError: null, routePath: null, routeDistanceSource: null }));
  const subjects = createDemandSubjects(destinations);
  let model: NonNullable<ReturnType<typeof createEmptyStore>["deliveryDemand"]> = { modelVersion: 2 as const, subjects, destinations, locationId: "l", radiusKm: 4, basketPreferences: null, preferencesConfirmed: false, analyzedAt: null,
    distanceMix: { within1Km: 0, within2Km: 0, within2_5Km: 100, from2_5To4Km: 0, beyond4Km: 0, confirmed: false } };
  const render = editor(() => DemandSubjectEditor({ model, origin, onChange: next => { model = next; } }));
  nodes(render()).find(n => n.props?.["aria-label"] === "主体筛选").props.onChange({ target: { value: "weight" } });
  assert.equal(nodes(render()).filter(n => n.props?.["aria-label"] === "主体名称")[0].props.value, "near");
  model.destinations[1].enabled = false;
  const option = nodes(render()).find(n => n.type === "option" && n.props.value === "near");
  assert.equal(option.props.disabled, true);
});

test("subject editor scale drafts, basis, group, representative and ungroup PUT every step", async () => {
  let store = writeStore(createEmptyStore("主体"));
  store.locations = [createLocationDraft({ name: "店", address: "", lng: 120, lat: 30 }, true, "l")];
  const destinations = ["a", "b"].map(id => ({ id, amapId: null, name: id, kind: "residents" as const, address: "", lng: 120, lat: 30, enabled: true, sizeMode: "default" as const, exactSize: null, sizeClass: null, childPois: null,
    routeStatus: null, routeDistanceKm: null, routeDurationMin: null, routeFetchedAt: null, routeErrorKind: null, routeError: null, routePath: null, routeDistanceSource: null }));
  store.deliveryDemand = { modelVersion: 2, subjects: createDemandSubjects(destinations), destinations, locationId: "l", radiusKm: 4, basketPreferences: null, preferencesConfirmed: false, analyzedAt: null,
    distanceMix: { within1Km: 0, within2Km: 0, within2_5Km: 100, from2_5To4Km: 0, beyond4Km: 0, confirmed: false } };
  store = await save(store);
  const render = editor(() => DemandSubjectEditor({ model: store.deliveryDemand!, origin: store.locations[0], onChange: model => { store = { ...store, deliveryDemand: model }; } }));
  const change = (label: string, value: string) => nodes(render()).find(n => n.props?.["aria-label"] === label).props.onChange({ target: { value } });
  change("主体规模模式", "exact"); store = await save(store);
  for (const value of ["0", "100", ""]) { change("主体规模数值", value); store = await save(store); }
  change("主体资料依据", "verified"); store = await save(store);
  for (const name of ["a", "b"]) { nodes(render()).find(n => n.props?.["aria-label"] === `选择主体 ${name}`).props.onChange({ target: { checked: true } }); }
  click(render, "合并所选同类主体"); store = await save(store);
  change("主体代表点", "b"); store = await save(store);
  assert.equal(store.deliveryDemand!.subjects[0].representativeDestinationId, "b");
  const forged = structuredClone(store);
  forged.profile.audience = { students: 0, residents: 100, workers: 0, shoppers: 0, other: 0, confirmed: true };
  forged.deliveryDemand!.subjects[0].scale = { mode: "class", sizeClass: "medium", value: null, unit: "households", basis: "estimated" };
  forged.deliveryDemand!.distanceMix = { within1Km: 100, within2Km: 0, within2_5Km: 0, from2_5To4Km: 0, beyond4Km: 0, confirmed: true };
  const rejected = await PUT(new NextRequest(`http://localhost/api/tools/merchant-takeout?id=${store.id}`, { method: "PUT", body: JSON.stringify(forged) }));
  assert.equal(rejected.status, 400, "cannot confirm without current audience-derived mix");
  click(render, "拆组"); store = await save(store);
  assert.equal(store.deliveryDemand!.subjects.length, 2);
  assert.equal(store.deliveryDemand!.destinations.length, 2);
});

function deliveryStore() {
  const store = createEmptyStore("测试配送");
  store.locations = [createLocationDraft({ name: "测试店", address: "", lng: 120, lat: 30 }, true, "l")];
  const destinations = ["a", "b", "c"].map(id => ({ id, amapId: null, name: id, kind: "residents" as const, address: "", lng: 120.01, lat: 30, enabled: true, sizeMode: "default" as const, exactSize: null, sizeClass: null, childPois: null,
    routeStatus: "ready" as const, routeDistanceKm: 1, routeDurationMin: 10, routeFetchedAt: 1, routeErrorKind: null, routeError: null, routePath: [{ lng: 120, lat: 30 }, { lng: 120.01, lat: 30 }], routeDistanceSource: "riding" as const }));
  store.deliveryDemand = { modelVersion: 2, subjects: createDemandSubjects(destinations), destinations, locationId: "l", radiusKm: 4, basketPreferences: null, preferencesConfirmed: false, analyzedAt: null,
    distanceMix: { within1Km: 0, within2Km: 0, within2_5Km: 100, from2_5To4Km: 0, beyond4Km: 0, confirmed: false } };
  return store;
}

test("merge a,b then change a kind and split retain unique subject IDs through strict PUT", async () => {
  let store = writeStore(deliveryStore());
  const model = store.deliveryDemand!;
  store.deliveryDemand = groupDemandSubjects(model, model.subjects.slice(0, 2).map(s => s.id));
  store = await save(store);
  const render = editor(() => DeliveryDemandPanel({ store, onChange: next => { store = typeof next === "function" ? next(store) : next; } }));
  nodes(render()).find(n => n.props?.["aria-label"] === "目的地类型").props.onChange({ target: { value: "workers" } });
  assert.equal(new Set(store.deliveryDemand!.subjects.map(s => s.id)).size, 3);
  store = await save(store);
  const d = store.deliveryDemand!;
  // Imported valid IDs need not be derived from their current member POIs.
  d.subjects = d.subjects.map(s => s.destinationIds.includes("a") ? { ...s, id: "subject:b" } : s.destinationIds.includes("b") ? { ...s, id: "remaining-b" } : s);
  store.deliveryDemand = groupDemandSubjects(d, ["remaining-b", d.subjects.find(s => s.destinationIds.includes("c"))!.id]);
  store = await save(store);
  store.deliveryDemand = ungroupDemandSubject(store.deliveryDemand!, "remaining-b");
  assert.equal(new Set(store.deliveryDemand.subjects.map(s => s.id)).size, 3);
  await save(store);
});

for (const operation of ["draft", "route", "search"] as const) {
  test(`${operation} completion patches only demand into current version and cost`, async () => {
    let store = deliveryStore();
    if (operation === "route") store.deliveryDemand!.destinations[0] = { ...store.deliveryDemand!.destinations[0], routeStatus: "pending", routeDistanceKm: null, routeDurationMin: null, routeFetchedAt: null, routeErrorKind: null, routeError: null, routePath: null, routeDistanceSource: null };
    store.updatedAt = 10;
    const requested = store;
    let pending: React.SetStateAction<typeof store> | undefined;
    const render = editor(() => DeliveryDemandPanel({ store: requested, onChange: next => { pending = next; } }));
    if (operation === "draft") {
      nodes(render()).find(n => n.props?.["aria-label"] === "目的地名称").props.onChange({ target: { value: "新名称" } });
    } else if (operation === "route") {
      await click(render, "计算骑行路线");
      assert.ok(nodes(render()).find(n => n.type === DemandSubjectEditor).props.disabled);
      assert.ok(nodes(render()).find(n => n.props?.["aria-label"] === "目的地类型").props.disabled);
      for (let i = 0; i < 100 && !pending; i++) await new Promise(resolve => setTimeout(resolve, 30));
    }
    else {
      finishSearch = undefined;
      const search = click(render, "重新搜索");
      assert.ok(nodes(render()).find(n => n.type === DemandSubjectEditor).props.disabled);
      assert.equal(typeof pending, "function");
      const starting = (pending as (s: typeof store) => typeof store)(store);
      assert.ok(starting.deliveryDemand?.poiSearch?.pauseReason, "搜索开始即持久化阻断状态，刷新不能恢复旧接受状态");
      assert.equal(starting.deliveryDemand?.poiSearch?.acceptedSampleAt, null);
      pending = undefined;
      await new Promise(resolve => setTimeout(resolve, 0));
      assert.ok(finishSearch);
      (finishSearch as () => void)();
      await search;
      for (let i = 0; i < 100 && !pending; i++) await new Promise(resolve => setTimeout(resolve, 30));
    }
    assert.equal(typeof pending, "function", "must enqueue a functional update");
    const current = { ...store, updatedAt: 20, costs: { ...store.costs, monthlyFixed: { ...store.costs.monthlyFixed, utilities: 321 } } };
    const result = (pending as (s: typeof store) => typeof store)(current);
    assert.deepEqual({ ...result, deliveryDemand: current.deliveryDemand }, current);
    assert.notDeepEqual(result.deliveryDemand, requested.deliveryDemand);
    for (const changed of [
      { ...current, locations: current.locations.map(l => ({ ...l, lng: l.lng + 1 })) },
      { ...current, profile: { ...current.profile, audience: { students: 0, residents: 100, workers: 0, shoppers: 0, other: 0, confirmed: true } } },
    ]) assert.equal((pending as (s: typeof store) => typeof store)(changed), changed, "stale inputs must not write");
    if (operation !== "draft") {
      const staleUpdate = pending as (s: typeof store) => typeof store;
      click(render, "计算骑行路线");
      assert.equal(staleUpdate(current), current, "a newer operation invalidates queued completion");
      for (let i = 0; i < 100 && pending === staleUpdate; i++) await new Promise(resolve => setTimeout(resolve, 30));
    }
  });
}

test("real activity type changes save zero full-reduction and red-packet drafts through PUT and GET", async () => {
  let store = writeStore(createEmptyStore("活动草稿"));
  const render = editor(() => ActivityEditor({ activities: store.activities, onChange: (activities) => { store = { ...store, activities }; } }));
  click(render, "添加活动");
  for (const type of ["fullReduction", "redPacket"]) {
    const select = nodes(render()).find((node) => node.type === "select");
    select.props.onChange({ target: { value: type } });
    store = await save(store);
    assert.equal(store.activities.list[0].type, type);
  }
});

test("real staff add repeatedly generates positive distinct sorted tiers that PUT", async () => {
  let store = writeStore(createEmptyStore("人员"));
  store.staffing.tiers = [{ minMonthlyOrders: 2300, members: [] }];
  const render = editor(() => StaffEditor({ staffing: store.staffing, onChange: (staffing) => { store = { ...store, staffing }; } }));
  for (let i = 0; i < 3; i++) { click(render, "添加档位"); store = await save(store); }
  const thresholds = store.staffing.tiers.map((tier) => tier.minMonthlyOrders);
  assert.equal(new Set(thresholds).size, 4);
  assert.ok(thresholds.every((value, index) => value > 0 && (index === 0 || value > thresholds[index - 1])));
});

test("real product fixed and option recipe add uses unreferenced materials and stops when exhausted", async () => {
  let store = writeStore(createEmptyStore("配方"));
  store.materials = ["a", "b"].map((id) => ({ id, name: id, kind: "ingredient", unit: "克", unitCost: 1, lossRate: 0 }));
  store.products = [{ ...emptyProduct(), id: "p", optionGroups: [{ id: "g", name: "", selectCount: 1, options: [{ id: "o", name: "", recipe: [] }] }] }];
  const render = editor(() => ProductEditor({ storeId: store.id, products: store.products, materials: store.materials, baskets: [], onChange: (products) => { store = { ...store, products }; } }));
  click(render, "展开或收起 未命名商品");
  for (let i = 0; i < 2; i++) {
    click(render, "添加配方项"); store = await save(store);
    click(render, "用料"); store = await save(store);
  }
  for (const label of ["添加配方项", "用料"]) {
    const button = nodes(render()).find((node) => node.type === "button" && text(node).trim() === label);
    assert.ok(!button || button.props.disabled, "exhausted materials must not add duplicates");
  }
});

test("real product group and option add/delete save every incomplete step", async () => {
  let store = writeStore(createEmptyStore("选项草稿"));
  store.products = [emptyProduct()];
  const render = editor(() => ProductEditor({ storeId: store.id, products: store.products, materials: [], baskets: [], onChange: (products) => { store = { ...store, products }; } }));
  click(render, "展开或收起 未命名商品");
  for (const label of ["添加选项组", "添加选项", "删除选项", "删除选项组"]) {
    click(render, label);
    store = await save(store);
  }
  assert.ok(!nodes(render()).some((node) => node.type === "button" && text(node).trim() === "添加配方项"));
});

for (const label of ["配方物料", "选项配方物料"]) {
  test(`real ${label} select disables used material and rejects a forged duplicate change`, async () => {
    let store = writeStore(createEmptyStore("配方去重"));
    store.materials = ["a", "b", "c"].map((id) => ({ id, name: id, kind: "ingredient", unit: "克", unitCost: 1, lossRate: 0 }));
    const recipe = [{ materialId: "a", quantity: 1 }, { materialId: "b", quantity: 2 }];
    store.products = [{ ...emptyProduct(), recipe: structuredClone(recipe), optionGroups: [{ id: "g", name: "任选", selectCount: 1, options: [{ id: "o", name: "配菜", recipe: structuredClone(recipe) }] }] }];
    let changes = 0;
    const render = editor(() => ProductEditor({ storeId: store.id, products: store.products, materials: store.materials, baskets: [], onChange: (products) => { changes++; store = { ...store, products }; } }));
    click(render, "展开或收起 未命名商品");
    const select = () => nodes(render()).find((node) => node.type === "select" && node.props["aria-label"] === label);
    const options = nodes(select()).filter((node) => node.type === "option");
    assert.ok(!options.some((option) => option.props.value === "b" && !option.props.disabled));
    assert.ok(options.some((option) => option.props.value === "a" && !option.props.disabled));
    assert.ok(options.some((option) => option.props.value === "c" && !option.props.disabled));
    select().props.onChange({ target: { value: "b" } });
    assert.equal(changes, 0, "event handler must reject duplicate even if dispatched directly");
    select().props.onChange({ target: { value: "c" } });
    assert.equal(changes, 1);
    store = await save(store);
    const updated = label === "配方物料" ? store.products[0].recipe : store.products[0].optionGroups[0].options[0].recipe;
    assert.deepEqual(updated, [{ materialId: "c", quantity: 1 }, { materialId: "b", quantity: 2 }]);
  });
}

test("real basket add/edit/delete producers PUT partial totals", async () => {
  let store = writeStore(createEmptyStore("篮"));
  store.materials = [{ id: "m", name: "米", kind: "ingredient", unit: "克", unitCost: 1, lossRate: 0 }];
  store.products = [{ ...emptyProduct(), recipe: [{ materialId: "m", quantity: 1 }] }];
  const render = editor(() => BasketEditor({ store, onChange: (baskets) => { store = { ...store, baskets }; } }));
  click(render, "添加购物篮"); store = await save(store);
  click(render, "添加购物篮"); store = await save(store);
  const field = nodes(render()).find((node) => node.props?.id?.startsWith("basket-share-"));
  assert.ok(field);
  field.props.onChange(60); store = await save(store);
  click(render, "删除购物篮"); await save(store);
});

test("single delivery fee reference is advice only for distance pricing but updates fixed pricing", () => {
  const store = createEmptyStore("规则");
  const reference: RuleReference = { field: "merchantDeliveryFee", value: 3, unit: "元/单", sourceUrl: "https://taobao.com", fetchedAt: 1, conditions: [], confidence: "high", official: true };
  const distance = { ...store.platformRules, ...SHAOXING_CONTRACT };
  assert.deepEqual(applyReferencesToRules([reference], distance).deliveryPricing, distance.deliveryPricing);
  assert.equal(Object.hasOwn(referencesToRulesPatch([reference], distance), "deliveryPricing"), false);
  assert.deepEqual(applyReferencesToRules([reference], { ...store.platformRules, deliveryPricing: { mode: "fixed", feePerOrder: 1 } }).deliveryPricing, { mode: "fixed", feePerOrder: 3 });
});

test("distance pricing UI displays the delivery fee search suggestion", async (t) => {
  const store = createEmptyStore("参考");
  store.platformRules = { ...store.platformRules, ...SHAOXING_CONTRACT };
  const reference = { field: "merchantDeliveryFee", value: 3, unit: "元/单", sourceUrl: "https://taobao.com", fetchedAt: 1, conditions: [], confidence: "high", official: true };
  t.mock.method(globalThis, "fetch", async () => Response.json({ ok: true, references: [reference], patch: {} }));
  const render = editor(() => PlatformRulesEditor({ rules: store.platformRules, onChange: () => {} }));
  // Host the reference context's functional updater as well as Next's router.
  await click(render, "联网获取参考规则");
  assert.match(text(render()), /配送费参考.*3.*距离/);
});

test("重新推导距离分布满足条件时自动确认模型", async () => {
  let store = writeStore(deliveryStore());
  store.profile.audience = { students: 0, residents: 100, workers: 0, shoppers: 0, other: 0, confirmed: true };
  store.deliveryDemand!.poiSearch = { kinds: [], complete: true, failedPages: [], pauseReason: null, acceptedSampleAt: null };
  store.deliveryDemand!.distanceMix.confirmed = false;
  store = writeStore(store);
  const render = editor(() => DeliveryDemandPanel({ store, onChange: next => { store = typeof next === "function" ? next(store) : next; }, saveStatus: "saved" }));
  click(render, "重新推导距离分布（复用路线）");
  assert.equal(store.deliveryDemand!.distanceMix.confirmed, true);
  assert.ok((store.deliveryDemand!.analyzedAt ?? 0) > 0);
  await save(store);
});

test("有待计算路线时不自动确认模型", async () => {
  let store = writeStore(deliveryStore());
  store.profile.audience = { students: 0, residents: 100, workers: 0, shoppers: 0, other: 0, confirmed: true };
  store.deliveryDemand!.poiSearch = { kinds: [], complete: true, failedPages: [], pauseReason: null, acceptedSampleAt: null };
  store.deliveryDemand!.distanceMix.confirmed = false;
  store.deliveryDemand!.destinations = store.deliveryDemand!.destinations.map(d => ({ ...d, routeStatus: "pending", routeDistanceKm: null, routeDurationMin: null, routeFetchedAt: null, routeErrorKind: null, routeError: null, routePath: null, routeDistanceSource: null } as unknown as typeof d));
  store = writeStore(store);
  const render = editor(() => DeliveryDemandPanel({ store, onChange: next => { store = typeof next === "function" ? next(store) : next; }, saveStatus: "saved" }));
  click(render, "重新推导距离分布（复用路线）");
  assert.equal(store.deliveryDemand!.distanceMix.confirmed, false);
});

test("需求主体搜索匹配成员 POI 名并返回所属主体", () => {
  const store = deliveryStore();
  const d = store.deliveryDemand!;
  d.destinations[0] = { ...d.destinations[0], name: "绍兴大学南山校区仲申书院", kind: "students" };
  d.destinations[1] = { ...d.destinations[1], name: "绍兴大学南山校区建功书院", kind: "students" };
  d.subjects = createDemandSubjects(d.destinations);
  d.subjects = groupDemandSubjects(d, [d.subjects[0].id, d.subjects[1].id]).subjects;
  const render = editor(() => DemandSubjectEditor({ model: d, origin: store.locations[0], onChange: () => {} }));
  nodes(render()).find(n => n.props?.["aria-label"] === "搜索需求主体").props.onChange({ target: { value: "建功书院" } });
  const rendered = text(render());
  assert.match(rendered, /绍兴大学南山校区仲申书院/);
  assert.match(rendered, /匹配成员 POI/);
});

test("需求主体批量选择支持取消全选，跨类型禁用合并并显示原因", () => {
  const store = deliveryStore();
  const d = store.deliveryDemand!;
  d.destinations[0] = { ...d.destinations[0], name: "绍兴大学南山校区", kind: "students" };
  d.subjects = createDemandSubjects(d.destinations);
  const render = editor(() => DemandSubjectEditor({ model: d, origin: store.locations[0], onChange: () => {} }));
  click(render, `全选当前筛选（${d.subjects.length}）`);
  const first = nodes(render()).find(n => n.props?.["aria-label"] === "批量选择 绍兴大学南山校区");
  assert.equal(first.props.checked, true);
  const mergeBtn = nodes(render()).find(n => n.type === "button" && text(n).trim() === "合并所选同类主体");
  assert.equal(mergeBtn.props.disabled, true);
  assert.match(text(render()), /只能合并同类型主体/);
  click(render, "取消全选");
  const boxes = nodes(render()).filter(n => String(n.props?.["aria-label"] ?? "").startsWith("批量选择 "));
  assert.ok(boxes.length > 0 && boxes.every(b => b.props.checked === false));
});
