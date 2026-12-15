/**
 * 外卖开店模拟器 API
 * ============================================================================
 * GET                      → 店铺列表摘要（updatedAt 倒序；完整店铺走 ?id）
 * POST   { name }          → 创建店铺
 * POST   { name, copyFromId } → 快速店铺（复制 1/3/4/5 关，重置黄金选址与流量决战）
 * GET    ?id=<storeId>     → 读取单个店铺
 * PUT    ?id=<storeId>     → 更新店铺（保留 createdAt，刷新 updatedAt）
 * DELETE ?id=<storeId>     → 单店删除（级联：店铺+报告+快照+助手会话）
 * DELETE { ids: [...] }    → 批量删除（级联同上；返回 deleted/failed 明细）
 */
import { NextRequest, NextResponse } from "next/server";
import { readStore, writeStore, listStoreSummaries, listStores, copyStore, StoreConflictError } from "../lib/store";
import { marketReview } from '../lib/market-review';
import { createEmptyStore } from "../lib/defaults";
import { deleteStoreData } from "../lib/store-delete";
import { merchantStoreV5Schema } from "../lib/schema";
import { z } from "zod";
import { parseJsonRequest, jsonResponse, withPersistedDataErrors } from "./request";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const storeSchema = merchantStoreV5Schema;
const invalidStore = (details: unknown) => NextResponse.json({ ok: false, error: "店铺数据无效", details }, { status: 400 });
const createSchema = z.strictObject({
  name: z.string().trim().min(1),
  profile: merchantStoreV5Schema.shape.profile.partial().optional(),
  platformRules: merchantStoreV5Schema.shape.platformRules.partial().optional(),
});
const copySchema = z.strictObject({ name: z.string().trim().min(1), copyFromId: z.string().regex(UUID_RE) });
const postSchema = z.union([copySchema, createSchema]);
const deleteManySchema = z.strictObject({ ids: z.array(z.string().regex(UUID_RE)).min(1) });

export async function GET(req: NextRequest) {
  const started = performance.now();
  if (req.nextUrl.searchParams.get('view') === 'market-review') return jsonResponse(req, { ok: true, stores: listStores().map(marketReview) });
  const id = req.nextUrl.searchParams.get("id");
  if (id) {
    const store = readStore(id);
    if (!store) return NextResponse.json({ ok: false, error: "店铺不存在" }, { status: 404 });
    const etag = `"merchant-v8:${store.id}:${store.updatedAt}"`;
    const headers = { ETag: etag, 'Cache-Control': 'private, no-cache', 'Server-Timing': `store;dur=${(performance.now() - started).toFixed(1)}` };
    if (req.headers.get('if-none-match') === etag) return new NextResponse(null, { status: 304, headers });
    return jsonResponse(req, { ok: true, store }, { headers });
  }
  return jsonResponse(req, { ok: true, stores: listStoreSummaries() });
}

export async function POST(req: NextRequest) {
  const body = await parseJsonRequest(req, postSchema);
  if (body instanceof NextResponse) return body;
  const name = body.name;
  if ("copyFromId" in body) {
    const source = copyStore(body.copyFromId, name);
    if (!source) return NextResponse.json({ ok: false, error: "来源店铺不存在" }, { status: 404 });
    return NextResponse.json({ ok: true, store: source });
  }
  const base = createEmptyStore(name);
  const candidate = storeSchema.safeParse({
    ...base,
    profile: { ...base.profile, ...(body.profile ?? {}), name },
    platformRules: { ...base.platformRules, ...(body.platformRules ?? {}) },
  });
  if (!candidate.success) return NextResponse.json({ ok: false, error: "店铺数据无效" }, { status: 400 });
  const store = writeStore(candidate.data);
  return NextResponse.json({ ok: true, store });
}

export async function PUT(req: NextRequest) {
  const id = req.nextUrl.searchParams.get("id") || "";
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "JSON 格式无效" }, { status: 400 });
  }
  const parsedBody = merchantStoreV5Schema.safeParse(body);
  if (!parsedBody.success) return invalidStore(parsedBody.error.issues);
  if (parsedBody.data.id !== id) return invalidStore([{ path: ["id"], message: "body id 必须与 URL id 一致" }]);
  const existing = readStore(id);
  if (!existing) return NextResponse.json({ ok: false, error: "店铺不存在" }, { status: 404 });
  const expectedUpdatedAt = parsedBody.data.updatedAt;
  const next = { ...parsedBody.data, createdAt: existing.createdAt };
  if (next.deliveryDemand?.distanceMix.confirmed) {
    const { applyDeliveryAnalysis, poiSearchBlocksConfirm } = await import("../lib/delivery-demand");
    if (poiSearchBlocksConfirm(next.deliveryDemand.poiSearch)) return invalidStore([{ path: ["deliveryDemand", "poiSearch"], message: "POI 搜索不完整时确认需先接受样本" }]);
    try {
      const d = next.deliveryDemand;
      const { capacityFlow } = await import('../lib/demand-flow');
      const flow = next.profile.marketCapacity?.mode === 'capacity' ? capacityFlow(next) : undefined;
      const derived = applyDeliveryAnalysis(next, d.locationId, d.radiusKm, d.destinations, d.distanceMix, d.analyzedAt ?? Date.now(), d.subjects, flow).deliveryDemand!.distanceMix;
      if (JSON.stringify(derived) !== JSON.stringify(d.distanceMix)) return invalidStore([{ path: ["deliveryDemand", "distanceMix"], message: "确认前必须按当前主体重新推导距离分布" }]);
    } catch { return invalidStore([{ path: ["deliveryDemand"], message: "确认分析需要已确认客群与有效主体规模" }]); }
  }
  try {
    return jsonResponse(req, { ok: true, store: writeStore(next, expectedUpdatedAt) });
  } catch (error) {
    if (error instanceof StoreConflictError) {
      return NextResponse.json({ ok: false, error: error.message }, { status: 409 });
    }
    throw error;
  }
}

export async function DELETE(req: NextRequest) {
  const id = req.nextUrl.searchParams.get("id");
  if (id) {
    // 单店删除：级联清理（店铺/报告/快照/助手会话）
    const r = deleteStoreData(id);
    return NextResponse.json(
      { ok: r.store, deleted: r.store ? [id] : [], failed: r.store ? [] : [id] },
      { status: r.store ? 200 : 404 },
    );
  }

  // 批量删除：body { ids: [...] }，逐店级联；返回明细
  const body = await parseJsonRequest(req, deleteManySchema);
  if (body instanceof NextResponse) return body;
  const deleted: string[] = [];
  const failed: string[] = [];
  for (const sid of new Set(body.ids)) {
    const r = deleteStoreData(sid);
    (r.store ? deleted : failed).push(sid);
  }
  return NextResponse.json({ ok: deleted.length > 0, deleted, failed }, { status: deleted.length > 0 ? 200 : 404 });
}

export const merchantTakeoutHandlers = {
  GET: withPersistedDataErrors(GET), POST: withPersistedDataErrors(POST),
  PUT: withPersistedDataErrors(PUT), DELETE: withPersistedDataErrors(DELETE),
};
