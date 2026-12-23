import fs from "node:fs";

export function assertRuntimeOwner(directory) {
  const uid=process.getuid?.();
  const owner=fs.statSync(directory).uid;
  if(uid!==undefined && uid!==owner) {
    console.error("[beike-runtime] owner_mismatch",{uid,owner,directory});
    throw Object.assign(new Error("运行用户与采集目录属主不一致；请以 Mac 登录用户执行，禁止混用 root"),{code:"LOCAL_PERMISSION"});
  }
}
