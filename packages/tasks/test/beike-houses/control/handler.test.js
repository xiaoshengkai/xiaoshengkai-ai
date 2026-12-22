import test from "node:test";
import assert from "node:assert/strict";
import { handleBeikeControl } from "../../../tasks/beike-houses/control/handler.js";

test("control POST rejects missing/cross origin and unsupported payloads before queuing",async()=>{
  for(const headers of [{},{origin:"https://other.example"},{origin:"https://app.example","sec-fetch-site":"cross-site"}]) {
    const response=await handleBeikeControl({request:new Request("https://app.example/api/tasks/beike-control",{method:"POST",headers,body:JSON.stringify({action:"resume"})})});
    assert.equal(response.status,403);
  }
  const response=await handleBeikeControl({request:new Request("https://app.example/api/tasks/beike-control",{method:"POST",headers:{origin:"https://app.example"},body:JSON.stringify({action:"shell"})})});
  assert.equal(response.status,400);
});

test("production origin validation uses configured public URL behind internal proxy",async(t)=>{
  const oldEnv=process.env.NODE_ENV,oldBase=process.env.PUBLIC_BASE;
  t.after(()=>{if(oldEnv===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=oldEnv;if(oldBase===undefined)delete process.env.PUBLIC_BASE;else process.env.PUBLIC_BASE=oldBase;});
  process.env.NODE_ENV="production";
  process.env.PUBLIC_BASE="https://public.example";
  // Invalid action deliberately stops before disk writes; 400 proves origin accepted.
  const response=await handleBeikeControl({request:new Request("http://localhost:4567/api/tasks/beike-control",{method:"POST",headers:{origin:"https://public.example"},body:JSON.stringify({action:"invalid"})})});
  assert.equal(response.status,400);
  const rejected=await handleBeikeControl({request:new Request("http://localhost:4567/api/tasks/beike-control",{method:"POST",headers:{origin:"https://attacker.example","x-forwarded-host":"attacker.example"},body:JSON.stringify({action:"resume"})})});
  assert.equal(rejected.status,403);
});
