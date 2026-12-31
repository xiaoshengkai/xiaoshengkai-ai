import test from "node:test";
import assert from "node:assert/strict";
import {pollControl,validateResume} from "../../../tasks/beike-houses/control/worker.js";

const now=Date.now();
const command={id:"12345678-1234-1234-1234-123456789abc",action:"resume",status:"running",createdAt:new Date(now).toISOString(),expiresAt:new Date(now+600000).toISOString()};
test("Mac rejects foreign actions, expired and invalid commands",()=>{
  assert.doesNotThrow(()=>validateResume(command,now));
  for(const patch of [{action:"shell"},{id:";rm"},{expiresAt:new Date(now-1).toISOString()},{expiresAt:new Date(now+600001).toISOString()}]) assert.throws(()=>validateResume({...command,...patch},now));
});
test("lost ack is retried without repeating resume; interrupted command is not rerun",async()=>{
  let state=null,runs=0,acks=0,fail=true;
  const options={syncCookies:async()=>{},now:()=>now,read:()=>state,write:s=>{state=structuredClone(s);},resume:async()=>{runs++;return {resumed:true};},publish:async()=>{},remote:async(op)=>{
    if(op==="claim") return command;
    acks++;if(fail)throw new Error("offline");
  }};
  await assert.rejects(pollControl(options),/offline/);
  assert.equal(runs,1);
  fail=false;await pollControl(options);
  assert.equal(runs,1);assert.equal(acks,2);assert.equal(state.acknowledged,true);
  state={id:command.id,result:null,acknowledged:false};
  await pollControl(options);
  assert.equal(runs,1);assert.equal(state.result.ok,false);
});
test('恢复前同步Cookie；同步失败不解除暂停，错误回传网页',async()=>{
  const events=[];let ack;
  await pollControl({remote:async(op,data)=>{if(op==='claim')return command;ack=data;},read:()=>null,write:()=>{},
    syncCookies:async()=>{events.push('sync');throw new Error('Chrome未登录');},
    resume:async()=>{events.push('resume');return {resumed:true};},publish:async()=>{events.push('publish');},now:()=>now});
  assert.deepEqual(events,['sync']);assert.equal(ack.ok,false);assert.match(ack.error,/Chrome未登录/);
  events.length=0;
  await pollControl({remote:async(op)=>op==='claim'?command:undefined,read:()=>null,write:()=>{},
    syncCookies:async()=>{events.push('sync');},resume:async()=>{events.push('resume');return {resumed:true};},
    publish:async()=>{events.push('publish');},now:()=>now});
  assert.deepEqual(events,['sync','resume','publish']);
});
