import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSubjectEvidence } from '../merchant-takeout/lib/subject-evidence';

test('规模候选必须有真实正文逐字引用和数值，未找到保持空',()=>{
  const row={value:800,unit:'households',metric:'occupied-households',scope:'绍兴皋埠秦家新区二区',date:'2025',sourceUrl:'https://example.com/a',quote:'秦家新区二区已入住800户'};
  const source={url:row.sourceUrl,text:`资料：${row.quote}。`};
  assert.equal(parseSubjectEvidence(JSON.stringify({candidates:[row]}),[source]).length,1);
  assert.deepEqual(parseSubjectEvidence(JSON.stringify({candidates:[{...row,value:999}]}),[source]),[]);
  assert.deepEqual(parseSubjectEvidence(JSON.stringify({candidates:[{...row,sourceUrl:'https://fake.example/a'}]}),[source]),[]);
  assert.deepEqual(parseSubjectEvidence(JSON.stringify({candidates:[]}),[source]),[]);
  assert.throws(()=>parseSubjectEvidence(JSON.stringify({candidates:[{...row,sourceUrl:'javascript:alert(1)'}]}),[source]));
});
