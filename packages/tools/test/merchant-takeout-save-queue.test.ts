import test from "node:test";
import assert from "node:assert/strict";
import { createEmptyStore } from "../merchant-takeout/lib/defaults";
import * as saveQueue from "../merchant-takeout/client/components/save-queue";

const { createSaveQueue } = saveQueue;
const flushWithDirty = (saveQueue as typeof saveQueue & {
  flushWithDirty?: <T>(flush: () => Promise<T>, dirty: { current: boolean }) => Promise<T>;
}).flushWithDirty;
const reconcileSavedStore = (saveQueue as typeof saveQueue & {
  reconcileSavedStore?: (current: ReturnType<typeof createEmptyStore>, requested: ReturnType<typeof createEmptyStore>, saved: ReturnType<typeof createEmptyStore>) => ReturnType<typeof createEmptyStore>;
}).reconcileSavedStore;

test("保存队列串行发送，保存中变化会立即补存并使用服务端版本", async () => {
  const initial = createEmptyStore("队列店");
  const sent: Array<{ name: string; updatedAt: number }> = [];
  let releaseFirst!: () => void;
  const firstPending = new Promise<void>((resolve) => { releaseFirst = resolve; });
  const queue = createSaveQueue(async (store) => {
    sent.push({ name: store.profile.name, updatedAt: store.updatedAt });
    if (sent.length === 1) await firstPending;
    return { ...store, updatedAt: store.updatedAt + 1 };
  });

  const first = queue.flush({ ...initial, profile: { ...initial.profile, name: "第一次" } });
  queue.enqueue({ ...initial, profile: { ...initial.profile, name: "第二次" } });
  assert.equal(sent.length, 1, "首个请求未完成时不得并发发送");
  releaseFirst();
  const result = await first;

  assert.deepEqual(sent.map((item) => item.name), ["第一次", "第二次"]);
  assert.equal(sent[1].updatedAt, initial.updatedAt + 1);
  assert.equal(result.requested.profile.name, "第二次");
  assert.equal(result.saved.profile.name, "第二次");
});

test("并发 enqueue 和 flush 返回实际最后 requested/saved 配对", async () => {
  const initial = createEmptyStore("初始");
  let release!: () => void;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  let calls = 0;
  const queue = createSaveQueue(async (requested) => {
    calls += 1;
    if (calls === 1) await pending;
    return { ...requested, updatedAt: requested.updatedAt + calls };
  });
  const first = { ...initial, profile: { ...initial.profile, name: "第一次" } };
  const last = { ...initial, profile: { ...initial.profile, name: "最后一次" } };

  const flushed = queue.flush(first);
  queue.enqueue(last);
  release();

  const result = await flushed;
  assert.equal(result.requested.profile.name, "最后一次");
  assert.equal(result.requested.updatedAt, initial.updatedAt + 1);
  assert.equal(result.saved.profile.name, "最后一次");
});

test("保存响应不覆盖请求发出后、effect 入队前的新业务状态", () => {
  assert.equal(typeof reconcileSavedStore, "function");
  const requested = createEmptyStore("请求快照");
  const current = { ...requested, profile: { ...requested.profile, name: "刚修改" } };
  const saved = { ...requested, updatedAt: requested.updatedAt + 1, profile: { ...requested.profile, name: "服务端快照" } };

  assert.deepEqual(reconcileSavedStore!(requested, requested, saved), saved);
  assert.deepEqual(reconcileSavedStore!(current, requested, saved), {
    ...current,
    updatedAt: saved.updatedAt,
  });
});

test("保存失败恢复 dirty，后续可补存", async () => {
  assert.equal(typeof flushWithDirty, "function");
  const dirty = { current: false };
  await assert.rejects(() => flushWithDirty!(async () => {
    throw new Error("网络失败");
  }, dirty), /网络失败/);
  assert.equal(dirty.current, true);

  const saved = await flushWithDirty!(async () => "saved", dirty);
  assert.equal(saved, "saved");
  assert.equal(dirty.current, false);
});
