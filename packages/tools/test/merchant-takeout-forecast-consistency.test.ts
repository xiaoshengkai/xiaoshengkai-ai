import test from 'node:test';
import assert from 'node:assert/strict';
import { monthlyAudienceMix } from '../merchant-takeout/lib/seasonality';
import { createEmptyStore } from '../merchant-takeout/lib/defaults';
import { forecastEvidenceKey } from '../merchant-takeout/lib/forecast-utils';
import { buildAnnualMonths, applyAnnualForecast, predictAnnualForecast } from '../merchant-takeout/lib/annual-forecast';
import { mkdtempSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NextRequest } from 'next/server';

test('暑假学生份额下降，份额守恒且不改变总订单',()=>{
  const base={students:51,residents:41,workers:7,shoppers:1,other:0,confirmed:true};
  const summer=monthlyAudienceMix(base,8), school=monthlyAudienceMix(base,9);
  assert.ok(summer.students<school.students);
  for(const mix of [summer,school])assert.ok(Math.abs(mix.students+mix.residents+mix.workers+mix.shoppers+mix.other-100)<1e-9);
  assert.equal(base.students,51);
});

test('采用允许无关保存后的新版本，重复采用幂等，真正输入变化拒绝',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'forecast-cas-'));process.env.MERCHANT_TAKEOUT_DIR=dir;
  try {
    const {writeStore,readStore}=await import('../merchant-takeout/lib/store');
    const {createSalesPredictionHandlers}=await import('../merchant-takeout/server/sales-prediction');
    let s=createEmptyStore('保存测试');s.profile.openMonth='2027-03';s.profile.audience={students:50,residents:50,workers:0,shoppers:0,other:0,confirmed:true};s.profile.businessHours=['lunch'];
    s=writeStore(s);
    const f=await predictAnnualForecast(s,{openMonth:s.profile.openMonth,audience:s.profile.audience,businessHours:s.profile.businessHours});
    s=writeStore({...s,profile:{...s.profile,name:'仅改店名'}},s.updatedAt);
    const handlers=createSalesPredictionHandlers(()=>{throw new Error('不调用模型');});
    const send=(forecast:typeof f)=>handlers.POST(new NextRequest('http://localhost/api/tools/merchant-takeout/sales-prediction',{method:'POST',body:JSON.stringify({storeId:s.id,forecast,apply:true})}));
    const first=await send(f);assert.equal(first.status,200,JSON.stringify(await first.json()));
    const version=readStore(s.id)!.updatedAt;
    assert.equal((await send(f)).status,200);assert.equal(readStore(s.id)!.updatedAt,version);
    const current=readStore(s.id)!;const next={...f,id:'different-forecast'};
    writeStore({...current,profile:{...current.profile,promotionBudgetCap:999}},current.updatedAt);
    assert.equal((await send(next)).status,409);
  } finally {rmSync(dir,{recursive:true,force:true});delete process.env.MERCHANT_TAKEOUT_DIR;}
});
test('保存时间及店名不使预测依据改变，客群变化会改变',()=>{
  const s=createEmptyStore('A');const key=forecastEvidenceKey(s);
  assert.equal(forecastEvidenceKey({...s,updatedAt:s.updatedAt+100,profile:{...s.profile,name:'B'}}),key);
  assert.notEqual(forecastEvidenceKey({...s,profile:{...s.profile,audience:{...s.profile.audience,students:1}}}),key);
});
test('重新采用按自然月保留手工活动和参考备注',async()=>{
  const s=createEmptyStore('A');s.profile.openMonth='2027-03';s.profile.audience={students:50,residents:50,workers:0,shoppers:0,other:0,confirmed:true};
  const config={openMonth:s.profile.openMonth,audience:s.profile.audience,businessHours:['lunch' as const]};
  const f=await predictAnnualForecast(s,config);
  s.sales=f.months.map(m=>({monthIndex:m.monthIndex,calendarMonth:m.calendarMonth,naturalOrders:10,promotionOrders:0,promotionBudget:0,activities:{list:[],stackOrder:[]},naturalOrdersReference:'人工备注'}));
  const applied=applyAnnualForecast(s,f);
  assert.deepEqual(applied.sales[0].activities,{list:[],stackOrder:[]});assert.equal(applied.sales[0].naturalOrdersReference,'人工备注');
});
