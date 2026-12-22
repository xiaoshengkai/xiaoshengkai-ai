async function render() {
  const state=await chrome.storage.local.get(["pause","lastCheckedAt","lastError"]);
  document.getElementById("status").textContent=[state.lastError ? `检查/通知失败：${state.lastError}` : state.pause ? `采集已暂停：${state.pause.reason}` : "未检测到已发布的暂停状态",state.lastCheckedAt ? `上次检查：${new Date(state.lastCheckedAt).toLocaleString()}` : "尚未检查"].join("\n");
}
document.getElementById("check").addEventListener("click",async()=>{
  const button=document.getElementById("check");button.disabled=true;
  try{await chrome.runtime.sendMessage({action:"check-pause"});await render();}
  catch(error){document.getElementById("status").textContent=error.message;}
  finally{button.disabled=false;}
});
render();
