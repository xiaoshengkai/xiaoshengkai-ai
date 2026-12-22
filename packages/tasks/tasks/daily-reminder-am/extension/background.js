// 金融学习/复盘提醒已关闭。Chrome启动后补查最新已发布暂停事件。
const DASHBOARD="http://118.89.25.12:4321/ai/tasks/beike-houses";
const POLL="beike-pause-poll";
let checking=false;
async function setup() {
  await chrome.alarms.clear("tick");
  await chrome.alarms.clear("tick-now");
  await chrome.alarms.create(POLL,{periodInMinutes:5,delayInMinutes:0.1});
}
async function checkPause() {
  if(checking) return;
  checking=true;
  try {
    const response=await fetch(DASHBOARD,{cache:"no-store",signal:AbortSignal.timeout(15000)});
    if(!response.ok) throw new Error(`状态读取失败 HTTP ${response.status}`);
    const html=await response.text();
    const match=html.match(/<script id="payload" type="application\/json">([\s\S]*?)<\/script>/);
    if(!match) throw new Error("页面尚无可读取的采集状态");
    const payload=JSON.parse(match[1]);
    const pause=payload.pause;
    const state={lastCheckedAt:new Date().toISOString(),pause:pause || null,lastError:null};
    if(pause?.at && pause.reason) {
      const key=`${pause.at}:${pause.code || ""}`;
      const stored=await chrome.storage.local.get(["lastNotifiedPause"]);
      if(stored.lastNotifiedPause!==key) {
        if(await chrome.notifications.getPermissionLevel()!=="granted") throw new Error("Chrome通知权限未开启");
        await chrome.notifications.create("beike-pause",{type:"basic",iconUrl:"icon.png",title:"贝壳房源采集已暂停",message:String(pause.reason).slice(0,300)+"。点击查看；需人工检查后恢复。",priority:2});
        state.lastNotifiedPause=key;
      }
    }
    await chrome.storage.local.set(state);
  } catch(error) {
    console.error("[beike-notify]",error.message);
    await chrome.storage.local.set({lastError:error.message,lastCheckedAt:new Date().toISOString()});
  } finally {checking=false;}
}
chrome.alarms.onAlarm.addListener(alarm=>{if(alarm.name===POLL) return checkPause();});
chrome.runtime.onInstalled.addListener(async()=>{await setup();await checkPause();});
chrome.runtime.onStartup.addListener(async()=>{await setup();await checkPause();});
chrome.notifications.onClicked.addListener(async id=>{if(id==="beike-pause") await chrome.tabs.create({url:DASHBOARD});});
chrome.runtime.onMessage.addListener((message,sender,respond)=>{
  if(message?.action==="check-pause") {checkPause().then(()=>respond({ok:true}));return true;}
  if(message?.action==="run-done") respond({ok:false,error:"金融学习提醒已关闭"});
});
setup().catch(console.error);
