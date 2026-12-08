/**
 * 外卖开店模拟器 — 超级吃货卡 v4 规则（基础出资 + 加码出资 2:1）
 * 规则来自业务经理合同，公网无公开来源；纯函数、确定性。
 *
 * 机制（2026-12 绍兴合同确认）：
 * 1. 选档依据 = 顾客最终商品实付价（非商品原价、非券门槛）。
 * 2. 基础出资：商家实际 + 平台实际（均后台手填，仅做档位上限钳制）。
 * 3. 加码出资：商家实际（后台手填，≤ 档位上限）；平台 = 商家 / 2（2:1 自动计算）。
 * 4. 档位互斥：按实付落入唯一档；因优惠影响实付，选档用固定点迭代（最多 6 次，震荡取保守）。
 */

export interface FoodieCardTier {
  /** 顾客商品实付下限（含） */
  min: number;
  /** 顾客商品实付上限（不含） */
  max: number;
  /** 基础出资·商家上限（元） */
  baseMerchantCap: number;
  /** 基础出资·平台上限（元） */
  basePlatformCap: number;
  /** 加码出资·商家上限（元） */
  boostMerchantCap: number;
}

/** 6 档出资上限表（来自业务经理红包规则截图） */
export const FOODIE_CARD_TIERS: FoodieCardTier[] = [
  { min: 0, max: 30, baseMerchantCap: 5, basePlatformCap: 5, boostMerchantCap: 1 },
  { min: 30, max: 50, baseMerchantCap: 8, basePlatformCap: 1, boostMerchantCap: 3 },
  { min: 50, max: 70, baseMerchantCap: 12, basePlatformCap: 2, boostMerchantCap: 3 },
  { min: 70, max: 90, baseMerchantCap: 14, basePlatformCap: 3, boostMerchantCap: 2 },
  { min: 90, max: 120, baseMerchantCap: 16, basePlatformCap: 4, boostMerchantCap: 2 },
  { min: 120, max: Infinity, baseMerchantCap: 19, basePlatformCap: 5, boostMerchantCap: 6 },
];

/** 按顾客最终商品实付价查找档位（左闭右开）；未命中按最低档 */
export function foodieCardTier(finalProductPayment: number): FoodieCardTier {
  const v = Number.isFinite(finalProductPayment) ? Math.max(0, finalProductPayment) : 0;
  return FOODIE_CARD_TIERS.find((t) => v >= t.min && v < t.max) ?? FOODIE_CARD_TIERS[0];
}

export interface FoodieCardInput {
  threshold: number; // 券使用门槛（订单商品金额 ≥ 此值才生效）
  baseMerchantSubsidy: number; // 基础出资·商家实际（后台手填）
  basePlatformSubsidy: number; // 基础出资·平台实际（后台手填）
  boostMerchantSubsidy: number; // 加码出资·商家实际（后台手填）
}

export interface FoodieCardAmounts {
  /** 基础出资·商家实际（钳到档位） */
  merchant: number;
  /** 基础出资·平台实际（钳到档位） */
  platform: number;
  /** 加码出资·商家实际（钳到档位） */
  boostMerchant: number;
  /** 加码出资·平台实际（= boostMerchant / 2） */
  boostPlatform: number;
  /** 商家总承担 = 基础商家 + 加码商家 */
  merchantTotal: number;
  /** 平台总承担 = 基础平台 + 加码平台 */
  platformTotal: number;
  /** 总优惠 = 商家总 + 平台总 */
  total: number;
  /** 震荡未收敛时为 true（UI 提示以结算单复核） */
  unstable: boolean;
}

/**
 * 计算一单的吃货卡出资（固定点选档）。
 * 1. 从 preDiscountAmount 所在档开始。
 * 2. 按该档钳制出资 → 计算最终实付 → 重选档。
 * 3. 最多 6 次；档位稳定后返回；震荡取商家承担更高的保守结果。
 * 4. preDiscountAmount < threshold：不生效，全 0。
 */
export function foodieCardAmounts(card: FoodieCardInput, preDiscountAmount: number): FoodieCardAmounts {
  const threshold = Number.isFinite(card.threshold) ? Math.max(0, card.threshold) : 0;
  if (!(preDiscountAmount >= threshold)) {
    return { merchant: 0, platform: 0, boostMerchant: 0, boostPlatform: 0, merchantTotal: 0, platformTotal: 0, total: 0, unstable: false };
  }

  const ZERO: FoodieCardAmounts = { merchant: 0, platform: 0, boostMerchant: 0, boostPlatform: 0, merchantTotal: 0, platformTotal: 0, total: 0, unstable: false };

  /** 按当前档计算出资并返回最终实付 */
  const computeForTier = (tier: FoodieCardTier): { amounts: FoodieCardAmounts; finalPayment: number } => {
    const merchant = Math.min(Math.max(0, card.baseMerchantSubsidy || 0), tier.baseMerchantCap);
    const platform = Math.min(Math.max(0, card.basePlatformSubsidy || 0), tier.basePlatformCap);
    const boostMerchant = Math.min(Math.max(0, card.boostMerchantSubsidy || 0), tier.boostMerchantCap);
    const boostPlatform = r2(boostMerchant / 2);
    const total = merchant + platform + boostMerchant + boostPlatform;
    // 总优惠不超过剩余商品金额
    const cappedTotal = Math.min(total, preDiscountAmount);
    // 按原比例分摊（简化：先扣商家后扣平台，与计算引擎的 merchant-first 一致）
    let remaining = cappedTotal;
    const m = Math.min(merchant + boostMerchant, remaining);
    remaining -= m;
    const p = Math.min(platform + boostPlatform, remaining);
    const finalPayment = preDiscountAmount - m - p;
    const amounts: FoodieCardAmounts = {
      merchant: Math.min(merchant, m),
      platform: Math.min(platform, p),
      boostMerchant: m - Math.min(merchant, m),
      boostPlatform: p - Math.min(platform, p),
      merchantTotal: m,
      platformTotal: p,
      total: m + p,
      unstable: false,
    };
    return { amounts, finalPayment };
  };

  // 固定点迭代：从活动前金额所在档开始
  let currentTier = foodieCardTier(preDiscountAmount);
  let current = computeForTier(currentTier);
  const visited = new Set<string>([tierKey(currentTier)]);

  for (let i = 0; i < 6; i++) {
    const nextTier = foodieCardTier(current.finalPayment);
    if (tierKey(nextTier) === tierKey(currentTier)) break; // 稳定
    const key = tierKey(nextTier);
    if (visited.has(key)) {
      // 震荡：取保守结果（当前的与下一个中商家承担更高的）
      const next = computeForTier(nextTier);
      const result = next.amounts.merchantTotal > current.amounts.merchantTotal ? next : current;
      result.amounts.unstable = true;
      return result.amounts;
    }
    visited.add(key);
    currentTier = nextTier;
    current = computeForTier(nextTier);
  }
  return current.amounts;
}

function tierKey(t: FoodieCardTier): string {
  return `${t.min}-${t.max}`;
}

function r2(n: number): number {
  return Math.round(n * 100) / 100;
}
