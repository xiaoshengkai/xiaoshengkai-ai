import { NextRequest, NextResponse } from 'next/server';
import { readFileSync, existsSync } from 'node:fs';
import { z } from 'zod';
import { readStore } from '../lib/store';
import { designKindSchema, designDraftSchema, initialDesignDraft } from '../lib/design';
import { readDesignState, saveDesignDraft, addDesignRecord, updateDesignRecord, publishDesignRecord, deleteDesignRecord, designAssetPath } from '../lib/design-store';
import { generateDesign } from '../lib/design-render';
import type { GetWorkflowModel } from '../lib/model';
import { parseJsonRequest, persistedDataErrorResponse } from './request';

const querySchema = z.object({ storeId: z.string().uuid(), kind: designKindSchema });
const common = { storeId: z.string().uuid(), kind: designKindSchema };
const bodySchema = z.discriminatedUnion('action', [
  z.strictObject({ ...common, action: z.literal('save'), draft: designDraftSchema, revision: z.number().int().nonnegative() }),
  z.strictObject({ ...common, action: z.literal('generate'), draft: designDraftSchema, revision: z.number().int().nonnegative() }),
  z.strictObject({ ...common, action: z.literal('rename'), id: z.string().uuid(), name: z.string().trim().min(1).max(100) }),
  z.strictObject({ ...common, action: z.literal('publish'), id: z.string().uuid() }),
  z.strictObject({ ...common, action: z.literal('delete'), id: z.string().uuid(), confirm: z.boolean() }),
]);

export function createDesignHandlers(getWorkflowModel: GetWorkflowModel, background: (task: () => Promise<void>) => void) {
  const failure = (error: unknown) => {
    const persisted = persistedDataErrorResponse(error);
    if (persisted) return persisted;
    console.error('[merchant-design] request failed', { message: error instanceof Error ? error.message : 'unknown' });
    const message = error instanceof Error ? error.message : '';
    return NextResponse.json({ ok: false, error: /已更新|请先|已有生成|未完成|撤下|画布/.test(message) ? message : '制作资料处理失败，请重试' }, { status: /已更新/.test(message) ? 409 : 400 });
  };
  return {
    GET: async (req: NextRequest) => {
      try {
        const params = Object.fromEntries(req.nextUrl.searchParams), parsed = querySchema.safeParse(params);
        if (!parsed.success) return NextResponse.json({ ok: false, error: '请求参数无效' }, { status: 400 });
        const { storeId, kind } = parsed.data, store = readStore(storeId);
        if (!store) return NextResponse.json({ ok: false, error: '店铺不存在' }, { status: 404 });
        const state = readDesignState(storeId, kind);
        if (params.id && params.format) {
          if (!z.string().uuid().safeParse(params.id).success || !['png', 'pdf'].includes(params.format)) return new NextResponse(null, { status: 400 });
          const record = state.records.find(r => r.id === params.id && r.status === 'ready');
          if (!record) return new NextResponse(null, { status: 404 });
          const format = params.format as 'png' | 'pdf', file = designAssetPath(storeId, kind, record.id, format);
          if (!existsSync(file)) return new NextResponse(null, { status: 404 });
          return new NextResponse(new Uint8Array(readFileSync(file)), { headers: { 'Content-Type': format === 'png' ? 'image/png' : 'application/pdf', 'Cache-Control': 'private, no-cache', 'X-Content-Type-Options': 'nosniff',
            ...(params.download ? { 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(record.name)}.${format}` } : {}) } });
        }
        for (const r of state.records) if (r.status === 'generating' && Date.now() - r.createdAt > 600000) updateDesignRecord(storeId, kind, r.id, { status: 'failed', error: '生成中断或超时，请重新生成' });
        return NextResponse.json({ ok: true, state: readDesignState(storeId, kind), initial: initialDesignDraft(store, kind) }, { headers: { 'Cache-Control': 'no-store' } });
      } catch (e) { return failure(e); }
    },
    POST: async (req: NextRequest) => {
      try {
        const body = await parseJsonRequest(req, bodySchema);
        if (body instanceof NextResponse) return body;
        const { storeId, kind } = body;
        if (!readStore(storeId)) return NextResponse.json({ ok: false, error: '店铺不存在' }, { status: 404 });
        if (body.action === 'save' || body.action === 'generate') {
          if (body.action === 'generate' && readDesignState(storeId, kind).records.some(r => r.status === 'generating' && Date.now() - r.createdAt < 600000)) throw new Error('已有生成任务，请等待完成');
          saveDesignDraft(storeId, kind, body.draft, body.revision);
          if (body.action === 'generate') {
            const record = addDesignRecord(storeId, kind);
            background(() => generateDesign(storeId, kind, record, getWorkflowModel));
          }
        } else if (body.action === 'publish') {
          for (const format of ['png', 'pdf'] as const) if (!existsSync(designAssetPath(storeId, kind, body.id, format))) throw new Error('记录未完成，不能发布');
          publishDesignRecord(storeId, kind, body.id);
        } else if (body.action === 'rename') updateDesignRecord(storeId, kind, body.id, { name: body.name });
        else deleteDesignRecord(storeId, kind, body.id, body.confirm);
        return NextResponse.json({ ok: true, state: readDesignState(storeId, kind) });
      } catch (e) { return failure(e); }
    },
  };
}
