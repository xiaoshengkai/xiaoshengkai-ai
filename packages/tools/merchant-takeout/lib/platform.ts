import type { CommissionBase, DeliveryPricing, PlatformRules, RuleSource, TimeChargeBand } from "./types";

/** 平台标识中文标签（第一版仅淘宝闪购） */
export const PLATFORM_LABELS: Record<"taobao-flash", string> = {
  "taobao-flash": "淘宝闪购",
};

/** 已知城市配送服务费起步价（元/单，商家实测，仅供预填，务必以后台结算单为准） */
export const DELIVERY_BASE_FEE_BY_CITY: Record<string, number> = {
  舟山: 2.1,
  台州: 2.8,
  合肥: 3.1,
  东莞: 3.7,
  北京: 3.8,
  绍兴: 2.8,
};

/** 从城市名匹配已知起步价（无则返回 null） */
export function deliveryBaseFeeForCity(city: string): number | null {
  const c = city.trim();
  if (!c) return null;
  for (const [key, fee] of Object.entries(DELIVERY_BASE_FEE_BY_CITY)) {
    if (c.includes(key)) return fee;
  }
  return null;
}

/** 绍兴「闪购准时达」合同模板（2026-12 业务经理确认；仅匹配绍兴时提示，不静默覆盖） */
export const SHAOXING_CONTRACT: Partial<PlatformRules> = {
  commissionRate: 0.076,
  minCommission: 1.12,
  customerDeliveryFee: 0,
  commissionBase: { includeProduct: true, includePackagingFee: true, includeDeliveryFee: false },
  discountBeforeCommission: true,
  deliveryFeeCapRate: 0.5,
  deliveryPricing: {
    mode: "distance",
    baseDistanceKm: 2.5,
    baseFee: 2.8,
    tiers: [
      { fromKm: 2.5, toKm: 4, stepKm: 0.5, feePerStep: 0.35 },
      { fromKm: 4, toKm: null, stepKm: 0.5, feePerStep: 0.5 },
    ],
    maxDistanceKm: 8,
    roundMode: "ceil",
  } as DeliveryPricing,
  timeChargeBands: [
    { startHour: 21, endHour: 24, fee: 0.5, orderShare: 0 },
    { startHour: 0, endHour: 3, fee: 1.0, orderShare: 0 },
    { startHour: 3, endHour: 6, fee: 1.5, orderShare: 0 },
  ] as TimeChargeBand[],
  priceCharge: null, // 绍兴合同无价格收费
  confirmed: false, // 重置为未确认，需重新勾选核对
};

/** 判断城市是否为绍兴（用于显示合同模板提示） */
export function isShaoxing(city: string): boolean {
  return city.trim().includes("绍兴");
}

/** 扣点基数项的中文标签，供规则编辑器与来源展示复用 */
export const COMMISSION_BASE_LABELS: Record<keyof CommissionBase, string> = {
  includeProduct: "商品售价计入",
  includePackagingFee: "包装费计入",
  includeDeliveryFee: "配送费计入",
};

/** 把规则来源元数据渲染成一行人类可读摘要，空字段自动省略 */
export function describeRuleSource(source: PlatformRules["source"]): string {
  const parts: string[] = [];
  if (source.sourceUrl) parts.push(`来源：${source.sourceUrl}`);
  if (source.publishedAt) parts.push(`发布时间：${source.publishedAt}`);
  if (source.fetchedAt) parts.push(`抓取于：${new Date(source.fetchedAt).toLocaleDateString("zh-CN")}`);
  if (source.region) parts.push(`地区：${source.region}`);
  if (source.confidence) parts.push(`可信度：${source.confidence}`);
  if (source.conflictNote) parts.push(`冲突说明：${source.conflictNote}`);
  return parts.join(" · ");
}
