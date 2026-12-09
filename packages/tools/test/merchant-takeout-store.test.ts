import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// ponytail: MERCHANT_TAKEOUT_DIR 测试缝隙，隔离真实 data/merchant-takeout
process.env.MERCHANT_TAKEOUT_DIR = mkdtempSync(path.join(tmpdir(), "merchant-takeout-"));

const { createStore, readStore, writeStore, listStores, deleteStore, StoreConflictError } = await import(
  "../merchant-takeout/lib/store"
);
const { buildAnnualMonths } = await import("../merchant-takeout/lib/annual-forecast");

test.after(() => {
  rmSync(process.env.MERCHANT_TAKEOUT_DIR!, { recursive: true, force: true });
});

test("create → read 往返一致，默认 status=simulation", () => {
  const s = createStore("我的小店");
  const read = readStore(s.id);
  assert.ok(read);
  assert.equal(read.id, s.id);
  assert.equal(read.profile.name, "我的小店");
  assert.equal(read.status, "simulation");
  assert.equal(read.createdAt, s.createdAt);
});

test("write 保留 createdAt、刷新 updatedAt", () => {
  const s = createStore("店A");
  const first = readStore(s.id)!;
  const firstCreated = first.createdAt;

  // 传脏 createdAt/updatedAt，验证 writeStore 保留已有 createdAt、忽略传入的旧 updatedAt
  writeStore({ ...first, createdAt: 1, updatedAt: 1, profile: { ...first.profile, name: "改名" } });

  const second = readStore(s.id)!;
  assert.equal(second.profile.name, "改名");
  assert.equal(second.createdAt, firstCreated);
  assert.ok(second.updatedAt > 1);
});

test("writeStore 在真正写入前执行 CAS，连续保存使用服务端新版本", () => {
  const original = createStore("CAS 店");
  const first = writeStore(
    { ...original, profile: { ...original.profile, name: "第一次" } },
    original.updatedAt,
  );
  const second = writeStore(
    { ...first, profile: { ...first.profile, name: "第二次" } },
    first.updatedAt,
  );

  assert.equal(readStore(original.id)?.profile.name, "第二次");
  assert.throws(
    () => writeStore({ ...original, profile: { ...original.profile, name: "过期覆盖" } }, original.updatedAt),
    StoreConflictError,
  );
  assert.equal(readStore(original.id)?.updatedAt, second.updatedAt);
});

test("list 按 updatedAt 倒序", async () => {
  const a = createStore("A");
  await new Promise((r) => setTimeout(r, 10));
  const b = createStore("B");
  const list = listStores().filter((s) => s.id === a.id || s.id === b.id);
  assert.equal(list[0].id, b.id);
  assert.equal(list[1].id, a.id);
});

test("delete 删除后 read 返回 null", () => {
  const s = createStore("待删");
  assert.equal(readStore(s.id)?.id, s.id);
  assert.equal(deleteStore(s.id), true);
  assert.equal(readStore(s.id), null);
  assert.equal(deleteStore(s.id), false);
});

test("非法 id 被拒绝（非 UUID）", () => {
  const s = createStore("合法");
  assert.equal(readStore("not-a-uuid"), null);
  assert.throws(() => writeStore({ ...s, id: "not-a-uuid" }), /非法/);
  assert.equal(deleteStore("not-a-uuid"), false);
});

test("路径穿越被拒绝", () => {
  const s = createStore("合法");
  const traversal = "../../../etc/passwd";
  assert.equal(readStore(traversal), null);
  assert.throws(() => writeStore({ ...s, id: traversal }));
  assert.equal(deleteStore(traversal), false);
});

test("normalizeStore 为缺 ID 人员补稳定 ID 且幂等", () => {
  const s = createStore("人员店");
  const legacy = {
    ...s,
    dataVersion: 1,
    staffing: {
      base: [{ role: "老板", count: 1, monthlySalary: 8000 }],
      tiers: [{ minMonthlyOrders: 1000, members: [{ role: "打包", count: 1, monthlySalary: 5000 }] }],
    },
  };
  const p = path.join(process.env.MERCHANT_TAKEOUT_DIR!, `${s.id}.json`);
  writeFileSync(p, JSON.stringify(legacy));

  const first = readStore(s.id)!;
  const bossId = first.staffing.base[0].id;
  const tierId = first.staffing.tiers[0].members[0].id;
  assert.ok(bossId, "基础人员应有 id");
  assert.ok(tierId, "阶梯人员应有 id");
  assert.equal(first.dataVersion, 4);
  const persisted = readFileSync(p, "utf8");
  assert.equal(JSON.parse(persisted).staffing.base[0].id, bossId, "readStore 应回写迁移结果");

  const second = readStore(s.id)!;
  assert.equal(second.staffing.base[0].id, bossId, "重读后 id 稳定");
  assert.equal(second.staffing.tiers[0].members[0].id, tierId);
  assert.equal(readFileSync(p, "utf8"), persisted, "已规范化数据不应重复写盘");
});

test("listStores 回写迁移且已规范化列表不重复写盘", () => {
  const s = createStore("列表迁移店");
  const p = path.join(process.env.MERCHANT_TAKEOUT_DIR!, `${s.id}.json`);
  writeFileSync(p, JSON.stringify({
    ...s,
    dataVersion: 1,
    staffing: { base: [{ role: "老板", count: 1, monthlySalary: 8000 }], tiers: [] },
  }));

  const first = listStores().find((store) => store.id === s.id)!;
  const persisted = readFileSync(p, "utf8");
  assert.ok(first.staffing.base[0].id);
  assert.equal(JSON.parse(persisted).dataVersion, 4);

  listStores();
  assert.equal(readFileSync(p, "utf8"), persisted);
});

test("normalizeStore 保留缺 sourceUpdatedAt 的旧年度预测并标记为必然过期", () => {
  const s = createStore("旧预测店");
  const p = path.join(process.env.MERCHANT_TAKEOUT_DIR!, `${s.id}.json`);
  const config = {
    openMonth: "2027-01",
    audience: { students: 20, workers: 20, residents: 20, shoppers: 20, other: 20, confirmed: true },
    businessHours: ["lunch" as const],
  };
  writeFileSync(p, JSON.stringify({
    ...s,
    annualForecast: {
      id: "legacy", createdAt: Date.now(), config, months: buildAnnualMonths(s, config),
      confidence: "low", basis: [], sources: [], assumptions: [], missing: [],
    },
  }));

  assert.equal(readStore(s.id)?.annualForecast?.id, "legacy");
  assert.equal(readStore(s.id)?.annualForecast?.sourceUpdatedAt, 0);
  assert.equal(JSON.parse(readFileSync(p, "utf8")).annualForecast.sourceUpdatedAt, 0);
});
