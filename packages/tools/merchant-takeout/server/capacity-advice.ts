import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { readStore } from '../lib/store';
import { forecastEvidenceKey } from '../lib/forecast-utils';
import { generateCapacityAdvice } from '../lib/capacity-advice';
import { marketCapacity } from '../lib/market-capacity';
import type { GetWorkflowModel } from '../lib/model';
import { parseJsonRequest, withPersistedDataErrors } from './request';

const requestSchema = z.strictObject({ storeId: z.string().uuid(), evidenceKey: z.string().min(1) });
export function createCapacityAdviceHandlers(getWorkflowModel: GetWorkflowModel, generate = generateCapacityAdvice) {
  return { POST: withPersistedDataErrors(async (req: NextRequest) => {
    const body = await parseJsonRequest(req, requestSchema);
    if (body instanceof NextResponse) return body;
    const store = readStore(body.storeId);
    if (!store) return NextResponse.json({ ok: false, error: '店铺不存在' }, { status: 404 });
    const key = forecastEvidenceKey(store);
    if (key !== body.evidenceKey) return NextResponse.json({ ok: false, error: '编辑尚未保存或资料已变化，请保存后重新估算。' }, { status: 409 });
    if (store.profile.marketCapacity?.mode !== 'capacity' || marketCapacity(store).total <= 0) return NextResponse.json({ ok: false, error: '请启用容量模式并先核对区域有效需求。' }, { status: 400 });
    try {
      const advice = await generate(store, getWorkflowModel);
      const current = readStore(body.storeId);
      if (!current || forecastEvidenceKey(current) !== key) return NextResponse.json({ ok: false, error: '估算期间资料发生变化，请重新估算。' }, { status: 409 });
      return NextResponse.json({ ok: true, advice, evidenceKey: key });
    } catch (e) {
      console.error('[merchant-takeout] capacity-advice', e instanceof Error ? e.message : String(e));
      return NextResponse.json({ ok: false, error: 'AI份额估算失败，原参数未修改，请重试或手工填写。' }, { status: 502 });
    }
  }) };
}
