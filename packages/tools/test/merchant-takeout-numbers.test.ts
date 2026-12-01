import test from "node:test";
import assert from "node:assert/strict";
import { roundMoney, formatFixed2, formatMoney } from "../merchant-takeout/lib/numbers";

test("roundMoney: 四舍五入到两位小数", () => {
  assert.equal(roundMoney(12.345), 12.35);
  assert.equal(roundMoney(12.344), 12.34);
  assert.equal(roundMoney(12.3), 12.3);
  assert.equal(roundMoney(0), 0);
  assert.equal(roundMoney(-12.345), -12.35);
  assert.equal(roundMoney(NaN), 0);
});

test("formatFixed2: 固定两位小数 + 千分位", () => {
  assert.equal(formatFixed2(10), "10.00");
  assert.equal(formatFixed2(1234.5), "1,234.50");
  assert.equal(formatFixed2(0), "0.00");
  assert.equal(formatFixed2(-12.3), "-12.30");
  assert.equal(formatFixed2(NaN), "0.00");
});

test("formatMoney: 带 ¥ 符号", () => {
  assert.equal(formatMoney(19.9), "¥ 19.90");
  assert.equal(formatMoney(-12.3), "¥ -12.30");
  assert.equal(formatMoney(1234.567), "¥ 1,234.57");
});
