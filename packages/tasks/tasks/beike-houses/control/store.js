import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { createDateLogger } from '@app/shared/logger.js';

const TTL=10*60*1000;
const COOLDOWN=2*60*1000;
// 仅保存最后一条恢复指令；running永不自动接管，避免崩溃后重复执行。
export function controlCommand(root,operation,input=null,now=Date.now()) {
  const dir=path.join(root,"data","beike-control");
  fs.mkdirSync(dir,{recursive:true});
  const lock=path.join(dir,".lock");
  try{fs.mkdirSync(lock);}catch(error){if(error.code==="EEXIST") throw new Error("控制状态正在更新，请稍后重试");throw error;}
  try {
    const file=path.join(dir,"command.json");
    let state={command:null,lastMacSeenAt:null};
    try{state=JSON.parse(fs.readFileSync(file,"utf8"));}catch(error){if(error.code!=="ENOENT") throw error;}
    let command=state.command;
    if(command?.status==="pending" && Date.parse(command.expiresAt)<=now) command.status="expired";
    let result;
    if(operation==="status") result=state;
    else if(operation==="request") {
      if(!command || (!["pending","running"].includes(command.status) && now-Date.parse(command.createdAt)>=COOLDOWN)) {
        command={id:randomUUID(),action:"resume",status:"pending",createdAt:new Date(now).toISOString(),expiresAt:new Date(now+TTL).toISOString()};
        state.command=command;
      }
      result=command;
    } else if(operation==="claim") {
      state.lastMacSeenAt=new Date(now).toISOString();
      if(command?.status==="pending") {command.status="running";command.startedAt=new Date(now).toISOString();result=command;}
      else result=null;
    } else if(operation==="ack") {
      if(!input || input.id!==command?.id || command.status!=="running" || typeof input.ok!=="boolean" || (input.error!==undefined && (typeof input.error!=="string" || input.error.length>1000))) throw new Error("无效执行回执");
      command.status=input.ok ? "succeeded":"failed";
      command.finishedAt=new Date(now).toISOString();
      command.error=input.ok ? null : input.error || "恢复失败";
      result=command;
    } else throw new Error("不支持的控制操作");
    // SSH控制进程的stdout是JSON协议，日志直接追加服务器tasks日文件，不污染回执。
    if(operation==='request' || (operation==='claim' && result) || operation==='ack') {
      const logger=createDateLogger('tasks',path.join(root,'logs','tasks'),'beike-control');
      const event={commandId:command?.id,operation,status:command?.status};
      if(operation==='ack' && !input.ok) logger.error('resume_failed',{...event,error:command.error});
      else logger.info('resume_control',event);
    }
    const temp=`${file}.${process.pid}.tmp`;
    fs.writeFileSync(temp,JSON.stringify(state,null,2),{mode:0o600});
    fs.renameSync(temp,file);
    return result;
  } finally {fs.rmdirSync(lock);}
}
