import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { NextRequest } from "next/server";

process.env.MERCHANT_TAKEOUT_DIR = mkdtempSync(path.join(tmpdir(), "mt-gzip-stores-"));

const { createStore } = await import("../merchant-takeout/lib/store");
const { merchantTakeoutHandlers } = await import("../merchant-takeout/server/route");

test.after(() => {
  rmSync(process.env.MERCHANT_TAKEOUT_DIR!, { recursive: true, force: true });
});

test("GET ?id 带 accept-encoding: gzip 返回 gzip，且解压后是完整店铺", async () => {
  const store = createStore("压缩店");
  const url = `http://localhost/api/tools/merchant-takeout?id=${store.id}`;
  const res = await merchantTakeoutHandlers.GET(new NextRequest(url, { headers: { "accept-encoding": "gzip" } }));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-encoding"), "gzip");
  const raw = Buffer.from(await res.arrayBuffer());
  const parsed = JSON.parse(gunzipSync(raw).toString("utf8"));
  assert.equal(parsed.ok, true);
  assert.equal(parsed.store.id, store.id);
  assert.equal(parsed.store.profile.name, "压缩店");
});

test("GET ?id 无 accept-encoding 返回明文 JSON", async () => {
  const store = createStore("明文店");
  const url = `http://localhost/api/tools/merchant-takeout?id=${store.id}`;
  const res = await merchantTakeoutHandlers.GET(new NextRequest(url));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-encoding"), null);
  const parsed = await res.json();
  assert.equal(parsed.ok, true);
  assert.equal(parsed.store.profile.name, "明文店");
});

test("GET 列表带 gzip 返回 gzip，解压后为摘要", async () => {
  const store = createStore("列表压缩店");
  const res = await merchantTakeoutHandlers.GET(new NextRequest("http://localhost/api/tools/merchant-takeout", { headers: { "accept-encoding": "gzip" } }));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-encoding"), "gzip");
  const parsed = JSON.parse(gunzipSync(Buffer.from(await res.arrayBuffer())).toString("utf8"));
  assert.ok(parsed.stores.some((s: { id: string }) => s.id === store.id));
});
