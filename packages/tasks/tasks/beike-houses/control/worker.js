import path from "node:path";
import { DATA_DIR } from "../fetcher.js";
import { acquireRunLock } from "../run-lock.js";
import { readJson, writeJson } from "../store.js";
import { run } from "../index.js";
import { assertRuntimeOwner } from "../runtime-user.js";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { exportCookies } from '../export-cookies.js';

const exec=promisify(execFile);
export function validateResume(command,now=Date.now()) {
  if(!command || command.action!=="resume" || command.status!=="running" || !/^[0-9a-f]{8}-[0-9a-f-]{27}$/.test(command.id)
    || !Number.isFinite(Date.parse(command.createdAt)) || !Number.isFinite(Date.parse(command.expiresAt))
    || Date.parse(command.createdAt)>now+30000 || Date.parse(command.expiresAt)<=now
    || Date.parse(command.expiresAt)-Date.parse(command.createdAt)>600000) throw new Error("恢复指令无效或已过期，未执行");
}

export async function pollControl({remote,syncCookies=exportCookies,resume=()=>run({resume:true}),publish=()=>run({publishOnly:true}),read=()=>readJson("control-receipt.json"),write=value=>writeJson("control-receipt.json",value),now=Date.now}={}) {
  let receipt=read();
  if(receipt && !receipt.acknowledged) {
    // 崩溃发生在恢复动作之后、回执之前时，不重复执行。
    if(!receipt.result) {receipt.result={id:receipt.id,ok:false,error:"Mac执行中断，结果未知；请检查暂停状态，不自动重跑"};write(receipt);}
    await remote("ack",receipt.result);
    receipt.acknowledged=true;write(receipt);
    return;
  }
  const command=await remote("claim");
  if(!command) return;
  console.info("[beike-control] command_received",{commandId:command.id,action:command.action});
  const result={id:command.id,ok:false};
  try{validateResume(command,now());}
  catch(error){console.warn("[beike-control] command_rejected",{commandId:command.id,errorType:error.name});result.error=error.message;await remote("ack",result);return;}
  if(receipt?.id===command.id) {await remote("ack",receipt.result || {id:command.id,ok:false,error:"重复指令，拒绝重跑"});return;}
  receipt={id:command.id,result:null,acknowledged:false};
  write(receipt); // 先记执行意图，异常后拒绝重复恢复。
  const started=Date.now();
  let stage='sync_cookies';
  try {
    console.info('[beike-control] cookie_sync_started',{commandId:command.id});
    await syncCookies(); // 同步成功后才能解除暂停；失败保留旧凭据和暂停状态。
    console.info('[beike-control] cookie_sync_succeeded',{commandId:command.id,durationMs:Date.now()-started});
    stage='resume';
    console.info('[beike-control] resume_started',{commandId:command.id});
    const resumed=await resume();
    if(!resumed?.resumed) throw new Error("Mac未确认恢复");
    result.ok=true;
    console.info("[beike-control] resume_succeeded",{commandId:command.id});
  } catch(error){console.error("[beike-control] resume_failed",{commandId:command.id,stage,errorType:error.name,code:error.code || null,durationMs:Date.now()-started});result.error=String(error.message).slice(0,1000);}
  receipt.result=result;write(receipt);
  await remote("ack",result);
  receipt.acknowledged=true;write(receipt);
  console.info("[beike-control] acknowledged",{commandId:command.id,ok:result.ok});
  // 恢复回执与页面刷新分开；刷新失败不会重新执行恢复。
  if(result.ok) {
    console.info('[beike-control] publish_started',{commandId:command.id});
    try {await publish();console.info('[beike-control] publish_succeeded',{commandId:command.id,durationMs:Date.now()-started});}
    catch(error){console.error('[beike-control] publish_failed',{commandId:command.id,errorType:error.name});throw error;}
  }
}

async function main() {
  if(process.platform!=="darwin") throw new Error("控制接收器仅允许Mac运行");
  assertRuntimeOwner(DATA_DIR);
  const target=process.env.DEPLOY_TARGET;
  const root=process.env.DEPLOY_PATH || "/root/xiaoshengkai-ai";
  if(!target || !/^[a-zA-Z0-9_.-]+@[a-zA-Z0-9.-]+$/.test(target) || !/^\/[a-zA-Z0-9_./-]+$/.test(root)) throw new Error("DEPLOY_TARGET/DEPLOY_PATH格式无效");
  const release=acquireRunLock(path.join(DATA_DIR,"control-worker"));
  try {
    const remote=async(operation,input)=>{
      const encoded=input ? Buffer.from(JSON.stringify(input)).toString("base64url"):"";
      const {stdout}=await exec("ssh",["-o","BatchMode=yes","-o","ConnectTimeout=10",target,`cd '${root}' && node packages/tasks/tasks/beike-houses/control/cli.js ${operation} ${encoded}`],{timeout:20000,maxBuffer:65536});
      return JSON.parse(stdout.trim());
    };
    await pollControl({remote});
  } finally{release();}
}
if(process.argv[1]===fileURLToPath(import.meta.url)) main().catch(error=>{console.error("[beike-control]",error.message);process.exitCode=1;});
