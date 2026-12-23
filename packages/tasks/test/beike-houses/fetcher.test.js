import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { acquireRunLock } from "../../tasks/beike-houses/run-lock.js";

test("HTTP classification never falls back; redirects counted, malformed pages not empty success", () => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"beike-fetch-"));
  try {
    fs.writeFileSync(path.join(dir,"cookies.json"),'{"version":2,"cookies":[]}');
    execFileSync(process.execPath,["--input-type=module","-e",`
      import assert from "node:assert/strict";
      import {fetchCommunity} from ${JSON.stringify(new URL("../../tasks/beike-houses/fetcher.js",import.meta.url).href)};
      let requests=0, time=2000000000000;
      const c={id:"123",priceMax:105,minRooms:3};
      const run=(fetchImpl,budget=10)=>fetchCommunity(c,budget,()=>requests++,{fetchImpl,sleep:async ms=>{time+=ms},now:()=>time});
      for(const [status,code] of [[403,"FORBIDDEN"],[429,"RATE_LIMIT"],[401,"LOGIN_WALL"],[503,"SERVER"]]) {
        const before=requests;
        await assert.rejects(run(async()=>new Response("",{status,headers:{"retry-after":"120"}})),e=>e.code===code);
        assert.equal(requests,before+1);
      }
      await assert.rejects(run(async()=>new Response("<title>安全验证</title>")),e=>e.code==="CAPTCHA");
      await assert.rejects(run(async()=>new Response("unknown html")),e=>e.code==="PARSE");
      let hops=0;
      await assert.rejects(run(async()=>{hops++; return new Response("",{status:302,headers:{location:"/ershoufang/c123/"}})},1),e=>e.code==="BUDGET");
      assert.equal(hops,1);
      const result=await run(async url=>{
        assert.ok(!url.includes("p1p2"));
        assert.equal(new URL(url).pathname,"/ershoufang/c123/");
        return new Response('<ul class="sellListContent"></ul>');
      });
      assert.equal(result.complete,true);
      assert.deepEqual(result.houses,[]);
    `],{env:{...process.env,BEIKE_DATA_DIR:dir},stdio:"pipe"});
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
});

test("lock rejects live owner and releases after an early return", () => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"beike-lock-"));
  try {
    const release=acquireRunLock(dir);
    assert.throws(()=>acquireRunLock(dir),/正在执行/);
    release();
    const again=acquireRunLock(dir);
    again();
    assert.equal(fs.existsSync(path.join(dir,".run.lock")),false);
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
});

test("entry persists pause across days and can finalize/publish without website requests", {skip:process.platform!=="darwin"}, () => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"beike-run-"));
  try {
    fs.writeFileSync(path.join(dir,"cookies.json"),'{"version":2,"cookies":[]}');
    const env={...process.env,BEIKE_DATA_DIR:dir,BEIKE_DASHBOARD_FILE:path.join(dir,"dashboard.html")};
    delete env.DEPLOY_TARGET;
    execFileSync(process.execPath,["--input-type=module","-e",`
      import assert from "node:assert/strict";
      import fs from "node:fs";
      import path from "node:path";
      import { run } from ${JSON.stringify(new URL("../../tasks/beike-houses/index.js",import.meta.url).href)};
      let calls=0;
      globalThis.fetch=async()=>{ calls++; return new Response("",{status:403}); };
      const first=await run({now:new Date("2026-12-22T10:00:00+08:00")});
      assert.equal(first.paused.code,"FORBIDDEN");
      assert.equal(calls,1);
      await run({now:new Date("2026-12-22T22:00:00+08:00")});
      await run({now:new Date("2026-12-23T10:00:00+08:00")});
      assert.equal(calls,1);
      const root=process.env.BEIKE_DATA_DIR;
      const snap=JSON.parse(fs.readFileSync(path.join(root,"snapshots/2026-12-22.json")));
      assert.equal(snap.meta.final,true);
      assert.equal(snap.meta.complete,false);
      assert.equal(Object.keys(snap.meta.communities).length,25);
      assert.equal(fs.existsSync(path.join(root,".run.lock")),false);
      await run({now:new Date("2026-12-23T10:01:00+08:00"),resume:true});
      assert.equal(calls,1);
      await run({now:new Date("2026-12-23T10:02:00+08:00"),publishOnly:true});
      assert.equal(calls,1);
      assert.match(fs.readFileSync(process.env.BEIKE_DASHBOARD_FILE,"utf8"),/查看 25 个小区的更新明细/);
    `],{env,stdio:"pipe",timeout:20000});
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
});
