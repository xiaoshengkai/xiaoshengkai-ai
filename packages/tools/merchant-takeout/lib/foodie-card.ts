/**
 * 外卖开店模拟器 — 超级吃货卡 v2 规则（商家为主、平台为辅的联合补贴）
 * 规则来自商家后台/合同，公网无公开来源；纯函数、确定性。
 *
 * 机制：
 * 1. 券门槛 T 决定商家补贴档位上限 merchantCap(T)（阶梯左闭右开）。
 * 2. 订单商品金额达到券门槛券才生效；未达门槛双方补贴均为 0。
 * 3. 商家实际补满档位上限，平台才跟补；平台实际补贴为手填值（按后台/结算单），
 *    上限 = min(merchantCap, 12)。商家未补满/未参与 → 平台补贴强制 0。
 */

/** 平台跟补上限封顶（规则仅列到 12 档，高档统一按 12 保守处理） */
export const FOODIE_PLATFORM_CAP = 12;

export interface FoodieCardTier {
  /** 门槛下限（含） */
  min: number;
  /** 门槛上限（不含） */
  max: number;
  /** 商家补贴档位上限（元） */
  merchantCap: number;
}

/** 券门槛 → 商家档位上限（左闭右开；128 以上为 Infinity） */
export const FOODIE_CARD_TIERS: FoodieCardTier[] = [
  { min: 0, max: 20, merchantCap: 5 },
  { min: 20, max: 28, merchantCap: 6 },
  { min: 28, max: 38, merchantCap: 8 },
  { min: 38, max: 48, merchantCap: 10 },
  { min: 48, max: 58, merchantCap: 12 },
  { min: 58, max: 68, merchantCap: 14 },
  { min: 68, max: 88, merchantCap: 15 },
  { min: 88, max: 128, merchantCap: 18 },
  { min: 128, max: Infinity, merchantCap: 22 },
];

/** 商家补贴档位上限（非法门槛按 <20 档处理） */
export function foodieMerchantCap(threshold: number): number {
  const t = Number.isFinite(threshold) ? Math.max(0, threshold) : 0;
  const tier = FOODIE_CARD_TIERS.find((x) => t >= x.min && t < x.max);
  return tier?.merchantCap ?? 5;
}

/** 平台跟补上限 = min(商家档位上限, 12) */
export function foodiePlatformCap(threshold: number): number {
  return Math.min(foodieMerchantCap(threshold), FOODIE_PLATFORM_CAP);
}

export interface FoodieCardInput {
  threshold: number;
  merchantSubsidy: number;
  platformSubsidy: number;
}

export interface FoodieCardAmounts {
  /** 商家实际补贴（元） */
  merchant: number;
  /** 平台实际补贴（元） */
  platform: number;
  /** 总优惠 = 商家 + 平台 */
  total: number;
}

/**
 * 计算一单的吃货卡双方补贴：
 * - 订单商品金额 < 券门槛：双方均为 0。
 * - 商家实际补贴（钳制到档位）未补满档位上限：平台为 0。
 * - 补满档位：平台 = min(手填平台补贴, 平台上限)。
 */
export function foodieCardAmounts(card: FoodieCardInput, orderAmount: number): FoodieCardAmounts {
  const cap = foodieMerchantCap(card.threshold);
  const platformCap = foodiePlatformCap(card.threshold);
  const threshold = Number.isFinite(card.threshold) ? Math.max(0, card.threshold) : 0;

  if (!(orderAmount >= threshold)) return { merchant: 0, platform: 0, total: 0 };

  const merchant = Math.min(Math.max(0, card.merchantSubsidy || 0), cap);
  const platform = merchant >= cap ? Math.min(Math.max(0, card.platformSubsidy || 0), platformCap) : 0;
  return { merchant, platform, total: merchant + platform };
}
