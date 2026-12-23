import { config } from "./config.js";

/** 手动单小区验证：调用方持锁并持久化预算；绝不解除全局暂停。 */
export async function verifyCommunity(day, { id=config.communities[0].id, confirmed=false, now=new Date(), fetchCommunity, save }) {
  const community=config.communities.find(c=>c.id===id || c.name===id);
  if(!community) throw new Error("只能验证已配置的小区，请提供小区名称或ID");
  if(day.paused && !confirmed) throw new Error("采集已暂停；人工处理后需显式传 --confirm-risk-resolved 才能验证一次");
  if(day.paused?.retryAfter && now.getTime()<Date.parse(day.paused.retryAfter)) throw new Error(`平台要求至少等待至 ${day.paused.retryAfter}`);
  if(day.requests>=config.maxRequests) throw new Error("每日实际请求预算已用尽，手动验证不能突破预算");
  const attempt={communityId:community.id,name:community.name,at:now.toISOString(),ok:false,requests:0};
  day.verification=attempt;
  save(day);
  try {
    const observation=await fetchCommunity(community,1,stats=>{
      day.requests+=stats.count;
      attempt.requests+=stats.count;
      save(day);
    });
    Object.assign(attempt,{ok:true,httpStatus:observation.httpStatus,parsedCount:observation.parsedCount,matchedCount:observation.houses.length,complete:observation.complete});
    day.results[community.id]={...observation,attempts:(day.results[community.id]?.attempts || 0)+1,status:observation.complete ? "complete":"partial"};
  } catch(error) {
    Object.assign(attempt,{code:error.code || "ERROR",error:error.message});
    if(["CAPTCHA","FORBIDDEN","RATE_LIMIT","LOGIN_WALL","NO_COOKIE","LOCAL_PERMISSION"].includes(error.code)) {
      day.paused={code:error.code,reason:error.message,at:now.toISOString(),retryAfter:error.retryAfter || null};
    }
  }
  save(day);
  return attempt;
}
