import test from "node:test";
import assert from "node:assert/strict";
import { MerchantAuthError, isMerchantAuthError } from "../merchant-takeout/lib/client-state";

test("MerchantAuthError 可被所有调用方统一识别并静默", () => {
  const error = new MerchantAuthError();
  assert.equal(isMerchantAuthError(error), true);
  assert.equal(isMerchantAuthError(new Error("业务失败")), false);
});
