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
