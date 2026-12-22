import path from "node:path";
import { controlCommand } from "./store.js";
import { publicBase } from "@app/shared/public-base.js";
import { randomUUID } from "node:crypto";

// Next服务端打包环境与通用HTTP入口相同，cwd=packages/ai-chat。
const PROJECT_ROOT=path.resolve(process.cwd(),"../..");
export async function handleBeikeControl({request}) {
  const requestId=randomUUID();
  if(request.method==="POST") {
    const origin=request.headers.get("origin");
    let expected=new URL(request.url).origin;
    // 生产反代可能将request.url还原为内部地址；只信任配置，不信任客户端转发头。
    if(process.env.NODE_ENV==="production") {
      try{expected=new URL(publicBase()).origin;}catch(error){console.error("[beike-control] origin_config_failed",{requestId,errorType:error.name});return Response.json({ok:false,error:"公网来源配置不可用",requestId},{status:503});}
    }
    if(!origin || origin!==expected || request.headers.get("sec-fetch-site")==="cross-site") {
      console.warn("[beike-control] origin_rejected",{requestId,originPresent:Boolean(origin),matchesConfiguredOrigin:origin===expected,requestOrigin:new URL(request.url).origin,expectedOrigin:expected});
      return Response.json({ok:false,error:"请求来源不匹配",requestId},{status:403});
    }
    let body;
    try{body=await request.json();}catch{return Response.json({ok:false,error:"无效请求"},{status:400});}
    if(!body || body.action!=="resume" || Object.keys(body).length!==1) return Response.json({ok:false,error:"仅允许恢复定时采集"},{status:400});
  }
  try{
    const data=request.method==="POST" ? {command:controlCommand(PROJECT_ROOT,"request")} : controlCommand(PROJECT_ROOT,"status");
    if(request.method==="POST") console.info("[beike-control] resume_queued",{requestId,commandId:data.command?.id,status:data.command?.status});
    return Response.json({ok:true,...data,requestId},{headers:{"Cache-Control":"no-store"}});
  }
  catch(error){console.error("[beike-control] state_failed",{requestId,operation:request.method,errorType:error.name,code:error.code || null});return Response.json({ok:false,error:"控制状态暂不可用，请稍后重试或人工检查",requestId},{status:409});}
}
