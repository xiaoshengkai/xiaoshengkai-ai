import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir=fs.mkdtempSync(path.join(os.tmpdir(),'beike-baseline-'));
process.env.BEIKE_DATA_DIR=dir;
const {loadPreviousSnapshot}=await import('../../tasks/beike-houses/store.js');
const {rulesKey,summarizeDay}=await import('../../tasks/beike-houses/collection.js');
const {config}=await import('../../tasks/beike-houses/config.js');
test.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
test('跨失败日逐小区寻找完整同规则记录，零房源有效且不同规则跳过',()=>{
  fs.mkdirSync(path.join(dir,'snapshots'));
  const [a,b]=config.communities;
  const save=(date,key,communities,houses=[])=>fs.writeFileSync(path.join(dir,'snapshots',date+'.json'),JSON.stringify({date,houses,meta:{rulesKey:key,communities}}));
  save('2026-12-27',rulesKey(),{[a.id]:{complete:true,fetchedAt:'2026-12-27'},[b.id]:{complete:true,fetchedAt:'2026-12-27'}});
  save('2026-12-28',rulesKey(),{[a.id]:{complete:true,fetchedAt:'2026-12-28'},[b.id]:{complete:false}});
  save('2026-12-29','different',{[b.id]:{complete:true}});
  save('2026-12-30',rulesKey(),{[a.id]:{complete:false},[b.id]:{complete:false}});
  const previous=loadPreviousSnapshot('2026-12-31');
  assert.equal(previous.meta.communities[a.id].baselineDate,'2026-12-28');
  assert.equal(previous.meta.communities[b.id].baselineDate,'2026-12-27');
  const summary=summarizeDay({results:{[a.id]:{status:'complete',complete:true,houses:[]},[b.id]:{status:'complete',complete:true,houses:[]}}},previous,{});
  assert.ok(summary.changes);
  assert.equal(summary.baselineDate,'各小区最近完整记录');
  assert.equal(summary.meta.communities[a.id].baselineDate,'2026-12-28');
});
