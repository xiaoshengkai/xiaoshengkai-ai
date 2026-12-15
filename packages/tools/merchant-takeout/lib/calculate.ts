/**
 * 外卖开店模拟器 — 确定性财务计算引擎
 * 纯函数、无副作用、不读环境、不调 AI；同样输入永远同样输出。
 * 金额单位：元；比例（lossRate/taxRate/commissionRate/rate/merchantShare）均为 0~1 小数。
 */

import type {
  MerchantStore,
  StoreMaterial,
  StoreProduct,
  StoreBasket,
  PlatformRules,
  StoreActivities,
  StoreActivity,
  StaffingTier,
  TaxBaseKind,
  OneTimeCosts,
  MonthlyFixedCosts,
  LocationCosts,
  RentPaymentMonths,
} from "./types";
import { merchantDeliveryServiceFee, capDeliveryFee, computeDeliveryFee, computePriceCharge } from "./delivery";
import { currentDeliveryDistanceMix,deriveDistanceMix } from "./delivery-demand";
import { demandFlow } from './demand-flow';
import { foodieCardAmounts } from "./foodie-card";
import { calculateProductCost, validateProductRecipe, hasCompleteMenu } from "./materials";

export interface BasketResult {
  grossProduct: number;
  discountedProduct: number; // 活动后商品金额
  packagingIncome: number;
  deliveryIncome: number;
  totalDiscount: number;
  customerPayment: number; // 顾客实付 = discountedProduct + packagingIncome + deliveryIncome
  merchantDiscountCost: number;
  platformSubsidy: number; // 平台承担的优惠 = totalDiscount - merchantDiscountCost
  commissionBase: number;
  commission: number;
  platformFee: number;
  merchantDeliveryCost: number; // 商家承担配送费（单笔）
  settlement: number;
  foodCost: number;
  lossCost: number;
  packagingCost: number;
  contribution: number;
  cardUnstable: boolean; // 超级吃货卡档位震荡（UI 提示以结算单复核）
}

export interface MonthInput {
  naturalOrders: number;
  promotionOrders: number;
  promotionBudget: number;
  activities: StoreActivities;
}

export interface MonthResult {
  totalOrders: number;
  avgContribution: number;
  monthContribution: number;
  orderLossCost: number;
  laborCost: number;
  preTaxProfit: number;
  tax: number;
  netProfit: number;
  breakevenOrders: number | null;
  promotionCostPerOrder: number;
  promotionMarginalProfit: number;
  avgGrossProduct: number;
  avgSettlement: number;
  grossRevenue: number;
  settlementRevenue: number;
  netProfitMargin: number;
  foodCost: number;
  packagingCost: number;
  lossCost: number;
  commissionCost: number;
  fixedServiceFeeCost: number; // 平台固定服务费总额
  deliveryCost: number; // 商家配送费总额
  merchantDiscountCost: number;
  activityIncrementalOrders: number | null;
  // 资金流完整性字段（推演表对账用）
  avgCustomerPayment: number; // 顾客实付（单均）
  avgPlatformSubsidy: number; // 平台补贴（单均）
  customerPaymentRevenue: number; // 顾客实付总额（含包装配送）
  platformSubsidyRevenue: number; // 平台补贴总额（吃货卡/平台活动）
  packagingIncome: number; // 顾客包装费收入
  deliveryIncome: number; // 顾客配送费收入
  grossContribution: number; // 贡献利润总额 = monthContribution + promotionBudget
  fixedCost: number; // 月固定成本（房租水电气物业网络垃圾其他）
  promotionCost: number; // 推广预算
}

export interface SimulationPhase extends MonthInput {
  label: string;
  monthIndex: number;
}

export interface SimulationMonth {
  label: string;
  monthIndex: number;
  result: MonthResult;
  rentCashPayment: number; // 本月实际支付的租金现金
  cashNetInflow: number; // 本月现金净流入（净利 + 已计提月租 - 实付租金）
}

export interface OpeningCapital {
  nonRecoverableCosts: number; // 不可回收开办成本（装修/设备/首批原料等）
  initialRentPayment: number; // 开业前首期实际支付租金
  deposit: number; // 开业时占用的押金现金
  openingCashRequirement: number; // 开业前现金需求
  cashAfterOpening: number; // 开业后现金余额
  workingCapitalReserve: number; // 预留周转金
  safetyHeadroom: number; // 周转金安全余量
}

export interface SimulationResult {
  openingCapital: OpeningCapital;
  months: SimulationMonth[];
  cumulativeCash: number[];
  minCash: number;
  minSafetyHeadroom: number;
  setupPaybackMonths: number | null; // 开办投入回收期（累计净利覆盖不可回收开办成本）
  cashRecoveryMonths: number | null; // 开业现金回收期（累计现金恢复到开业前总资金）
}

/** 配送场景覆盖（v4 profit-distribution：按具体目的地和时间档覆盖配送计算） */
export interface BasketDeliveryScenario {
  routeDistanceKm?: number; // 骑行路线距离（有值时覆盖距离分布）
  timeChargeFee?: number; // 该时段固定费用（有值时覆盖加权时段费）
}

/** 草稿可持久化；完成与计算共用此校验，避免把未填活动算作完整规则。 */
export function validateActivities(activities: StoreActivities): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  const nonnegative = (value: number) => Number.isFinite(value) && value >= 0;
  const positive = (value: number) => Number.isFinite(value) && value > 0;
  for (const activity of activities.list) {
    let valid: boolean;
    if (activity.type === "superFoodieCard") {
      valid = positive(activity.threshold) && [activity.baseMerchantSubsidy, activity.basePlatformSubsidy, activity.boostMerchantSubsidy].every(nonnegative);
    } else {
      valid = nonnegative(activity.merchantShare) && activity.merchantShare <= 1;
      if (activity.type === "discount") valid = valid && positive(activity.rate) && activity.rate <= 1;
      else if (activity.type === "fullReduction") valid = valid && positive(activity.threshold) && positive(activity.reduction) && activity.reduction <= activity.threshold;
      else valid = valid && positive(activity.amount);
    }
    if (!valid) errors.push(`活动「${activity.id}」参数未完成或范围无效`);
  }
  return { valid: errors.length === 0, errors };
}

/** 仅供 UI/纯派生读取判断草稿；严格计算与完成门禁仍独立校验。 */
export function isBasketCalculationReady(store: MerchantStore): boolean {
  return store.baskets.length > 0 && hasCompleteMenu(store) && validateActivities(store.activities).valid;
}

export function isSimulationCalculationReady(store: MerchantStore): boolean {
  return isBasketCalculationReady(store) && store.sales.every((sale) => !sale.activities || validateActivities(sale.activities).valid);
}

export function calculateBasket(
  basket: StoreBasket,
  products: StoreProduct[],
  materials: StoreMaterial[],
  rulesOrStore: PlatformRules | MerchantStore,
  activities: StoreActivities,
  scenario?: BasketDeliveryScenario,
): BasketResult {
  const activityValidation = validateActivities(activities);
  if (!activityValidation.valid) throw new Error(activityValidation.errors.join("；"));
  const rules = "platformRules" in rulesOrStore ? rulesOrStore.platformRules : rulesOrStore;
  const deliveryDistanceMix = "platformRules" in rulesOrStore ? currentDeliveryDistanceMix(rulesOrStore) : undefined;
  const map = new Map(products.map((p) => [p.id, p]));
  let grossProduct = 0;
  let packagingIncome = 0;
  let foodCost = 0;
  let lossCost = 0;
  let packagingCost = 0;

  for (const item of basket.items) {
    const p = map.get(item.productId);
    if (!p) throw new Error(`购物篮引用了不存在的商品: ${item.productId}`);
    // 配方完整度门禁：缺配方不产生零成本利润（调用方负责先渲染占位）
    const validation = validateProductRecipe(p, materials);
    if (!validation.valid) {
      throw new Error(`商品「${p.name || "未命名商品"}」配方不完整`);
    }
    const q = item.quantity;
    grossProduct += p.price * q;
    packagingIncome += p.packagingFee * q;
    const cost = calculateProductCost(p, materials);
    foodCost += cost.foodCost * q;
    lossCost += cost.lossCost * q;
    packagingCost += cost.packagingCost * q;
  }

  const deliveryIncome = rules.customerDeliveryFee ?? 0;

  // 活动按 stackOrder 顺序叠加，subtotal 从 grossProduct 起算
  let subtotal = grossProduct;
  let totalDiscount = 0;
  let merchantDiscountCost = 0;
  let cardUnstable = false;
  const activityMap = new Map<string, StoreActivity>(activities.list.map((a) => [a.id, a]));
  for (const id of activities.stackOrder) {
    const act = activityMap.get(id);
    if (!act) continue;
    let d = 0;
    let merchantCost = 0;
    if (act.type === "discount") {
      const rate = Math.min(1, Math.max(0, act.rate)); // 折扣率钳制到 0~1
      d = subtotal * (1 - rate);
      subtotal *= rate;
      merchantCost = d * act.merchantShare;
    } else if (act.type === "fullReduction") {
      if (subtotal >= act.threshold) d = Math.min(act.reduction, subtotal); // 减免不超过剩余金额
      subtotal -= d;
      merchantCost = d * act.merchantShare;
    } else if (act.type === "redPacket") {
      d = Math.min(act.amount, subtotal); // 红包不超过剩余金额
      subtotal -= d;
      merchantCost = d * act.merchantShare;
    } else {
      // 超级吃货卡 v4：基础出资 + 加码 2:1；按顾客最终实付选档（固定点迭代）
      const amounts = foodieCardAmounts(act, subtotal);
      d = Math.min(amounts.total, subtotal);
      subtotal -= d;
      merchantCost = amounts.merchantTotal;
      cardUnstable = cardUnstable || amounts.unstable;
    }
    totalDiscount += d;
    merchantDiscountCost += merchantCost;
  }

  const cb = rules.commissionBase;
  // v4 佣金基数：勾选项之和 - 商家实际活动支出（不减平台补贴）
  const commissionBase = Math.max(
    (cb.includeProduct ? grossProduct : 0) +
      (cb.includePackagingFee ? packagingIncome : 0) +
      (cb.includeDeliveryFee ? deliveryIncome : 0) -
      (rules.discountBeforeCommission ? merchantDiscountCost : 0),
    0,
  );
  const commission = Math.max(commissionBase * (rules.commissionRate ?? 0), rules.minCommission ?? 0);
  const platformFee = commission + (rules.fixedServiceFee ?? 0);

  // 配送费封顶基数（= 佣金基数口径：商品原价 + 包装费 - 商家活动支出）
  const deliveryCapBase = Math.max(
    (cb.includeProduct ? grossProduct : 0) + (cb.includePackagingFee ? packagingIncome : 0) - merchantDiscountCost,
    0,
  );
  const rawDeliveryFee = scenario?.routeDistanceKm !== undefined
    ? computeDeliveryFee(rules.deliveryPricing ?? undefined, scenario.routeDistanceKm) +
      (scenario?.timeChargeFee ?? 0) +
      computePriceCharge(rules.priceCharge ?? undefined, grossProduct)
    : merchantDeliveryServiceFee(rules, grossProduct, deliveryDistanceMix);
  const merchantDeliveryCost = capDeliveryFee(rawDeliveryFee, deliveryCapBase, rules.deliveryFeeCapRate ?? undefined);

  const settlement =
    grossProduct +
    packagingIncome +
    deliveryIncome -
    merchantDiscountCost -
    platformFee -
    merchantDeliveryCost;

  const contribution = settlement - foodCost - lossCost - packagingCost;

  // 顾客/平台资金流显式拆分（与上面 settlement 代数等价）
  const discountedProduct = grossProduct - totalDiscount;
  const customerPayment = discountedProduct + packagingIncome + deliveryIncome;
  const platformSubsidy = totalDiscount - merchantDiscountCost;

  return {
    grossProduct,
    discountedProduct,
    packagingIncome,
    deliveryIncome,
    totalDiscount,
    customerPayment,
    merchantDiscountCost,
    platformSubsidy,
    commissionBase,
    commission,
    platformFee,
    merchantDeliveryCost,
    settlement,
    foodCost,
    lossCost,
    packagingCost,
    contribution,
    cardUnstable,
  };
}

// ponytail: 人工走阶梯用工（staffing），月度固定成本里的 labor 字段不再计入，避免重复
/** 月场地成本：优先选址成本，缺省回退 monthlyFixed（旧数据兼容） */
export function venueMonthlyCosts(store: MerchantStore): {
  rent: number;
  utilities: number;
  property: number;
  total: number;
} {
  const loc = selectedLocation(store);
  if (loc) {
    const rent = loc.annualRent / 12;
    const utilities =
      (loc.waterPrice || 0) * (loc.waterUsage || 0) +
      (loc.electricityPrice || 0) * (loc.electricityUsage || 0) +
      (loc.gasPrice || 0) * (loc.gasUsage || 0);
    const property = loc.propertyFee;
    return { rent, utilities, property, total: rent + utilities + property };
  }
  // 无选址数据时兼容旧 costs
  const { rent, utilities, property } = store.costs.monthlyFixed;
  return { rent, utilities, property, total: rent + utilities + property };
}

function otherFixedCosts(store: MerchantStore): number {
  const venue = venueMonthlyCosts(store);
  const c = store.costs.monthlyFixed;
  return venue.total + c.network + c.garbage + c.other;
}

function staffCostTotal(members: { count: number; monthlySalary: number }[]): number {
  return members.reduce((s, m) => s + m.count * m.monthlySalary, 0);
}

function laborCost(store: MerchantStore, totalOrders: number): number {
  const base = staffCostTotal(store.staffing.base);
  const sorted = [...store.staffing.tiers].sort((a, b) => a.minMonthlyOrders - b.minMonthlyOrders);
  let top: StaffingTier | null = null;
  for (const t of sorted) if (t.minMonthlyOrders <= totalOrders) top = t;
  return top ? base + staffCostTotal(top.members) : base;
}

/** 不可回收开办成本：优先选址成本，缺省回退 oneTime（旧数据兼容）；首批原料计入（开业前一次性采购） */
export function nonRecoverableCosts(store: MerchantStore): number {
  const c = store.costs.oneTime;
  const loc = selectedLocation(store);
  return (
    (loc ? loc.renovation : c.renovation) +
    c.equipment +
    c.franchiseFee +
    (loc ? loc.transferFee : c.transferFee) +
    (loc ? loc.agencyFee : c.agencyFee) +
    c.license +
    c.initialInventory +
    c.openingPromotion
  );
}

/** 选中地址成本（无选中时取第一个，无地址则 null） */
export function selectedLocation(store: MerchantStore): LocationCosts | null {
  const loc = store.locations.find((l) => l.selected) ?? store.locations[0];
  return loc?.costs ?? null;
}

/** 月租金（权责口径）：年租 / 12 */
export function monthlyRent(store: MerchantStore): number {
  return (selectedLocation(store)?.annualRent || 0) / 12;
}

/** 开业前现金需求与安全余量 */
export function buildOpeningCapital(store: MerchantStore): OpeningCapital {
  const loc = selectedLocation(store);
  const annualRent = loc?.annualRent || 0;
  const rentPaymentMonths = loc?.rentPaymentMonths ?? 12;
  const deposit = loc?.deposit || 0;
  // 不可退押金是不可回收开办成本；可退押金仅占用现金
  const nonRefundableDeposit = loc?.depositRefundable === false ? deposit : 0;
  const non = nonRecoverableCosts(store) + nonRefundableDeposit;
  const initialRentPayment = (annualRent / 12) * rentPaymentMonths;

  const openingCashRequirement = non + initialRentPayment + (nonRefundableDeposit ? 0 : deposit);
  const cashAfterOpening = store.profile.availableCapital - openingCashRequirement;
  const workingCapitalReserve = store.profile.workingCapital || 0;

  return {
    nonRecoverableCosts: non,
    initialRentPayment,
    deposit,
    openingCashRequirement,
    cashAfterOpening,
    workingCapitalReserve,
    safetyHeadroom: cashAfterOpening - workingCapitalReserve,
  };
}

/** 各月实付租金现金（长度 = months，index 对应第 i+1 月）；首期已开业前支付，此处只含续付 */
export function rentCashPayments(rentPaymentMonths: RentPaymentMonths, monthlyRent: number, months: number): number[] {
  const out = new Array(months).fill(0);
  const step = rentPaymentMonths;
  for (let i = 0; i < months; i++) {
    const month = i + 1;
    if (month > 1 && (month - 1) % step === 0) out[i] = step * monthlyRent;
  }
  return out;
}

function taxBaseValue(
  kind: TaxBaseKind,
  totalOrders: number,
  avgGrossProduct: number,
  avgSettlement: number,
  preTaxProfit: number,
  customBase: number,
): number {
  switch (kind) {
    case "productRevenue":
      return totalOrders * avgGrossProduct;
    case "platformSettlement":
      return totalOrders * avgSettlement;
    case "preTaxProfit":
      return preTaxProfit;
    default:
      return customBase;
  }
}

export interface LocationMonthlyCosts {
  monthlyRent: number;
  monthlyWater: number;
  monthlyElectricity: number;
  monthlyGas: number;
  utilities: number;
  venueMonthlyTotal: number;
}

/** 候选地址场地月成本：月租金(年租/12) + 水电燃气 + 月物业费。单一公式真源，供表单汇总与成本带入共用。 */
export function calculateLocationMonthlyCosts(costs: LocationCosts): LocationMonthlyCosts {
  const monthlyRent = (costs.annualRent || 0) / 12;
  const monthlyWater = (costs.waterPrice || 0) * (costs.waterUsage || 0);
  const monthlyElectricity = (costs.electricityPrice || 0) * (costs.electricityUsage || 0);
  const monthlyGas = (costs.gasPrice || 0) * (costs.gasUsage || 0);
  const utilities = monthlyWater + monthlyElectricity + monthlyGas;
  const venueMonthlyTotal = monthlyRent + utilities + (costs.propertyFee || 0);
  return { monthlyRent, monthlyWater, monthlyElectricity, monthlyGas, utilities, venueMonthlyTotal };
}

export function buildPhases(store: MerchantStore): SimulationPhase[] {
  return [...store.sales]
    .sort((a, b) => a.monthIndex - b.monthIndex)
    .map((p) => ({
      label: phaseLabel(p),
      monthIndex: p.monthIndex,
      naturalOrders: p.naturalOrders,
      promotionOrders: p.promotionOrders,
      promotionBudget: p.promotionBudget,
      activities: p.activities ?? store.activities,
    }));
}

/** 阶段展示标签：优先自然月，否则第 N 月 */
export function phaseLabel(p: { monthIndex: number; calendarMonth?: string | null }): string {
  if (p.calendarMonth) {
    const m = Number(p.calendarMonth.split("-")[1]);
    if (Number.isFinite(m)) return `${m}月`;
  }
  return `第${p.monthIndex}月`;
}

export function calculateMonth(store: MerchantStore, input: MonthInput): MonthResult {
  const totalOrders = input.naturalOrders + input.promotionOrders;

  const results = store.baskets.map((b) =>
    calculateBasket(b, store.products, store.materials, store, input.activities),
  );
  const totalShare = store.baskets.reduce((s, b) => s + (b.orderShare || 0), 0);

  let avgContribution = 0;
  let avgGrossProduct = 0;
  let avgSettlement = 0;
  let avgFoodCost = 0;
  let avgLossCost = 0;
  let avgPackagingCost = 0;
  let avgCommission = 0;
  let avgMerchantDiscountCost = 0;
  let avgMerchantDeliveryCost = 0;
  let avgCustomerPayment = 0;
  let avgPlatformSubsidy = 0;
  let avgPackagingIncome = 0;
  let avgDeliveryIncome = 0;
  results.forEach((r, i) => {
    const w = totalShare > 0 ? (store.baskets[i].orderShare || 0) / totalShare : 0;
    avgContribution += r.contribution * w;
    avgGrossProduct += r.grossProduct * w;
    avgSettlement += r.settlement * w;
    avgFoodCost += r.foodCost * w;
    avgLossCost += r.lossCost * w;
    avgPackagingCost += r.packagingCost * w;
    avgCommission += r.commission * w;
    avgMerchantDiscountCost += r.merchantDiscountCost * w;
    avgMerchantDeliveryCost += r.merchantDeliveryCost * w;
    avgCustomerPayment += r.customerPayment * w;
    avgPlatformSubsidy += r.platformSubsidy * w;
    avgPackagingIncome += r.packagingIncome * w;
    avgDeliveryIncome += r.deliveryIncome * w;
  });

  const grossRevenue = totalOrders * avgGrossProduct;
  const settlementRevenue = totalOrders * avgSettlement;
  const foodCost = totalOrders * avgFoodCost;
  const lossCost = totalOrders * avgLossCost;
  const packagingCost = totalOrders * avgPackagingCost;
  const commissionCost = totalOrders * avgCommission;
  const fixedServiceFeeCost = totalOrders * (store.platformRules.fixedServiceFee ?? 0);
  const deliveryCost = totalOrders * avgMerchantDeliveryCost;
  const merchantDiscountCost = totalOrders * avgMerchantDiscountCost;

  const monthContribution = totalOrders * avgContribution - input.promotionBudget;

  const orderLossCost =
    totalOrders * (store.loss.orderLossRate || 0) * (store.loss.lossAmountPerOrder || 0);

  const labor = laborCost(store, totalOrders);
  const fixed = otherFixedCosts(store);

  const preTaxProfit = monthContribution - labor - fixed - orderLossCost;

  const baseValue = taxBaseValue(
    store.tax.base,
    totalOrders,
    avgGrossProduct,
    avgSettlement,
    preTaxProfit,
    store.tax.customBase ?? 0,
  );
  const tax = Math.max(0, baseValue * (store.tax.rate || 0));

  const netProfit = preTaxProfit - tax;

  const netProfitMargin = grossRevenue > 0 ? netProfit / grossRevenue : 0;

  let activityIncrementalOrders: number | null = null;
  if (input.activities.list.length > 0) {
    const noActivity = calculateMonth(store, { ...input, activities: { list: [], stackOrder: [] } });
    const noActivityContribution = noActivity.avgContribution;
    if (avgContribution > 0 && noActivityContribution > avgContribution) {
      activityIncrementalOrders = Math.round(
        (totalOrders * (noActivityContribution - avgContribution)) / avgContribution,
      );
    }
  }

  const perOrderMargin =
    avgContribution - (store.loss.orderLossRate || 0) * (store.loss.lossAmountPerOrder || 0);
  // ponytail: 保本单量按当前订单档位的人工与固定成本反推，是简化近似（阶梯人工随单量变化、税费/推广预算未计入分母），仅作经营参考。
  const breakevenOrders =
    perOrderMargin > 0 ? (labor + fixed) / perOrderMargin : null;

  const promotionCostPerOrder =
    input.promotionOrders > 0 ? input.promotionBudget / input.promotionOrders : 0;
  const promotionMarginalProfit = input.promotionOrders * avgContribution - input.promotionBudget;

  return {
    totalOrders,
    avgContribution,
    monthContribution,
    orderLossCost,
    laborCost: labor,
    preTaxProfit,
    tax,
    netProfit,
    breakevenOrders,
    promotionCostPerOrder,
    promotionMarginalProfit,
    avgGrossProduct,
    avgSettlement,
    grossRevenue,
    settlementRevenue,
    netProfitMargin,
    foodCost,
    packagingCost,
    lossCost,
    commissionCost,
    fixedServiceFeeCost,
    deliveryCost,
    merchantDiscountCost,
    activityIncrementalOrders,
    avgCustomerPayment,
    avgPlatformSubsidy,
    customerPaymentRevenue: totalOrders * avgCustomerPayment,
    platformSubsidyRevenue: totalOrders * avgPlatformSubsidy,
    packagingIncome: totalOrders * avgPackagingIncome,
    deliveryIncome: totalOrders * avgDeliveryIncome,
    grossContribution: monthContribution + input.promotionBudget,
    fixedCost: fixed,
    promotionCost: input.promotionBudget,
  };
}

export function calculateSimulation(
  store: MerchantStore,
  phases: SimulationPhase[],
): SimulationResult {
  const opening = buildOpeningCapital(store);
  const rentPerMonth = monthlyRent(store);
  const rentPayment = rentCashPayments(selectedLocation(store)?.rentPaymentMonths ?? 12, rentPerMonth, phases.length);

  let cash = opening.cashAfterOpening;
  let minCash = cash;
  let cumProfit = 0;
  let setupPaybackMonths: number | null = opening.nonRecoverableCosts <= 0 ? 0 : null;
  let cashRecoveryMonths: number | null = opening.openingCashRequirement <= 0 ? 0 : null;
  const cumulativeCash: number[] = [];

  const months = phases.map((p, idx) => {
    const sale=store.sales.find(s=>s.monthIndex===p.monthIndex);
    const demand=store.deliveryDemand;
    const location=store.locations.find(l=>l.selected);
    let monthStore=store;
    const frozen = store.annualForecast?.months.find(m => m.monthIndex === p.monthIndex)?.demandFlow;
    if(sale?.calendarMonth&&(frozen || demand?.distanceMix.confirmed)&&location&&(frozen || demand?.locationId===location.id)){
      const { audience: mix, allocations } = demandFlow(store, Number(sale.calendarMonth.split('-')[1]), p.monthIndex);
      const distanceMix=deriveDistanceMix(mix,allocations,location,demand?.distanceMix);
      monthStore={...store,deliveryDemand:{modelVersion:2, locationId:location.id, radiusKm:location.deliveryRadius, destinations:[], subjects:[], basketPreferences:null, preferencesConfirmed:false, analyzedAt:null, ...demand,distanceMix:{...distanceMix,confirmed:true}}};
    }
    const result = calculateMonth(monthStore, {
      naturalOrders: p.naturalOrders,
      promotionOrders: p.promotionOrders,
      promotionBudget: p.promotionBudget,
      activities: p.activities,
    });
    // 现金净流入 = 净利 + 已计提月租（净利里已扣）- 本月实付租金现金
    const cashNetInflow = result.netProfit + rentPerMonth - rentPayment[idx];
    cumProfit += result.netProfit;
    cash += cashNetInflow;
    cumulativeCash.push(cash);
    if (cash < minCash) minCash = cash;
    if (setupPaybackMonths === null && cumProfit >= opening.nonRecoverableCosts) setupPaybackMonths = idx + 1;
    if (cashRecoveryMonths === null && cash >= store.profile.availableCapital) cashRecoveryMonths = idx + 1;
    return { label: p.label, monthIndex: p.monthIndex, result, rentCashPayment: rentPayment[idx], cashNetInflow };
  });

  return {
    openingCapital: opening,
    months,
    cumulativeCash,
    minCash,
    minSafetyHeadroom: minCash - opening.workingCapitalReserve,
    setupPaybackMonths,
    cashRecoveryMonths,
  };
}

export interface AnnualMonthPick {
  label: string;
  monthIndex: number;
  result: MonthResult;
}

export interface AnnualSummary {
  annualRevenue: number;
  annualSettlement: number;
  annualNetProfit: number;
  openingCashRequirement: number;
  cashAfterOpening: number;
  minCash: number;
  minSafetyHeadroom: number;
  setupPaybackMonths: number | null;
  cashRecoveryMonths: number | null;
  medianMonth: AnnualMonthPick;
  bestMonth: { label: string; monthIndex: number; netProfit: number };
  worstMonth: { label: string; monthIndex: number; netProfit: number };
}

/** 年度汇总：以 12 个月为轴计算营收/利润/中位月/最佳最差月/现金最低点；不足 12 个月返回 null */
export function calculateAnnualSummary(store: MerchantStore): AnnualSummary | null {
  const phases = buildPhases(store);
  if (phases.length < 12) return null;
  const sim = calculateSimulation(store, phases);

  const annualRevenue = sim.months.reduce((s, m) => s + m.result.grossRevenue, 0);
  const annualSettlement = sim.months.reduce((s, m) => s + m.result.settlementRevenue, 0);
  const annualNetProfit = sim.months.reduce((s, m) => s + m.result.netProfit, 0);

  const sorted = [...sim.months].sort((a, b) => a.result.netProfit - b.result.netProfit);
  const median = sorted[Math.floor(sorted.length / 2)];
  const best = sim.months.reduce((a, b) => (b.result.netProfit > a.result.netProfit ? b : a));
  const worst = sim.months.reduce((a, b) => (b.result.netProfit < a.result.netProfit ? b : a));

  return {
    annualRevenue,
    annualSettlement,
    annualNetProfit,
    openingCashRequirement: sim.openingCapital.openingCashRequirement,
    cashAfterOpening: sim.openingCapital.cashAfterOpening,
    minCash: sim.minCash,
    minSafetyHeadroom: sim.minSafetyHeadroom,
    setupPaybackMonths: sim.setupPaybackMonths,
    cashRecoveryMonths: sim.cashRecoveryMonths,
    medianMonth: { label: median.label, monthIndex: median.monthIndex, result: median.result },
    bestMonth: { label: best.label, monthIndex: best.monthIndex, netProfit: best.result.netProfit },
    worstMonth: { label: worst.label, monthIndex: worst.monthIndex, netProfit: worst.result.netProfit },
  };
}

export function getReportReadiness(store: MerchantStore): string[] {
  const missing: string[] = [];
  const EPS = 1e-9;

  if (!store.locations.some((l) => l.selected)) missing.push("未选定经营地址");
  if (store.products.length === 0) missing.push("未录入商品/套餐");
  if (!hasCompleteMenu(store)) missing.push("菜单配方不完整");
  if (store.baskets.length === 0) missing.push("未录入典型购物篮");
  if (store.baskets.some((basket) => basket.items.length === 0)) missing.push("购物篮未添加商品");
  const shareSum = store.baskets.reduce((s, b) => s + (b.orderShare || 0), 0);
  if (store.baskets.length > 0 && Math.abs(shareSum - 100) > EPS) {
    missing.push("购物篮订单占比合计不是 100%");
  }
  if (!store.platformRules.confirmed) missing.push("平台规则未确认");
  if (!validateActivities(store.activities).valid || store.sales.some((sale) => sale.activities && !validateActivities(sale.activities).valid)) missing.push("活动参数未完成或范围无效");
  if (store.staffing.base.length === 0) missing.push("未填写基础人员与老板工资");
  if (store.profile.availableCapital <= 0) missing.push("未填写可投入资金");

  const phases = store.sales;
  if (phases.length < 12 || phases.some((p) => !(p.naturalOrders > 0))) {
    missing.push("未生成 12 个月自然订单量");
  }
  if (phases.length < 12 || phases.some((p) => p.promotionBudget < 0 || p.promotionOrders < 0)) {
    missing.push("未生成推广预算及预期新增订单");
  }

  if (!store.loss || !store.loss.confirmed) missing.push("未确认订单损失参数");
  if (!store.tax || !store.tax.confirmed) missing.push("未确认税费参数");

  return missing;
}
