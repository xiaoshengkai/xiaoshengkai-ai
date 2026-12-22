// 单一 HTTP 通道：访问限制立即上抛，不切换客户端、不递归拆分。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "./config.js";
import { parseListPage } from "./parser.js";

export const DATA_DIR = process.env.BEIKE_DATA_DIR || path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../data/beike-houses");
const COOKIE_FILE = path.join(DATA_DIR,"cookies.json");
export class FetchError extends Error {
  constructor(message, code) { super(message); this.code=code; }
}
export function loadCookieHeader() {
  if (!fs.existsSync(COOKIE_FILE)) throw new FetchError("缺少贝壳 Cookie，请在 Mac 重新登录后导出；不会自动重试", "NO_COOKIE");
  const raw=fs.readFileSync(COOKIE_FILE,"utf8").trim();
  if (!raw) throw new FetchError("贝壳 Cookie 为空，请重新登录并导出", "NO_COOKIE");
  try {
    const jar=raw.startsWith("{") ? JSON.parse(raw) : Object.fromEntries(raw.split(";").map(p=>p.trim().split(/=(.*)/s).slice(0,2)).filter(p=>p.length===2));
    if(!jar || Array.isArray(jar) || typeof jar!=="object" || Object.values(jar).some(v=>typeof v!=="string")) throw new Error("invalid");
    return jar;
  } catch { throw new FetchError("Cookie 文件格式错误，请在 Mac 重新导出", "NO_COOKIE"); }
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
    try { response=await fetchImpl(url,{ headers:{Accept:"text/html",Cookie:Object.entries(jar).map(([k,v])=>`${k}=${v}`).join("; ")},redirect:"manual",signal:AbortSignal.timeout(20000) }); }
    catch { throw new FetchError("网络故障或请求超时；留到后续窗口有限重试", "NETWORK"); }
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
    if (/captcha|安全验证|访问过于频繁|异常访问|人机验证|滑动验证/i.test(html)) throw new FetchError("检测到验证码或安全验证，采集暂停", "CAPTCHA");
    if (/clogin|请先登录|登录后查看/.test(html)) throw new FetchError("页面要求登录，请重新登录", "LOGIN_WALL");
    if (!/<ul\b[^>]*class="sellListContent"/.test(html)) throw new FetchError("页面结构未识别，不能视为零房源", "PARSE");
    const parsed=parseListPage(html);
    // 满页或混入附近推荐均不能证明目标范围完整；不再展开查询。
    const complete=parsed.houses.length<config.pageSize && (parsed.total===null || parsed.total<=parsed.houses.length) && parsed.houses.every(h=>h.resblockId===community.id) && !(/ershoufang\/\d+\.html/.test(html) && parsed.houses.length===0);
    const houses=parsed.houses.filter(h=>h.resblockId===community.id && h.rooms>=community.minRooms && h.totalPrice>0 && h.totalPrice<=community.priceMax);
    return { complete, houses, requests:count, fetchedAt:new Date(now()).toISOString() };
  }
  throw new FetchError("重定向过多，停止访问", "HTTP");
}
