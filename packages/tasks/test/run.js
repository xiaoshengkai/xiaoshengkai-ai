import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const root=path.dirname(fileURLToPath(import.meta.url));
const scope=process.argv[2];
if(scope && scope!=="beike-houses") throw new Error("未知测试范围");
const dir=scope ? path.join(root,scope):root;
const files=fs.readdirSync(dir,{recursive:true}).filter(file=>file.endsWith(".test.js")).sort().map(file=>path.join(dir,file));
if(!files.length) throw new Error("未发现任务测试");
const result=spawnSync(process.execPath,["--test",...files],{stdio:"inherit"});
if(result.error) throw result.error;
process.exitCode=result.status ?? 1;
