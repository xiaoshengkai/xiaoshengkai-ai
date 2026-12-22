// 服务器仅通过SSH调用此CLI；不接受任意shell或采集动作。
import path from "node:path";
import { fileURLToPath } from "node:url";
import { controlCommand } from "./store.js";

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../../../../..");
const [operation,encoded]=process.argv.slice(2);
if(!["claim","ack"].includes(operation)) throw new Error("仅允许claim/ack");
const input=operation==="ack" ? JSON.parse(Buffer.from(encoded || "","base64url").toString("utf8")):null;
console.log(JSON.stringify(controlCommand(root,operation,input)));
