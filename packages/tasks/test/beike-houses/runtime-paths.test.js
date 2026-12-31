import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { assertRuntimePaths } from '../../tasks/beike-houses/runtime-user.js';

test('运行路径检查覆盖现有文件并拒绝错属主，缺失文件允许后续创建',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'beike-owner-'));
  try {
    const file=path.join(dir,'runtime.pid');fs.writeFileSync(file,'1');
    const uid=fs.statSync(file).uid;
    assert.doesNotThrow(()=>assertRuntimePaths([dir,file,path.join(dir,'missing')],uid));
    assert.throws(()=>assertRuntimePaths([file],uid+1),{code:'LOCAL_PERMISSION'});
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
});
