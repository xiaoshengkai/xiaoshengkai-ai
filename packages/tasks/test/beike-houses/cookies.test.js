import test from "node:test";
import assert from "node:assert/strict";
import { cookieHeader } from "../../tasks/beike-houses/cookies.js";

const cookie = (over={}) => ({name:"example",value:"fake=value",domain:".ke.com",path:"/",expires:-1,session:true,secure:true,...over});
test("cookie selection respects domain/path boundaries, expiry, and duplicate names",()=>{
  const jar={version:2,cookies:[cookie(),cookie({path:"/ershoufang",value:"specific"}),cookie({domain:"other.ke.com"}),cookie({domain:"evilke.com"}),cookie({path:"/ershou"}),cookie({session:false,expires:1}),cookie({domain:"sx.ke.com",name:"host"})]};
  assert.equal(cookieHeader(jar,"https://sx.ke.com/ershoufang/c123/",2000),"example=specific; example=fake=value; host=fake=value");
  assert.equal(cookieHeader({version:2,cookies:[cookie({path:"/ershoufang"})]},"https://sx.ke.com/ershoufangish/"),"");
});
test("legacy, malformed, foreign targets, and applicable partition cookies fail closed",()=>{
  assert.throws(()=>cookieHeader({example:"fake"},"https://sx.ke.com/"),/旧格式/);
  assert.throws(()=>cookieHeader({version:2,cookies:[cookie({value:"bad\r\nheader"})]},"https://sx.ke.com/"),/属性/);
  assert.throws(()=>cookieHeader({version:2,cookies:[]},"https://other.ke.com/"),/仅允许/);
  assert.throws(()=>cookieHeader({version:2,cookies:[cookie({partitionKey:{topLevelSite:"https://ke.com"}})]},"https://sx.ke.com/"),/分区/);
});
