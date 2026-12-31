import { createHash } from "node:crypto";
import { config } from "./config.js";
import { diffSnapshots } from "./diff.js";

export const rulesKey = () => createHash("sha256").update(JSON.stringify(config.communities)).digest("hex");
export function beijingTime(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year:"numeric", month:"2-digit", day:"2-digit", hour:"2-digit", minute:"2-digit", hourCycle:"h23" }).formatToParts(now);
  const p = Object.fromEntries(parts.map(p => [p.type,p.value]));
  const date = `${p.year}-${p.month}-${p.day}`;
  return { date, hour:Number(p.hour), minute:Number(p.minute), weekday:new Date(`${date}T00:00:00Z`).getUTCDay() };
}
export function windowKey(now = new Date()) {
  const {date,hour,minute,weekday} = beijingTime(now);
  // launchd 唤醒补触发仅在日历点后五分钟内接受，不追赶遗漏窗口。
  if (weekday === 0 || weekday === 6 || hour < 10 || hour > 22 || (hour === 22 && minute > 4)) return null;
  if (minute % 30 > 4) return null;
  return `${date}T${String(hour).padStart(2,"0")}:${minute < 30 ? "00":"30"}`;
}
const terminal = new Set(["CAPTCHA", "FORBIDDEN", "RATE_LIMIT", "LOGIN_WALL", "NO_COOKIE", "LOCAL_PERMISSION"]);
export async function collectWindow(day, { now = new Date(), fetchCommunity, save }) {
  const slot = windowKey(now);
  if (!slot || slot.endsWith("T22:00") || day.paused || day.windows.includes(slot) || day.requests >= config.maxRequests) return;
  day.windows.push(slot);
  save(day); // 先占用窗口；崩溃后不重复放大请求。
  let count = 0;
  for (const community of config.communities) {
    const old = day.results[community.id];
    if (old && (old.status !== "retry" || old.attempts >= 2)) continue;
    if (count++ >= 2 || day.requests >= config.maxRequests) break;
    if(old?.status==="retry" && day.lastRequestAt && now.getTime()-Date.parse(day.lastRequestAt)<60000) break;
    const result = { attempts:(old?.attempts || 0)+1, status:"running", complete:false, houses:[] };
    day.results[community.id] = result;
    save(day);
    try {
      const observation = await fetchCommunity(community, config.maxRequests-day.requests, (stats) => {
        // 每次实际请求前持久化预算；进程异常结束也不返还请求额度。
        day.requests += stats.count;
        day.lastRequestAt = now.toISOString();
        save(day);
      });
      Object.assign(result, observation, { fetchedAt:observation.fetchedAt || now.toISOString(), status:observation.complete ? "complete":"partial" });
    } catch (error) {
      if (error.requests) day.requests += error.requests;
      Object.assign(result, { error:error.message, code:error.code, status:["NETWORK","SERVER"].includes(error.code) ? "retry":"failed" });
      if (terminal.has(error.code)) day.paused = { code:error.code, reason:error.message, at:now.toISOString(), retryAfter:error.retryAfter || null };
      save(day);
      break; // 当前窗口任何错误都停止请求。
    }
    save(day);
  }
}

export function summarizeDay(day, previous, registry) {
  const compatible = previous?.meta?.rulesKey === rulesKey();
  const observations = {}, houses = [], before = [], after = [];
  let comparable=0;
  const baselineDates=new Set();
  for (const community of config.communities) {
    const result = day.results[community.id];
    const old = (previous?.houses || []).filter(h => (h.communityId === community.id || h.resblockId === community.id) && h.totalPrice>0 && h.totalPrice<=community.priceMax && h.rooms>=community.minRooms)
      .map(h=>({...h,communityId:community.id,community:community.name,group:"watchlist",track2:community.minRooms===2}));
    const fresh = (result?.houses || []).filter(h=>{
      const verified=registry[h.id]?.verified;
      // 沿用已有权威归属缓存，新增房源不自动发详情请求。
      const normalize=s=>String(s).replace(/[·•\s()（）]/g,"");
      return !verified || (verified.district==="越城区" && (normalize(verified.community)===normalize(community.name) || (community.name==="宝龙世家(越城区)" && verified.community==="宝龙世家")));
    }).map(h => ({ ...h, communityId:community.id, community:community.name, group:"watchlist", observedAt:result.fetchedAt, track2:community.minRooms===2 }));
    const complete = result?.status === "complete" && result.complete;
    const combined = complete ? fresh : [...new Map([...old, ...fresh].map(h => [h.id,h])).values()];
    houses.push(...combined);
    observations[community.id] = { name:community.name, priceMax:community.priceMax, complete, fetchedAt:result?.fetchedAt || null, previousFetchedAt:previous?.meta?.communities?.[community.id]?.fetchedAt || previous?.meta?.communities?.[community.id]?.previousFetchedAt || previous?.fetchedAt || null, status:result?.status || "pending", error:result?.error || null, count:fresh.length };
    const baseline=previous?.meta?.communities?.[community.id];
    if(compatible && baseline?.complete) observations[community.id].baselineDate=baseline.baselineDate || previous.date;
    if (compatible && complete && baseline?.complete) { comparable++; baselineDates.add(baseline.baselineDate || previous.date); before.push(...old); after.push(...fresh); }
  }
  return { houses, changes:compatible && comparable ? diffSnapshots(before,after,registry) : null,
    baselineDate:baselineDates.size===1 ? [...baselineDates][0] : baselineDates.size>1 ? '各小区最近完整记录' : null,
    meta:{ rulesKey:rulesKey(), communities:observations, requests:day.requests || 0, paused:day.paused || null, complete:Object.values(observations).every(o=>o.complete) } };
}
