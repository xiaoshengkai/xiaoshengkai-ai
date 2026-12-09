/**
 * 外卖开店模拟器 — 领域模型
 * 一个数字店铺 = 一个 MerchantStore，各子模型对应数据流中的每一步（创建→品类→选址→成本→商品→购物篮→规则→活动→销量→沙盘→报告→快照）。
 * 第一版仅淘宝闪购平台，不做多平台 union 抽象；所有字段取自设计文档已确认项，不预铺未描述字段。
 */

export type StoreStatus = "simulation" | "preparing" | "trial" | "running" | "closed";

/** 开店阶段，对应三类用户入口：第一次准备开店 / 线下转外卖 / 已经营外卖店 */
export type StoreStage = "first-time" | "offline-to-takeout" | "already-running";

/** 营业时段 */
export type BusinessHour = "lunch" | "dinner" | "lateNight";

/** 客群分桶 */
export type AudienceBucket = "students" | "workers" | "residents" | "shoppers" | "other";

/** 周边客群构成（占比合计 100，用户确认） */
export interface AudienceMix {
  students: number; // 大学生
  workers: number; // 上班族
  residents: number; // 居民
  shoppers: number; // 商圈客流
  other: number; // 其他（医院/工厂/学校教职工等）
  confirmed: boolean; // 是否已用户确认
}

/** 店铺基本信息 + 品类初筛 */
export interface StoreProfile {
  name: string; // 店铺名称
  stage: StoreStage; // 开店阶段
  category: string; // 主营品类
  tags: string[]; // 辅助标签
  city: string; // 城市
  availableCapital: number; // 可投入资金
  workingCapital: number; // 周转金
  targetNetProfit: number; // 目标净利润
  experience: string; // 经营经验
  riskNotes: string; // 风险提示
  promotionBudgetCap: number; // 统一月推广预算上限（元），0 表示未设置/无上限
  openMonth?: string; // 计划开业月（YYYY-MM）
  audience?: AudienceMix; // 客群构成
  businessHours?: BusinessHour[]; // 营业时段
}

/** 租金付款周期（月） */
export type RentPaymentMonths = 1 | 3 | 6 | 12;

/** 单个候选地址的成本明细（年租金/押金/转让费/水电燃气/面积楼层等） */
export interface LocationCosts {
  annualRent: number; // 年租金（元）
  rentPaymentMonths: RentPaymentMonths; // 租金付款周期：按月/按季/半年/一年
  deposit: number; // 押金（元）
  depositRefundable: boolean; // 押金是否可回收
  transferFee: number; // 转让费（元）
  propertyFee: number; // 月物业费（元）
  agencyFee: number; // 中介费（元）
  renovation: number; // 装修预计费用（元）
  waterPrice: number; // 水费单价（元/吨）
  waterUsage: number; // 预计月用水量（吨）
  electricityPrice: number; // 电费单价（元/度）
  electricityUsage: number; // 预计月用电量（度）
  gasPrice: number; // 燃气单价（元/立方米）
  gasUsage: number; // 预计月用气量（立方米）
  area: number; // 面积（㎡）
  floor: string; // 楼层
  pickupConvenience: string; // 骑手取餐便利说明
  conditions: string; // 排烟/消防/用电/餐饮经营条件
}

/** 竞店热销商品（人工从外卖平台采集：活动后商品到手价，不含包装费与配送费） */
export interface CompetitorHotProduct {
  id: string;
  name: string;
  actualPrice: number; // 活动后商品到手价（元，不含包装/配送）
  monthlySales: number; // 月销量
  note: string; // 备注（页面可见内容/分量/口味等）
}

/** 结构化竞店卡片（单家竞店的公开可观察指标） */
export interface Competitor {
  id: string;
  name: string; // 竞店名称
  distance: number; // 距离（km）
  category: string; // 品类
  monthlyOrders: number; // 月售
  avgTicket: number; // 客单价（元）
  rating: number; // 评分 0~5
  activities: string; // 活动说明
  hours: string; // 营业时间
  note: string; // 备注
  hotProducts?: CompetitorHotProduct[]; // 热销商品（销量前三等；可选，旧数据按空数组处理）
}

/** 周边 POI 分类统计（配送半径内五类数量） */
export interface PoiStats {
  residential: number; // 住宅区
  office: number; // 写字楼
  school: number; // 学校
  mall: number; // 商场
  restaurant: number; // 餐饮
  fetchedAt?: number; // 查询时间戳
}

/** 候选选址（地图搜索 + 点选 + 配送半径 + 周边 POI） */
export interface StoreLocation {
  id: string;
  name: string; // 候选名称
  address: string; // 地址
  lng: number; // 经度
  lat: number; // 纬度
  deliveryRadius: number; // 配送半径（km）
  poi: string[]; // 周边 POI（代表地点名称）
  poiStats?: PoiStats; // 周边 POI 分类统计
  competitors: string; // 周边竞店说明
  competitorList: Competitor[]; // 结构化竞店卡片
  selected: boolean; // 是否已选定
  costs: LocationCosts; // 该候选地址的成本明细
}

/** 一次性投入（进启动资金/现金流/回本周期，不摊入月利润）；押金单源在选址成本 LocationCosts.deposit */
export interface OneTimeCosts {
  renovation: number; // 装修
  equipment: number; // 设备
  franchiseFee: number; // 加盟费
  transferFee: number; // 转让费
  agencyFee: number; // 中介费
  license: number; // 证照
  initialInventory: number; // 首批原料
  openingPromotion: number; // 开业推广
}

/** 月固定成本（用于月经营利润和保本单量）；人工成本由 staffing 统一维护，此处不含 */
export interface MonthlyFixedCosts {
  rent: number; // 房租
  utilities: number; // 水电气
  property: number; // 物业
  network: number; // 网络
  garbage: number; // 垃圾处理
  other: number; // 其他
}

export interface StoreCosts {
  oneTime: OneTimeCosts;
  monthlyFixed: MonthlyFixedCosts;
}

/** 阶梯用工：基础人员 + 按月订单量触发增员档位 */
export interface StaffMember {
  id?: string; // 稳定 ID（证据层定位用；旧数据由 normalizeStore 补齐）
  role: string; // 岗位
  count: number; // 人数
  monthlySalary: number; // 月工资（每人）
}

export interface StaffingTier {
  minMonthlyOrders: number; // 触发月订单量
  members: StaffMember[]; // 该档位累计目标人员结构
}

export interface StoreStaffing {
  base: StaffMember[]; // 基础人员（无论销量都需要的岗位，含老板合理工资）
  tiers: StaffingTier[]; // 增员档位
}

/** 物料类型：食材 / 包装耗材（计算口径不同：食材损耗单列，包装损耗并入包装成本） */
export type MaterialKind = "ingredient" | "packaging";

/** 菜单商品类型：单品 / 套餐（计算同构，仅展示分组与标签） */
export type ProductKind = "single" | "combo";

/** 店铺级物料（食材与包装耗材同库，每家店独立维护） */
export interface StoreMaterial {
  id: string;
  name: string;
  kind: MaterialKind;
  unit: string; // 个/块/份/克/包…，允许自定义
  unitCost: number; // 元/单位（使用单位，非采购规格）
  lossRate: number; // 损耗率 0~1（包装通常 0）
}

/** 菜单配方行：物料引用 + 数量（>0，最多 3 位小数） */
export interface ProductRecipeItem {
  materialId: string;
  quantity: number;
}

/** 选项组的单个可选项（如：薯条/鸡米花），自带多物料配方，不允许引用其他商品 */
export interface ProductOption {
  id: string;
  name: string;
  recipe: ProductRecipeItem[];
}

/** 商品选项组（如：小食任选 2 种），组内不可重复选择；首版选项不加价，成本按等概率平均估算 */
export interface ProductOptionGroup {
  id: string;
  name: string;
  selectCount: number; // 必选数量（1 ≤ selectCount ≤ options.length）
  options: ProductOption[];
}

/** 菜单商品/套餐（成本由配方派生，不做原料嵌套；不允许商品引用商品；type 由 inferProductKind 自动判断） */
export interface StoreProduct {
  id: string;
  type: ProductKind;
  name: string;
  price: number; // 售价
  packagingFee: number; // 顾客支付包装费（按商品数量累加）
  recipe: ProductRecipeItem[]; // 固定配方
  optionGroups?: ProductOptionGroup[]; // 选项组（可选，旧数据按空数组处理）
}

/** 典型购物篮（商品组合 + 订单占比，占比合计 100%） */
export interface BasketItem {
  productId: string;
  quantity: number;
}

export interface StoreBasket {
  id: string;
  name: string;
  items: BasketItem[];
  orderShare: number; // 订单占比（%）
}

/** 平台规则来源元数据（AI 检索默认值，最终以商家后台确认为准） */
export interface RuleSource {
  sourceUrl?: string; // 来源链接
  publishedAt?: string; // 发布时间
  fetchedAt?: number; // 抓取时间
  region?: string; // 适用地区
  confidence?: string; // 可信度
  conflictNote?: string; // 冲突说明
}

/** 扣点基数勾选：哪些收入项计入平台扣点 */
export interface CommissionBase {
  includeProduct: boolean; // 商品售价
  includePackagingFee: boolean; // 包装费
  includeDeliveryFee: boolean; // 配送费
}

/** 多段距离阶梯（v4）：0~baseDistanceKm 收起步价；超过后按 tiers 逐段加价（每段独立步长/加价） */
export interface DeliveryDistanceTier {
  fromKm: number; // 本段起始距离（km）
  toKm: number | null; // 本段上限（km），null 表示无上限
  stepKm: number; // 每步长（km）
  feePerStep: number; // 每步加价（元）
}

/** 商家配送计价方式（签约价；非全国平台默认，须以商家后台为准） */
export type DeliveryPricing =
  | { mode: "fixed"; feePerOrder: number }
  | {
      mode: "distance";
      baseDistanceKm: number; // 基础距离（km）
      baseFee: number; // 基础配送费（元）
      tiers: DeliveryDistanceTier[]; // 多段超距阶梯（v4；v3 单段迁移为一档）
      maxDistanceKm: number; // 最大配送半径（km，封顶）
      roundMode: "ceil"; // 不足一步向上取整
    };

/** 配送价格收费：订单金额（活动前原价）超过免费门槛后按档位阶梯加价 */
export interface PriceChargeTier {
  upTo: number | null; // 本档金额上限（元），null 表示无上限
  perAmount: number; // 每满多少元
  fee: number; // 每满 perAmount 加价 fee 元
}

export interface PriceCharge {
  freeBelow: number; // 订单金额低于此值免费（元）
  tiers: PriceChargeTier[];
}

/** 时段收费档（v4）：跨该时段的订单按占比加权收费 */
export interface TimeChargeBand {
  startHour: number; // 起始小时（含）
  endHour: number; // 结束小时（不含；24=午夜）
  fee: number; // 该时段每单加价（元）
  orderShare: number; // 该时段订单占比 0~1
}

/** 订单配送距离分布（合计 100，用户确认；v4 拆 2.5km+ 为 2.5-4km 和 4km+） */
export interface DeliveryDistanceMix {
  within1Km: number; // 0-1km 占比
  within2Km: number; // 1-2km 占比
  within2_5Km: number; // 2-2.5km 占比
  from2_5To4Km: number; // 2.5-4km 占比
  beyond4Km: number; // 4km+ 占比
  confirmed: boolean;
}

/** 平台规则（第一版仅淘宝闪购）；找不到可靠来源的字段保持空白，确认后才生成正式报告 */
export interface PlatformRules {
  platform: "taobao-flash"; // 第一版仅淘宝闪购
  commissionRate?: number; // 平台扣点（比例 0~1）
  fixedServiceFee?: number; // 平台固定服务费（元/单）
  merchantDeliveryFee?: number; // 商家承担配送费（元/单，旧字段，固定价兼容）
  customerDeliveryFee?: number; // 向顾客收取的配送费（元/单）
  deliveryPricing?: DeliveryPricing; // 配送计价方式（起步价+多段距离阶梯；缺省按 merchantDeliveryFee 固定价）
  deliveryDistanceMix?: DeliveryDistanceMix; // 订单距离分布
  priceCharge?: PriceCharge; // 配送价格收费（按活动前原价阶梯加价）
  nightOrderShare?: number; // 旧字段（v3，21-24点占比）；v4 迁移到 timeChargeBands 后废弃
  timeChargeBands?: TimeChargeBand[]; // 时段收费档（v4）
  deliveryFeeCapRate?: number; // 配送费封顶比例 0~1（分母 = 商品原价+包装费-商家活动支出）
  minCommission?: number; // 佣金保底（元/单），commission = max(基数×费率, 保底)
  commissionBase: CommissionBase; // 扣点基数勾选
  discountBeforeCommission: boolean; // 佣金基数扣除商家活动支出（v4：减 merchantDiscountCost 而非 totalDiscount）
  confirmed: boolean; // 是否已在商家后台确认
  source: RuleSource; // 规则来源元数据
}

/** 超级吃货卡 v2：商家为主、平台为辅的联合补贴（规则见 lib/foodie-card.ts） */
export type StoreActivity =
  | { id: string; type: "discount"; rate: number; merchantShare: number } // rate：折扣率 0~1
  | { id: string; type: "fullReduction"; threshold: number; reduction: number; merchantShare: number } // 满 threshold 减 reduction
  | { id: string; type: "redPacket"; amount: number; merchantShare: number } // 红包金额（元）
  | {
      id: string;
      type: "superFoodieCard";
      threshold: number; // 券使用门槛（订单商品金额≥此值才生效）
      baseMerchantSubsidy: number; // 基础出资·商家实际（后台手填，≤ 档位上限）
      basePlatformSubsidy: number; // 基础出资·平台实际（后台手填，≤ 档位上限）
      boostMerchantSubsidy: number; // 加码出资·商家实际（后台手填，≤ 档位上限）
      // 平台加码 = boostMerchant / 2（2:1 规则自动计算，非手填）
    };

/** 活动方案：活动列表 + 按 stackOrder 中的活动 id 顺序叠加 */
export interface StoreActivities {
  list: StoreActivity[];
  stackOrder: string[]; // 叠加顺序（活动 id）
}

/** 计税基数：商品营业收入 / 平台结算收入 / 税前利润 / 自定义金额 */
export type TaxBaseKind = "productRevenue" | "platformSettlement" | "preTaxProfit" | "custom";

/** 订单损失测算参数 */
export interface StoreLoss {
  orderLossRate: number; // 订单损失率（0~1）
  lossAmountPerOrder: number; // 单笔平均损失金额（元）
  confirmed: boolean; // 是否已确认（含 0 值场景）
}

/** 税费测算参数 */
export interface StoreTax {
  rate: number; // 综合税费比例（0~1）
  base: TaxBaseKind; // 计税基数
  customBase?: number; // 自定义计税基数（元）
  confirmed: boolean; // 是否已确认（含 0 值场景）
}

/** 自然月序号（1~12） */
export type MonthIndex = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12;

/** 销量与推广：单个自然月（用户确认采用后的基准方案） */
export interface SalesPhase {
  monthIndex: number; // 1~12 自然月
  calendarMonth?: string; // "YYYY-MM"，预测起始自然月
  naturalOrders: number; // 自然订单量
  promotionBudget: number; // 推广预算（元）
  promotionOrders: number; // 推广新增订单量
  activities?: StoreActivities; // 本阶段活动覆盖，缺省沿用全局 store.activities
  naturalOrdersReference?: string; // AI 参考区间展示用，非计算
}

/** 年度预测的单月结果（含季节性系数与解释） */
export interface AnnualForecastMonth {
  monthIndex: MonthIndex;
  calendarMonth: string; // "YYYY-MM"
  conservative: number; // 保守自然订单
  baseline: number; // 基准自然订单
  optimistic: number; // 乐观自然订单
  promotionBudget: number; // 推荐推广预算（元）
  promotionOrders: number; // 预计新增订单
  rampFactor: number; // 开业爬坡系数
  audienceFactor: number; // 客群季节系数
  categoryFactor: number; // 品类季节系数
  seasonTags: string[]; // 淡旺季标注
  reasons: string[]; // 解释
}

/** 年度预测配置（生成预测时的约束快照） */
export interface AnnualForecastConfig {
  openMonth: string; // "YYYY-MM"
  audience: AudienceMix;
  businessHours: BusinessHour[];
}

/** 年度销量与推广预测（12 个月，先展示不落盘，用户采用后才写 store.sales） */
export interface AnnualSalesForecast {
  id: string;
  createdAt: number;
  sourceUpdatedAt: number; // 生成预测时的店铺版本，采用时必须完全一致
  appliedAt?: number; // 用户整体采用时间
  config: AnnualForecastConfig;
  months: AnnualForecastMonth[];
  confidence: "low" | "medium" | "high";
  basis: string[];
  sources: string[];
  assumptions: string[];
  missing: string[];
  score?: number;
  suggestions?: string[];
}

/** 敏感性扫描配置：围绕代表月总订单量做上下限 + 步长推演 */
export interface SweepConfig {
  minOrders: number;
  maxOrders: number;
  step: number;
}

/** 经营沙盘：某经营月份逐档推演结果 */
export interface StoreScenario {
  id: string;
  label: string; // 阶段名（自然月）
  monthIndex: number; // 1~12
  naturalOrders: number; // 自然订单量
  promotionOrders: number; // 推广新增订单量
  totalOrders: number; // 总订单量
  avgContributionProfit: number; // 平均单笔贡献利润
  monthlyNetProfit: number; // 月税后净利润
  breakevenOrders: number; // 保本月单量
  tax: number; // 预计税费
}

/** 经营报告维度 id */
export type ReportDimensionId = "capital" | "profitability" | "demand" | "unitEconomics" | "execution";

/** 报告维度状态 */
export type ReportStatus = "ready" | "attention" | "risk";

/** 经营报告单个维度（数字来自确定性计算，说明/证据来自 AI） */
export interface ReportDimension {
  id: ReportDimensionId;
  status: ReportStatus;
  headline: string; // 一句话
  explanation: string; // 最多两句
  evidence: string[]; // 最多三条，折叠展示
}

/** 优先行动（固定最多 3 条） */
export interface ReportAction {
  priority: 1 | 2 | 3;
  action: string;
  reason: string;
  metric: string;
}

/** AI 经营报告（可行性等级 + 一句话结论 + 5 维度 + 最多 3 条行动） */
export interface AiReport {
  feasibility: "较可行" | "谨慎考虑" | "风险较高" | "信息不足";
  headline: string;
  dimensions: ReportDimension[];
  topActions: ReportAction[];
}

/** 已持久化的经营报告（一店一份最新，含生成时间与输入指纹） */
export interface StoredAiReport {
  storeId: string;
  generatedAt: number;
  inputHash: string;
  report: AiReport;
}

/** 方案快照（生成报告时的完整输入 + 沙盘计算结果 + AI 分析，不可变，用于前后比较） */
export interface StoreSnapshot {
  id: string;
  storeId: string;
  createdAt: number;
  label: string;
  input: MerchantStore; // 完整输入快照
  scenarios: StoreScenario[]; // 经营沙盘计算结果
  report?: AiReport; // AI 分析（Task 9 填）
}

/** 闯关地图关卡号（1~6 主关） */
export type MerchantLevelId = 1 | 2 | 3 | 4 | 5 | 6;

/** 闯关进度：仅记录用户主动点击过通关的关卡，资料是否仍完整由 game.ts 实时校验 */
export interface MerchantGameProgress {
  completedLevels: MerchantLevelId[];
}

/** 趣味互动进度（服务端持久化；仅保存跨会话有意义的结果） */
export interface SceneProgress {
  version: 1;
  cat: {
    name?: string | null; // trim 后 1~20 字；null=用户选择跳过命名
    affinity: number; // 0~100
    lastFedAt?: number; // 毫秒时间戳（冷却防刷）
  };
  plants: {
    hall: { level: number; waterCount: number; lastWateredAt?: number };
    kitchen: { level: number; waterCount: number; lastWateredAt?: number };
  };
}

/** 城市档位（用于本地参考值系数，不做区县级伪精度） */
export type CityTier = "tier-1" | "new-tier-1" | "tier-2-3" | "tier-4-5";

/** 字段来源：用户实填 / 本地预设 / 联网参考 / AI 预测 */
export type EvidenceSource = "user" | "preset" | "web" | "ai";

/** 证据状态：suggested=仅展示参考、confirmed=已确认写入 */
export type EvidenceStatus = "suggested" | "confirmed";

/** 证据目标键：稳定定位某个具体字段（人员/地址/阶段用 id 区分；商品成本来自物料配方，不再有商品级证据） */
export type EvidenceTarget =
  | "costs:monthlyFixed:utilities"
  | "costs:oneTime:renovation"
  | "costs:oneTime:equipment"
  | "platform:commissionRate"
  | "platform:merchantDeliveryFee"
  | `location:${string}:annualRent`
  | `staff:${string}:monthlySalary`
  | `sales:${MonthIndex}:naturalOrders`
  | `sales:${MonthIndex}:promotionBudget`
  | `sales:${MonthIndex}:promotionCostPerOrder`;

/** 参考区间（本地预设或联网校正后的展示值） */
export interface ReferenceRange {
  low: number;
  mid: number;
  high: number;
  unit: string; // "%" / "元/单" / "元/月" / "元/㎡" 等
  basis: string; // 依据说明
  cityTier: CityTier;
  category: string;
  presetVersion: "2026-12-v1";
  sourceUrls: string[];
  fetchedAt?: number;
  locationId?: string;
  area?: number;
}

/** 字段证据：某字段的来源、确认状态与（可选的）参考区间 */
export interface FieldEvidence {
  source: EvidenceSource;
  status: EvidenceStatus;
  appliedValue?: number;
  confirmedAt?: number;
  reference?: ReferenceRange;
}

export interface MerchantStore {
  id: string;
  createdAt: number;
  updatedAt: number;
  status: StoreStatus;
  profile: StoreProfile;
  locations: StoreLocation[];
  costs: StoreCosts;
  staffing: StoreStaffing;
  materials: StoreMaterial[];
  products: StoreProduct[];
  baskets: StoreBasket[];
  platformRules: PlatformRules;
  activities: StoreActivities;
  loss: StoreLoss;
  tax: StoreTax;
  sales: SalesPhase[];
  sweep: SweepConfig;
  annualForecast?: AnnualSalesForecast;
  gameProgress?: MerchantGameProgress;
  sceneProgress?: SceneProgress;
  fieldEvidence?: Partial<Record<EvidenceTarget, FieldEvidence>>;
  deliveryDemand?: DeliveryDemandModel;
  dataVersion?: number;
}

// ── 配送客群与利润分布模型（v4：POI + 规模 + 骑行路线 + 确定性计算） ──

/** 需求目的地类型（与客群桶对齐） */
export type DemandDestinationKind = "students" | "residents" | "workers" | "shoppers";

/** 目的地规模档（用户选择，系统给保守权重） */
export type DestinationSizeClass = "small" | "medium" | "large";

/** 单个需求目的地（POI 或手动补充） */
export interface DemandDestination {
  id: string;
  amapId?: string;
  name: string;
  kind: DemandDestinationKind;
  address: string;
  lng: number;
  lat: number;
  enabled: boolean;

  /** 规模输入方式：精确人数/户数、大中小档、未填（默认中等） */
  sizeMode: "exact" | "class" | "default";
  exactSize?: number;
  sizeClass?: DestinationSizeClass;

  /** 高德骑行路线；failed 表示路线查询失败，距离可另存直线估算或基础档回退 */
  routeDistanceKm?: number;
  routeDurationMin?: number;
  routeFetchedAt?: number;
  routeStatus?: "pending" | "ready" | "failed";
  routeErrorKind?: "rate-limit" | "auth" | "quota" | "no-data" | "service-unavailable" | "timeout" | "no-route" | "unknown";
  /** 原始 status/info/message 摘要，供排障。 */
  routeError?: string;
  /** 骑行路线点列（最多约 100 点，Loca 粒子路径用） */
  routePath?: Array<{ lng: number; lat: number }>;
  /** 距离来源：riding=实际骑行 / straight-estimate=直线×1.25 / base-fallback=2.5km 基础档 */
  routeDistanceSource?: "riding" | "straight-estimate" | "base-fallback";
  /** 聚合前的子 POI（楼栋/入口，不参与计算，仅展示） */
  childPois?: Array<{ name: string; lng: number; lat: number }>;
}

/** 客群 × 购物篮偏好（每类内部合计 100%） */
export type AudienceBasketPreferences = Partial<Record<AudienceBucket, Record<string, number>>>;

/** 配送需求模型（绑定选址；确认后自动更新五档距离分布） */
export interface DeliveryDemandModel {
  locationId: string;
  radiusKm: number;
  destinations: DemandDestination[];
  basketPreferences?: AudienceBasketPreferences;
  preferencesConfirmed: boolean;
  analyzedAt?: number;
}
