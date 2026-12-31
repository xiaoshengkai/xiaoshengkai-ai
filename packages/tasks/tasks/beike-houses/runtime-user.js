import fs from "node:fs";

export function assertRuntimeOwner(directory, uid=process.getuid?.()) {
  const owner=fs.statSync(directory).uid;
  if(uid!==undefined && uid!==owner) {
    console.error("[beike-runtime] owner_mismatch",{uid,owner,directory});
    throw Object.assign(new Error("运行用户与采集目录属主不一致；请以 Mac 登录用户执行，禁止混用 root"),{code:"LOCAL_PERMISSION"});
  }
}

/** 只检查明确使用的运行文件，不自动递归 chown 用户目录。 */
export function assertRuntimePaths(paths, uid=process.getuid?.()) {
  for(const target of paths) if(fs.existsSync(target)) assertRuntimeOwner(target,uid);
}
