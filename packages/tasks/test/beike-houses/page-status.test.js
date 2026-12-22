import test from "node:test";
import assert from "node:assert/strict";
import {pageStatus} from "../../tasks/beike-houses/page-status.js";

test("normal listing scripts and login links do not imply verification or login wall",()=>{
  assert.equal(pageStatus('<title>金地·蘭悦二手房</title><script>const captcha="安全验证"; const clogin="login";</script><a href="/clogin">登录</a><ul class="sellListContent"></ul>'),null);
});
test("actual visible verification and login pages remain blocked",()=>{
  assert.equal(pageStatus('<title>CAPTCHA</title><main>验证</main>'),"CAPTCHA");
  assert.equal(pageStatus('<title>房源</title><main>请完成人机验证</main>'),"CAPTCHA");
  assert.equal(pageStatus('<title>登录</title><main>请先登录</main>'),"LOGIN_WALL");
});
