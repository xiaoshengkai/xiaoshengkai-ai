import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { randomUUID } from "node:crypto";
import type { MerchantStore } from "../merchant-takeout/lib/types";
import { completeReport, simpleProduct } from "./fixtures";

// 隔离四类真实数据（先设 env 再动态 import，与 store 测试同套路）
process.env.MERCHANT_TAKEOUT_DIR = mkdtempSync(path.join(tmpdir(), "mt-del-stores-"));
process.env.MERCHANT_TAKEOUT_REPORTS_DIR = mkdtempSync(path.join(tmpdir(), "mt-del-reports-"));
process.env.MERCHANT_TAKEOUT_SNAPSHOTS_DIR = mkdtempSync(path.join(tmpdir(), "mt-del-snapshots-"));
process.env.MERCHANT_TAKEOUT_ADVISOR_DIR = mkdtempSync(path.join(tmpdir(), "mt-del-advisor-"));

const { createStore, readStore } = await import("../merchant-takeout/lib/store");
const { writeReport, readReport } = await import("../merchant-takeout/lib/report-store");
const { createSnapshot, listSnapshots } = await import("../merchant-takeout/lib/snapshots");
const { appendAdvisorExchange, readAdvisor } = await import("../merchant-takeout/lib/advisor-store");
const { deleteStoreData } = await import("../merchant-takeout/lib/store-delete");
const { merchantTakeoutHandlers } = await import("../merchant-takeout/server/route");

test.after(() => {
  rmSync(process.env.MERCHANT_TAKEOUT_DIR!, { recursive: true, force: true });
  rmSync(process.env.MERCHANT_TAKEOUT_REPORTS_DIR!, { recursive: true, force: true });
  rmSync(process.env.MERCHANT_TAKEOUT_SNAPSHOTS_DIR!, { recursive: true, force: true });
  rmSync(process.env.MERCHANT_TAKEOUT_ADVISOR_DIR!, { recursive: true, force: true });
});

function storeWithEverything(name: string): MerchantStore {
  const s = createStore(name);
  const p = simpleProduct(s, "p1", "商品", 20, 6, 0.05, 1, 1);
  s.products = [p];
  s.baskets = [{ id: "b1", name: "篮", items: [{ productId: p.id, quantity: 1 }], orderShare: 100 }];
  writeReport(s.id, completeReport(), "hash");
  createSnapshot({
    id: randomUUID(),
    storeId: s.id,
    createdAt: Date.now(),
    label: "快照",
    input: s,
    scenarios: [],
  });
  appendAdvisorExchange(s.id, { assistant: "体检结论" });
  return s;
}

test("deleteStoreData 级联清理店铺/报告/快照/助手会话", () => {
  const a = storeWithEverything("店A");
  const b = storeWithEverything("店B"); // 干扰项：不应被误删

  const r = deleteStoreData(a.id);
  assert.equal(r.store, true);
  assert.equal(r.report, true);
  assert.equal(r.snapshots, 1);
  assert.equal(r.advisor, true);

  assert.equal(readStore(a.id), null);
  assert.equal(readReport(a.id), null);
  assert.equal(listSnapshots(a.id).length, 0);
  assert.equal(readAdvisor(a.id), null);

  // 店 B 完好
  assert.ok(readStore(b.id));
  assert.ok(readReport(b.id));
  assert.equal(listSnapshots(b.id).length, 1);
  assert.ok(readAdvisor(b.id));

  // 幂等：重复删除不抛错
  const again = deleteStoreData(a.id);
  assert.equal(again.store, false);
});

function makeDeleteReq(body: unknown | null, withBody: boolean): NextRequest {
  return new NextRequest("http://localhost/api/tools/merchant-takeout", {
    method: "DELETE",
    ...(withBody ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}),
  });
}

test("DELETE 批量：级联删除并返回明细；非法/缺失 ids 400", async () => {
  const a = storeWithEverything("批A");
  const b = storeWithEverything("批B");
  const c = storeWithEverything("批C");

  const invalid = await merchantTakeoutHandlers.DELETE(makeDeleteReq({ ids: [a.id, "not-a-uuid"] }, true));
  assert.equal(invalid.status, 400);
  assert.ok(readStore(a.id));

  const res = await merchantTakeoutHandlers.DELETE(makeDeleteReq({ ids: [a.id, b.id, c.id] }, true));
  const data = await res.json();
  assert.equal(res.status, 200);
  assert.ok(data.ok);
  assert.deepEqual(data.deleted.sort(), [a.id, b.id, c.id].sort());
  assert.equal(data.failed.length, 0);
  assert.equal(readStore(a.id), null);
  assert.equal(readStore(b.id), null);
  assert.equal(readStore(c.id), null);

  const empty = await merchantTakeoutHandlers.DELETE(makeDeleteReq({ ids: [] }, true));
  assert.equal(empty.status, 400);

  const noBody = await merchantTakeoutHandlers.DELETE(makeDeleteReq(null, false));
  assert.equal(noBody.status, 400);
});

test("DELETE 单店 ?id= 兼容：走级联删除", async () => {
  const s = storeWithEverything("单删店");
  const req = new NextRequest(`http://localhost/api/tools/merchant-takeout?id=${s.id}`, { method: "DELETE" });
  const res = await merchantTakeoutHandlers.DELETE(req);
  const data = await res.json();
  assert.equal(res.status, 200);
  assert.ok(data.ok);
  assert.equal(readStore(s.id), null);
  assert.equal(readReport(s.id), null);
});

test("DELETE 不存在：单删 404，批删全失败返回非 2xx 且 ok=false", async () => {
  const missing = randomUUID();
  const single = await merchantTakeoutHandlers.DELETE(
    new NextRequest(`http://localhost/api/tools/merchant-takeout?id=${missing}`, { method: "DELETE" }),
  );
  assert.equal(single.status, 404);
  assert.equal((await single.json()).ok, false);

  const batch = await merchantTakeoutHandlers.DELETE(makeDeleteReq({ ids: [missing, randomUUID()] }, true));
  assert.ok(batch.status >= 400);
  assert.equal((await batch.json()).ok, false);
});
