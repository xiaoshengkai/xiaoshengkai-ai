import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {assertRuntimeOwner} from "../../tasks/beike-houses/runtime-user.js";

test("runtime rejects owner mismatch before writing data",t=>{
  const uid=process.getuid();
  t.mock.method(fs,"statSync",()=>({uid:uid+1}));
  t.mock.method(console,"error",()=>{});
  assert.throws(()=>assertRuntimeOwner("fixture"),error=>error.code==="LOCAL_PERMISSION");
});
test("runtime accepts the actual directory owner",t=>{
  t.mock.method(fs,"statSync",()=>({uid:process.getuid()}));
  assert.doesNotThrow(()=>assertRuntimeOwner("fixture"));
});
