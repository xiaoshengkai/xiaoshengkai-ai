import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { config } from "./config.js";
import { DATA_DIR, fetchCommunity } from "./fetcher.js";
import { beijingTime, windowKey, rulesKey, collectWindow, summarizeDay } from "./collection.js";
import { acquireRunLock } from "./run-lock.js";
import { readJson, writeJson, loadPreviousSnapshot, loadRegistry, saveRegistry, saveSnapshot, pruneSnapshots, writeStatus } from "./store.js";
import { generateDashboard } from "./generate-dashboard.js";
import { verifyCommunity } from "./verify.js";
import { assertRuntimeOwner } from "./runtime-user.js";

const exec=promisify(execFile);
async function notifyPause(paused) {
  console.error(`[beike-houses] 已暂停：${paused.reason}`);
  try { await exec("osascript",["-e",'display notification "采集已暂停，请查看房源页面中的具体原因，人工确认后恢复。" with title "贝壳房源跟踪"']); }
  catch(error) { console.error(`[beike-houses] 本机通知失败: ${error.message}`); }
}
async function publish(day, previous, final) {
  const registry=loadRegistry();
  const summary=summarizeDay(day,previous,registry);
  // 只把当天真实观察加入历史；保留其他条目，不以不完整范围改写 offSince。
  for(const house of summary.houses) {
    if(!house.observedAt || beijingTime(new Date(house.observedAt)).date!==day.date) continue;
    const record=registry[house.id] ||= { firstSeen:day.date,lastSeen:day.date,offSince:null,priceHistory:[] };
    record.priceHistory ||= [];
    record.lastSeen=day.date;
    record.offSince=null;
    const last=record.priceHistory.at(-1);
    if(!last || last.total!==house.totalPrice || last.unit!==house.unitPrice) record.priceHistory.push({date:day.date,total:house.totalPrice,unit:house.unitPrice});
    house.firstSeen=record.firstSeen;
    house.priceChanges=Math.max(0,record.priceHistory.length-1);
  }
  saveRegistry(registry);
  // 每个窗口就落盘，22:00 标记最终版；页面/上传失败不需要重抓。
  saveSnapshot(day.date,summary.houses,{...summary.meta,final});
  const done=Object.values(summary.meta.communities).filter(c=>c.complete).length;
  const file=generateDashboard({date:day.date,fetchedAt:new Date().toISOString(),houses:summary.houses,changes:summary.changes,baselineDate:summary.baselineDate,groupLabels:{watchlist:"关注小区（按优先级）"},coverage:summary.meta.communities,pause:day.paused || null,verification:day.verification || null,status:{ok:!day.paused,at:new Date().toISOString(),error:day.paused?.reason || null},progress:`${final ? "当日汇总":"采集中"}：完整更新 ${done}/${config.communities.length}；请求 ${day.requests}/${config.maxRequests}`});
  writeStatus({ lastRun:day.date,running:false,lastOk:summary.meta.complete,lastError:day.paused?.reason || null,dataDate:day.date,baselineDate:summary.baselineDate,complete:done,total:config.communities.length,paused:day.paused || null });
  if(process.env.DEPLOY_TARGET) {
    const remote=`${process.env.DEPLOY_TARGET}:${process.env.DEPLOY_PATH || "/root/xiaoshengkai-ai"}/packages/tasks/tasks/beike-houses/dashboard.html`;
    try { await exec("scp",["-q",file,remote],{timeout:60000}); }
    catch(error) { writeStatus({lastError:`页面上传失败（数据已保存）: ${error.message}`}); throw error; }
  }
  if(final) day.finalizedAt=new Date().toISOString();
  pruneSnapshots();
}

export async function run({ now=new Date(), resume=false, publishOnly=false, verify=null, confirmed=false }={}) {
  if(process.platform!=="darwin") throw new Error("贝壳采集仅允许 Mac 执行；服务器只展示页面，请在 Mac 运行任务");
  assertRuntimeOwner(DATA_DIR);
  const release=acquireRunLock(DATA_DIR);
  try {
    const {date,hour,weekday}=beijingTime(now);
    const slot=windowKey(now);
    let pause=readJson("pause.json");
    if(resume) {
      if(pause?.retryAfter && Date.now()<Date.parse(pause.retryAfter)) throw new Error(`平台要求至少等待至 ${pause.retryAfter}`);
      writeJson("pause.json",null);
      pause=null;
    }
    if((weekday===0||weekday===6) && !publishOnly && !verify && !resume) return {ok:true,skipped:"weekend"};
    let day=readJson(`progress/${date}.json`);
    if(!day) day={date,rulesKey:rulesKey(),results:{},windows:[],requests:0};
    if(day.rulesKey!==rulesKey()) {
      // 切换规则保留已消费预算与窗口，旧观察另存；不把旧结果冒充新规则完整结果。
      writeJson(`progress/${date}.${day.rulesKey}.json`,day);
      day={...day,rulesKey:rulesKey(),results:{},verification:null,finalizedAt:null};
    }
    if(resume) {
      day.paused=null;
      for(const result of Object.values(day.results)) if(result.status==="failed" && ["CAPTCHA","FORBIDDEN","RATE_LIMIT","LOGIN_WALL","NO_COOKIE","LOCAL_PERMISSION"].includes(result.code)) result.status="retry";
    } else if(pause) day.paused=pause;
    const save=()=>writeJson(`progress/${date}.json`,day);
    if(verify) {
      const previousPause=day.paused?.at;
      const result=await verifyCommunity(day,{id:verify,confirmed,now,fetchCommunity,save});
      if(day.paused) {
        writeJson("pause.json",day.paused);
        if(day.paused.at!==previousPause) await notifyPause(day.paused);
      }
      console.log("[beike-houses] 单小区验证结果",JSON.stringify(result));
      await publish(day,loadPreviousSnapshot(date),Boolean(day.finalizedAt));
      return result;
    }
    if(resume) save(); // 恢复不立即发请求，等待下一个正常窗口。
    if(resume) return {ok:true,resumed:true};
    if(!slot && !publishOnly) return {ok:true,skipped:"outside-window"};
    // 跨日时保存错过20点的上一工作日汇总，不重抓、不补遗漏日期。
    const current=readJson("current.json");
    if(current && current.date<date && current.meta?.rulesKey===rulesKey() && !current.meta.final) {
      const unfinished=readJson(`progress/${current.date}.json`);
      if(unfinished) {
        await publish(unfinished,loadPreviousSnapshot(current.date),true);
        writeJson(`progress/${current.date}.json`,unfinished);
      }
    }
    const previous=loadPreviousSnapshot(date);
    if(!publishOnly && hour<22) {
      const alreadyPaused=Boolean(day.paused);
      await collectWindow(day,{now,fetchCommunity,save});
      if(day.paused) {
        writeJson("pause.json",day.paused);
        if(!alreadyPaused) await notifyPause(day.paused);
      }
    }
    await publish(day,previous,hour>=22 || Boolean(day.finalizedAt));
    save();
    return {ok:!day.paused,requests:day.requests,paused:day.paused || null};
  } finally { release(); }
}

if(process.argv[1]===fileURLToPath(import.meta.url)) {
  const args=process.argv.slice(2);
  const options={resume:false,publishOnly:false,verify:null,confirmed:false};
  for(let i=0;i<args.length;i++) {
    if(args[i]==="--resume") options.resume=true;
    else if(args[i]==="--publish-only") options.publishOnly=true;
    else if(args[i]==="--verify") options.verify=args[i+1] && !args[i+1].startsWith("--") ? args[++i]:config.communities[0].id;
    else if(args[i]==="--confirm-risk-resolved") options.confirmed=true;
    else throw new Error(`未知参数 ${args[i]}`);
  }
  if([options.resume,options.publishOnly,Boolean(options.verify)].filter(Boolean).length>1 || (options.confirmed && !options.verify)) throw new Error("--resume、--publish-only、--verify互斥；确认参数仅用于单次验证");
  run(options).then(result=>{console.log("[beike-houses]",JSON.stringify(result));if(!result.ok) process.exitCode=1;}).catch(error=>{console.error("[beike-houses]",error);process.exitCode=1;});
}
