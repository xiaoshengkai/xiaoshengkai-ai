import path from "node:path";
import { controlCommand } from "./store.js";

// Next服务端打包环境与通用HTTP入口相同，cwd=packages/ai-chat。
const PROJECT_ROOT=path.resolve(process.cwd(),"../..");
export async function handleBeikeControl({request}) {
  if(request.method==="POST") {
    const origin=request.headers.get("origin");
    if(!origin || origin!==new URL(request.url).origin || request.headers.get("sec-fetch-site")==="cross-site") return Response.json({ok:false,error:"请求来源不匹配"},{status:403});
    let body;
    try{body=await request.json();}catch{return Response.json({ok:false,error:"无效请求"},{status:400});}
    if(!body || body.action!=="resume" || Object.keys(body).length!==1) return Response.json({ok:false,error:"仅允许恢复定时采集"},{status:400});
  }
  try{return Response.json({ok:true,...(request.method==="POST" ? {command:controlCommand(PROJECT_ROOT,"request")} : controlCommand(PROJECT_ROOT,"status"))},{headers:{"Cache-Control":"no-store"}});}
  catch{return Response.json({ok:false,error:"控制状态暂不可用，请稍后重试或人工检查"},{status:409});}
}
