import test from "node:test";
import assert from "node:assert/strict";
import {
  applyRuleSearchResult,
  createForecastConfigKey,
  isCurrentRequest,
  updateNpcRequestState,
  createRequestLock,
  sanitizeBasketPreferences,
  finishNpcRequest,
  patchBasketPreferences,
  isCurrentNpcRequest,
  mergeAppliedForecast,
} from "../merchant-takeout/lib/client-state";
import { createEmptyStore } from "../merchant-takeout/lib/defaults";
import { npcIdentitySignature } from "../merchant-takeout/lib/neighborhood";
import { applyAnnualForecast, buildAnnualMonths } from "../merchant-takeout/lib/annual-forecast";
import { applySalesAiEvidence } from "../merchant-takeout/lib/reference";

test("规则检索只覆盖规则和证据，不丢请求期间的店铺编辑", () => {
  const current = createEmptyStore("当前店名");
  current.profile.city = "杭州";
  current.platformRules.fixedServiceFee = 9;

  const next = applyRuleSearchResult(current, { commissionRate: 0.08, confirmed: false });

  assert.equal(next.profile.city, "杭州");
  assert.equal(next.platformRules.commissionRate, 0.08);
  assert.equal(next.platformRules.fixedServiceFee, 9, "未命中字段保留请求期间用户修改");
  assert.equal(next.fieldEvidence?.["platform:commissionRate"]?.appliedValue, 0.08);
});

test("删除购物篮会清理配送偏好中的悬空 id 并取消确认", () => {
  const store = createEmptyStore("偏好店");
  store.baskets = [{ id: "keep", name: "保留", items: [], orderShare: 100 }];
  store.deliveryDemand = {
    locationId: "location", radiusKm: 3, destinations: [], preferencesConfirmed: true,
    basketPreferences: {
      students: { keep: 0.6, removed: 0.4 },
      workers: { removed: 1 },
    },
  };

  const next = sanitizeBasketPreferences(store, store.baskets);

  assert.deepEqual(next.deliveryDemand?.basketPreferences, { students: { keep: 0.6 } });
  assert.equal(next.deliveryDemand?.preferencesConfirmed, false);
});

test("购物篮偏好只 patch 调用时的最新 store", () => {
  const current = createEmptyStore("请求期间改名");
  current.deliveryDemand = {
    locationId: "location", radiusKm: 3, destinations: [], preferencesConfirmed: true,
  };

  const next = patchBasketPreferences(current, { students: { basket: 1 } }, false);

  assert.equal(next.profile.name, "请求期间改名");
  assert.deepEqual(next.deliveryDemand?.basketPreferences, { students: { basket: 1 } });
  assert.equal(next.deliveryDemand?.preferencesConfirmed, false);
});

test("年度预测配置键随开业月、客群或营业时段变化", () => {
  const audience = { students: 20, workers: 20, residents: 20, shoppers: 20, other: 20, confirmed: true };
  const original = createForecastConfigKey("2027-01", audience, ["lunch"]);

  assert.notEqual(createForecastConfigKey("2027-02", audience, ["lunch"]), original);
  assert.notEqual(createForecastConfigKey("2027-01", { ...audience, students: 21 }, ["lunch"]), original);
  assert.notEqual(createForecastConfigKey("2027-01", audience, ["lunch", "dinner"]), original);
});

test("采用年度预测时只合并预测字段，保留请求期间的编辑和其他证据", () => {
  const requested = createEmptyStore("请求快照");
  const config = {
    openMonth: "2027-01",
    audience: { students: 20, workers: 20, residents: 20, shoppers: 20, other: 20, confirmed: true },
    businessHours: ["lunch" as const],
  };
  const forecast = {
    id: "forecast", createdAt: 1, sourceUpdatedAt: requested.updatedAt, config,
    months: buildAnnualMonths(requested, config), confidence: "low" as const,
    basis: [], sources: [], assumptions: [], missing: [],
  };
  const saved = {
    ...applySalesAiEvidence(applyAnnualForecast(requested, forecast)),
    updatedAt: requested.updatedAt + 10,
  };
  const current = {
    ...requested,
    profile: { ...requested.profile, name: "同期改名" },
    fieldEvidence: {
      ...requested.fieldEvidence,
      "platform:commissionRate": { source: "user" as const, status: "confirmed" as const, appliedValue: 0.08 },
      "sales:1:naturalOrders": { source: "user" as const, status: "confirmed" as const, appliedValue: 999 },
    },
  };

  const merged = mergeAppliedForecast(current, requested, saved);

  assert.equal(merged.profile.name, "同期改名");
  assert.equal(merged.sales, saved.sales);
  assert.equal(merged.annualForecast, saved.annualForecast);
  assert.equal(merged.updatedAt, saved.updatedAt);
  assert.equal(merged.fieldEvidence?.["platform:commissionRate"]?.appliedValue, 0.08);
  assert.equal(merged.fieldEvidence?.["sales:1:naturalOrders"]?.source, "ai");
});

test("采用年度预测期间无业务编辑时接受完整服务端响应", () => {
  const requested = createEmptyStore("原店");
  const saved = { ...requested, updatedAt: requested.updatedAt + 1, status: "running" as const };
  const current = { ...requested, updatedAt: requested.updatedAt + 99 };

  assert.equal(mergeAppliedForecast(current, requested, saved), saved);
});

test("只有最新 generation 可以提交异步结果", () => {
  assert.equal(isCurrentRequest(3, 3), true);
  assert.equal(isCurrentRequest(2, 3), false);
});

test("NPC 请求状态按 id 更新，不影响其他会话", () => {
  const first = updateNpcRequestState({}, "npc-a", { sending: true, error: null });
  const second = updateNpcRequestState(first, "npc-b", { sending: false, error: "失败" });

  assert.deepEqual(second["npc-a"], { sending: true, error: null });
  assert.deepEqual(second["npc-b"], { sending: false, error: "失败" });
});

test("NPC 旧请求 finally 不能清除同 id 新代次", () => {
  const states = { "npc-a": { sending: true, error: null, generation: 2 } };
  assert.equal(finishNpcRequest(states, "npc-a", 1), states);
  assert.deepEqual(finishNpcRequest(states, "npc-a", 2)["npc-a"], {
    sending: false, error: null, generation: 2,
  });
});

test("NPC 身份签名包含同 id 下的稳定身份字段", () => {
  const npc = { id: "npc-1", audience: "students" as const, label: "附近大学生", routeIndex: 0, phase: 0.25 };

  assert.notEqual(npcIdentitySignature(npc), npcIdentitySignature({ ...npc, audience: "workers", label: "附近上班族" }));
  assert.notEqual(npcIdentitySignature(npc), npcIdentitySignature({ ...npc, label: "新身份标签" }));
  assert.equal(npcIdentitySignature(npc), npcIdentitySignature({ ...npc }));
});

test("NPC 旧身份响应即使 generation 相同也不能写入", () => {
  assert.equal(isCurrentNpcRequest(2, 2, "npc-1:students", "npc-1:students"), true);
  assert.equal(isCurrentNpcRequest(2, 2, "npc-1:students", "npc-1:workers"), false);
  assert.equal(isCurrentNpcRequest(1, 2, "npc-1:workers", "npc-1:workers"), false);
});

test("请求锁拒绝同一键并发，释放后允许重试", () => {
  const lock = createRequestLock();
  assert.equal(lock.acquire("store-a"), true);
  assert.equal(lock.acquire("store-a"), false);
  lock.release("store-a");
  assert.equal(lock.acquire("store-a"), true);
});
