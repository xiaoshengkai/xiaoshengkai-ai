import fs from "node:fs";
import path from "node:path";

export function acquireRunLock(dir) {
  fs.mkdirSync(dir,{recursive:true});
  const file=path.join(dir,".run.lock");
  // 不按时间接管活进程；无效锁保留待人工检查。
  for(let attempt=0;attempt<2;attempt++) {
    try {
      const fd=fs.openSync(file,"wx");
      fs.writeFileSync(fd,String(process.pid));
      const inode=fs.fstatSync(fd).ino;
      fs.closeSync(fd);
      return () => { try { if(fs.statSync(file).ino===inode && fs.readFileSync(file,"utf8")===String(process.pid)) fs.unlinkSync(file); } catch(error) { if(error.code!=="ENOENT") throw error; } };
    } catch(error) {
      if(error.code!=="EEXIST") throw error;
      const pid=Number(fs.readFileSync(file,"utf8").trim());
      if(!Number.isInteger(pid)||pid<=0) throw new Error("运行锁无效，请人工检查；不会自动接管");
      try { process.kill(pid,0); throw new Error(`任务正在执行（PID ${pid}），本次跳过`); }
      catch(error) { if(error.code!=="ESRCH") throw error; }
      fs.unlinkSync(file);
    }
  }
  throw new Error("获取运行锁失败");
}
