/**
 * 外卖开店模拟器 API
 * ============================================================================
 * GET                      → 店铺列表（updatedAt 倒序）
 * POST   { name }          → 创建店铺
 * POST   { name, copyFromId } → 快速店铺（复制 1/3/4/5 关，重置黄金选址与流量决战）
 * GET    ?id=<storeId>     → 读取单个店铺
 * PUT    ?id=<storeId>     → 更新店铺（保留 createdAt，刷新 updatedAt）
 * DELETE ?id=<storeId>     → 单店删除（级联：店铺+报告+快照+助手会话）
 * DELETE { ids: [...] }    → 批量删除（级联同上；返回 deleted/failed 明细）
 */
import { NextRequest, NextResponse } from "next/server";
import { createStore, readStore, writeStore, listStores, copyStore } from "../lib/store";
import { deleteStoreData } from "../lib/store-delete";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(req: NextRequest) {
  const id = req.nextUrl.searchParams.get("id");
  if (id) {
    const store = readStore(id);
    if (!store) return NextResponse.json({ ok: false, error: "店铺不存在" }, { status: 404 });
    return NextResponse.json({ ok: true, store });
  }
  return NextResponse.json({ ok: true, stores: listStores() });
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const name = String(body?.name || "").trim();
  if (!name) return NextResponse.json({ ok: false, error: "缺少店铺名称" }, { status: 400 });
  if (body?.copyFromId !== undefined) {
    const source = copyStore(String(body.copyFromId), name);
    if (!source) return NextResponse.json({ ok: false, error: "来源店铺不存在" }, { status: 404 });
    return NextResponse.json({ ok: true, store: source });
  }
  const store = createStore(name);
  return NextResponse.json({ ok: true, store });
}

export async function PUT(req: NextRequest) {
  const id = req.nextUrl.searchParams.get("id") || "";
  const existing = readStore(id);
  if (!existing) return NextResponse.json({ ok: false, error: "店铺不存在" }, { status: 404 });
  const body = await req.json().catch(() => ({}));
  const store = writeStore({ ...existing, ...body, id });
  return NextResponse.json({ ok: true, store });
}

export async function DELETE(req: NextRequest) {
  const id = req.nextUrl.searchParams.get("id");
  if (id) {
    // 单店删除：级联清理（店铺/报告/快照/助手会话）
    const r = deleteStoreData(id);
    return NextResponse.json({ ok: r.store, deleted: r.store ? [id] : [], failed: r.store ? [] : [id] });
  }

  // 批量删除：body { ids: [...] }，逐店级联；返回明细
  const body = await req.json().catch(() => ({}));
  const ids = Array.isArray((body as Record<string, unknown>)?.ids)
    ? ((body as Record<string, unknown>).ids as unknown[]).map(String).filter((v) => UUID_RE.test(v))
    : [];
  if (ids.length === 0) {
    return NextResponse.json({ ok: false, error: "缺少要删除的店铺 id" }, { status: 400 });
  }
  const deleted: string[] = [];
  const failed: string[] = [];
  for (const sid of new Set(ids)) {
    const r = deleteStoreData(sid);
    (r.store ? deleted : failed).push(sid);
  }
  return NextResponse.json({ ok: true, deleted, failed });
}

export const merchantTakeoutHandlers = { GET, POST, PUT, DELETE };
