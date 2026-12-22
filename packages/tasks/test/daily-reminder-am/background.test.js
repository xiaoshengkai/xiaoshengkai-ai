import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

test("pause polling notifies once across worker restarts; failure stays retryable; no learning alarms", async () => {
  const source=fs.readFileSync(new URL("../../tasks/daily-reminder-am/extension/background.js",import.meta.url),"utf8");
  const stored={}, notifications=[], alarms=[], tabs=[];
  let fail=false;
  const chrome={
    storage:{local:{get:async keys=>Object.fromEntries(keys.map(k=>[k,stored[k]])),set:async value=>Object.assign(stored,value)}},
    alarms:{create:async(name)=>alarms.push(name),clear:async()=>true,onAlarm:{addListener(){}}},
    runtime:{onInstalled:{addListener(){}},onStartup:{addListener(){}},onMessage:{addListener(){}}},
    notifications:{create:async(id,options)=>{if(fail)throw new Error("notifications disabled"); notifications.push({id,options});},getPermissionLevel:async()=>"granted",onClicked:{addListener(fn){this.fn=fn;}}},
    tabs:{create:async value=>tabs.push(value)},
  };
  let pause={code:"CAPTCHA",reason:"平台要求安全验证",at:"2026-12-22T10:00:00Z"};
  const start=()=>{
    const context=vm.createContext({chrome,console,URL,AbortSignal,fetch:async()=>({ok:true,text:async()=>`<script id="payload" type="application/json">${JSON.stringify({status:{ok:!pause,at:pause?.at,error:pause?.reason},pause})}</script>`})});
    vm.runInContext(source,context);
    return context;
  };
  let context=start();
  await vm.runInContext("checkPause()",context);
  assert.equal(notifications.length,1);
  assert.match(notifications[0].options.message,/安全验证/);
  context=start();
  await vm.runInContext("checkPause()",context);
  assert.equal(notifications.length,1);
  pause={...pause,at:"2026-12-23T10:00:00Z"};
  fail=true;
  await vm.runInContext("checkPause()",context);
  assert.match(stored.lastError,/notifications disabled/);
  fail=false;
  await vm.runInContext("checkPause()",context);
  assert.equal(notifications.length,2);
  await chrome.notifications.onClicked.fn(notifications.at(-1).id);
  assert.equal(tabs[0].url,"http://118.89.25.12:4321/ai/tasks/beike-houses");
  assert.ok(alarms.every(a=>a==="beike-pause-poll"));
});
