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
import { createEmptyStore } from "../merchant-takeout/lib/defaults";
import { SHAOXING_CONTRACT } from "../merchant-takeout/lib/platform";
import { applyReferencesToRules, referencesToRulesPatch, type RuleReference } from "../merchant-takeout/lib/rule-search";

process.env.MERCHANT_TAKEOUT_DIR = mkdtempSync(path.join(tmpdir(), "mt-ui-put-"));
const { writeStore } = await import("../merchant-takeout/lib/store");
const { PUT, GET } = await import("../merchant-takeout/server/route");
test.after(() => rmSync(process.env.MERCHANT_TAKEOUT_DIR!, { recursive: true, force: true }));

// Exercise the real JSX event producers without a DOM; only React hooks/router are hosted here.
function editor(render: () => React.ReactNode) {
  const state: any[] = [];
  return () => {
    const internals = (React as any).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
    const previous = internals.H;
    let index = 0;
    internals.H = {
      useState(initial: any) { const i = index++; if (!(i in state)) state[i] = initial; return [state[i], (value: any) => { state[i] = typeof value === "function" ? value(state[i]) : value; }]; },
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
