import test from "node:test";
import assert from "node:assert/strict";
import {verifyCommunity} from "../../tasks/beike-houses/verify.js";

test("manual verification requires risk confirmation, honors retry-after and daily budget",async()=>{
  const day={requests:0,results:{},paused:{code:"CAPTCHA",reason:"verification"}};
  const options={save(){},fetchCommunity(){assert.fail("must not request");}};
  await assert.rejects(verifyCommunity(day,options),/confirm-risk-resolved/);
  day.paused.retryAfter="2099-01-01T00:00:00Z";
  await assert.rejects(verifyCommunity(day,{...options,confirmed:true}),/至少等待/);
  day.paused.retryAfter=null;
  day.requests=60;
  await assert.rejects(verifyCommunity(day,{...options,confirmed:true}),/预算/);
});

test("single page verification persists observation but does not resume global collection",async()=>{
  const paused={code:"CAPTCHA",reason:"old pause"};
  const day={requests:2,results:{},paused};
  let calls=0,saves=0;
  const result=await verifyCommunity(day,{confirmed:true,save(){saves++;},fetchCommunity:async(c,budget,onRequest)=>{
    calls++; assert.equal(budget,1);onRequest({count:1});
    return {houses:[],complete:true,httpStatus:200,parsedCount:0,fetchedAt:"2026-12-22T10:00:00Z"};
  }});
  assert.equal(calls,1);assert.ok(saves>=3);assert.equal(day.requests,3);
  assert.equal(result.ok,true);assert.equal(result.matchedCount,0);assert.equal(day.paused,paused);
  assert.equal(day.results[result.communityId].status,"complete");
});

test("verification stops on risk and preserves earlier successful data",async()=>{
  const old={status:"complete",houses:[{id:"keep"}]};
  const day={requests:0,results:{"8709129468559250":old}};
  const result=await verifyCommunity(day,{save(){},fetchCommunity:async(c,b,onRequest)=>{
    onRequest({count:1});throw Object.assign(new Error("captcha"),{code:"CAPTCHA"});
  }});
  assert.equal(result.ok,false);assert.equal(day.requests,1);
  assert.equal(day.paused.code,"CAPTCHA");assert.equal(day.results[result.communityId],old);
});
