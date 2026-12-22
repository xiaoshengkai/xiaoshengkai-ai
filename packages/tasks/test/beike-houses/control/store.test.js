import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { controlCommand } from "../../../tasks/beike-houses/control/store.js";

test("resume queue is idempotent, expires and never reclaims ambiguous execution",t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"beike-control-"));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const now=Date.now();
  const command=controlCommand(root,"request",null,now);
  assert.equal(command.action,"resume");
  assert.equal(command.status,"pending");
  assert.equal(controlCommand(root,"request",null,now+1).id,command.id);
  assert.equal(controlCommand(root,"claim",null,now+2).status,"running");
  assert.equal(controlCommand(root,"claim",null,now+3),null);
  assert.equal(controlCommand(root,"request",null,now+4).id,command.id);
  assert.throws(()=>controlCommand(root,"ack",{id:"wrong",ok:true},now+5));
  assert.equal(controlCommand(root,"ack",{id:command.id,ok:true},now+6).status,"succeeded");
  assert.throws(()=>controlCommand(root,"ack",{id:command.id,ok:true},now+7));
  assert.equal(controlCommand(root,"request",null,now+8).id,command.id);
  const next=controlCommand(root,"request",null,now+120001);
  assert.notEqual(next.id,command.id);
  assert.equal(controlCommand(root,"claim",null,now+720002),null);
  assert.equal(controlCommand(root,"status",null,now+720002).command.status,"expired");
});
