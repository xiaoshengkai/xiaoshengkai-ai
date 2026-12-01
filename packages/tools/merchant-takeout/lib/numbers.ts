/**
 * 金额数字工具：统一两位小数的舍入与展示。
 * 仅作用于输入/展示层，计算引擎保留完整精度，避免逐步舍入误差。
 */

/** 四舍五入到两位小数（货币输入失焦归一化用）；toFixed 保证负数符号正确。 */
export const roundMoney = (n: number) =>
  Number.isFinite(n) ? Number(n.toFixed(2)) : 0;

/** 固定两位小数的千分位字符串（不带货币符号） */
export const formatFixed2 = (n: number) =>
  (Number.isFinite(n) ? n : 0).toLocaleString("zh-CN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

/** 货币字符串，如 ¥ 1,234.50 / ¥ -12.30 */
export const formatMoney = (n: number) => `¥ ${formatFixed2(n)}`;
