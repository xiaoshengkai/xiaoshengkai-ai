// 单一 HTTP 通道：访问限制立即上抛，不切换客户端、不递归拆分。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "./config.js";
import { parseListPage } from "./parser.js";
import { cookieHeader } from "./cookies.js";
import { pageStatus } from "./page-status.js";

export const DATA_DIR = process.env.BEIKE_DATA_DIR || path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../data/beike-houses");
const COOKIE_FILE = path.join(DATA_DIR,"cookies.json");
export class FetchError extends Error {
  constructor(message, code) { super(message); this.code=code; }
}
export function loadCookieHeader() {
  let raw;
  try { raw=fs.readFileSync(COOKIE_FILE,"utf8").trim(); }
  catch(error) {
    if(error.code==="ENOENT") throw new FetchError("缺少贝壳 Cookie，请在 Mac 重新登录后导出；不会自动重试", "NO_COOKIE");
    if(["EACCES","EPERM"].includes(error.code)) {
      const stat=fs.statSync(COOKIE_FILE);
      console.error("[beike-cookie] permission_denied",{uid:process.getuid?.(),owner:stat.uid,mode:(stat.mode & 0o777).toString(8)});
      throw new FetchError("本地Cookie权限错误：采集用户无法读取，请检查属主；不是网站安全验证", "LOCAL_PERMISSION");
    }
    throw error;
  }
  if (!raw) throw new FetchError("贝壳 Cookie 为空，请重新登录并导出", "NO_COOKIE");
  try {
    const jar=JSON.parse(raw);
    cookieHeader(jar,config.baseUrl);
    return jar;
  } catch { throw new FetchError("Cookie格式旧版、属性无效或含不支持的分区信息，请在Mac重新导出并检查", "NO_COOKIE"); }
}
let lastRequest = 0;
export async function fetchCommunity(community, remaining, onRequest, { fetchImpl=fetch, sleep=ms=>new Promise(r=>setTimeout(r,ms)), now=Date.now } = {}) {
  const jar=loadCookieHeader();
  // 原有 p1/p2 上限 100 万会漏掉星尚 100–105 万；改为只按户型粗筛、价格在本地精确过滤。
  let url=`${config.baseUrl}c${community.id}l${community.minRooms===2 ? "2l":""}3l4l5l6/`;
  let count=0;
  for (let hop=0;hop<4;hop++) {
    const target=new URL(url);
    if (target.origin !== "https://sx.ke.com" || !target.pathname.startsWith("/ershoufang/")) throw new FetchError("非房源同源重定向，停止访问", "PARSE");
    if (count>=remaining) throw new FetchError("每日访问预算已用尽", "BUDGET");
    const persisted=path.join(DATA_DIR,"last-request.json");
    try { lastRequest=Math.max(lastRequest,JSON.parse(fs.readFileSync(persisted,"utf8")).at || 0); }
    catch(error) { if(error.code!=="ENOENT") throw new FetchError("请求时间记录损坏，停止采集并等待检查", "PARSE"); }
    const wait=config.requestIntervalMs-(now()-lastRequest);
    if (wait>0) await sleep(wait);
    onRequest({count:1});
    count++;
    lastRequest=now();
    const temp=`${persisted}.${process.pid}.tmp`;
    fs.writeFileSync(temp,JSON.stringify({at:lastRequest}));
    fs.renameSync(temp,persisted);
    let response;
    const header=cookieHeader(jar,url);
    const started=Date.now();
    try { response=await fetchImpl(url,{ headers:{Accept:"text/html",Cookie:header},redirect:"manual",signal:AbortSignal.timeout(20000) }); }
    catch (error) { console.error("[beike-fetch] request_failed",{communityId:community.id,errorType:error.name,code:error.cause?.code || error.code || null,durationMs:Date.now()-started});throw new FetchError("网络故障或请求超时；留到后续窗口有限重试", "NETWORK"); }
    console.info("[beike-fetch] response",{communityId:community.id,status:response.status,hop,durationMs:Date.now()-started});
    if (response.status===403) throw new FetchError("HTTP 403：访问受限，需人工检查", "FORBIDDEN");
    if (response.status===429) {
      const error=new FetchError("HTTP 429：平台限流，需人工确认恢复", "RATE_LIMIT");
      const retry=response.headers.get("retry-after");
      error.retryAfter=retry ? (/^\d+$/.test(retry) ? new Date(now()+Number(retry)*1000).toISOString() : new Date(retry).toString()) : null;
      throw error;
    }
    if (response.status===401) throw new FetchError("登录失效，请重新登录", "LOGIN_WALL");
    if (response.status>=500) throw new FetchError(`平台临时错误 HTTP ${response.status}`, "SERVER");
    if (response.status>=300 && response.status<400) {
      const location=response.headers.get("location") || "";
      if (/captcha|hip\.ke\.com|安全验证/i.test(location)) throw new FetchError("平台要求安全验证，采集暂停", "CAPTCHA");
      if (/clogin|passport|login/i.test(location)) throw new FetchError("登录失效，请重新登录", "LOGIN_WALL");
      url=new URL(location,url).href;
      continue;
    }
    if (!response.ok) throw new FetchError(`HTTP ${response.status}，停止本轮`, "HTTP");
    const html=await response.text();
    const status=pageStatus(html);
    console.info("[beike-fetch] page_classified",{communityId:community.id,status:status || "listing_candidate",bytes:Buffer.byteLength(html),hasListingContainer:/<ul\b[^>]*class="sellListContent"/.test(html)});
    if (status==="CAPTCHA") throw new FetchError("检测到验证码或安全验证，采集暂停", "CAPTCHA");
    if (status==="LOGIN_WALL") throw new FetchError("页面要求登录，请重新登录", "LOGIN_WALL");
    if (!/<ul\b[^>]*class="sellListContent"/.test(html)) throw new FetchError("页面结构未识别，不能视为零房源", "PARSE");
    const parsed=parseListPage(html);
    // 满页或混入附近推荐均不能证明目标范围完整；不再展开查询。
    const complete=parsed.houses.length<config.pageSize && (parsed.total===null || parsed.total<=parsed.houses.length) && parsed.houses.every(h=>h.resblockId===community.id) && !(/ershoufang\/\d+\.html/.test(html) && parsed.houses.length===0);
    const houses=parsed.houses.filter(h=>h.resblockId===community.id && h.rooms>=community.minRooms && h.totalPrice>0 && h.totalPrice<=community.priceMax);
    console.info("[beike-fetch] parsed",{communityId:community.id,parsed:parsed.houses.length,matched:houses.length,complete,communityMatches:parsed.houses.filter(h=>h.resblockId===community.id).length});
    return { complete, houses, requests:count, httpStatus:response.status, parsedCount:parsed.houses.length, fetchedAt:new Date(now()).toISOString() };
  }
  throw new FetchError("重定向过多，停止访问", "HTTP");
}
